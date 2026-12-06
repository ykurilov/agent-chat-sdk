import type { FileUIPart } from "ai";
import type { AgentChatMessage } from "../chat-types";

/** Отметка поправки в частях сообщения: написано во время ответа (как у сервера, core: steering/turn-steering.ts). */
export const STEER_PART_TYPE = "data-agent-steer";

/** Поправка на экране: текст и файлы человека с отметкой поправки. */
export function correctionMessage(id: string, text: string, files: readonly FileUIPart[]): AgentChatMessage {
  const parts = [...files, ...(text.trim().length > 0 ? [{ type: "text" as const, text }] : []), { type: STEER_PART_TYPE, data: true }];
  return { id, role: "user", parts } as AgentChatMessage;
}

/**
 * Отметка в частях ответа: приложение доставило поправку во внешний ход, пока он шёл (core: steering/turn-steering.ts).
 * В данных — id поправки и копия её текста и файлов.
 */
export const DELIVERED_CORRECTION_PART_TYPE = "data-agent-steer-delivered";

/** Доставленная поправка в ответе: номер части-отметки и сама поправка (из ленты или из копии в отметке). */
export interface DeliveredCorrectionMark {
  index: number;
  messageId: string;
  parts: AgentChatMessage["parts"];
}

export function deliveredMarksOf(message: Pick<AgentChatMessage, "role" | "parts">): DeliveredCorrectionMark[] {
  if (message.role !== "assistant") return [];
  return message.parts.flatMap((part, index) => {
    if (part.type !== DELIVERED_CORRECTION_PART_TYPE) return [];
    const data = (part as { data?: { messageId?: unknown; parts?: unknown } }).data;
    return typeof data?.messageId === "string" ? [{ index, messageId: data.messageId, parts: Array.isArray(data.parts) ? (data.parts as AgentChatMessage["parts"]) : [] }] : [];
  });
}

export function deliveredCorrectionIdsOf(messages: readonly Pick<AgentChatMessage, "role" | "parts">[]): Set<string> {
  return new Set(messages.flatMap((message) => deliveredMarksOf(message).map((mark) => mark.messageId)));
}

/** Лента без доставленных поправок: их рисует ответ на месте доставки. Доставленных нет — тот же массив. */
export function withoutDeliveredCorrections<M extends Pick<AgentChatMessage, "id" | "role" | "parts">>(messages: readonly M[]): readonly M[] {
  const delivered = deliveredCorrectionIdsOf(messages);
  return delivered.size === 0 ? messages : messages.filter((message) => !delivered.has(message.id));
}

export function isCorrection(message: Pick<AgentChatMessage, "role" | "parts">): boolean {
  return message.role === "user" && message.parts.some((part) => part.type === STEER_PART_TYPE);
}

/**
 * Ответы, за которыми идёт поправка: агент закончил их на границе шага, чтобы взять поправку. Пустой такой ответ —
 * не «модель не дала ответа». Строка номеров через пробел: не меняется, пока не меняется состав.
 */
export function steeredAnswerIdsOf(feed: readonly AgentChatMessage[]): string {
  return feed.flatMap((message, index) => (message.role === "assistant" && feed[index + 1] && isCorrection(feed[index + 1]!) ? [message.id] : [])).join(" ");
}

/** Сообщение для `POST …/steer`: отметку поправки сервер ставит сам. */
export function outgoingCorrection(correction: AgentChatMessage): AgentChatMessage {
  return { ...correction, parts: correction.parts.filter((part) => part.type !== STEER_PART_TYPE) };
}

/**
 * Поправки после чтения истории: ждущие на сервере, затем свои, что ещё идут на сервер. Своя, которая уже в ленте
 * или среди ждущих, второй раз не показывается.
 */
export function correctionsAfterHistory(
  waiting: readonly AgentChatMessage[],
  shown: readonly AgentChatMessage[],
  own: readonly AgentChatMessage[],
  sendingIds: ReadonlySet<string>,
): AgentChatMessage[] {
  const known = new Set([...waiting, ...shown].map((message) => message.id));
  return [...waiting, ...own.filter((message) => sendingIds.has(message.id) && !known.has(message.id))];
}
