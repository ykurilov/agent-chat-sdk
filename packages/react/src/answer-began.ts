import { getToolName, isToolUIPart } from "ai";
import type { AgentChatMessage } from "./chat-types";
import { SUGGEST_REPLIES } from "./widgets/widget-view";

/**
 * Ответ начался: есть текст или работа — раздумье, вызов инструмента (кроме подсказок ответа), файл, событие приложения.
 * Не начался — остановлен или оборвался «до начала». Одно понимание для экрана и для диктора; `text` — видимый текст ответа.
 */
export function answerBegan(message: AgentChatMessage, text: string): boolean {
  if (text.trim().length > 0) return true;
  if (Object.keys(message.metadata?.thoughtTitles ?? {}).length > 0) return true;
  // Сжатая история приходит без содержимого частей: такая часть — работа, просто ещё не догружена.
  return message.parts.some((part, index) => {
    if (message.metadata?.historyDetails?.[index]) return true;
    if (part.type === "reasoning") return part.text.trim().length > 0;
    if (part.type === "file" || part.type === "data-app-event") return true;
    return isToolUIPart(part) && getToolName(part) !== SUGGEST_REPLIES;
  });
}

/**
 * Ответ закрыл общий срок хода сервера, а не «Стоп» человека: ядро пишет в ответ отметку `data-turn-timeout`. Она
 * приходит и в живом потоке, и из записи после перезагрузки. Смысл у неё есть только у остановленного ответа.
 */
export function closedByTurnTimeout(message: AgentChatMessage): boolean {
  return message.parts.some((part) => part.type === "data-turn-timeout");
}

/**
 * Ход дописала запасная модель: ядро пишет в ответ пометку `data-model-fallback` (модель, причина). При скрытой модели
 * пометка пустая. Нет пометки — `undefined`. Последняя пометка — модель, которая ответила.
 */
export function fallbackModelOf(message: { parts: ReadonlyArray<{ type: string }> }): { modelId?: string; reason?: string } | undefined {
  const mark = message.parts.findLast((part) => part.type === "data-model-fallback") as { data?: { modelId?: unknown; reason?: unknown } } | undefined;
  if (!mark) return undefined;
  const data = mark.data ?? {};
  return {
    ...(typeof data.modelId === "string" && { modelId: data.modelId }),
    ...(typeof data.reason === "string" && { reason: data.reason }),
  };
}
