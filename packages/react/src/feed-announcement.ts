import { isToolUIPart } from "ai";
import { useState } from "react";
import { answerBegan, closedByTurnTimeout } from "./answer-began";
import { messageText } from "./chat-types";
import { isCorrection, withoutDeliveredCorrections } from "./steering/corrections";
import { voiceAnswerIds } from "./voice-turn";
import { widgetCallOf } from "./widgets/widget-view";
import { withoutMarkdown } from "./without-markdown";
import type { AgentChatMessage } from "./chat-types";
import { customErrorText, useChatLabels } from "./labels";
import type { ResolvedChatLabels } from "./labels";

/*
 * Что прочитает экранный диктор, когда ответ закончился во вкладке. Сама лента для дикторов
 * молчит (`aria-live="off"`): иначе окно ленты зачитывало бы каждое сообщение, которое оно
 * дорисовывает при прокрутке.
 */

/**
 * Текст для диктора: пустой при открытии чата, итог ответа — когда ответ перешёл из «идёт» в
 * итоговое состояние. Когда начинается новый ответ, текст обнуляется: так одинаковые итоги
 * подряд («Остановлено» дважды) озвучиваются оба раза. `resetKey` (id чата) тоже обнуляет текст.
 * `spokenAnswer` — настройка скина: текст ответа до снятия разметки, уже без того, что скин прячет на экране.
 */
export function useFeedAnnouncement(messages: AgentChatMessage[], busy: boolean, resetKey?: string, spokenAnswer?: (markdown: string) => string): string {
  const labels = useChatLabels();
  // Прошлые `busy` и `resetKey` хранятся в состоянии и сравниваются прямо при рендере: итог появляется
  // в том же кадре, в котором ответ закончился, а не в следующем после эффекта.
  const [seen, setSeen] = useState({ busy, resetKey, announcement: "" });
  let current = seen;
  if (seen.resetKey !== resetKey) {
    // Чат сменился: итог прежнего чата и его «идёт ответ» к новому чату не относятся.
    current = { busy, resetKey, announcement: "" };
  } else if (seen.busy !== busy) {
    // Начался новый ответ: текст прошлого убираем, иначе такой же итог (например «Остановлено») не прозвучит снова.
    current = { busy, resetKey, announcement: busy ? "" : announcementFor(messages, labels, spokenAnswer) };
  }
  if (current !== seen) setSeen(current);
  return current.announcement;
}

function announcementFor(messages: AgentChatMessage[], labels: ResolvedChatLabels, spokenAnswer?: (markdown: string) => string): string {
  const answer = messages.findLast((message) => message.role === "assistant");
  if (!answer) return "";
  const status = answer.metadata?.status ?? "complete";
  if (status === "error") return customErrorText(labels, answer.metadata?.error) ?? labels.errors[answer.metadata?.error?.kind ?? "other"];
  const text = messageText(answer, { voiceAnswer: voiceAnswerIds(messages).has(answer.id) });
  // «До начала» — то же понимание, что у экрана (`answerBegan`).
  const began = answerBegan(answer, text);
  // Закрыл срок хода, а не человек: «модель не ответила вовремя» / «оборван по времени», не «остановлено».
  if (status === "stopped" && closedByTurnTimeout(answer)) return began ? labels.answerTimedOut : labels.answerTimedOutEmpty;
  if (status === "stopped") return began ? labels.answerStopped : labels.answerStoppedEmpty;
  if (status === "interrupted") return began ? labels.answerInterrupted : labels.answerInterruptedEmpty;
  if (status === "awaiting_approval") return widgetQuestionOf(answer, labels) ?? labels.approvalAnnouncement;
  // Скин мог спрятать часть ответа на экране (`ChatSkin.spokenAnswer`): диктор читает то же, что видит человек.
  const spoken = withoutMarkdown(spokenAnswer ? spokenAnswer(text) : text);
  if (spoken.trim().length > 0) return spoken;
  // Законченный без текста и закрытый ради поправки: продолжение — следующий ответ, итога ещё нет.
  const last = withoutDeliveredCorrections(messages).at(-1);
  // Ответ — вопрос виджетом (в том числе закрытый сообщением человека): модель ответила, «не дала ответа» — неправда.
  return (last && isCorrection(last)) || askedByWidget(answer) ? "" : labels.answerEmpty;
}

/** В ответе есть вопрос агента виджетом (свои виджеты страницы здесь не известны — только стандартные и закрытые сообщением). */
function askedByWidget(answer: AgentChatMessage): boolean {
  return answer.parts.some((part) => {
    if (!isToolUIPart(part)) return false;
    const call = widgetCallOf(part, { awaitingHere: false, customNames: NO_CUSTOM_WIDGETS });
    return call !== null && call !== "hidden";
  });
}

const NO_CUSTOM_WIDGETS: ReadonlySet<string> = new Set();

/** Ход остановился на вопросе агента (ждущий виджет): диктор слышит «Агент задал вопрос» и сам вопрос (FR-021). */
function widgetQuestionOf(answer: AgentChatMessage, labels: ResolvedChatLabels): string | null {
  const waiting = answer.parts.find((part) => {
    const tool = part as { type: string; state?: string; approval?: unknown };
    return (tool.type.startsWith("tool-") || tool.type === "dynamic-tool") && tool.state === "input-available" && tool.approval === undefined;
  });
  if (!waiting) return null;
  const input = (waiting as { input?: { question?: unknown; title?: unknown } }).input;
  const question = typeof input?.question === "string" ? input.question : typeof input?.title === "string" ? input.title : "";
  return question.trim().length > 0 ? `${labels.widgets.asked}: ${question}` : labels.widgets.asked;
}
