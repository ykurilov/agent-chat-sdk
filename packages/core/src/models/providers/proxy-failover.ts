import { resolveModelSilence, resolveTimeoutMs } from "../../provider-errors/model-silence";
import type { ModelSilenceLimits } from "../../provider-errors/model-silence";
import { MIN_SECRET_LENGTH } from "../../text/scrub-secrets";
import type { ProviderDescription, ProviderFallbackConnection } from "../model-catalog";
import { checkedHeaders, isHttpUrl } from "./provider-connection";

/**
 * Запасной путь провайдера: основной прокси не отвечает — запрос идёт через запасной (обратный прокси со своим адресом
 * или обычный прокси HTTP CONNECT / SOCKS5), а провайдер помнит это 5 минут и не ходит в мёртвый основной.
 *
 * Переключают только сбои самого пути: соединение не установлено или оборвано, вышел свой срок попытки до заголовков
 * ответа, прокси ответил 502/503/504 не JSON. Срок вызывающего (молчание модели, срок судьи) путь не переключает. Ответ провайдера (4xx, 429, 500, ошибка API в JSON) — как есть: у
 * запасного он был бы тем же.
 *
 * Тот же запрос через запасной повторяется, только когда он не мог дойти до провайдера (соединения не было) или его
 * повтор безвреден (GET, HEAD). Запрос к модели, оборванный посреди отправки, не повторяется: деньги и действия не
 * удваиваются; повторит его уже ядро — по своим правилам, и запрос пойдёт через запасной.
 */

type Fetch = typeof globalThis.fetch;

export interface ProxyFailoverLog {
  logError?: (message: string) => void;
  logInfo?: (message: string) => void;
}

export interface ProxyFailover {
  /** `fetch` провайдера с переходом на запасной; `base` — свой `fetch` приложения или глобальный. */
  fetch(base: Fetch | undefined, log?: ProxyFailoverLog): Fetch;
}

export interface ProxyFailoverOptions {
  /** Имя провайдера для журнала. */
  name: string;
  primary: { baseURL: string; headers?: Record<string, string> };
  fallback: { baseURL: string; headers?: Record<string, string>; proxy?: string };
  /** Срок каждой попытки до заголовков ответа, мс: потоковый запрос и прочие; `Infinity` — без своего срока. */
  attemptTimeoutMs?: Partial<AttemptTimeouts>;
  /** Сколько не трогать основной после сбоя, мс. */
  cooldownMs?: number;
  now?: () => number;
  /** Транспорт через обычный прокси; по умолчанию — `fetch` пакета undici с агентом прокси. */
  proxyTransport?: (proxy: string) => Fetch;
}

export const PROXY_COOLDOWN_MS = 5 * 60_000;
/** Сроки попытки до заголовков ответа, мс. */
export interface AttemptTimeouts {
  /** Потоковый запрос к модели (`"stream": true`). */
  stream: number;
  /** Остальные: вызов без потока (сжатие, память, судья), сверка расхода. */
  other: number;
}

/**
 * Поток модели отдаёт заголовки сразу, до первого слова: 30 с — заметно меньше срока молчания до первого куска
 * (90 с по умолчанию), поэтому зависший основной сменяется запасным в том же ходе, до ошибки «модель не ответила».
 * Вызов без потока (сжатие, память) присылает заголовки только с готовым ответом: срок длинный, чтобы не оборвать
 * долгий, но живой ответ.
 */
export const DEFAULT_ATTEMPT_TIMEOUTS: AttemptTimeouts = { stream: 30_000, other: 600_000 };

/** Ответы самого прокси, когда он не достучался до провайдера или перегружен. */
const GATEWAY_STATUSES = new Set([502, 503, 504]);

/** Коды сбоев, при которых соединения не было: запрос до провайдера точно не дошёл. */
const NOT_CONNECTED_CODES = new Set([
  "ECONNREFUSED",
  "ENOTFOUND",
  "EAI_AGAIN",
  "EHOSTUNREACH",
  "ENETUNREACH",
  "EHOSTDOWN",
  "ENETDOWN",
  "UND_ERR_CONNECT_TIMEOUT",
  "ERR_TLS_CERT_ALTNAME_INVALID",
  "CERT_HAS_EXPIRED",
  "DEPTH_ZERO_SELF_SIGNED_CERT",
  "UNABLE_TO_VERIFY_LEAF_SIGNATURE",
  "SELF_SIGNED_CERT_IN_CHAIN",
]);

