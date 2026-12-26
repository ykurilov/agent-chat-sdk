import type { AgentNoticeViewProps, ChatSkin, ErrorNoticeKind, StaffMessageView, TaskCardView } from "@ykurilov/agent-chat-react";
import { useChatLabels } from "@ykurilov/agent-chat-react";
import { Button, ReplyFailure, ReplyText, RoomLine, TalkLine } from "@ykurilov/rassvet";
import type { ReplyFailureProps } from "@ykurilov/rassvet";
import type { ComponentProps } from "react";
import { Disclosure } from "./disclosure";
import { ToolApprovalCard, useDecisionMark } from "./tool-approval";

const failureKinds: Record<ErrorNoticeKind, ReplyFailureProps["kind"]> = {
  overloaded: "overload",
  rate_limited: "limit",
  insufficient_funds: "limit",
  too_many_turns: "limit",
  signed_out: "access",
  invalid_key: "access",
  forbidden_origin: "access",
  no_reply: "other",
  context_overflow: "other",
  other: "other",
};

/**
 * Сбой ответа: деталь `ReplyFailure`. У SDK одна фраза, она и стоит заголовком, без пояснения.
 */
export function RassvetErrorNotice({ kind, text, onRetry }: ComponentProps<ChatSkin["ErrorNotice"]>) {
  const labels = useChatLabels();
  return (
    <div data-error-kind={kind}>
      <ReplyFailure kind={failureKinds[kind]} title={text ?? labels.errors[kind]} {...(onRetry && { onRetry })} />
    </div>
  );
}

/** Связь с сервером: строка `TalkLine` пакета. */
export function RassvetConnectionNotice({ state, onRetry }: ComponentProps<ChatSkin["ConnectionNotice"]>) {
  const labels = useChatLabels();
  const reconnecting = state === "reconnecting";
  return (
    <div data-connection-state={state}>
      <TalkLine about={reconnecting ? "reconnects" : "offline"} text={reconnecting ? labels.reconnecting : labels.connectionLost} {...(onRetry && { onRetry })} />
    </div>
  );
}

/** Граница сжатой истории: черта — деталь пакета, раскрытие сводки временно до п.49. */
export function RassvetCompactionDivider({ summary, open, onOpenChange }: ComponentProps<ChatSkin["CompactionDivider"]>) {
  const labels = useChatLabels();
  return (
    <div data-compaction-divider="">
      {summary === "" ? (
        <RoomLine name={labels.historyCompacted} />
      ) : (
        <Disclosure name={labels.historyCompacted} open={open} onOpenChange={onOpenChange}>
          <p className="rassvet-hint">{labels.historyCompactedHint}</p>
          <ReplyText text={summary} />
        </Disclosure>
      )}
    </div>
  );
}

export function RassvetServiceLine({ text }: { text: string }) {
  return (
    <div data-service-line="">
      <RoomLine name={text} />
    </div>
  );
}

/** Лимит. Временно до п.50. Без текста — пустая область для диктора, места не занимает. */
export function RassvetSpendingNotice({ id, state, text }: ComponentProps<NonNullable<ChatSkin["SpendingNotice"]>>) {
  return (
    <div id={id} role="status" tabIndex={-1} {...(state === "none" ? { "data-spending-empty": "" } : { "data-spending-state": state, className: "rassvet-card" })}>
      {text}
    </div>
  );
}

/** Временно до п.51. */
export function RassvetChatClosedNotice({ id, code, message }: ComponentProps<NonNullable<ChatSkin["ChatClosedNotice"]>>) {
  return (
    <div id={id} role="status" tabIndex={-1} data-closed-code={code} className="rassvet-card">
      {message}
    </div>
  );
}

/** Ответ сотрудника. Временно до п.49: `RoomMessage` пакета требует время, а договор его не даёт. */
export function RassvetStaffMessage({ text, staffName }: StaffMessageView) {
  const labels = useChatLabels();
  return (
    <div data-staff-message="" className="rassvet-card">
      <p className="rassvet-hint">{labels.notices.staffSaid(staffName)}</p>
      <p className="rassvet-said">{text}</p>
    </div>
  );
}

const noticeLabel = {
  task_done: "taskDone",
  task_failed: "taskFailed",
  task_canceled: "taskCanceled",
  task_interrupted: "taskInterrupted",
  task_timed_out: "taskTimedOut",
  task_awaiting_approval: "taskAwaitingApproval",
  conversation_started: "conversationStarted",
} as const;

/** Служебное сообщение о фоновой задаче. Временно до п.49. */
export function RassvetAgentNotice({ kind, title, result, errorText, approval }: AgentNoticeViewProps) {
  const labels = useChatLabels();
  const decisionMark = useDecisionMark(approval);
  return (
    <div role="note" data-notice-kind={kind} className="rassvet-card">
      <p className="rassvet-hint">
        {labels.notices[noticeLabel[kind]]} {title && <span className="rassvet-loud">{title}</span>} {decisionMark}
      </p>
      {result && <p className="rassvet-said">{result}</p>}
      {errorText && <p className="rassvet-fault">{errorText}</p>}
      {approval?.state === "requested" && <ToolApprovalCard name={title} input={undefined} approval={approval} />}
    </div>
  );
}

const finishedTask = (status: TaskCardView["status"]) => !["queued", "running", "awaiting_approval"].includes(status);

/** Фоновая задача. Временно до п.48. */
export function RassvetTaskCard({ id, title, status, elapsedMs, onCancel, canceling }: TaskCardView) {
  const labels = useChatLabels();
  return (
    <div role="group" aria-label={title} data-task-id={id} data-task-status={status} className="rassvet-card rassvet-row">
      <span className="rassvet-loud">{title}</span>
      <span className="rassvet-hint">
        {labels.tasks.status[status]} · {labels.tasks.elapsed(elapsedMs, finishedTask(status))}
      </span>
      {onCancel && <Button look="quiet" name={canceling ? labels.tasks.canceling : labels.tasks.cancel} disabled={canceling} onPress={onCancel} />}
    </div>
  );
}
