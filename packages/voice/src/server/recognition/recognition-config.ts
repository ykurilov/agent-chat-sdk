/** Чем распознавать речь. Ключ, адрес и заголовки остаются на сервере: браузер их не видит. */
export type RecognitionConfig = SonioxRecognition | ElevenLabsRecognition | OpenAiCompatibleRecognition;

interface ServiceAccess {
  apiKey: string;
  /** Заголовки к каждому запросу сервиса, например `X-Proxy-Token` прокси. */
  headers?: Record<string, string>;
  /** Цена этого сервиса, доллары за час звука. Главнее `spending.recognitionUsdPerHour`. */
  usdPerHour?: number;
}

export interface SonioxRecognition extends ServiceAccess {
  provider: "soniox";
  /** По умолчанию `stt-rt-v5`. */
  model?: string;
  /** Адрес WebSocket (`wss://…`); через прокси — его адрес. */
  url?: string;
}

export interface ElevenLabsRecognition extends ServiceAccess {
  provider: "elevenlabs";
  /** По умолчанию `scribe_v2_realtime`: слова по ходу речи. Модель без `_realtime` или `_live` — текст после «стоп». */
  model?: string;
  /** Базовый адрес API. По умолчанию `https://api.elevenlabs.io`; через прокси — его адрес. */
  url?: string;
}

export interface OpenAiCompatibleRecognition extends ServiceAccess {
  provider: "openai-compatible";
  /** Базовый адрес API вместе с версией, например `https://api.openai.com/v1`. */
  url: string;
  model: string;
  /**
   * `true` — у сервиса есть поток `/realtime`, как у OpenAI: слова по ходу речи. По умолчанию запись копится на сервере
   * и после «стоп» уходит целиком на `/audio/transcriptions`.
   */
  streaming?: boolean;
}

/** Что не так с настройкой. В тексте только имя поля: значения могут быть секретом. */
export class RecognitionConfigError extends Error {
  constructor(
    readonly field: string,
    problem: string,
  ) {
    super(`recognition.${field}: ${problem}`);
    this.name = "RecognitionConfigError";
  }
}

/** Проверяет настройку и отдаёт её с ключом без случайных пробелов по краям. Негодная — `RecognitionConfigError`. */
export function parseRecognitionConfig(value: unknown): RecognitionConfig {
  if (typeof value !== "object" || value === null) throw new RecognitionConfigError("provider", "нужны настройки сервиса");
  const config = value as Record<string, unknown>;
  const { provider, model, url, headers, usdPerHour } = config;
  if (provider !== "soniox" && provider !== "elevenlabs" && provider !== "openai-compatible") {
    throw new RecognitionConfigError("provider", "нужен soniox, elevenlabs или openai-compatible");
  }
  const required = provider === "openai-compatible";
  if (url !== undefined || required) checkAddress(url, provider === "soniox" ? ["ws:", "wss:"] : ["http:", "https:"]);
  if ((model !== undefined || required) && (typeof model !== "string" || !model.trim())) throw new RecognitionConfigError("model", "нужно имя модели");
  if (headers !== undefined) checkHeaders(headers);
  if (usdPerHour !== undefined && (typeof usdPerHour !== "number" || !Number.isFinite(usdPerHour) || usdPerHour < 0)) {
    throw new RecognitionConfigError("usdPerHour", "цена за час звука должна быть числом не меньше нуля");
  }
  const apiKey = typeof config.apiKey === "string" ? config.apiKey.trim() : "";
  // Ключ уходит заголовком: пробел, кириллица или перевод строки внутри — точно не ключ.
  if (!/^[\x21-\x7e]+$/.test(apiKey)) throw new RecognitionConfigError("apiKey", "ключ пустой или с посторонними знаками");
  return { ...config, apiKey } as unknown as RecognitionConfig;
}

function checkAddress(value: unknown, protocols: string[]): void {
  const address = typeof value === "string" && URL.canParse(value) ? new URL(value) : null;
  if (!address || !protocols.includes(address.protocol)) {
    throw new RecognitionConfigError("url", `нужен полный адрес ${protocols.map((protocol) => `${protocol}//`).join(" или ")}`);
  }
  // WebSocket с `#` в адресе бросает исключение, а в обычном запросе всё после него теряется.
  if ((value as string).includes("#")) throw new RecognitionConfigError("url", "знак # в адресе не поддерживается");
  if (address.username || address.password) throw new RecognitionConfigError("url", "логин и пароль в адресе не поддерживаются, передайте их в headers");
}

function checkHeaders(value: unknown): void {
  const invalid = new RecognitionConfigError("headers", "недопустимое имя или значение заголовка");
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw invalid;
  for (const [name, content] of Object.entries(value)) {
    // `Headers` молча срезает переводы строк по краям, а WebSocket такие заголовки не примет.
    if (typeof content !== "string" || /[\r\n\0]/.test(content)) throw invalid;
    try {
      new Headers({ [name]: content });
    } catch {
      throw invalid;
    }
  }
}

const SECRET_HEADER_NAME = /key|token|secret|auth|cookie|password/i;
/** Короче — не секрет, а обычное слово: замена испортила бы текст. У заголовка с именем секрета порог ниже. */
const MIN_NAMED_SECRET_LENGTH = 8;
const MIN_SECRET_LENGTH = 16;

/** Вычищает из текста ключ и секретные значения заголовков сервиса: ни журнал, ни браузер их видеть не должны. */
export function createSecretMask(config: Pick<ServiceAccess, "apiKey" | "headers">): (text: string) => string {
  const headerSecrets = Object.entries(config.headers ?? {}).flatMap(([name, value]) => {
    const minLength = SECRET_HEADER_NAME.test(name) ? MIN_NAMED_SECRET_LENGTH : MIN_SECRET_LENGTH;
    // `Bearer …`: сам секрет — после пробела.
    return [value, value.slice(value.indexOf(" ") + 1)].filter((secret) => secret.length >= minLength);
  });
  const secrets = [config.apiKey, ...headerSecrets].filter(Boolean).sort((a, b) => b.length - a.length);
  return (text) => secrets.reduce((result, secret) => result.replaceAll(secret, "***"), text);
}