/** Сбои пути, после которых запрос мог дойти до провайдера: связь оборвалась уже во время запроса. */
const BROKEN_CODES = new Set(["ECONNRESET", "EPIPE", "ETIMEDOUT", "UND_ERR_SOCKET", "UND_ERR_HEADERS_TIMEOUT", "UND_ERR_CLOSED", "ECONNABORTED"]);

type Failure = { kind: "not_connected" | "broken"; reason: string };

/** Сбой пути по ошибке `fetch`; `null` — не сбой пути (ошибка программы). */
function pathFailure(error: unknown): Failure | null {
  if (!(error instanceof TypeError)) return null;
  for (const cause of causesOf(error)) {
    const code = (cause as { code?: unknown }).code;
    if (typeof code !== "string") continue;
    // Обрыв до защищённого соединения: запрос ещё не ушёл.
    if (code === "ECONNRESET" && /before secure TLS connection/i.test(cause.message)) return { kind: "not_connected", reason: code };
    if (NOT_CONNECTED_CODES.has(code) || code.startsWith("ERR_SSL") || code.startsWith("ERR_TLS")) return { kind: "not_connected", reason: code };
    if (BROKEN_CODES.has(code)) return { kind: "broken", reason: code };
  }
  return null;
}

function causesOf(error: Error): Error[] {
  const found: Error[] = [];
  let current: unknown = error.cause;
  for (let depth = 0; current instanceof Error && depth < 4; depth++) {
    found.push(current);
    if (current instanceof AggregateError) found.push(...current.errors.filter((item): item is Error => item instanceof Error));
    current = current.cause;
  }
  return found;
}

/** Хост без логина и пароля — для журнала. */
function hostOf(address: string): string {
  try {
    return new URL(address).host;
  } catch {
    return "?";
  }
}

const minutes = (ms: number) => `${Math.round(ms / 60_000)} мин`;

/** 502/503/504 не JSON — ответ самого прокси (nginx, Traefik): провайдеры отвечают JSON, даже «нет хозяина модели». */
function isProxyGatewayResponse(response: Response): boolean {
  if (!GATEWAY_STATUSES.has(response.status)) return false;
  return !/\bjson\b/i.test(response.headers.get("content-type") ?? "");
}

/** Адрес под базой с границей пути: `…/v1` не захватывает `…/v12`. */
function pathUnder(url: string, base: string): string | null {
  if (!url.startsWith(base)) return null;
  const rest = url.slice(base.length);
  return rest === "" || rest.startsWith("/") || rest.startsWith("?") || rest.startsWith("#") ? rest : null;
}

const REPLAY_SAFE_METHODS = new Set(["GET", "HEAD"]);

/** Причина своего срока попытки — с кодом срока заголовков undici. */
const attemptTimeoutCause = (timeoutMs: number) =>
  Object.assign(new Error(`срок попытки ${Math.round(timeoutMs / 1000)} с вышел до заголовков ответа`), { code: "UND_ERR_HEADERS_TIMEOUT" });

/**
 * Свой срок попытки снаружи — сетевой сбой (`fetch failed`), как у undici: ядро тихо повторяет запрос (и тот идёт через
 * запасной), а молчанием модели это не считает — запасной провайдер и ошибка «модель не ответила» не тратятся.
 */
const attemptTimeoutFailure = (cause: Error) => new TypeError("fetch failed", { cause });

/** Потоковый ли запрос к модели: `"stream": true` в теле JSON. */
function isStreamRequest(init: RequestInit | undefined): boolean {
  const body = init?.body;
  if (typeof body !== "string" || !body.startsWith("{")) return false;
  try {
    return (JSON.parse(body) as { stream?: unknown }).stream === true;
  } catch {
    return false;
  }
}

