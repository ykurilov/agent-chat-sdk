import { streamText, wrapLanguageModel } from "ai";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createDeepSeekProvider,
  createFireworksProvider,
  createOpenRouterProvider,
  createTogetherProvider,
  environmentSecrets,
  extendCatalog,
  scrubSecrets,
  standardCatalog,
} from "../../../src";
import type { ProviderDescription } from "../../../src";
import { createProxyFailover } from "../../../src/models/providers/proxy-failover";
import { createTransientRetryMiddleware } from "../../../src/provider-errors/transient-retry-middleware";

const PRIMARY = "https://proxy-main.example.com/openrouter/api/v1";
const FALLBACK = "https://proxy-spare.example.com/or/api/v1";
const primaryToken = "primary-proxy-token-0123456789";
const fallbackToken = "spare-proxy-token-9876543210";

type Handler = (url: string, init: RequestInit | undefined) => Promise<Response>;

interface Sent {
  url: string;
  host: string;
  headers: Headers;
  method: string;
}

/** Сеть по хостам: у каждого хоста свой обработчик; все запросы записываются. */
function network(byHost: Record<string, Handler>) {
  const sent: Sent[] = [];
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const url = String(input);
    const host = new URL(url).host;
    sent.push({ url, host, headers: new Headers(init?.headers), method: init?.method ?? "GET" });
    const handler = byHost[host];
    if (!handler) throw new Error(`нет хоста ${host}`);
    return handler(url, init);
  };
  return { fetch, sent, hosts: () => sent.map((request) => request.host) };
}

const networkError = (code: string): Handler => async () => {
  throw new TypeError("fetch failed", { cause: Object.assign(new Error(`connect ${code}`), { code }) });
};
const refused = networkError("ECONNREFUSED");
const reset = networkError("ECONNRESET");
/** Не отвечает, пока запрос не отменят. */
const hang: Handler = (_url, init) =>
  new Promise((_, reject) => {
    const signal = init?.signal;
    if (signal?.aborted) reject(signal.reason);
    signal?.addEventListener("abort", () => reject(signal.reason), { once: true });
  });
const json = (status: number, body: unknown = {}): Handler => async () =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const gatewayPage = (status: number): Handler => async () => new Response("<html>Bad Gateway</html>", { status, headers: { "content-type": "text/html" } });
const ok: Handler = json(200, { ok: true });

const MAIN = "proxy-main.example.com";
const SPARE = "proxy-spare.example.com";

function failover({ attemptTimeoutMs, ...options }: { now?: () => number; attemptTimeoutMs?: number } = {}) {
  return createProxyFailover({
    name: "OpenRouter",
    primary: { baseURL: PRIMARY, headers: { "X-Proxy-Token": primaryToken } },
    fallback: { baseURL: FALLBACK, headers: { "X-Spare-Token": fallbackToken } },
    ...(attemptTimeoutMs !== undefined && { attemptTimeoutMs: { stream: attemptTimeoutMs, other: attemptTimeoutMs } }),
    ...options,
  });
}

function logs() {
  const errors: string[] = [];
  const infos: string[] = [];
  return { errors, infos, log: { logError: (line: string) => void errors.push(line), logInfo: (line: string) => void infos.push(line) } };
}

const post = (fetch: typeof globalThis.fetch, path = "/chat/completions", init: RequestInit = {}) =>
  fetch(`${PRIMARY}${path}`, { method: "POST", body: JSON.stringify({ model: "m" }), headers: { "X-Proxy-Token": primaryToken, authorization: "Bearer provider-key" }, ...init });

afterEach(() => {
  vi.useRealTimers();
});

