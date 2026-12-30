import type { AnswerStatus, ChatSkin, ResolvedChatLabels } from "@ykurilov/agent-chat-react";
import { useChatLabels, useThinkingStatus } from "@ykurilov/agent-chat-react";
import { Button, Dialog, Reply, ReplyEnd, TextField, Work } from "@ykurilov/rassvet";
import type { ReplyTools } from "@ykurilov/rassvet";
import { Children, useCallback, useState } from "react";
import type { ComponentProps } from "react";
import { AnswerText } from "./answer-text";
import { versionsOf } from "./versions";

/** Чем закончился ответ: строка `ReplyEnd`. Ответ с ошибкой говорит о себе сам, в `notice`. */
function endOf({ status, empty, emptyText, timedOut, saysMore }: { status: AnswerStatus; empty: boolean; emptyText: string | undefined; timedOut: boolean; saysMore: boolean }, labels: ResolvedChatLabels): { how: "stopped" | "timedOut" | "broken" | "empty"; text: string } | undefined {
  const cause = status === "stopped" ? (timedOut ? "timedOut" : "stopped") : status === "interrupted" ? "broken" : undefined;
  if (emptyText) return saysMore ? undefined : { how: cause ?? "empty", text: emptyText };
  if (cause) return { how: cause, text: { timedOut: labels.answerTimedOut, stopped: labels.answerStopped, broken: labels.answerInterrupted }[cause] };
  return empty && emptyText === undefined && !saysMore ? { how: "empty", text: labels.answerEmpty } : undefined;
}

/** Ответ агента: деталь `Reply` пакета, действия и варианты — её ряд, чем кончился — строки `ReplyEnd`. */
export function RassvetAgentMessage({
  status,
  children,
  onCopy,
  empty,
  emptyText,
  onRetry,
  notice,
  branches,
  onRegenerate,
  voiceInterrupted,
  cutByLength,
  timedOut = false,
  fallbackModel,
  stepWaiting,
  onEdit,
  edited,
  undelivered,
  actions,
  continued,
  followsPrevious = false,
}: ComponentProps<ChatSkin["AgentMessage"]>) {
  const labels = useChatLabels();
  const [texts, setTexts] = useState(0);
  const announceText = useCallback((delta: 1 | -1) => setTexts((count) => count + delta), []);
  const streaming = status === "streaming";
  // Пока просьба ждёт решения, а слов ещё нет, действовать не над чем.
  const nothingYet = status === "awaiting_approval" && texts === 0;
  const hasParts = Children.toArray(children).length > 0;
  const textless = empty || emptyText !== undefined;
  const end = streaming ? undefined : endOf({ status, empty, emptyText, timedOut, saysMore: Boolean(notice) && !hasParts }, labels);
  const spokenTail = voiceInterrupted ? labels.voiceDialog.interruptedMark(voiceInterrupted.spokenTail) : "";
  const tools: ReplyTools = {
    ...(branches && { versions: versionsOf(branches) }),
    ...(!textless && !continued && { onCopy }),
    ...(onEdit && { onEdit }),
    // Повтор у строки `ReplyEnd` свой: тогда кнопку в ряду деталь убирает сама.
    ...(onRetry && { onRetry }),
    ...(onRegenerate && { onAgain: onRegenerate }),
  };

  return (
    <Reply continues={followsPrevious} {...(!streaming && !nothingYet && { tools })}>
      <AnswerText.Provider value={announceText}>{children}</AnswerText.Provider>
      {streaming && !hasParts && <ThinkingLine from="answer" />}
      {streaming && hasParts && stepWaiting && (
        <div data-step-waiting="">
          <ThinkingLine from="step" />
        </div>
      )}
      {notice}
      {end && <ReplyEnd {...end} {...(onRetry && { onAct: onRetry })} />}
      {cutByLength && <ReplyEnd how="cut" text={labels.answerCutByLength} />}
      {undelivered && <ReplyEnd how="undelivered" text={labels.answerUndelivered} />}
      {edited && <ReplyEnd how="edited" text={labels.answerEdited} />}
      {/* Запасная модель и перебитая озвучка — временно до п.23. */}
      {fallbackModel && (
        <p data-fallback-model="" title={fallbackModel.reason} className="rassvet-hint">
          {fallbackModel.name ? `${labels.answeredByFallbackModel}: ${fallbackModel.name}` : labels.answeredByFallbackModel}
        </p>
      )}
      {spokenTail && <p className="rassvet-hint">{spokenTail}</p>}
      {/* Действия приложения — временно до п.20. */}
      {!streaming && actions && actions.length > 0 && (
        <div className="rassvet-row">
          {actions.map((action) => (
            <Button key={action.id} look="quiet" name={action.label} working={action.busy} onPress={action.onRun} />
          ))}
        </div>
      )}
    </Reply>
  );
}

/** Агент думает, показать пока нечего: шаг `Work` со сменяющейся фразой. Время рядом — временно до п.27. */
export function ThinkingLine({ from }: { from: "answer" | "step" }) {
  const labels = useChatLabels();
  const { phrase, elapsed } = useThinkingStatus(true, { from });
  return (
    <div data-thinking-status="" role="status" className="rassvet-live">
      <span className="rassvet-aloud">{labels.reasoningRunning}</span>
      <div aria-hidden="true">
        <Work steps={[{ name: labels.reasoningRunning, phrase, doing: "think" }]} now={0} />
      </div>
      <span aria-hidden="true" className="rassvet-hint">
        {elapsed}
      </span>
    </div>
  );
}

/** Окно правки ответа: деталь `Dialog` пакета. */
export function RassvetAnswerTextEditor({ value, onValueChange, onSave, onCancel, canSave, saving, error, fields }: ComponentProps<NonNullable<ChatSkin["AnswerTextEditor"]>>) {
  const labels = useChatLabels();
  return (
    <Dialog
      name={labels.editAnswer}
      onClose={() => !saving && onCancel()}
      actions={[
        { name: labels.cancelEdit, disabled: saving, onPress: onCancel },
        { name: labels.answerEditSave, main: true, disabled: !canSave, working: saving, onPress: onSave },
      ]}
    >
      <fieldset disabled={saving} className="rassvet-bare">
        <TextField name={labels.editAnswer} lines="many" value={value} onChange={onValueChange} />
        {fields}
      </fieldset>
      {error && (
        <p role="alert" className="rassvet-fault">
          {error}
        </p>
      )}
    </Dialog>
  );
}