export function createProxyFailover(options: ProxyFailoverOptions): ProxyFailover {
  const name = options.name;
  const primary = { ...options.primary, baseURL: options.primary.baseURL.replace(/\/+$/, "") };
  const fallback = { ...options.fallback, baseURL: options.fallback.baseURL.replace(/\/+$/, "") };
  const attemptTimeouts: AttemptTimeouts = { ...DEFAULT_ATTEMPT_TIMEOUTS, ...options.attemptTimeoutMs };
  const cooldownMs = options.cooldownMs ?? PROXY_COOLDOWN_MS;
  const now = options.now ?? Date.now;
  const viaProxy = fallback.proxy ? (options.proxyTransport ?? undiciProxyTransport)(fallback.proxy) : undefined;
  const primaryHost = hostOf(primary.baseURL);
  const fallbackHost = fallback.proxy ? `${hostOf(fallback.baseURL)} через прокси ${hostOf(fallback.proxy)}` : hostOf(fallback.baseURL);

  /** Основной считается мёртвым: запросы идут через запасной, после остывания — одна проба основного. */
  let down = false;
  let downUntil = 0;
  /** Номер последней отметки сбоя: успех основного считается, только если запрос начат после неё. */
  let failureEpoch = 0;
  let probeInFlight = false;

  function primaryFailed(reason: string, log: ProxyFailoverLog | undefined) {
    failureEpoch++;
    downUntil = now() + cooldownMs;
    if (down) return;
    down = true;
    (log?.logError ?? console.error)(`[запасной прокси] ${name}: основной ${primaryHost} не отвечает (${reason}) — ${minutes(cooldownMs)} через запасной ${fallbackHost}`);
  }

  function primaryAnswered(startedEpoch: number, log: ProxyFailoverLog | undefined) {
    if (startedEpoch !== failureEpoch || !down) return;
    down = false;
    (log?.logInfo ?? console.info)(`[запасной прокси] ${name}: основной ${primaryHost} снова отвечает — запросы идут через него`);
  }

  /** Порядок путей для нового запроса и признак пробы основного. */
  function plan(): { order: Array<"primary" | "fallback">; probe: boolean } {
    if (!down) return { order: ["primary", "fallback"], probe: false };
    if (downUntil > now() || probeInFlight) return { order: ["fallback", "primary"], probe: false };
    probeInFlight = true;
    return { order: ["primary", "fallback"], probe: true };
  }

  /** Запрос попытки через запасной: его адрес, заголовки основного прокси заменены заголовками запасного. */
  function fallbackInit(init: RequestInit | undefined): RequestInit {
    const headers = new Headers(init?.headers);
    for (const header of Object.keys(primary.headers ?? {})) headers.delete(header);
    for (const [header, value] of Object.entries(fallback.headers ?? {})) headers.set(header, value);
    return { ...init, headers };
  }

  return {
    fetch(base, log) {
      // Глобальный fetch берётся в момент запроса: тесты и инструменты подменяют его после сборки.
      const send: Fetch = base ?? ((input, init) => globalThis.fetch(input, init));
      return async (input, init) => {
        const url = input instanceof Request ? input.url : String(input);
        const path = pathUnder(url, primary.baseURL);
        // Тело-поток повторно не отправить; запросы мимо адреса провайдера — как есть.
        if (path === null || input instanceof Request || init?.body instanceof ReadableStream) return send(input, init);

        const replaySafe = REPLAY_SAFE_METHODS.has((init?.method ?? "GET").toUpperCase());
        const attemptTimeoutMs = isStreamRequest(init) ? attemptTimeouts.stream : attemptTimeouts.other;
        const caller = init?.signal ?? undefined;
        const { order, probe } = plan();
        let lastError: unknown;
        try {
          for (const [index, route] of order.entries()) {
            const isLast = index === order.length - 1;
            const isPrimary = route === "primary";
            const startedEpoch = failureEpoch;
            const own = new AbortController();
            const timer = Number.isFinite(attemptTimeoutMs) ? setTimeout(() => own.abort(attemptTimeoutCause(attemptTimeoutMs)), attemptTimeoutMs) : undefined;
            const signal = caller ? AbortSignal.any([caller, own.signal]) : own.signal;
            try {
              const response = isPrimary
                ? await send(url, { ...init, signal })
                : await (viaProxy ?? send)(fallback.baseURL + path, { ...fallbackInit(init), signal });
              if (!isProxyGatewayResponse(response)) {
                if (isPrimary) primaryAnswered(startedEpoch, log);
                return response;
              }
              if (isPrimary) primaryFailed(`ответ ${response.status}`, log);
              // Прокси мог успеть передать запрос провайдеру: неповторяемое не повторяем.
              if (isLast || !replaySafe || caller?.aborted) return response;
              await response.body?.cancel().catch(() => undefined);
            } catch (error) {
              // Отмена вызывающим («Стоп», срок молчания модели, срок судьи) — не сбой пути: сбой пути — только свой срок попытки.
              if (caller?.aborted) throw error;
              const failure: Failure | null = own.signal.aborted ? { kind: "broken", reason: (own.signal.reason as Error).message } : pathFailure(error);
              if (!failure) throw error;
              if (isPrimary) primaryFailed(failure.reason, log);
              const thrown = own.signal.aborted ? attemptTimeoutFailure(own.signal.reason as Error) : error;
              if (isLast || (failure.kind === "broken" && !replaySafe)) throw thrown;
              lastError = thrown;
            } finally {
              clearTimeout(timer);
            }
          }
          throw lastError;
        } finally {
          if (probe) probeInFlight = false;
        }
      };
    },
  };
}