describe("запасной прокси: когда переключаться", () => {
  it("соединения с основным нет — тот же запрос сразу через запасной, с его адресом и заголовком; ключ провайдера тот же", async () => {
    const net = network({ [MAIN]: refused, [SPARE]: ok });
    const { errors, log } = logs();
    const response = await post(failover().fetch(net.fetch, log));
    expect(response.status).toBe(200);
    expect(net.hosts()).toEqual([MAIN, SPARE]);
    const spare = net.sent[1]!;
    expect(spare.url).toBe(`${FALLBACK}/chat/completions`);
    expect(spare.headers.get("x-spare-token")).toBe(fallbackToken);
    expect(spare.headers.get("x-proxy-token")).toBeNull();
    expect(spare.headers.get("authorization")).toBe("Bearer provider-key");
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatch(/OpenRouter.*proxy-main\.example\.com.*ECONNREFUSED.*proxy-spare\.example\.com/);
  });

  it("ответ провайдера с ошибкой (500, 429, 502 JSON) — не повод переключаться: один запрос, ответ как есть", async () => {
    for (const handler of [json(500, { error: "x" }), json(429), json(502, { error: { message: "no provider" } })]) {
      const net = network({ [MAIN]: handler, [SPARE]: ok });
      const { errors, log } = logs();
      const route = failover();
      const first = await post(route.fetch(net.fetch, log));
      await post(route.fetch(net.fetch, log));
      expect(first.status).not.toBe(200);
      expect(net.hosts()).toEqual([MAIN, MAIN]);
      expect(errors).toEqual([]);
    }
  });

  it("502 не JSON от прокси на запрос к модели: не повторяется (мог дойти), но следующий идёт через запасной", async () => {
    const net = network({ [MAIN]: gatewayPage(502), [SPARE]: ok });
    const route = failover();
    const { log } = logs();
    expect((await post(route.fetch(net.fetch, log))).status).toBe(502);
    expect(net.hosts()).toEqual([MAIN]);
    expect((await post(route.fetch(net.fetch, log))).status).toBe(200);
    expect(net.hosts()).toEqual([MAIN, SPARE]);
  });

  it("GET (сверка расхода) после 502–504 от прокси повторяется через запасной: повтор безвреден", async () => {
    const net = network({ [MAIN]: gatewayPage(504), [SPARE]: ok });
    const response = await failover().fetch(net.fetch, logs().log)(`${PRIMARY}/generation?id=1`);
    expect(response.status).toBe(200);
    expect(net.hosts()).toEqual([MAIN, SPARE]);
  });

  it("обрыв посреди запроса к модели: ошибка без повтора (деньги не удваиваются), следующий — через запасной", async () => {
    const net = network({ [MAIN]: reset, [SPARE]: ok });
    const route = failover();
    const { log } = logs();
    await expect(post(route.fetch(net.fetch, log))).rejects.toThrow(/fetch failed/);
    expect(net.hosts()).toEqual([MAIN]);
    await post(route.fetch(net.fetch, log));
    expect(net.hosts()).toEqual([MAIN, SPARE]);
  });

  it("«Стоп» человека — не сбой пути: основной не остывает", async () => {
    const net = network({ [MAIN]: hang, [SPARE]: ok });
    const route = failover();
    const { errors, log } = logs();
    const stop = new AbortController();
    const pending = post(route.fetch(net.fetch, log), undefined, { signal: stop.signal });
    stop.abort(new DOMException("Стоп", "AbortError"));
    await expect(pending).rejects.toThrow();
    const after = network({ [MAIN]: ok, [SPARE]: ok });
    await post(route.fetch(after.fetch, log));
    expect(after.hosts()).toEqual([MAIN]);
    expect(errors).toEqual([]);
  });

  it("свой fetch приложения и запросы мимо адреса провайдера — как есть", async () => {
    const net = network({ [MAIN]: refused, [SPARE]: ok, "elsewhere.example.com": ok });
    const route = failover();
    await route.fetch(net.fetch, logs().log)("https://elsewhere.example.com/x");
    expect(net.hosts()).toEqual(["elsewhere.example.com"]);
  });
});

