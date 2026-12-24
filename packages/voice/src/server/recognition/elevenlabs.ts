import { createPcmConverter } from "./pcm";
import type { PcmFormat } from "./pcm";
import type { ElevenLabsRecognition } from "./recognition-config";
import type { DriverEvents, RecognitionDriver } from "./recognition-driver";
import { serviceAddress, serviceHeaders } from "./service-request";
import { openStreamConnection } from "./stream-connection";
import type { ConnectSocket, StreamConnection } from "./stream-connection";
import type { TranscriptionRequest } from "./transcription-request";

const DEFAULT_URL = "https://api.elevenlabs.io";
const DEFAULT_MODEL = "scribe_v2_realtime";
const API_VERSION_TAIL = /\/v1$/;
const STREAMING_MODEL = /_(realtime|live)$/;
const ACCEPTED_SAMPLE_RATES = [8_000, 16_000, 22_050, 24_000, 44_100, 48_000];
const DEFAULT_SAMPLE_RATE = 16_000;
const CONCLUDE_TIMEOUT_MS = 10_000;
/** Закреплять почти нечего: последний кусок короче 0,3 секунды или в нём тишина. */
const NOTHING_TO_COMMIT = new Set(["commit_throttled", "insufficient_audio_activity"]);

/** Сервис отдаёт «дождь .»: пробел перед знаком препинания лишний. */
const tidyPunctuation = (text: string) => text.replace(/\s+([.,!?;:…]+)(?=\s|$)/g, "$1");

export const elevenLabsModel = (config: ElevenLabsRecognition) => config.model ?? DEFAULT_MODEL;

export const elevenLabsStreams = (config: ElevenLabsRecognition) => STREAMING_MODEL.test(elevenLabsModel(config));

const headersOf = (config: ElevenLabsRecognition) => serviceHeaders(config.headers, { "xi-api-key": config.apiKey });

/** Готовая запись. У потоковой модели берём её же без потока: `scribe_v2_realtime` → `scribe_v2`. */
export function elevenLabsTranscription(config: ElevenLabsRecognition, languageHints: string[]): { modelId: string; request: TranscriptionRequest; tidyText: (text: string) => string } {
  const modelId = elevenLabsModel(config).replace(STREAMING_MODEL, "");
  return {
    modelId,
    tidyText: tidyPunctuation,
    request: {
      url: serviceAddress(config.url ?? DEFAULT_URL, { redundantTail: API_VERSION_TAIL, path: "/v1/speech-to-text" }),
      headers: headersOf(config),
      fields: [["model_id", modelId], ["tag_audio_events", "false"], ...(languageHints.length === 1 ? [["language_code", languageHints[0]!] as [string, string]] : [])],
    },
  };
}

/** Поток Scribe: слова по ходу речи, итог — по команде `commit`. `pcm` — что шлёт браузер; `null` — попросим сами. */
export function createElevenLabsStreamDriver(config: ElevenLabsRecognition, input: { connect: ConnectSocket; languageHints: string[]; pcm: PcmFormat | null }): RecognitionDriver {
  const { pcm, languageHints } = input;
  const modelId = elevenLabsModel(config);
  const sampleRate = pcm && ACCEPTED_SAMPLE_RATES.includes(pcm.sampleRate) ? pcm.sampleRate : DEFAULT_SAMPLE_RATE;
  const convert = createPcmConverter(pcm ?? { sampleRate, channels: 1 }, sampleRate);
  let connection: StreamConnection | undefined;
  let concluding = false;

  const sendChunk = (audio: Uint8Array, commit: boolean) =>
    connection?.send({ message_type: "input_audio_chunk", audio_base_64: Buffer.from(audio).toString("base64"), commit, sample_rate: sampleRate });

  function handle(message: Record<string, unknown>, events: DriverEvents) {
    const text = typeof message.text === "string" ? tidyPunctuation(message.text) : "";
    const kind = String(message.message_type);
    if (kind === "session_started") return events.opened();
    if (kind === "partial_transcript") return events.interim(text);
    if (kind === "committed_transcript") {
      events.committed(text);
      if (concluding) events.concluded();
      return;
    }
    if (concluding && NOTHING_TO_COMMIT.has(kind)) return events.concluded();
    if (kind !== "warning" && "error" in message) events.failed({ reason: kind, keyRejected: kind === "auth_error" });
  }

  return {
    modelId,
    ...(!pcm && { pcmSampleRate: sampleRate }),
    concludeTimeoutMs: CONCLUDE_TIMEOUT_MS,
    open(events) {
      connection = openStreamConnection({
        connect: input.connect,
        url: serviceAddress(config.url ?? DEFAULT_URL, {
          redundantTail: API_VERSION_TAIL,
          path: "/v1/speech-to-text/realtime",
          websocket: true,
          query: { model_id: modelId, audio_format: `pcm_${sampleRate}`, commit_strategy: "manual", ...(languageHints.length === 1 && { language_code: languageHints[0]! }) },
        }),
        headers: headersOf(config),
        onMessage: (message) => handle(message, events),
        onClosed: events.failed,
      });
    },
    sendAudio(chunk) {
      const audio = convert(chunk);
      if (audio.byteLength > 0) sendChunk(audio, false);
    },
    conclude() {
      concluding = true;
      sendChunk(new Uint8Array(0), true);
    },
    charged: () => true,
    close: () => connection?.close(),
  };
}
