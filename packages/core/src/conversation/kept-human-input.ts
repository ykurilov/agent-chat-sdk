import { DENIED_BY_USER_REASON, INTERRUPTED_REASON, RESULT_UNKNOWN_REASON, denyPendingApprovals, toolNameOfPart } from "../tool-approval/approval-parts";
import { ANSWERED_BY_MESSAGE } from "../widgets/pending-widgets";
import { partsForContinuation } from "./hanging-tool-calls";
import type { AgentChatMessage } from "./types";

type MessagePart = AgentChatMessage["parts"][number];

interface ToolPartView {
  type: string;
  state?: string;
  output?: unknown;
  approval?: { id?: string; approved?: boolean; reason?: string };
}

const isToolPart = (part: MessagePart): boolean => part.type.startsWith("tool-") || part.type === "dynamic-tool";
const ANSWERED_BY_MESSAGE_JSON = JSON.stringify(ANSWERED_BY_MESSAGE);

/**
 * Ввод человека внутри ответа: ответ в ждущем виджете (`widgetNames`) или его решение по запросу подтверждения
 * («Разрешить», «Всегда», «Отклонить»). Виджет, закрытый сообщением человека, — не ввод в ответе: сообщение лежит
 * следом отдельно. Отказы, которые поставил SDK (ход прерван, человек промолчал), — тоже не ввод.
 */
export function isHumanInputPart(part: MessagePart, widgetNames: ReadonlySet<string>): boolean {
  if (!isToolPart(part)) return false;
  const { state, output, approval } = part as ToolPartView;
  if (widgetNames.has(toolNameOfPart(part))) return state === "output-available" && JSON.stringify(output) !== ANSWERED_BY_MESSAGE_JSON;
  if (!approval?.id) return false;
  // «Стоп» после «Разрешить» пишет отказ с `RESULT_UNKNOWN_REASON`, но решение — человека, и действие могло выполниться.
  return approval.approved === true || approval.reason === DENIED_BY_USER_REASON || approval.reason === RESULT_UNKNOWN_REASON;
}

/**
 * Что переносит «Переделать» из ответа `parts` в новую версию: шаги до шага с последним вводом человека
 * включительно (`isHumanInputPart`) — вопросы агента, ответы и решения человека, выполненные вызовы. Текст после
 * последнего законченного вызова не переносится: модель напишет дальше заново. Вызовы без результата закрыты, запросы
 * без результата — отказом, разрешённые человеком без результата — «разрешено, результат неизвестен». Ввода человека нет — `null`: ответ переделывается с нуля.
 */
export function partsKeptOnRegenerate(
  parts: readonly MessagePart[],
  widgetNames: ReadonlySet<string>,
  options: { sameModel: boolean },
): MessagePart[] | null {
  let lastInput = -1;
  parts.forEach((part, index) => {
    if (isHumanInputPart(part, widgetNames)) lastInput = index;
  });
  if (lastInput < 0) return null;
  // Шаг кончается перед следующим началом шага: записи состояния и события после ответа человека остаются.
  const nextStep = parts.findIndex((part, index) => index > lastInput && part.type === "step-start");
  const upToInput = parts.slice(0, nextStep < 0 ? parts.length : nextStep);
  const kept = partsForContinuation(denyPendingApprovals(upToInput, INTERRUPTED_REASON, RESULT_UNKNOWN_REASON), options);
  return kept && kept.map(allowedWithUnknownResult);
}

/**
 * Разрешённый человеком вызов, оборванный до результата: «Стоп» пишет его отказом с `RESULT_UNKNOWN_REASON`. В новой
 * версии он остаётся разрешённым, а итог — ошибкой с той же причиной: человек видит своё «Разрешить», модель — что
 * результат неизвестен.
 */
function allowedWithUnknownResult(part: MessagePart): MessagePart {
  if (!isToolPart(part)) return part;
  const { state, approval } = part as ToolPartView;
  if (state !== "output-denied" || approval?.reason !== RESULT_UNKNOWN_REASON) return part;
  return { ...part, state: "output-error", errorText: RESULT_UNKNOWN_REASON, approval: { id: approval.id, approved: true } } as MessagePart;
}