/** Имя пакета в переменной: сборщик браузерного кода не тянет undici в бандл, Node находит его как обычно. */
const UNDICI = "undici";

/** `fetch` через обычный прокси: HTTP CONNECT (`http(s)://`) или SOCKS5 (`socks5://`), логин и пароль — из адреса. */
function undiciProxyTransport(proxy: string): Fetch {
  let loaded: Promise<{ fetch: Fetch; dispatcher: unknown }> | undefined;
  return async (input, init) => {
    loaded ??= (import(/* @vite-ignore */ UNDICI) as Promise<typeof import("undici")>).then((undici) => ({
      fetch: undici.fetch as unknown as Fetch,
      dispatcher: isSocks(proxy) ? new undici.Socks5ProxyAgent(proxy) : new undici.ProxyAgent(proxy),
    }));
    const { fetch, dispatcher } = await loaded;
    return fetch(input, { ...init, dispatcher } as RequestInit);
  };
}

const isSocks = (proxy: string) => /^socks5?:/i.test(proxy);

/**
 * Проверенный запасной путь провайдера: ошибка настройки видна при сборке каталога. Логин, пароль и значения
 * заголовков в текст ошибки не попадают.
 */
export function checkedFallback(providerName: string, fallback: unknown): ProviderFallbackConnection {
  if (typeof fallback !== "object" || fallback === null || Array.isArray(fallback)) {
    throw new Error(`${providerName}: fallback — объект { baseURL?, headers?, proxy? }`);
  }
  const { baseURL, headers, proxy, attemptTimeoutMs } = fallback as ProviderFallbackConnection;
  if (baseURL === undefined && proxy === undefined) {
    throw new Error(`${providerName}: у запасного пути (fallback) нужен baseURL обратного прокси или proxy — адрес обычного прокси`);
  }
  if (baseURL !== undefined && !isHttpUrl(baseURL)) {
    throw new Error(`${providerName}: fallback.baseURL должен быть адресом http(s)://…, например «https://proxy2.example.com/openrouter/api/v1»`);
  }
  if (proxy !== undefined) checkProxy(providerName, proxy);
  if (attemptTimeoutMs !== undefined) attemptTimeoutsOf(providerName, attemptTimeoutMs);
  const checked = checkedHeaders(`${providerName}: fallback`, headers);
  return {
    ...(baseURL !== undefined && { baseURL: baseURL.replace(/\/+$/, "") }),
    ...(checked && { headers: checked }),
    ...(proxy !== undefined && { proxy }),
    ...(attemptTimeoutMs !== undefined && { attemptTimeoutMs }),
  };
}

function checkProxy(providerName: string, proxy: unknown): void {
  const example = "«http://логин:пароль@proxy.example.com:3128» или «socks5://логин:пароль@proxy.example.com:1080»";
  let url: URL;
  try {
    url = new URL(String(proxy));
  } catch {
    throw new Error(`${providerName}: fallback.proxy — адрес прокси, например ${example}`);
  }
  if (typeof proxy !== "string" || !["http:", "https:", "socks5:", "socks:"].includes(url.protocol) || !url.hostname) {
    throw new Error(`${providerName}: fallback.proxy — адрес прокси http(s):// (CONNECT) или socks5://, например ${example}`);
  }
  if (url.password && decodeURIComponent(url.password).length < MIN_SECRET_LENGTH) {
    throw new Error(`${providerName}: пароль прокси в fallback.proxy короче ${MIN_SECRET_LENGTH} знаков — такой не спрятать в журналах; нужен длиннее`);
  }
  if (typeof process === "undefined" || !process.versions?.node) {
    throw new Error(`${providerName}: обычный прокси (fallback.proxy) работает только на сервере Node; в браузере задайте обратный прокси — fallback.baseURL`);
  }
}

