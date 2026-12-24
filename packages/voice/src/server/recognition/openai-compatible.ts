import { createPcmConverter } from "./pcm";
import type { PcmFormat } from "./pcm";
import type { OpenAiCompatibleRecognition } from "./recognition-config";
import type { DriverEvents, RecognitionDriver } from "./recognition-driver";
import { serviceAddress, serviceHeaders } from "./service-request";
import { openStreamConnection } from "./stream-connection";
import type { ConnectSocket, StreamConnection } from "./stream-connection";
import type { TranscriptionRequest } from "./transcription-request";

/** Люди копируют адрес из примеров вместе с методом. */
const METHOD_TAIL = /\/(audio\/transcriptions|realtime)$/;
const SAMPLE_RATE = 24_000;
const CONCLUDE_TIMEOUT_MS = 30_000;
/** Эти модели берут список языков, остальные — один язык. */
const TAKES_LANGUAGE_LIST = /^gpt-(live-)?transcribe/;
/** Подробный ответ с длиной звука умеет только Whisper, остальные модели на него отвечают ошибкой. */
const TELLS_DURATION = /whisper/i;

const headersOf = (config: OpenAiCompatibleRecognition) => serviceHeaders(config.headers, { authorization: `Bearer ${config.apiKey}` });

const addressOf = (config: OpenAiCompatibleRecognition, path: string) => serviceAddress(config.url, { redundantTail: METHOD_TAIL, path });

export function openAiTranscription(config: OpenAiCompatibleRecognition, languageHints: string[]): { modelId: string; request: TranscriptionRequest } {
  const languages: Array<[string, string]> = TAKES_LANGUAGE_LIST.test(config.model)
    ? languageHints.map((language) => ["languages[]", language])
    : languageHints.length === 1
      ? [["language", languageHints[0]!]]
      : [];
  return {
    modelId: config.model,
    request: {
      url: addressOf(config, "/audio/transcriptions"),
      headers: headersOf(config),
      fields: [["model", config.model], ["response_format", "json"], ...languages],
      ...(TELLS_DURATION.test(config.model) && { durationFields: [["response_format", "verbose_json"]] }),
    },
  };
}

/** Список моделей: самый дешёвый способ узнать, принимает ли сервис ключ. */
export const openAiModelsRequest = (config: OpenAiCompatibleRecognition) => ({ url: addressOf(config, "/models"), headers: headersOf(config) });

/** Поток `/realtime` в режиме распознавания. `pcm` — что шлёт браузер; `null` — попросим сами. */
export function createOpenAiStreamDriver(config: OpenAiCompatibleRecognition, input: { connect: ConnectSocket; languageHints: string[]; pcm: PcmFormat | null }): RecognitionDriver {
  const { pcm, languageHints } = input;
  const convert = createPcmConverter(pcm ?? { sampleRate: SAMPLE_RATE, channels: 1 }, SAMPLE_RATE);
  let connection: StreamConnection | undefined;
  let concluding = false;
  /** Наш `commit` ещё не подтверждён: номер последнего куска неизвестен. */
  let awaitingCommit = false;
  const unfinishedItems = new Set<string>();
  /** Слова незаконченных кусков по мере прихода. */
  const drafts = new Map<string, string>();

  const languages = TAKES_LANGUAGE_LIST.test(config.model)
    ? languageHints.length > 0 && { languages: languageHints }
    : languageHints.length === 1 && { language: languageHints[0] };

  function handle(message: Record<string, unknown>, events: DriverEvents) {
    const item = String(message.item_id);
    switch (message.type) {
      case "session.updated":
        return events.opened();
      case "input_audio_buffer.committed":
        awaitingCommit = false;
        unfinishedItems.add(item);
        return;
      case "conversation.item.input_audio_transcription.delta":
        drafts.set(item, (drafts.get(item) ?? "") + String(message.delta ?? ""));
        return events.interim([...drafts.values()].join(" "));
      case "conversation.item.input_audio_transcription.completed":
        // Подтверждения `commit` могло и не быть: тогда этот кусок и есть последний.
        if (!unfinishedItems.delete(item)) awaitingCommit = false;
        drafts.delete(item);
        events.committed(String(message.transcript ?? ""));
        if (drafts.size > 0) events.interim([...drafts.values()].join(" "));
        if (concluding && !awaitingCommit && unfinishedItems.size === 0) events.concluded();
        return;
      case "conversation.item.input_audio_transcription.failed":
      case "error": {
        const { code, type } = (message.error ?? {}) as { code?: unknown; type?: unknown };
        // Закреплять почти нечего: последний кусок короче 0,1 секунды.
        if (concluding && code === "input_audio_buffer_commit_empty") return events.concluded();
        const reason = [type, code].filter((word) => typeof word === "string").join("/") || "ошибка без кода";
        return events.failed({ reason, keyRejected: /api_?key|auth/i.test(reason) });
      }
    }
  }

  return {
    modelId: config.model,
    ...(!pcm && { pcmSampleRate: SAMPLE_RATE }),
    concludeTimeoutMs: CONCLUDE_TIMEOUT_MS,
    open(events) {
      connection = openStreamConnection({
        connect: input.connect,
        url: serviceAddress(config.url, { redundantTail: METHOD_TAIL, path: "/realtime", websocket: true, query: { intent: "transcription" } }),
        headers: headersOf(config),
        onOpen: () =>
          connection?.send({
            type: "session.update",
            session: {
              type: "transcription",
              audio: { input: { format: { type: "audio/pcm", rate: SAMPLE_RATE }, transcription: { model: config.model, ...languages }, turn_detection: null } },
            },
          }),
        onMessage: (message) => handle(message, events),
        onClosed: events.failed,
      });
    },
    sendAudio(chunk) {
      const audio = convert(chunk);
      if (audio.byteLength > 0) connection?.send({ type: "input_audio_buffer.append", audio: Buffer.from(audio).toString("base64") });
    },
    conclude() {
      concluding = true;
      awaitingCommit = true;
      connection?.send({ type: "input_audio_buffer.commit" });
    },
    charged: () => true,
    close: () => connection?.close(),
  };
}
