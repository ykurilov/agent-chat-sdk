import type { SonioxEvent } from "../../soniox-messages";
import type { SonioxAudioFormat, SonioxCloseReason } from "../soniox-session";

export type AudioFormat = SonioxAudioFormat;

/** Что известно о записи к её началу. */
export interface RecordingStart {
  audio: AudioFormat;
  /** Уже проверенные языки записи. */
  languageHints: string[];
  /** Браузер умеет слать сырой звук, если попросить. */
  canSendPcm: boolean;
}

export interface RecognitionReady {
  /** Модель, которая распознаёт эту запись на самом деле. */
  modelId: string;
  /** Нужен сырой звук (PCM s16le, одна дорожка) с этой частотой, а не формат из начала записи. */
  pcmSampleRate?: number;
  /** Сколько браузеру ждать текст после «закрепи», мс. Нет — хватает обычного срока. */
  finalizeTimeoutMs?: number;
}

export type RecognitionCloseReason = SonioxCloseReason | "too_long";

export interface RecognitionEvents {
  /** Сервис готов, можно слать звук. */
  onReady(ready: RecognitionReady): void;
  /** Слова в формате ответа Soniox (на нём говорит договор с браузером) и их разбор. Секретов в тексте нет. */
  onMessage(raw: string, event: SonioxEvent): void;
  /** Платный звук кончился раньше соединения. Не приходит — сервис считает до конца соединения. */
  onSoundEnded(): void;
  /** Сессия закончилась сама. После `close()` не приходит. */
  onClosed(reason: RecognitionCloseReason): void;
}

export interface RecognitionCharge {
  soundSeconds: number;
}

/** Одна диктовка у любого сервиса распознавания. */
export interface RecognitionSession {
  begin(start: RecordingStart): void;
  sendAudio(chunk: Uint8Array): void;
  /** Закрепить всё сказанное: в ответ придут закреплённые слова с меткой `<fin>`. */
  finalize(): void;
  /** Звука больше не будет: дослать слова, `finished` и закончить. */
  endAudio(): void;
  /** За что сервис возьмёт деньги: длина звука, если она известна (иначе 0 — считать по часам). `null` — платить не за что. */
  charge(): RecognitionCharge | null;
  close(): void;
}
