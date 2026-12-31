import type { StoredMessage } from "../conversation/types";

type Part = StoredMessage["parts"][number];

/** Вызов инструмента картинок из сохранённого ответа. */
export interface ImageRetryCall {
  toolCallId: string;
  state: string;
  input: unknown;
  output?: unknown;
}

/** Чем кончился повтор одного места. */
export type ImageRetryOutcome =
  /** `place` — итог вызова с новой картинкой: `call` прочитан прямо перед записью, соседние места могли измениться. */
  | { status: "ready"; place(call: ImageRetryCall): unknown }
  /** `retryable: false` — повторять бесполезно (отказ по содержанию описания). */
  | { status: "failed"; reason: string; retryable: boolean };

/** Кто умеет перерисовать одно место вызова картинок (пакет `@ykurilov/agent-chat-images`, `images.retry`). */
export interface ImageRetry {
  /** Инструмент, чьи вызовы повторяются. */
  toolName: string;
  /** Самый долгий повтор: дольше он не идёт, а запись «рисуется» от упавшего сервера не действует. */
  timeoutMs: number;
  /** Предел картинок на ответ: экран по нему прячет повтор мест сверх предела. Нет — предела нет. */
  maxImagesPerAnswer?: number;
  /**
   * `ready` — картинка есть, `retryable` — можно повторить, `final` — бесполезно, `none` — такого места нет.
   * `answerCalls` — все вызовы этого инструмента в ответе по порядку: предел картинок на них общий.
   */
  placeState(call: ImageRetryCall, number: number, answerCalls?: readonly ImageRetryCall[]): "ready" | "retryable" | "final" | "none";
  /** Нарисовать одно место: с теми же лимитами и учётом расхода, что обычный вызов. Обрыв `abortSignal` — исключение. */
  draw(request: { ownerId: string; chatId: string; call: ImageRetryCall; number: number; abortSignal: AbortSignal }): Promise<ImageRetryOutcome>;
}

/** Место картинки в ответе. */
export interface ImagePlaceRef {
  messageId: string;
  toolCallId: string;
  /** Номер картинки в вызове, с 1. */
  number: number;
}

/** Повтор места, как его видит экран (`metadata.imageRetries` ответа): идёт или снова не вышел. Вышел — записи нет. */
export interface ImageRetryView {
  toolCallId: string;
  number: number;
  state: "running" | "failed";
  reason?: string;
  retryable?: boolean;
  /** У идущего: дольше этого он не идёт, мс. Сервер упал — события об итоге не будет, экран перечитает историю сам. */
  expiresAfterMs?: number;
}

/** `started` — рисуется, `running` — уже рисует другое нажатие, `ready` — картинка уже есть. */
export interface ImageRetryStart {
  status: "started" | "running" | "ready";
}

/** `not_found` — такого места нет, `answer_busy` — ответ ещё не закончен, `not_retryable` — бесполезно, `unavailable` — повтор не подключён. */
export type ImageRetryErrorKind = "not_found" | "answer_busy" | "not_retryable" | "unavailable";

export class ImageRetryError extends Error {
  constructor(readonly kind: ImageRetryErrorKind) {
    super(`Повтор картинки не начат: ${kind}`);
    this.name = "ImageRetryError";
  }
}

const PART = "data-image-retry";

/** Запись о повторе в сохранённом ответе. Ни модели, ни частью ответа в браузер не уходит. */
export interface ImageRetryRecord extends ImageRetryView {
  /** Номер попытки: чужую запись итог не стирает. */
  attempt: string;
  /** До какого времени идущий повтор считается живым, мс. Прошло — сервер упал, места как до повтора. */
  until: number;
}

function recordOf(part: Part): ImageRetryRecord | undefined {
  const data = part.type === PART ? (part as { data?: unknown }).data : undefined;
  return typeof data === "object" && data !== null ? (data as ImageRetryRecord) : undefined;
}