/** Сроки попытки из настройки: число — оба срока, объект — свои; 0 и `Infinity` — без срока. */
function attemptTimeoutsOf(providerName: string, setting: unknown): AttemptTimeouts {
  if (setting === undefined) return DEFAULT_ATTEMPT_TIMEOUTS;
  const name = `${providerName}: fallback.attemptTimeoutMs`;
  if (typeof setting === "number") {
    const both = resolveTimeoutMs(setting, DEFAULT_ATTEMPT_TIMEOUTS.stream, name);
    return { stream: both, other: both };
  }
  if (typeof setting !== "object" || setting === null || Array.isArray(setting)) {
    throw new TypeError(`${name}: ждём число мс или объект { stream?, other? }`);
  }
  const { stream, other } = setting as { stream?: number; other?: number };
  return {
    stream: resolveTimeoutMs(stream, DEFAULT_ATTEMPT_TIMEOUTS.stream, `${name}.stream`),
    other: resolveTimeoutMs(other, DEFAULT_ATTEMPT_TIMEOUTS.other, `${name}.other`),
  };
}

export interface ProviderFailover {
  /** `fetch` провайдера с переходом на запасной; запасного нет — `base` как есть, запрос прежний. */
  via(base: Fetch | undefined, log?: ProxyFailoverLog): Fetch | undefined;
  /** Проверенный запасной путь — в описание провайдера (`connection.fallback`), по нему вычищаются секреты. */
  fallback?: ProviderFallbackConnection;
}

/**
 * Переход на запасной для провайдера по его подключению (`ProviderConnection.fallback`). Создаётся один раз на описание
 * провайдера: память о мёртвом основном общая для всех его запросов.
 */
export function providerFailover(
  providerName: string,
  connection: { baseURL?: string; headers?: Record<string, string>; fallback?: unknown },
  standardBaseURL: string,
): ProviderFailover {
  if (connection.fallback === undefined) return { via: (base) => base };
  const fallback = checkedFallback(providerName, connection.fallback);
  const primaryBase = (connection.baseURL ?? standardBaseURL).replace(/\/+$/, "");
  const target = {
    baseURL: fallback.baseURL ?? standardBaseURL,
    ...(fallback.headers && { headers: fallback.headers }),
    ...(fallback.proxy && { proxy: fallback.proxy }),
  };
  if (!target.proxy && target.baseURL.replace(/\/+$/, "") === primaryBase) {
    throw new Error(`${providerName}: запасной путь (fallback) ведёт туда же, что основной; задайте другой baseURL или proxy`);
  }
  const failover = createProxyFailover({
    name: providerName,
    primary: { baseURL: primaryBase, ...(connection.headers && { headers: connection.headers }) },
    fallback: target,
    ...(fallback.attemptTimeoutMs !== undefined && { attemptTimeoutMs: attemptTimeoutsOf(providerName, fallback.attemptTimeoutMs) }),
  });
  return { via: (base, log) => failover.fetch(base, log), fallback };
}

/**
 * Предупреждения при создании службы: срок молчания до первого куска не длиннее срока попытки потока — зависший
 * основной прокси закроет ход ошибкой «модель не ответила» раньше, чем сработает переход на запасной.
 */
export function fallbackSilenceWarnings(providers: readonly ProviderDescription[], general: ModelSilenceLimits): string[] {
  const warnings: string[] = [];
  for (const provider of providers) {
    const fallback = provider.connection?.fallback;
    if (!fallback) continue;
    const silence = provider.modelSilenceTimeout === undefined ? general : resolveModelSilence(provider.modelSilenceTimeout, general);
    const stream = attemptTimeoutsOf(provider.displayName, fallback.attemptTimeoutMs).stream;
    if (!Number.isFinite(silence.firstChunkMs) || silence.firstChunkMs > stream) continue;
    warnings.push(
      `${provider.displayName}: срок молчания до первого куска (${silence.firstChunkMs} мс) не длиннее срока попытки потока ` +
        `(fallback.attemptTimeoutMs.stream = ${Number.isFinite(stream) ? `${stream} мс` : "без срока"}) — зависший основной прокси ` +
        `закончит ход ошибкой раньше, чем сработает переход на запасной; задайте stream короче`,
    );
  }
  return warnings;
}
