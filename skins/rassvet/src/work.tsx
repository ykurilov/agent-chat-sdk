import type { ChatSkin, HelperCallView, StepIcon, WorkStepsView } from "@ykurilov/agent-chat-react";
import { useChatLabels } from "@ykurilov/agent-chat-react";
import { ReplyText, Work } from "@ykurilov/rassvet";
import type { WorkStep } from "@ykurilov/rassvet";
import { useEffect, useRef, useState } from "react";
import type { ComponentProps, ReactNode } from "react";
import { ThinkingLine } from "./agent-message";
import { Disclosure } from "./disclosure";
import { stepIcon } from "./step-icon";
import { ToolApprovalCard, useDecisionMark } from "./tool-approval";

const workStep = ({ phrase, failed, icon }: { phrase: string; failed: boolean; icon?: StepIcon }): WorkStep => ({ name: phrase, failed, ...(icon && { icon: stepIcon(icon) }) });

/** Ход работы: живой список и итоговая строка — деталь `Work` пакета. */
export function RassvetWorkSteps(view: WorkStepsView) {
  const labels = useChatLabels();
  if (view.state === "live") {
    const completed = view.completed ?? [];
    return (
      <div data-work-live="">
        <span role="status" className="rassvet-aloud">
          {labels.workView.live(labels.workView.stepRunning)}
        </span>
        <div data-work-phrase="" aria-hidden="true">
          <Work steps={[...completed.map(workStep), workStep({ phrase: view.phrase, failed: false, ...(view.icon && { icon: view.icon }) })]} now={completed.length} />
        </div>
      </div>
    );
  }
  return (
    <div data-work-done="">
      <Work summary={labels.workView.stepsDone(view.count)} steps={(view.items ?? view.steps).map(workStep)} open={view.open} onTurn={view.onOpenChange} />
    </div>
  );
}

/** Рассуждения. Временно до п.44. */
export function RassvetReasoning({ text, streaming, durationMs, title, open, onOpenChange }: ComponentProps<ChatSkin["Reasoning"]>) {
  const labels = useChatLabels();
  const name = title ?? (durationMs === null ? labels.reasoningRunning : labels.reasoningDone(Math.max(1, Math.round(durationMs / 1000))));
  return (
    <div data-reasoning="">
      {streaming && <ThinkingLine from="step" />}
      <Disclosure name={name} open={open} onOpenChange={onOpenChange}>
        <ReplyText text={text} writing={streaming} />
      </Disclosure>
    </div>
  );
}

/** Одинаковые вызовы подряд одной строкой. Временно до п.45. */
export function RassvetToolCallGroup({ toolName, title, count, open, onOpenChange, children }: ComponentProps<NonNullable<ChatSkin["ToolCallGroup"]>>) {
  const labels = useChatLabels();
  const phrase = labels.toolDone(title?.trim() || toolName);
  return (
    <div data-tool-group="" role="group" aria-label={labels.toolRepeatedSpoken(phrase, count)}>
      <Disclosure name={labels.workView.stepRepeated(phrase, count)} open={open} onOpenChange={onOpenChange}>
        {children}
      </Disclosure>
    </div>
  );
}

