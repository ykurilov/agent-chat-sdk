import type { FieldLabels, ToolApprovalView } from "@ykurilov/agent-chat-react";
import { fieldNameOf, useChatLabels } from "@ykurilov/agent-chat-react";
import type { ActionDetail, ApprovalAnswer } from "@ykurilov/rassvet";

/** Просьба или решение SDK → свойства детали `AgentApproval`; их же берёт плашка `AgentNotice` у фоновой задачи. */
export function approvalAnswerOf(approval: ToolApprovalView, details: ActionDetail[] = []): ApprovalAnswer {
  if (approval.state !== "requested") return { state: approval.state, details };
  return {
    state: approval.waitingForTurn ? "turnEnds" : approval.pending ? "sends" : "asks",
    onDecide: approval.onDecide,
    always: approval.canAlways,
    details,
    ...(approval.failed && { fault: approval.failureText ?? true }),
  };
}

/** Название действия для просьбы: готовое человеческое стоит целиком, имя инструмента продолжает «Агент хочет:». */
export function approvalNameOf(toolName: string, title: string | undefined): { action: string; title?: string } {
  const ready = title?.trim();
  return { action: toolName, ...(ready && { title: ready }) };
}

/** Данные действия: поле объекта — строка с названием (нет его — с ключом), остальное — одно данное без имени. Не текст показывается кодом. */
export function actionDetailsOf(input: unknown, fieldLabels?: FieldLabels): ActionDetail[] {
  if (input === undefined || input === null) return [];
  if (typeof input !== "object" || Array.isArray(input)) return [detailOf(input)];
  return Object.entries(input).map(([field, value]) => ({ name: fieldNameOf(field, fieldLabels), ...detailOf(value) }));
}

const detailOf = (value: unknown): ActionDetail => (typeof value === "string" ? { value } : { value: JSON.stringify(value, null, 2) ?? "", code: true });

/** Итог решения словами; пока решения нет — пусто. */
export function useDecisionMark(approval: ToolApprovalView | undefined): string {
  const labels = useChatLabels();
  if (!approval || approval.state === "requested") return "";
  if (approval.state === "allowed") return labels.approvalAllowedMark;
  return approval.state === "always" ? labels.approvalAlwaysMark : labels.approvalDeniedMark;
}
