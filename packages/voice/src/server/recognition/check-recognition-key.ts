import { buildStartMessage } from "../../soniox-messages";
import { connectWithPlatformWebSocket } from "../platform-websocket";
import { createElevenLabsStreamDriver, elevenLabsStreams, elevenLabsTranscription } from "./elevenlabs";
import { createOpenAiStreamDriver, openAiModelsRequest, openAiTranscription } from "./openai-compatible";
import { wavHeader } from "./pcm";
import { parseRecognitionConfig, RecognitionConfigError } from "./recognition-config";
import type { ElevenLabsRecognition, OpenAiCompatibleRecognition, RecognitionConfig, SonioxRecognition } from "./recognition-config";
import type { RecognitionDriver } from "./recognition-driver";
import { SONIOX_MODEL, SONIOX_WEBSOCKET_URL } from "./soniox";
import { requestTranscription, TranscriptionFailure } from "./transcription-request";

/** `ok` — подходит, `invalid_key` — не подходит, `unavailable` — сервис не ответил, не готов работать или настройка негодная. */
export type RecognitionKeyStatus = "ok" | "invalid_key" | "unavailable";

const DEFAULT_TIMEOUT_MS = 10_000;
const SILENCE_SAMPLE_RATE = 16_000;

/**
 * Проверяет ключ настоящим обращением к сервису с его адресом и заголовками: для кнопки в настройках приложения.
 * Не бросает исключений и не отдаёт слов сервиса: в них мог бы оказаться ключ.
 */
export async function checkRecognitionKey(config: RecognitionConfig, options: { timeoutMs?: number } = {}): Promise<{ status: RecognitionKeyStatus }> {
  const aborting = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<RecognitionKeyStatus>((resolve) => {
    timer = setTimeout(() => resolve("unavailable"), options.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  });
  try {
    return { status: await Promise.race([askService(parseRecognitionConfig(config), aborting.signal), timeout]) };
  } catch (error) {
    return { status: error instanceof RecognitionConfigError && error.field === "apiKey" ? "invalid_key" : "unavailable" };
  } finally {
    clearTimeout(timer);
    aborting.abort();
  }
}

function askService(config: RecognitionConfig, signal: AbortSignal): Promise<RecognitionKeyStatus> {
  if (config.provider === "soniox") return askSoniox(config, signal);
  if (config.provider === "elevenlabs") return askElevenLabs(config, signal);
  return askOpenAiCompatible(config, signal);
}

/** Начинаем сессию и сразу говорим «звука не будет»: с верным ключом Soniox жалуется на звук, с неверным — на ключ. */
function askSoniox(config: SonioxRecognition, signal: AbortSignal): Promise<RecognitionKeyStatus> {
  return new Promise((resolve) => {
    const socket = connectWithPlatformWebSocket(config.url ?? SONIOX_WEBSOCKET_URL, config.headers ?? {});
    signal.addEventListener("abort", () => socket.close());
    socket.addEventListener("open", () => {
      socket.send(JSON.stringify(buildStartMessage({ apiKey: config.apiKey, model: config.model ?? SONIOX_MODEL, languageHints: [] })));
      socket.send("");
    });
    socket.addEventListener("message", ((event: { data: unknown }) => {
      const answer = parseObject(String(event.data));
      if (!answer) return resolve("unavailable");
      const { error_code: code, finished } = answer;
      if (code === 401) resolve("invalid_key");
      else if (code === 400 || finished) resolve("ok");
      else if (code !== undefined) resolve("unavailable");
    }) as (event: never) => void);
    socket.addEventListener("error", () => resolve("unavailable"));
    socket.addEventListener("close", () => resolve("unavailable"));
  });
}

function parseObject(text: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(text);
    return typeof parsed === "object" && parsed !== null ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

async function askElevenLabs(config: ElevenLabsRecognition, signal: AbortSignal): Promise<RecognitionKeyStatus> {
  if (elevenLabsStreams(config)) return askStream(createElevenLabsStreamDriver(config, { connect: connectWithPlatformWebSocket, languageHints: [], pcm: null }), signal);
  try {
    // Без файла: запрос бесплатный, а ключ сервис проверяет раньше полей.
    await requestTranscription(elevenLabsTranscription(config, []).request, null, signal);
    return "ok";
  } catch (error) {
    if (!(error instanceof TranscriptionFailure)) return "unavailable";
    if (error.problem.keyRejected) return "invalid_key";
    return error.status === 400 || error.status === 422 ? "ok" : "unavailable";
  }
}

async function askOpenAiCompatible(config: OpenAiCompatibleRecognition, signal: AbortSignal): Promise<RecognitionKeyStatus> {
  if (config.streaming) {
    const status = await askStream(createOpenAiStreamDriver(config, { connect: connectWithPlatformWebSocket, languageHints: [], pcm: null }), signal);
    // Причину отказа в подъёме WebSocket платформа не показывает: спрашиваем о ключе обычным запросом.
    return status === "unavailable" && (await isRejectedByModelsList(config, signal)) ? "invalid_key" : status;
  }
  try {
    await requestTranscription(openAiTranscription(config, []).request, oneSecondOfSilence(), signal);
    return "ok";
  } catch (error) {
    return error instanceof TranscriptionFailure && error.problem.keyRejected ? "invalid_key" : "unavailable";
  }
}

/** Поток открылся — ключ подошёл. */
function askStream(driver: RecognitionDriver, signal: AbortSignal): Promise<RecognitionKeyStatus> {
  return new Promise((resolve) => {
    signal.addEventListener("abort", () => driver.close());
    driver.open({
      opened: () => resolve("ok"),
      failed: ({ keyRejected }) => resolve(keyRejected ? "invalid_key" : "unavailable"),
      interim: () => undefined,
      committed: () => undefined,
      concluded: () => undefined,
      tooLong: () => undefined,
    });
  });
}

async function isRejectedByModelsList(config: OpenAiCompatibleRecognition, signal: AbortSignal): Promise<boolean> {
  const { url, headers } = openAiModelsRequest(config);
  const response = await fetch(url, { headers, redirect: "manual", signal }).catch(() => null);
  await response?.body?.cancel().catch(() => undefined);
  return response?.status === 401;
}

function oneSecondOfSilence(): File {
  const silence = new Uint8Array(SILENCE_SAMPLE_RATE * 2);
  return new File([wavHeader(silence.byteLength, SILENCE_SAMPLE_RATE), silence] as BlobPart[], "audio.wav", { type: "audio/wav" });
}
