import { afterEach, describe, expect, it, vi } from "vitest";
import { createFlowJudge } from "../../src/runtime/judge";
import type { JudgeSettings } from "../../src/runtime/flow-types";

// Судья сам переходит на запасной прокси, когда основной не отвечает (`openrouter.fallback`).

const PRIMARY = "https://proxy-main.example.com/openrouter/api/v1";
const FALLBACK = "https://proxy-spare.example.com/or/api/v1";
const spareToken = "spare-proxy-token-9876543210";

type Behaviour = "refused" | "hang" | "answer";

function network(main: () => Behaviour) {
  const sent: Array<{ url: string; headers: Headers }> = [];
  const fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    sent.push({ url, headers: new Headers(init?.headers) });
    const behaviour = new URL(url).host === "proxy-main.example.com" ? main() : "answer";
    if (behaviour === "refused") throw new TypeError("fetch failed", { cause: Object.assign(new Error("connect ECONNREFUSED"), { code: "ECONNREFUSED" }) });
    if (behaviour === "hang") {
      return new Promise<Response>((_, reject) => init?.signal?.addEventListener("abort", () => reject(init.signal!.reason), { once: true }));
    }
    return new Response(JSON.stringify({ answers: { x1: { type: "noul", noul: 0.9 } }, usage: { cost: 0.00002, input_tokens: 400, output_tokens: 8 } }), { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof globalThis.fetch;
  return { fetch, sent };
}

function judgeWith(fetch: typeof globalThis.fetch, errors: string[], extra: Partial<JudgeSettings> = {}) {
  return createFlowJudge(
    {
      fallback: { providerId: "openrouter", modelId: "google/gemini-3-flash" },
      openrouter: { apiKey: "sk-or-key-for-tests", baseUrl: PRIMARY, headers: { "X-Proxy-Token": "primary-proxy-token-0123" }, fallback: { baseURL: FALLBACK, headers: { "X-Spare-Token": spareToken } } },
      ...extra,
    },
    () => ({
      askModel: async () => ({ text: '{"met":[]}', usage: {} }) as never,
      recordUsage: async () => {},
      assertWithinLimit: async () => {},
    }),
    { fetch, env: {}, logError: (line) => void errors.push(line) },
  );
}

const claim = { ownerId: "o", chatId: "c", exitId: "x1", condition: "Понятна тема", messages: [{ role: "human" as const, text: "Курс по Excel" }] };

afterEach(() => {
  vi.useRealTimers();
});

describe("судья: запасной прокси", () => {
  it("основной не отвечает — вопрос уходит через запасной, рядом с его /api/v1", async () => {
    const net = network(() => "refused");
    const errors: string[] = [];
    const verdict = await judgeWith(net.fetch, errors).checkClaim(claim);
    expect(verdict).toMatchObject({ confirmed: true, source: "decision" });
    expect(net.sent.map((request) => request.url)).toEqual([
      "https://proxy-main.example.com/openrouter/api/alpha/decisions",
      "https://proxy-spare.example.com/or/api/alpha/decisions",
    ]);
    expect(net.sent[1]!.headers.get("x-spare-token")).toBe(spareToken);
    expect(net.sent[1]!.headers.get("x-proxy-token")).toBeNull();
    expect(errors.some((line) => /\[запасной прокси\] Судья OpenRouter: основной proxy-main\.example\.com/.test(line))).toBe(true);
  });

  it("основной завис, настройки по умолчанию: первый вопрос — запасной моделью, следующие — через запасной прокси", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const net = network(() => "hang");
    const errors: string[] = [];
    const judge = judgeWith(net.fetch, errors);
    const first = judge.checkClaim(claim);
    await vi.advanceTimersByTimeAsync(4_000);
    expect((await first)?.source).not.toBe("decision");
    expect(net.sent).toHaveLength(1);
    expect(errors.some((line) => /\[запасной прокси\] Судья OpenRouter: основной proxy-main\.example\.com/.test(line))).toBe(true);
    const second = await judge.checkClaim(claim);
    expect(second).toMatchObject({ confirmed: true, source: "decision" });
    expect(new URL(net.sent[1]!.url).host).toBe("proxy-spare.example.com");
  });

  it("свой срок попытки приложения главнее: без срока (0) медленный ответ дольше срока судьи путь не переключает", async () => {
    let calls = 0;
    const net = network(() => (++calls === 1 ? "hang" : "answer"));
    const errors: string[] = [];
    const judge = judgeWith(net.fetch, errors, {
      timeoutMs: 1_000,
      openrouter: { apiKey: "sk-or-key-for-tests", baseUrl: PRIMARY, fallback: { baseURL: FALLBACK, attemptTimeoutMs: 0 } },
    });
    expect((await judge.checkClaim(claim))?.source).not.toBe("decision");
    expect(await judge.checkClaim(claim)).toMatchObject({ confirmed: true, source: "decision" });
    expect(net.sent.map((request) => new URL(request.url).host)).toEqual(["proxy-main.example.com", "proxy-main.example.com"]);
    expect(errors.filter((line) => line.includes("[запасной прокси]"))).toEqual([]);
  });

  it("ошибка настройки запасного — сразу, при создании судьи", () => {
    expect(() => judgeWith(network(() => "answer").fetch, [], { openrouter: { apiKey: "k", fallback: {} } })).toThrow(/нужен baseURL обратного прокси или proxy/);
  });
});
