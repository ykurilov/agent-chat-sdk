import type { SonioxContext } from "../../soniox-messages";
import { connectWithPlatformWebSocket } from "../platform-websocket";
import { createDrivenSession } from "./driven-session";
import { createElevenLabsStreamDriver, elevenLabsStreams, elevenLabsTranscription } from "./elevenlabs";
import { createOpenAiStreamDriver, openAiTranscription } from "./openai-compatible";
import { createSecretMask } from "./recognition-config";
import type { ElevenLabsRecognition, OpenAiCompatibleRecognition, RecognitionConfig } from "./recognition-config";
import type { RecognitionDriver } from "./recognition-driver";
import type { RecognitionEvents, RecognitionSession, RecordingStart } from "./recognition-session";
import { openSonioxRecognition } from "./soniox";
import type { ConnectSocket } from "./stream-connection";
import { createWholeRecordingDriver } from "./whole-recording-driver";

export interface OpenRecognitionOptions {
  /** Темы и термины: понимает только Soniox. */
  context?: SonioxContext | undefined;
  connectTimeoutMs?: number | undefined;
  maxSessionSeconds: number;
  logError: (message: string) => void;
  connect?: ConnectSocket | undefined;
}

/** Начинает диктовку у сервиса из настроек. Чем сервисы отличаются, дальше этого модуля не знает никто. */
export function openRecognition(config: RecognitionConfig, options: OpenRecognitionOptions, events: RecognitionEvents): RecognitionSession {
  const mask = createSecretMask(config);
  const logError = (message: string) => options.logError(mask(message));
  const connect = options.connect ?? connectWithPlatformWebSocket;
  if (config.provider === "soniox") return openSonioxRecognition(config, { ...options, connect, mask, logError }, events);
  return createDrivenSession(
    {
      serviceName: config.provider === "elevenlabs" ? "ElevenLabs" : "OpenAI-совместимый сервис",
      chooseDriver: (start) => chooseDriver(config, start, connect, options.maxSessionSeconds),
      connectTimeoutMs: options.connectTimeoutMs,
      maxSessionSeconds: options.maxSessionSeconds,
      logError,
    },
    events,
  );
}

/** Поток — когда он есть у сервиса и браузер может дать сырой звук; иначе запись целиком, текст после «стоп». */
function chooseDriver(config: ElevenLabsRecognition | OpenAiCompatibleRecognition, { audio, canSendPcm, languageHints }: RecordingStart, connect: ConnectSocket, maxSessionSeconds: number): RecognitionDriver {
  const pcm = audio.audio_format === "pcm_s16le" ? { sampleRate: audio.sample_rate, channels: audio.num_channels } : null;
  const streams = config.provider === "elevenlabs" ? elevenLabsStreams(config) : config.streaming === true;
  if (streams && (pcm || canSendPcm)) {
    const input = { connect, languageHints, pcm };
    return config.provider === "elevenlabs" ? createElevenLabsStreamDriver(config, input) : createOpenAiStreamDriver(config, input);
  }
  const transcription = config.provider === "elevenlabs" ? elevenLabsTranscription(config, languageHints) : openAiTranscription(config, languageHints);
  return createWholeRecordingDriver({ ...transcription, audio, maxSessionSeconds });
}