/** Вызов инструмента строкой, вход и результат по нажатию. Временно до п.45. */
export function RassvetToolCallRow({ toolName, title, approval, state, input, output, errorText, open, onOpenChange, outputEdited }: ComponentProps<ChatSkin["ToolCallRow"]>) {
  const labels = useChatLabels();
  const shownName = title?.trim() || toolName;
  const name = state === "running" ? labels.toolRunning(shownName) : state === "done" ? labels.toolDone(shownName) : labels.toolError(shownName);
  const decisionMark = useDecisionMark(approval);
  const rowRef = useRef<HTMLDivElement>(null);
  const requested = approval?.state === "requested";
  const wasRequested = useRef(false);
  // Карточка исчезла вместе с нажатой кнопкой: без этого фокус упал бы на страницу.
  useEffect(() => {
    if (wasRequested.current && !requested && (!document.activeElement || document.activeElement === document.body)) {
      rowRef.current?.querySelector("button")?.focus();
    }
    wasRequested.current = requested;
  }, [requested]);
  return (
    <>
      {approval && (
        <span data-approval-outcome="" aria-live="polite" className="rassvet-aloud">
          {decisionMark}
        </span>
      )}
      {approval?.state === "requested" ? (
        <ToolApprovalCard name={title ?? toolName} input={input} approval={approval} />
      ) : (
        <div ref={rowRef} data-tool-state={state}>
          <Disclosure name={[name, outputEdited && labels.toolOutputEdited, decisionMark].filter(Boolean).join(", ")} open={open} onOpenChange={onOpenChange}>
            <pre>{`${toolName}(${input === undefined ? "" : format(input)})`}</pre>
            {state === "error" && <pre className="rassvet-fault">{errorText ?? ""}</pre>}
            {state === "done" && (isScreenshot(output) ? <Screenshot {...output} /> : <pre>{format(output)}</pre>)}
          </Disclosure>
        </div>
      )}
    </>
  );
}

const format = (value: unknown): string => (typeof value === "string" ? value : (JSON.stringify(value, null, 2) ?? ""));

interface ScreenshotOutput {
  pageUrl: string;
  screenshotUrl: string;
}

function isScreenshot(value: unknown): value is ScreenshotOutput {
  const record = value as Partial<ScreenshotOutput> | null;
  return typeof record?.pageUrl === "string" && typeof record.screenshotUrl === "string";
}

/** Только http(s) и data:image: остальные адреса не открываем. */
const drawableImage = /^(https?:\/\/|data:image\/(png|jpeg|gif|webp);base64,)/i;
const webPage = /^https?:\/\//i;

function Screenshot({ pageUrl, screenshotUrl }: ScreenshotOutput) {
  const labels = useChatLabels();
  const [failed, setFailed] = useState(false);
  return (
    <>
      {drawableImage.test(screenshotUrl) && !failed ? (
        <img src={screenshotUrl} alt={labels.screenshotAlt} loading="lazy" referrerPolicy="no-referrer" onError={() => setFailed(true)} />
      ) : (
        <p>{labels.screenshotUnavailable}</p>
      )}
      {webPage.test(pageUrl) ? (
        <a href={pageUrl} target="_blank" rel="noopener noreferrer">
          {pageUrl}
        </a>
      ) : (
        <p>{pageUrl}</p>
      )}
    </>
  );
}

/** Поручение помощнику. Временно до п.47. */
export function RassvetHelperCallRow({ name, title, task, steps, text, status, approval, approvalAction, errorText, open, onOpenChange }: HelperCallView) {
  const labels = useChatLabels();
  const shownName = title ?? name;
  const decisionMark = useDecisionMark(approval);
  return (
    <div data-helper-status={status}>
      <Disclosure name={[labels.notices.line(shownName, labels.helpers.status[status]), decisionMark].filter(Boolean).join(", ")} open={open} onOpenChange={onOpenChange}>
        <Section heading={labels.helpers.assigned}>{task}</Section>
        {steps.length > 0 && (
          <ol>
            {steps.map((step) =>
              step.kind === "text" ? (
                <li key={step.id}>{step.text}</li>
              ) : (
                <li key={step.id} data-step-state={step.state}>
                  {step.title ?? step.toolName}
                  {step.errorText && <span className="rassvet-fault"> {step.errorText}</span>}
                </li>
              ),
            )}
          </ol>
        )}
        {text && <Section heading={labels.helpers.returned}>{text}</Section>}
        {errorText && <p className="rassvet-fault">{errorText}</p>}
      </Disclosure>
      {approval?.state === "requested" && (
        <ToolApprovalCard name={approvalAction ? (approvalAction.title ?? approvalAction.toolName) : shownName} input={approvalAction?.input} approval={approval} />
      )}
    </div>
  );
}

function Section({ heading, children }: { heading: string; children: ReactNode }) {
  return (
    <div>
      <p className="rassvet-hint">{heading}</p>
      <p className="rassvet-said">{children}</p>
    </div>
  );
}
