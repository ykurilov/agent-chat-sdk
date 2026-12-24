import type { RecognitionReady } from "./recognition-session";

/** Сбой сервиса: `keyRejected` — дело в ключе, а не в самом сервисе. */
export interface ServiceProblem {
  /** Причина для журнала сервера. */
  reason: string;
  keyRejected?: boolean;
}

/** Что драйвер сообщает о своём сервисе. */
export interface DriverEvents {
  opened(): void;
  /** Слова, которые сервис ещё может поправить: весь незакреплённый кусок целиком. */
  interim(text: string): void;
  /** Закреплённый кусок. */
  committed(text: string): void;
  /** Ответ на `conclude`: больше слов не будет. */
  concluded(): void;
  /** Сервис закрыл соединение или ответил ошибкой. */
  failed(problem: ServiceProblem): void;
  /** Больше звука не взять: последний кусок не принят, накопленное можно распознать. Во время `conclude` — запись не отправлена вовсе. */
  tooLong(): void;
}

/**
 * Разговор с одним сервисом распознавания: только его протокол. Сроки, пределы, метки для браузера и порядок команд —
 * забота сессии (`createDrivenSession`).
 */
export interface RecognitionDriver extends RecognitionReady {
  /** Сколько ждать слова после `conclude`, мс. */
  concludeTimeoutMs: number;
  open(events: DriverEvents): void;
  sendAudio(chunk: Uint8Array): void;
  /** Звук кончился, дай итоговые слова. Зовётся один раз и только если звук был. */
  conclude(): void;
  /** Ушёл ли звук сервису. */
  charged(): boolean;
  /** Длина сжатой записи. Сырой звук сессия считает сама. */
  recordingSeconds?(): number;
  close(): void;
}