describe("запасной прокси: сроки и остывание", () => {
  it("у каждой попытки свой срок: GET к зависшему основному после срока идёт к запасному, и тот получает полный срок", async () => {
    vi.useFakeTimers();
    const slowSpare: Handler = (_url, init) =>
      new Promise((resolve, reject) => {
        const timer = setTimeout(() => resolve(new Response("{}", { status: 200 })), 9_000);
        init?.signal?.addEventListener("abort", () => (clearTimeout(timer), reject(init.signal!.reason)));
      });
    const net = network({ [MAIN]: hang, [SPARE]: slowSpare });
    const pending = failover({ attemptTimeoutMs: 10_000 }).fetch(net.fetch, logs().log)(`${PRIMARY}/generation?id=1`);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(net.hosts()).toEqual([MAIN, SPARE]);
    await vi.advanceTimersByTimeAsync(9_000);
    expect((await pending).status).toBe(200);
  });

  it("срок попытки запроса к модели: ошибка без повтора, основной остывает", async () => {
    vi.useFakeTimers();
    const net = network({ [MAIN]: hang, [SPARE]: ok });
    const { errors, log } = logs();
    const route = failover({ attemptTimeoutMs: 10_000 });
    const pending = post(route.fetch(net.fetch, log));
    const failed = expect(pending).rejects.toMatchObject({ message: "fetch failed", cause: { code: "UND_ERR_HEADERS_TIMEOUT", message: expect.stringMatching(/срок попытки 10 с/) } });
    await vi.advanceTimersByTimeAsync(10_000);
    await failed;
    expect(net.hosts()).toEqual([MAIN]);
    expect(errors[0]).toMatch(/срок попытки/);
  });

  it("свой срок попытки действует и при сигнале отмены вызывающего", async () => {
    vi.useFakeTimers();
    const net = network({ [MAIN]: hang, [SPARE]: ok });
    const pending = failover({ attemptTimeoutMs: 10_000 }).fetch(net.fetch, logs().log)(`${PRIMARY}/generation?id=1`, { signal: new AbortController().signal });
    await vi.advanceTimersByTimeAsync(10_000);
    expect((await pending).status).toBe(200);
    expect(net.hosts()).toEqual([MAIN, SPARE]);
  });

  it("после перехода основной остывает 5 минут, затем одна проба; пока проба идёт, другие — через запасной; проба удалась — возврат в logInfo", async () => {
    let clock = 0;
    const route = failover({ now: () => clock });
    const { errors, infos, log } = logs();
    let mainHandler: Handler = refused;
    const net = network({ [MAIN]: (url, init) => mainHandler(url, init), [SPARE]: ok });
    const send = route.fetch(net.fetch, log);
    await post(send);
    expect(net.hosts()).toEqual([MAIN, SPARE]);

    clock = 4 * 60_000;
    await post(send);
    expect(net.hosts().slice(2)).toEqual([SPARE]);

    clock = 5 * 60_000 + 1;
    let answer!: (response: Response) => void;
    mainHandler = () => new Promise((resolve) => (answer = resolve));
    const probe = post(send);
    await post(send);
    expect(net.hosts().slice(3)).toEqual([MAIN, SPARE]);
    answer(new Response("{}", { status: 200 }));
    await probe;
    expect(infos).toHaveLength(1);
    expect(infos[0]).toMatch(/proxy-main\.example\.com снова отвечает/);

    mainHandler = ok;
    await post(send);
    expect(net.hosts().at(-1)).toBe(MAIN);
    expect(errors).toHaveLength(1);
  });

  it("проба основного не удалась — запрос уходит к запасному, остывание заново", async () => {
    let clock = 0;
    const route = failover({ now: () => clock });
    const net = network({ [MAIN]: refused, [SPARE]: ok });
    const send = route.fetch(net.fetch, logs().log);
    await post(send);
    clock = 5 * 60_000 + 1;
    await post(send);
    expect(net.hosts().slice(2)).toEqual([MAIN, SPARE]);
    clock += 60_000;
    await post(send);
    expect(net.hosts().slice(4)).toEqual([SPARE]);
  });

  it("запоздавший успех старого запроса к основному не сбрасывает остывание", async () => {
    let clock = 0;
    const route = failover({ now: () => clock });
    const { infos, log } = logs();
    let answerOld!: (response: Response) => void;
    let calls = 0;
    const net = network({
      [MAIN]: () => (++calls === 1 ? new Promise((resolve) => (answerOld = resolve)) : refused("", undefined)),
      [SPARE]: ok,
    });
    const send = route.fetch(net.fetch, log);
    const old = post(send);
    await post(send);
    answerOld(new Response("{}", { status: 200 }));
    await old;
    await post(send);
    expect(net.hosts()).toEqual([MAIN, MAIN, SPARE, SPARE]);
    expect(infos).toEqual([]);
  });
});

