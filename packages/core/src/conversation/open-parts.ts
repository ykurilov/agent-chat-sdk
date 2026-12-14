import { sameMessageParts } from "../storage/chat-storage";
import type { AgentChatMessage } from "./types";

type MessagePart = AgentChatMessage["parts"][number];

/** Текст или рассуждение, ещё не дописанные: `state: "streaming"`. */
function isOpenPart(part: MessagePart): boolean {
  return (part.type === "text" || part.type === "reasoning") && (part as { state?: string }).state === "streaming";
}

/**
 * Недописанные текст и рассуждения — законченными (`state: "done"`). Ответ, который уже не идёт («Стоп», сбой, срок
 * хода, прерывание), не должен показывать живых частей: иначе экран тикает часами рассуждения вечно. Вызовы
 * инструментов здесь не трогаются: их закрывает `closeHangingToolCalls` со своими текстами. Нечего закрывать — тот же массив.
 */
export function closeOpenParts<Parts extends readonly MessagePart[]>(parts: Parts): Parts {
  if (!parts.some(isOpenPart)) return parts;
  return parts.map((part) => (isOpenPart(part) ? ({ ...part, state: "done" } as MessagePart) : part)) as unknown as Parts;
}

/**
 * Сообщение для чтения: у законченного ответа открытые части закрыты. Так читаются и ответы, записанные до закрытия
 * частей при записи (`status: "stopped"` с рассуждением `streaming`). Идущий ответ и ответ, ждущий подтверждения
 * (ход не закончен), — как записаны.
 */
export function withOpenPartsClosed<Message extends { status: string; parts: readonly MessagePart[] }>(message: Message): Message {
  if (message.status === "streaming" || message.status === "awaiting_approval") return message;
  const parts = closeOpenParts(message.parts);
  return parts === message.parts ? message : { ...message, parts };
}

/**
 * Сверка частей, прочитанных через хранилище (`expectedParts`), с записью в базе. Чтение закрывает открытые части у
 * законченного ответа, запись старых версий — нет: сравниваются обе стороны в закрытом виде.
 */
export function sameReadParts(stored: readonly MessagePart[], expected: readonly MessagePart[]): boolean {
  return sameMessageParts(closeOpenParts(stored) as MessagePart[], closeOpenParts(expected) as MessagePart[]);
}
