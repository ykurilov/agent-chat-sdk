import type { ToolApprovalView } from "@ykurilov/agent-chat-react";
import { useChatLabels } from "@ykurilov/agent-chat-react";
import { Button } from "@ykurilov/rassvet";
import { useId, useRef } from "react";

type RequestedApproval = Extract<ToolApprovalView, { state: "requested" }>;

/**
 * Что агент хочет сделать, с какими данными и кнопки решения. Временно до п.46: `AgentQuestion` пакета не знает
 * «ответ уходит», сбоя и данных действия. Нажатая кнопка блокируется, поэтому фокус уходит на карточку.
 */
export function ToolApprovalCard({ name, input, approval }: { name: string; input: unknown; approval: RequestedApproval }) {
  const labels = useChatLabels();
  const headingId = useId();
  const cardRef = useRef<HTMLDivElement>(null);
  const entries = inputEntries(input);
  const decide = (decision: Parameters<RequestedApproval["onDecide"]>[0]) => {
    cardRef.current?.focus();
    approval.onDecide(decision);
  };
  return (
    <div ref={cardRef} role="group" aria-labelledby={headingId} tabIndex={-1} data-tool-state="awaiting-approval" className="rassvet-card">
      <p id={headingId} className="rassvet-loud">
        {labels.approvalRequested(name)}
      </p>
      {entries.length > 0 && (
        <dl data-approval-input="" tabIndex={0}>
          {entries.map(([field, value]) => (
            <div key={field}>
              <dt>{field}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      )}
      <div className="rassvet-row">
        <Button look="main" name={labels.approvalAllow} disabled={approval.pending} onPress={() => decide("allow")} />
        <Button name={labels.approvalDeny} disabled={approval.pending} onPress={() => decide("deny")} />
        {approval.canAlways && <Button look="quiet" name={labels.approvalAlways} disabled={approval.pending} onPress={() => decide("always")} />}
      </div>
      <p data-approval-waiting="" aria-live="polite" className="rassvet-hint">
        {approval.waitingForTurn ? labels.approvalWaitingForTurn : approval.pending ? labels.approvalWaiting : ""}
      </p>
      {approval.failed && (
        <p role="alert" className="rassvet-fault">
          {approval.failureText ?? labels.approvalFailed}
        </p>
      )}
    </div>
  );
}

/** Итог решения словами; пока решения нет — пусто. */
export function useDecisionMark(approval: ToolApprovalView | undefined): string {
  const labels = useChatLabels();
  if (!approval || approval.state === "requested") return "";
  if (approval.state === "allowed") return labels.approvalAllowedMark;
  return approval.state === "always" ? labels.approvalAlwaysMark : labels.approvalDeniedMark;
}

function inputEntries(input: unknown): [string, string][] {
  if (input === undefined || input === null) return [];
  if (typeof input !== "object" || Array.isArray(input)) return [["", String(JSON.stringify(input, null, 2))]];
  return Object.entries(input).map(([name, value]) => [name, typeof value === "string" ? value : (JSON.stringify(value, null, 2) ?? "")]);
}
