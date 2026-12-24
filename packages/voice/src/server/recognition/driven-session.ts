import { createTranscript } from "../../soniox-messages";
import { createPcmLength } from "./pcm";
import type { PcmLength } from "./pcm";
import type { DriverEvents, RecognitionDriver } from "./recognition-driver";
import type { RecognitionCloseReason, RecognitionEvents, RecognitionSession, RecordingStart } from "./recognition-session";

export interface DrivenSessionOptions {
  chooseDriver(start: RecordingStart): RecognitionDriver;
  /** Имя сервиса для журнала. */
  serviceName: string;
  connectTimeoutMs?: number | undefined;
  maxSessionSeconds: number;
  /** Пишет в журнал, уже без секретов. */
  logError: (message: string) => void;
}

const DEFAULT_CONNECT_TIMEOUT_MS = 10_000;
/** Запас браузеру: сначала сдаётся сервер, и человек видит причину. */
const BROWSER_WAIT_MARGIN_MS = 5_000;
/** Пока слов нет, сервер молчал бы, а nginx закрывает молчащее соединение через 60 секунд. */
const KEEPALIVE_INTERVAL_MS = 20_000;

/**
 * Сессия поверх драйвера сервиса: сроки, предел записи, «закрепи» и конец звука — одинаково у всех. Слова уходят
 * браузеру в том же виде, что у Soniox, поэтому экран не знает, какой сервис их распознал.
 */