describe("запасной прокси у провайдеров", () => {
  const builtIn = [
    { name: "OpenRouter", create: createOpenRouterProvider, standard: "https://openrouter.ai/api/v1" },
    { name: "DeepSeek", create: createDeepSeekProvider, standard: "https://api.deepseek.com" },
    { name: "Fireworks", create: createFireworksProvider, standard: "https://api.fireworks.ai/inference/v1" },
    { name: "Together AI", create: createTogetherProvider, standard: "https://api.together.xyz/v1" },
  ] as const;

  async function generate(provider: ProviderDescription, fetch: typeof globalThis.fetch, log = logs().log) {
    const model = provider.createLanguageModel("some/model", "provider-key", { fetch, ...log });
    await (model as unknown as { doGenerate(options: unknown): Promise<unknown> })
      .doGenerate({ prompt: [{ role: "user", content: [{ type: "text", text: "привет" }] }] })
      .catch(() => undefined);
  }

  for (const { name, create, standard } of builtIn) {
    it(`${name}: основной не отвечает — запрос модели уходит через запасной`, async () => {
      const provider = create({ baseURL: PRIMARY, headers: { "X-Proxy-Token": primaryToken }, fallback: { baseURL: FALLBACK, headers: { "X-Spare-Token": fallbackToken } } });
      const net = network({ [MAIN]: refused, [SPARE]: json(500) });
      const { errors, log } = logs();
      await generate(provider, net.fetch, log);
      expect(net.sent.map((request) => request.url)).toEqual([`${PRIMARY}/chat/completions`, `${FALLBACK}/chat/completions`]);
      expect(net.sent[1]!.headers.get("x-spare-token")).toBe(fallbackToken);
      expect(errors[0]).toContain(name);
    });

    it(`${name}: без основного прокси запасной обычный прокси ведёт на стандартный адрес`, () => {
      const provider = create({ fallback: { proxy: "socks5://user:long-proxy-password@127.0.0.1:1080" } });
      expect(provider.connection?.fallback?.proxy).toBe("socks5://user:long-proxy-password@127.0.0.1:1080");
      expect(provider.connection?.baseURL).toBeUndefined();
      expect(standard).toMatch(/^https:/);
    });
  }

  it("без запасного запрос прежний: свой fetch приложения получает его как есть", async () => {
    const net = network({ [MAIN]: json(500) });
    await generate(createOpenRouterProvider({ baseURL: PRIMARY, headers: { "X-Proxy-Token": primaryToken } }), net.fetch);
    expect(net.hosts()).toEqual([MAIN]);
  });

  it("OpenRouter: сверка расхода генерации тоже переходит на запасной", async () => {
    const provider = createOpenRouterProvider({ baseURL: PRIMARY, headers: { "X-Proxy-Token": primaryToken }, fallback: { baseURL: FALLBACK, headers: { "X-Spare-Token": fallbackToken } } });
    const net = network({ [MAIN]: refused, [SPARE]: json(404) });
    expect(await provider.generationUsage!.lookup({ generationId: "g1", apiKey: "provider-key", fetch: net.fetch })).toBeNull();
    expect(net.sent.map((request) => request.url)).toEqual([`${PRIMARY}/generation?id=g1`, `${FALLBACK}/generation?id=g1`]);
  });

  it("connectProviders: запасной путь доходит до провайдера, срок молчания и скрытость остаются", async () => {
    const base = extendCatalog(standardCatalog, { addProviders: [createOpenRouterProvider({ modelSilenceTimeout: { firstChunkMs: 5_000 } })] });
    const catalog = extendCatalog(base, {
      connectProviders: { openrouter: { baseURL: PRIMARY, headers: { "X-Proxy-Token": primaryToken }, fallback: { baseURL: FALLBACK, headers: { "X-Spare-Token": fallbackToken } } } },
    });
    const provider = catalog.providers.find((candidate) => candidate.id === "openrouter")!;
    expect(provider.modelSilenceTimeout).toEqual({ firstChunkMs: 5_000 });
    const net = network({ [MAIN]: refused, [SPARE]: json(500) });
    await generate(provider, net.fetch);
    expect(net.hosts()).toEqual([MAIN, SPARE]);
  });

  it("срок молчания модели — не сбой пути: повтор ядра снова идёт к основному, журнал пуст", async () => {
    let calls = 0;
    const slowThenOk: Handler = (url, init) => (++calls === 1 ? hang(url, init) : sseAnswer("ответ основного")(url, init));
    const net = network({ [MAIN]: slowThenOk, [SPARE]: sseAnswer("ответ запасного") });
    const { errors, log } = logs();
    const text = await streamWithSilence(createOpenRouterProvider({ baseURL: PRIMARY, headers: { "X-Proxy-Token": primaryToken }, fallback: { baseURL: FALLBACK } }), net.fetch, log, 300);
    expect(text).toBe("ответ основного");
    expect(net.hosts()).toEqual([MAIN, MAIN]);
    expect(errors).toEqual([]);
  });

  it("свой срок попытки короче молчания модели: ядро тихо повторяет запрос, повтор уходит через запасной", async () => {
    const net = network({ [MAIN]: hang, [SPARE]: sseAnswer("ответ через запасной") });
    const { errors, log } = logs();
    const provider = createOpenRouterProvider({ baseURL: PRIMARY, headers: { "X-Proxy-Token": primaryToken }, fallback: { baseURL: FALLBACK, attemptTimeoutMs: 1_000 } });
    expect(await streamWithSilence(provider, net.fetch, log, 60_000)).toBe("ответ через запасной");
    expect(net.hosts()).toEqual([MAIN, SPARE]);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatch(/срок попытки/);
  });

  it("ответ уже идёт: поток дольше срока попытки не обрывается", async () => {
    vi.useFakeTimers();
    const encoder = new TextEncoder();
    const slowStream: Handler = async () =>
      new Response(
        new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(encoder.encode("начало "));
            setTimeout(() => controller.enqueue(encoder.encode("середина ")), 8_000);
            setTimeout(() => (controller.enqueue(encoder.encode("конец")), controller.close()), 25_000);
          },
        }),
        { status: 200, headers: { "content-type": "text/event-stream" } },
      );
    const net = network({ [MAIN]: slowStream, [SPARE]: ok });
    const { errors, log } = logs();
    const response = await post(failover({ attemptTimeoutMs: 10_000 }).fetch(net.fetch, log));
    const body = response.text();
    await vi.advanceTimersByTimeAsync(25_000);
    expect(await body).toBe("начало середина конец");
    expect(net.hosts()).toEqual([MAIN]);
    expect(errors).toEqual([]);
  });

  it("настройки по умолчанию: основной завис на потоке — в том же ходе ответ через запасной, до срока молчания модели", async () => {
    vi.useFakeTimers();
    const net = network({ [MAIN]: hang, [SPARE]: sseAnswer("ответ через запасной") });
    const { errors, log } = logs();
    const silences: string[] = [];
    const provider = createOpenRouterProvider({ baseURL: PRIMARY, headers: { "X-Proxy-Token": primaryToken }, fallback: { baseURL: FALLBACK } });
    const model = wrapLanguageModel({
      model: provider.createLanguageModel("some/model", "provider-key", { fetch: net.fetch, ...log }) as Parameters<typeof wrapLanguageModel>[0]["model"],
      middleware: createTransientRetryMiddleware({ logError: (line) => void silences.push(line), random: () => 0 }),
    });
    let text: string | undefined;
    void streamText({ model, prompt: "привет" }).text.then((value) => (text = value));
    await vi.advanceTimersByTimeAsync(29_000);
    expect(net.hosts()).toEqual([MAIN]);
    await vi.advanceTimersByTimeAsync(3_000);
    expect(text).toBe("ответ через запасной");
    expect(net.hosts()).toEqual([MAIN, SPARE]);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatch(/срок попытки 30 с/);
    expect(silences.join("\n")).not.toMatch(/молчание модели/);
  });

  it("настройки по умолчанию: вызов без потока (сжатие, память) ждёт заголовков долго — 5 минут не обрываются", async () => {
    vi.useFakeTimers();
    const lateAnswer: Handler = () => new Promise((resolve) => setTimeout(() => resolve(new Response(JSON.stringify({ ok: true }), { status: 200 })), 5 * 60_000));
    const net = network({ [MAIN]: lateAnswer, [SPARE]: ok });
    const { errors, log } = logs();
    const route = createProxyFailover({ name: "OpenRouter", primary: { baseURL: PRIMARY }, fallback: { baseURL: FALLBACK } });
    const pending = post(route.fetch(net.fetch, log), "/chat/completions", { body: JSON.stringify({ model: "m", stream: false }) });
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect((await pending).status).toBe(200);
    expect(net.hosts()).toEqual([MAIN]);
    expect(errors).toEqual([]);
  });

  it("срок попытки: число — оба срока, объект — свои; неверное — ошибка настройки", () => {
    expect(() => createOpenRouterProvider({ baseURL: PRIMARY, fallback: { baseURL: FALLBACK, attemptTimeoutMs: { stream: 20_000, other: 0 } } })).not.toThrow();
    expect(() => createOpenRouterProvider({ baseURL: PRIMARY, fallback: { baseURL: FALLBACK, attemptTimeoutMs: { stream: 5 } } })).toThrow(/attemptTimeoutMs\.stream/);
    expect(() => createOpenRouterProvider({ baseURL: PRIMARY, fallback: { baseURL: FALLBACK, attemptTimeoutMs: "30" as never } })).toThrow(/число мс или объект/);
  });
});

