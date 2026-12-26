import type { FormFieldView, WidgetView } from "@ykurilov/agent-chat-react";
import { useChatLabels } from "@ykurilov/agent-chat-react";
import { AgentQuestion, Button, Check, DayField, Fields, SelectField, TextField } from "@ykurilov/rassvet";
import type { QuestionState } from "@ykurilov/rassvet";
import { useId, useState } from "react";
import type { ReactNode } from "react";

/**
 * Виджеты агента. Выбор из вариантов — деталь `AgentQuestion` пакета; остальное собрано из его полей и кнопок
 * в простой рамке, временно до п.52. Тексты модели — только текстом.
 */
export function RassvetWidget(view: WidgetView) {
  switch (view.kind) {
    case "choice":
      return <Choice {...view} />;
    case "multi_choice":
      return <MultiChoice {...view} />;
    case "rating":
      return <Rating {...view} />;
    case "form":
      return <Form {...view} />;
    case "custom":
      return <Custom {...view} />;
  }
}

function Frame({ view, heading, hint, children }: { view: WidgetView; heading?: string; hint?: string; children: ReactNode }) {
  const labels = useChatLabels();
  const headingId = useId();
  return (
    <div role="group" data-widget="" aria-labelledby={heading ? headingId : undefined} className="rassvet-card">
      {heading && (
        <p id={headingId} className="rassvet-loud">
          {heading}
        </p>
      )}
      {children}
      {hint && <p className="rassvet-hint">{hint}</p>}
      {view.answeredByMessage && <p className="rassvet-hint">{labels.widgets.answeredByMessage}</p>}
      {view.failure && (
        <p role="alert" className="rassvet-fault">
          {view.failure}
        </p>
      )}
    </div>
  );
}

/** Вопрос с вариантами: деталь `AgentQuestion`, решённый остаётся в ленте. `pending` держится до первого куска продолжения. */
function Choice({ active, pending, answeredByMessage, onChoose, options, question, chosen, failure }: Extract<WidgetView, { kind: "choice" }>) {
  const state: QuestionState = pending ? "sends" : active ? "asks" : answeredByMessage ? "byMessage" : chosen !== undefined ? "answered" : "closed";
  return (
    <div data-widget="" className="rassvet-question">
      <AgentQuestion
        question={question}
        options={options.map((option) => ({ value: option, onPress: () => onChoose?.(option) }))}
        state={state}
        {...(chosen !== undefined && { chosen })}
        {...(failure && !pending && { fault: failure })}
      />
    </div>
  );
}

function MultiChoice(view: Extract<WidgetView, { kind: "multi_choice" }>) {
  const labels = useChatLabels();
  const [picked, setPicked] = useState<string[]>(view.chosen ?? []);
  const { onSubmit } = view;
  const shown = onSubmit ? picked : (view.chosen ?? []);
  return (
    <Frame view={view} heading={view.question} {...(view.active && { hint: labels.widgets.choose })}>
      {onSubmit && <p className="rassvet-hint">{labels.widgets.choiceRange(view.min, view.max)}</p>}
      {view.options.map((option) => (
        <Check
          key={option}
          name={option}
          checked={shown.includes(option)}
          disabled={!onSubmit || view.pending}
          onChange={(checked) => setPicked((current) => (checked ? [...current, option] : current.filter((other) => other !== option)))}
        />
      ))}
      {onSubmit && (
        <Button
          look="main"
          name={labels.widgets.submit}
          disabled={view.pending || picked.length < view.min || picked.length > view.max}
          onPress={() => onSubmit(view.options.filter((option) => picked.includes(option)))}
        />
      )}
    </Frame>
  );
}

function Rating(view: Extract<WidgetView, { kind: "rating" }>) {
  const labels = useChatLabels();
  const values = Array.from({ length: view.to - view.from + 1 }, (_, step) => view.from + step);
  return (
    <Frame view={view} heading={view.question} {...(view.active && { hint: labels.widgets.choose })}>
      <div className="rassvet-row">
        {view.fromLabel && <span className="rassvet-hint">{view.fromLabel}</span>}
        {values.map((value) => (
          <Button
            key={value}
            name={view.scale === "stars" ? labels.widgets.ratingStars(value, view.to) : String(value)}
            {...(view.value === value && { icon: "check" as const })}
            disabled={!view.onRate || view.pending}
            onPress={() => view.onRate?.(value)}
          />
        ))}
        {view.toLabel && <span className="rassvet-hint">{view.toLabel}</span>}
      </div>
    </Frame>
  );
}

function Form(view: Extract<WidgetView, { kind: "form" }>) {
  const labels = useChatLabels();
  const given = Object.fromEntries(Object.entries(view.values ?? {}).map(([name, value]) => [name, String(value)]));
  const [draft, setDraft] = useState<Record<string, string>>(given);
  const { onSubmit } = view;
  const shown = onSubmit ? draft : given;
  return (
    <Frame view={view} heading={view.title}>
      <Fields disabled={!onSubmit || view.pending}>
        {view.fields.map((field) => (
          <FormField key={field.name} field={field} value={shown[field.name] ?? ""} onChange={(value) => setDraft((current) => ({ ...current, [field.name]: value }))} />
        ))}
      </Fields>
      {onSubmit && <Button look="main" name={labels.widgets.formSubmit} disabled={view.pending} onPress={() => onSubmit(draft)} />}
    </Frame>
  );
}

function FormField({ field, value, onChange }: { field: FormFieldView; value: string; onChange: (value: string) => void }) {
  const labels = useChatLabels();
  const common = { name: field.label, value, onChange, ...(field.required && { note: labels.widgets.formRequired }), ...(field.error && { fault: field.error }) };
  if (field.kind === "select") {
    return <SelectField {...common} options={[{ value: "", name: "" }, ...(field.options ?? []).map((option) => ({ value: option, name: option }))]} />;
  }
  if (field.kind === "date") return <DayField {...common} {...(field.min !== undefined && { from: String(field.min) })} {...(field.max !== undefined && { to: String(field.max) })} />;
  return <TextField {...common} lines={field.multiline ? "many" : "one"} />;
}

function Custom(view: Extract<WidgetView, { kind: "custom" }>) {
  const labels = useChatLabels();
  return (
    <Frame view={view} {...(view.question && { heading: view.question })}>
      {view.content ?? <p>{labels.widgets.fallback}</p>}
    </Frame>
  );
}

/** Подсказки ответа кнопками. Временно до п.53. */
export function RassvetSuggestedReplies({ replies, onPick, disabled }: { replies: string[]; onPick: (text: string) => void; disabled: boolean }) {
  return (
    <div className="rassvet-row">
      {replies.map((reply) => (
        <Button key={reply} name={reply} disabled={disabled} onPress={() => onPick(reply)} />
      ))}
    </div>
  );
}