const samePlace = (record: ImageRetryRecord, place: Pick<ImagePlaceRef, "toolCallId" | "number">) => record.toolCallId === place.toolCallId && record.number === place.number;

/** Действующая запись о повторе места; просроченная не считается. */
export function imageRetryRecordOf(parts: StoredMessage["parts"], place: Pick<ImagePlaceRef, "toolCallId" | "number">): ImageRetryRecord | undefined {
  const record = parts.map(recordOf).find((candidate) => candidate && samePlace(candidate, place));
  return record && (record.state === "failed" || record.until > Date.now()) ? record : undefined;
}

/** Повторы ответа для экрана. */
export function imageRetryViewsOf(parts: StoredMessage["parts"]): ImageRetryView[] {
  return parts.flatMap((part) => {
    const record = recordOf(part);
    if (!record || (record.state === "running" && record.until <= Date.now())) return [];
    const { toolCallId, number, state, reason, retryable, expiresAfterMs } = record;
    return [{ toolCallId, number, state, ...(reason !== undefined && { reason }), ...(retryable !== undefined && { retryable }), ...(state === "running" && expiresAfterMs !== undefined && { expiresAfterMs }) }];
  });
}

/** В ответе сейчас рисуется картинка: его копия её не получит. `copied` — части, которые копируются, если не все. */
export function hasRunningImageRetry(parts: StoredMessage["parts"], copied: StoredMessage["parts"] = parts): boolean {
  const calls = new Set(copied.map((part) => (part as { toolCallId?: string }).toolCallId));
  return imageRetryViewsOf(parts).some(({ state, toolCallId }) => state === "running" && calls.has(toolCallId));
}

/** Части без записей о повторах: для экрана, модели и копии ответа (копию повтор не дорисует). */
export function withoutImageRetries(parts: StoredMessage["parts"]): StoredMessage["parts"] {
  return parts.some((part) => part.type === PART) ? parts.filter((part) => part.type !== PART) : parts;
}

/** Запись места заменена новой; без `record` — убрана. Лежит в конце: номера остальных частей прежние. */
export function withImageRetryRecord(parts: StoredMessage["parts"], place: Pick<ImagePlaceRef, "toolCallId" | "number">, record?: ImageRetryRecord): StoredMessage["parts"] {
  const kept = parts.filter((part) => {
    const existing = recordOf(part);
    return !existing || !samePlace(existing, place);
  });
  return record ? [...kept, { type: PART, data: record } as Part] : kept;
}

/** Вызовы инструмента `toolName` по порядку. */
export function imageCallsOf(parts: StoredMessage["parts"], toolName: string): ImageRetryCall[] {
  return parts.flatMap((candidate) => {
    const part = candidate as Part & Partial<ImageRetryCall>;
    if (part.toolCallId === undefined || !isCall(candidate, toolName, part.toolCallId)) return [];
    return [{ toolCallId: part.toolCallId, state: String(part.state), input: part.input, ...(part.output !== undefined && { output: part.output }) }];
  });
}

/** Вызов инструмента `toolName` с этим id. */
export const imageCallOf = (parts: StoredMessage["parts"], toolName: string, toolCallId: string): ImageRetryCall | undefined =>
  imageCallsOf(parts, toolName).find((call) => call.toolCallId === toolCallId);

/** Вызов законченным, с новым итогом. */
export function withImageCallOutput(parts: StoredMessage["parts"], toolName: string, toolCallId: string, output: unknown): StoredMessage["parts"] {
  return parts.map((part) => {
    if (!isCall(part, toolName, toolCallId)) return part;
    const { errorText: _errorText, preliminary: _preliminary, ...rest } = part as Part & { errorText?: string; preliminary?: boolean };
    return { ...rest, state: "output-available", output } as Part;
  });
}

function isCall(part: Part, toolName: string, toolCallId: string): boolean {
  const call = part as { type: string; toolName?: string; toolCallId?: string };
  return call.toolCallId === toolCallId && (call.type === `tool-${toolName}` || (call.type === "dynamic-tool" && call.toolName === toolName));
}