export function createDrivenSession(options: DrivenSessionOptions, events: RecognitionEvents): RecognitionSession {
  const { logError, serviceName } = options;
  const transcript = createTranscript();
  let driver: RecognitionDriver | null = null;
  let phase: "opening" | "listening" | "concluding" | "concluded" | "ended" = "opening";
  let heardSound = false;
  let heardWords = false;
  /** Сервис отказал или не ответил, не дав ни слова: платить не за что. */
  let refused = false;
  /** Длина сырого звука; у сжатой записи её знает драйвер. */
  let pcmLength: PcmLength | null = null;
  /** Чем закончить, когда придут итоговые слова: метка `<fin>`, `finished` или предел записи и объёма. */
  let finalizeAsked = false;
  let closeAfterWords: "finished" | "time_limit" | "too_long" | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let keepalive: ReturnType<typeof setInterval> | undefined;

  const send = (message: object) => {
    const raw = JSON.stringify(message);
    events.onMessage(raw, transcript.accept(raw));
  };

  /** Фаза меняется из ответов сервиса, в том числе посреди вызова драйвера. */
  const isEnded = () => phase === "ended";

  function end(reason: RecognitionCloseReason | null) {
    if (isEnded()) return;
    phase = "ended";
    clearTimeout(timer);
    clearInterval(keepalive);
    driver?.close();
    if (reason) events.onClosed(reason);
  }

  function limit(ms: number, onExpired: () => void) {
    clearTimeout(timer);
    timer = setTimeout(onExpired, ms);
  }

  /** Куски сервисы отдают без пробелов по краям: между ними пробел ставим сами. */
  function spaced(text: string): string {
    const before = transcript.current().finalText;
    const startsWithPunctuation = /^[.,!?;:…]+(\s|$)/.test(text);
    return before && !/\s$/.test(before) && !startsWithPunctuation ? ` ${text}` : text;
  }

  function commit(text: string) {
    const clean = text.trim();
    if (clean) heardWords = true;
    send({ tokens: clean ? [{ text: spaced(clean), is_final: true }] : [] });
  }

  function conclude() {
    if (phase !== "listening") return;
    phase = "concluding";
    events.onSoundEnded();
    if (!heardSound) return driverEvents.concluded();
    limit(driver!.concludeTimeoutMs, () => {
      logError(`Голос: ${serviceName} не прислал текст вовремя`);
      refused = !heardWords;
      end("failed");
    });
    driver!.conclude();
  }

  /** Больше звука не берём: распознаём накопленное, отдаём слова и закрываем с этой причиной. */
  function stopRecording(reason: "time_limit" | "too_long") {
    if (phase !== "listening") return;
    closeAfterWords ??= reason;
    conclude();
  }

  function answerCommands() {
    if (phase !== "concluded") return;
    if (finalizeAsked) {
      finalizeAsked = false;
      send({ tokens: [{ text: "<fin>", is_final: true }] });
    }
    if (isEnded() || !closeAfterWords) return;
    if (closeAfterWords === "finished") send({ tokens: [], finished: true });
    end(closeAfterWords);
  }

  const driverEvents: DriverEvents = {
    opened() {
      if (phase !== "opening") return;
      phase = "listening";
      limit(options.maxSessionSeconds * 1000, () => stopRecording("time_limit"));
      keepalive = setInterval(() => send({ type: "keepalive" }), KEEPALIVE_INTERVAL_MS);
      const { modelId, pcmSampleRate, finalizeTimeoutMs } = driver!;
      events.onReady({
        modelId,
        ...(pcmSampleRate !== undefined && { pcmSampleRate }),
        finalizeTimeoutMs: (finalizeTimeoutMs ?? driver!.concludeTimeoutMs) + BROWSER_WAIT_MARGIN_MS,
      });
    },
    interim(text) {
      if (phase !== "listening" && phase !== "concluding") return;
      const clean = text.trim();
      if (clean) heardWords = true;
      send({ tokens: clean ? [{ text: spaced(clean), is_final: false }] : [] });
    },
    committed(text) {
      if (phase === "listening" || phase === "concluding") commit(text);
    },
    concluded() {
      if (phase !== "concluding") return;
      // Сервис закончил, не закрепив последние слова: человек их уже видел, теряться не должны.
      const { interimText } = transcript.current();
      if (interimText) commit(interimText);
      if (isEnded()) return;
      phase = "concluded";
      // Дальше соединение закрывает браузер; забыл — закроем сами.
      limit(options.maxSessionSeconds * 1000, () => end("time_limit"));
      answerCommands();
    },
    failed({ reason }) {
      if (isEnded()) return;
      if (phase === "concluded") return end("finished");
      logError(`Голос: ${serviceName}: ${reason}`);
      refused = !heardWords;
      end(phase === "opening" ? "failed" : "dropped");
    },
    tooLong() {
      if (phase === "listening") stopRecording("too_long");
      else end("too_long");
    },
  };

  return {
    begin(start) {
      if (driver || isEnded()) return;
      limit(options.connectTimeoutMs ?? DEFAULT_CONNECT_TIMEOUT_MS, () => {
        logError(`Голос: ${serviceName} не ответил вовремя`);
        end("failed");
      });
      try {
        driver = options.chooseDriver(start);
        const { audio } = start;
        if (audio.audio_format === "pcm_s16le") pcmLength = createPcmLength({ sampleRate: audio.sample_rate, channels: audio.num_channels }, options.maxSessionSeconds);
        else if (driver.pcmSampleRate !== undefined) pcmLength = createPcmLength({ sampleRate: driver.pcmSampleRate, channels: 1 }, options.maxSessionSeconds);
        driver.open(driverEvents);
      } catch (error) {
        // Текст чужой ошибки не пишем: в нём мог бы оказаться адрес или ключ.
        logError(`Голос: ${serviceName}: не удалось начать соединение (${error instanceof Error ? error.name : typeof error})`);
        end("failed");
      }
    },
    sendAudio(chunk) {
      if (phase !== "listening" || chunk.byteLength === 0) return;
      const taken = pcmLength ? pcmLength.take(chunk) : chunk;
      if (taken.byteLength > 0) {
        heardSound = true;
        driver!.sendAudio(taken);
      }
      if (taken.byteLength < chunk.byteLength) stopRecording("time_limit");
    },
    finalize() {
      finalizeAsked = true;
      conclude();
      answerCommands();
    },
    endAudio() {
      closeAfterWords ??= "finished";
      conclude();
      answerCommands();
    },
    charge() {
      if (!heardSound || refused || !driver!.charged()) return null;
      return { soundSeconds: pcmLength?.seconds() ?? driver!.recordingSeconds?.() ?? 0 };
    },
    close: () => end(null),
  };
}