/** Потоковый ответ OpenRouter одной фразой. */
function sseAnswer(text: string): Handler {
  const sse = [
    `data: ${JSON.stringify({ id: "1", model: "m", choices: [{ index: 0, delta: { role: "assistant", content: text } }] })}`,
    `data: ${JSON.stringify({ id: "1", model: "m", choices: [{ index: 0, delta: {}, finish_reason: "stop" }] })}`,
    "data: [DONE]",
  ].map((line) => `${line}\n\n`).join("");
  return async () => new Response(sse, { status: 200, headers: { "content-type": "text/event-stream" } });
}

/** Поток модели под сроком молчания ядра, как в чате. */
async function streamWithSilence(provider: ProviderDescription, fetch: typeof globalThis.fetch, log: ReturnType<typeof logs>["log"], firstChunkMs: number): Promise<string> {
  const model = wrapLanguageModel({
    model: provider.createLanguageModel("some/model", "provider-key", { fetch, ...log }) as Parameters<typeof wrapLanguageModel>[0]["model"],
    middleware: createTransientRetryMiddleware({ silence: { firstChunkMs, betweenChunksMs: 60_000 } }),
  });
  return streamText({ model, prompt: "привет" }).text;
}

describe("запасной прокси: настройка и секреты", () => {
  it("ошибки настройки видны при сборке провайдера, без логина и пароля в тексте", () => {
    const cases: Array<[unknown, RegExp]> = [
      [{}, /нужен baseURL обратного прокси или proxy/],
      [{ baseURL: "ftp://x" }, /fallback\.baseURL должен быть адресом http/],
      [{ proxy: "ftp://user:long-secret-pass@host:21" }, /http\(s\):\/\/ \(CONNECT\) или socks5/],
      [{ proxy: "socks5://user:short@host:1080" }, /пароль прокси .* короче 8/],
      [{ baseURL: FALLBACK, headers: { Authorization: "Bearer long-token-123" } }, /Authorization/],
      [{ baseURL: PRIMARY }, /ведёт туда же, что основной/],
      [{ baseURL: FALLBACK, attemptTimeoutMs: 10 }, /attemptTimeoutMs/],
    ];
    for (const [fallback, message] of cases) {
      let thrown: Error | undefined;
      try {
        createOpenRouterProvider({ baseURL: PRIMARY, fallback: fallback as never });
      } catch (error) {
        thrown = error as Error;
      }
      expect(thrown?.message, JSON.stringify(fallback)).toMatch(message);
      expect(thrown?.message).not.toMatch(/long-secret-pass|short@/);
    }
  });

  it("заголовки запасного, логин и пароль прокси — в секретах сервера и вычищаются из текста ошибок", () => {
    const catalog = extendCatalog(standardCatalog, {
      connectProviders: {
        openrouter: { baseURL: PRIMARY, headers: { "X-Proxy-Token": primaryToken }, fallback: { baseURL: FALLBACK, headers: { "X-Spare-Token": fallbackToken } } },
        deepseek: { fallback: { proxy: "http://proxy-login-42:p%40ss-word-123@proxy.example.com:3128" } },
      },
    });
    const secrets = environmentSecrets({}, catalog);
    expect(secrets).toEqual(expect.arrayContaining([primaryToken, fallbackToken, "proxy-login-42", "p@ss-word-123"]));
    const text = scrubSecrets(`сбой ${fallbackToken}; логин proxy-login-42, пароль p@ss-word-123; адрес http://proxy-login-42:p%40ss-word-123@proxy.example.com:3128`, secrets);
    expect(text).not.toMatch(/spare-proxy-token|proxy-login-42|ss-word-123/);
  });

  it("строки журнала — только хосты, без логина и пароля прокси", async () => {
    const route = createProxyFailover({
      name: "DeepSeek",
      primary: { baseURL: PRIMARY },
      fallback: { baseURL: "https://api.deepseek.com", proxy: "socks5://proxy-login-42:long-proxy-password@proxy.example.com:1080" },
      proxyTransport: () => ok as unknown as typeof globalThis.fetch,
    });
    const { errors, log } = logs();
    await post(route.fetch(network({ [MAIN]: refused }).fetch, log));
    expect(errors[0]).toMatch(/через запасной api\.deepseek\.com через прокси proxy\.example\.com:1080/);
    expect(errors[0]).not.toMatch(/proxy-login-42|long-proxy-password/);
  });
});
