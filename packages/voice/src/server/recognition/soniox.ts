import type { SonioxContext } from "../../soniox-messages";
import { createSonioxSession } from "../soniox-session";
import { createPcmLength } from "./pcm";
import type { PcmLength } from "./pcm";
import type { RecognitionEvents, RecognitionSession } from "./recognition-session";
import type { SonioxRecognition } from "./recognition-config";
import type { ConnectSocket } from "./stream-connection";

export const SONIOX_WEBSOCKET_URL = "wss://stt-rt.soniox.com/transcribe-websocket";
export const SONIOX_MODEL = "stt-rt-v5";

/** Soniox: понимает запись браузера как есть, а договор с браузером и есть его формат ответа. */
export function openSonioxRecognition(
  config: SonioxRecognition,
  options: { context?: SonioxContext | undefined; connectTimeoutMs?: number | undefined; maxSessionSeconds: number; connect: ConnectSocket; mask: (text: string) => string; logError: (message: string) => void },
  events: RecognitionEvents,
): RecognitionSession {
  const model = config.model ?? SONIOX_MODEL;
  let length: PcmLength | null = null;
  const session = createSonioxSession(
    {
      apiKey: config.apiKey,
      model,
      languageHints: [],
      context: options.context,
      websocketUrl: config.url ?? SONIOX_WEBSOCKET_URL,
      headers: config.headers,
      connectTimeoutMs: options.connectTimeoutMs,
      maxSessionSeconds: options.maxSessionSeconds,
      logError: options.logError,
      connectUpstream: options.connect,
    },
    {
      onReady: () => events.onReady({ modelId: model }),
      onMessage: (raw, event) => events.onMessage(options.mask(raw), event),
      onClosed: events.onClosed,
    },
  );
  return {
    begin({ audio, languageHints }) {
      if (audio.audio_format === "pcm_s16le") length = createPcmLength({ sampleRate: audio.sample_rate, channels: audio.num_channels }, options.maxSessionSeconds);
      session.begin(audio, { languageHints });
    },
    sendAudio(chunk) {
      const taken = length ? length.take(chunk) : chunk;
      if (taken.byteLength > 0) session.sendAudio(taken);
      if (taken.byteLength === chunk.byteLength) return;
      session.close();
      events.onClosed("time_limit");
    },
    finalize: session.finalize,
    endAudio: session.endAudio,
    charge: () => ({ soundSeconds: length?.seconds() ?? 0 }),
    close: session.close,
  };
}
