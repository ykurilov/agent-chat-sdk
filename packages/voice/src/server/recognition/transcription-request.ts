import type { ServiceProblem } from "./recognition-driver";

/** Запрос «файл → текст»: у каждого сервиса свой адрес, заголовки и поля формы. */
export interface TranscriptionRequest {
  url: string;
  headers: Record<string, string>;
  fields: Array<[name: string, value: string]>;
  /** Поля, с которыми сервис назовёт в ответе длину звука; заменяют одноимённые. Нет — просить её незачем или нельзя. */
  durationFields?: Array<[name: string, value: string]>;
}

export interface Transcription {
  text: string;
  /** Длина звука по словам сервиса; `null` — он её не назвал. */
  soundSeconds: number | null;
}

/** Сервис не распознал запись. */
export class TranscriptionFailure extends Error {
  constructor(
    readonly problem: ServiceProblem,
    /** HTTP-код ответа; нет — до сервиса не дошли или ответ непонятен. */
    readonly status?: number,
    /** Слово-причина из ответа сервиса. */
    readonly code?: string,
  ) {
    super(problem.reason);
    this.name = "TranscriptionFailure";
  }
}

export async function requestTranscription(request: TranscriptionRequest, file: File | null, signal: AbortSignal, asks: { duration: boolean } = { duration: false }): Promise<Transcription> {
  const form = new FormData();
  for (const [name, value] of request.fields) form.append(name, value);
  if (asks.duration) for (const [name, value] of request.durationFields ?? []) form.set(name, value);
  if (file) form.append("file", file);
  let response: Response;
  let body: unknown;
  try {
    // Тело собираем заранее: оборванная отправка самой формы бросает в Node.js ошибку мимо нас и роняет процесс.
    const encoded = new Response(form);
    const headers = { ...request.headers, "content-type": encoded.headers.get("content-type")! };
    const payload = await encoded.arrayBuffer();
    // Перенаправление унесло бы ключ на чужой адрес.
    response = await fetch(request.url, { method: "POST", headers, body: payload, redirect: "manual", signal });
    body = await response.json().catch(() => null);
  } catch (error) {
    throw new TranscriptionFailure({ reason: `нет связи (${networkCause(error)})` });
  }
  if (!response.ok) {
    const code = errorCode(body);
    throw new TranscriptionFailure({ reason: `ответ ${response.status}${code ? ` ${code}` : ""}`, keyRejected: isKeyRejected(response.status, code) }, response.status, code);
  }
  const text = (body as { text?: unknown } | null)?.text;
  if (typeof text !== "string") throw new TranscriptionFailure({ reason: "ответ без текста" });
  return { text, soundSeconds: soundSecondsOf(body as Record<string, unknown>) };
}

/** Длина звука из ответа: `duration` у Whisper (бывает строкой), `usage` у OpenAI, `audio_duration_secs` у ElevenLabs. */
function soundSecondsOf(body: Record<string, unknown>): number | null {
  const usage = body.usage as { type?: unknown; seconds?: unknown } | null | undefined;
  const named = [body.duration, body.audio_duration_secs, usage?.type === "duration" ? usage.seconds : null];
  const seconds = Math.max(0, ...named.map(Number).filter(Number.isFinite));
  return seconds > 0 ? seconds : null;
}

/**
 * 401 — ключ, кроме исчерпанной квоты. 403 без слов о ключе бывает и отказом по стране или от защиты прокси: ключ тут
 * ни при чём. ElevenLabs о негодном ключе может сказать и кодом 400.
 */
export function isKeyRejected(status: number, code: string | undefined): boolean {
  if (code && /quota|country|region/i.test(code)) return false;
  return status === 401 || (code !== undefined && /auth|api_?key|permission/i.test(code));
}

/** Короткая причина из ответа: `error` у OpenAI-совместимых, `detail` у ElevenLabs. Сам текст ответа в журнал не идёт. */
function errorCode(body: unknown): string | undefined {
  const { error, detail } = (body ?? {}) as { error?: unknown; detail?: unknown };
  const source = (error ?? detail) as { code?: unknown; status?: unknown; type?: unknown } | undefined;
  if (typeof source !== "object" || source === null) return undefined;
  const words = [source.type, source.code, source.status].filter((word): word is string => typeof word === "string" && /^[\w.-]{1,64}$/.test(word));
  return words.length > 0 ? [...new Set(words)].join("/") : undefined;
}

/** Только имя и код ошибки: в тексте мог бы оказаться адрес с секретом. */
function networkCause(error: unknown): string {
  if (!(error instanceof Error)) return "неизвестно";
  const code = (error.cause as { code?: unknown } | undefined)?.code;
  return typeof code === "string" ? code : error.name;
}
