import type { MemorySkin } from "@ykurilov/agent-chat-react";
import { useChatLabels } from "@ykurilov/agent-chat-react";
import { Button, Dialog, IconButton } from "@ykurilov/rassvet";
import { createElement, useEffect, useId, useRef } from "react";
import type { ComponentProps, KeyboardEvent } from "react";

/** Экран памяти. Временно до п.58: своего вида в пакете нет, здесь его кнопки и окна в простой разметке. */
export function RassvetMemoryScreen({ status, counts, onAdd, onClearAll, onRetry, error, newNoteEditor, merges, confirm, children }: ComponentProps<MemorySkin["MemoryScreen"]>) {
  const labels = useChatLabels();
  const headingId = useId();
  return (
    <section aria-labelledby={headingId} className="rassvet-column rassvet-memory">
      <h2 id={headingId}>{labels.memoryHeading}</h2>
      {counts && <p className="rassvet-hint">{labels.memoryCount(counts.total, counts.limit)}</p>}
      {counts && counts.shown < counts.total && <p className="rassvet-hint">{labels.memoryShownHint(counts.shown, counts.total)}</p>}
      <div className="rassvet-row">
        {onAdd && <Button look="main" icon="plus" name={labels.memoryAdd} onPress={onAdd} />}
        {onClearAll && <Button icon="bin" name={labels.memoryClearAll} onPress={onClearAll} />}
      </div>
      {error && (
        <p role="alert" className="rassvet-fault">
          {error}
        </p>
      )}
      {newNoteEditor}
      {status === "loading" && <p role="status">{labels.memoryLoading}</p>}
      {status === "error" && (
        <div role="alert" className="rassvet-row">
          <p className="rassvet-fault">{labels.memoryLoadFailed}</p>
          {onRetry && <Button icon="retry" name={labels.retry} onPress={onRetry} />}
        </div>
      )}
      {status === "empty" && <p>{labels.memoryEmpty}</p>}
      {status === "unavailable" && <p>{labels.memoryUnavailable}</p>}
      {status === "ready" && children}
      {status === "ready" && merges && (
        <section aria-label={labels.memoryMergesHeading}>
          <h3>{labels.memoryMergesHeading}</h3>
          {merges}
        </section>
      )}
      {confirm}
    </section>
  );
}

export function RassvetMemoryGroup({ name, depth, count, children }: ComponentProps<MemorySkin["MemoryGroup"]>) {
  const labels = useChatLabels();
  return (
    <section role="group" aria-label={labels.memoryGroupLabel(name, count)} className="rassvet-memory-group">
      {createElement(`h${Math.min(depth + 3, 6)}`, null, name)}
      {children}
    </section>
  );
}

export function RassvetMemoryNoteRow({ content, onEdit, onDelete }: ComponentProps<MemorySkin["MemoryNoteRow"]>) {
  const labels = useChatLabels();
  return (
    <div className="rassvet-row">
      <p className="rassvet-said">{content}</p>
      <IconButton name={labels.memoryEditNote(content)} icon="brush" disabled={!onEdit} onPress={() => onEdit?.()} />
      <IconButton name={labels.memoryDeleteNote(content)} icon="bin" disabled={!onDelete} onPress={() => onDelete?.()} />
    </div>
  );
}

/** Enter в разделе и Ctrl/⌘+Enter в тексте сохраняют, Escape отменяет. Поля свои: у полей пакета нет клавиш и фокуса. */
export function RassvetMemoryNoteEditor({ mode, path, content, onPathChange, onContentChange, onSave, onCancel, canSave, pending, errors }: ComponentProps<MemorySkin["MemoryNoteEditor"]>) {
  const labels = useChatLabels();
  const ids = useId();
  const pathRef = useRef<HTMLInputElement>(null);
  const contentRef = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (mode === "create") {
      pathRef.current?.focus();
      return;
    }
    const field = contentRef.current;
    field?.focus();
    field?.setSelectionRange(field.value.length, field.value.length);
    // Только при открытии: дальше фокус ведёт человек.
  }, []);
  const save = () => {
    if (canSave && !pending) onSave();
  };
  const onKeyDown = (event: KeyboardEvent, saves: boolean) => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      onCancel();
    } else if (event.key === "Enter" && saves && !event.nativeEvent.isComposing) {
      event.preventDefault();
      save();
    }
  };
  return (
    <div role="group" aria-label={mode === "create" ? labels.memoryNewNoteTitle : labels.memoryEditNoteTitle} className="rassvet-card rassvet-editor">
      <label htmlFor={`${ids}-path`}>{labels.memoryPathField}</label>
      <input
        ref={pathRef}
        id={`${ids}-path`}
        value={path}
        aria-invalid={errors.path ? true : undefined}
        aria-describedby={`${ids}-path-about`}
        onChange={(event) => onPathChange(event.target.value)}
        onKeyDown={(event) => onKeyDown(event, true)}
      />
      <p id={`${ids}-path-about`} className={errors.path ? "rassvet-fault" : "rassvet-hint"}>
        {errors.path ?? labels.memoryPathHint}
      </p>
      <label htmlFor={`${ids}-content`}>{labels.memoryContentField}</label>
      <textarea
        ref={contentRef}
        id={`${ids}-content`}
        rows={3}
        value={content}
        aria-invalid={errors.content ? true : undefined}
        aria-describedby={`${ids}-content-about`}
        onChange={(event) => onContentChange(event.target.value)}
        onKeyDown={(event) => onKeyDown(event, event.ctrlKey || event.metaKey)}
      />
      <p id={`${ids}-content-about`} className="rassvet-fault">
        {errors.content}
      </p>
      {errors.form && (
        <p role="alert" className="rassvet-fault">
          {errors.form}
        </p>
      )}
      <div className="rassvet-row">
        <Button name={labels.memoryCancel} onPress={onCancel} />
        <Button look="main" name={labels.memorySave} disabled={!canSave} working={pending} onPress={save} />
      </div>
    </div>
  );
}

export function RassvetMemoryMerge({ finishedAt, groups, revertible, onRevert }: ComponentProps<MemorySkin["MemoryMerge"]>) {
  const labels = useChatLabels();
  const when = labels.memoryMergeDate(new Date(finishedAt));
  return (
    <article className="rassvet-card">
      <p className="rassvet-hint">{when}</p>
      {groups.map((group) => (
        <div key={group.after} role="group">
          <p className="rassvet-hint">{labels.memoryMergeBefore}</p>
          <ul>
            {group.before.map((text, index) => (
              <li key={`${index}-${text}`}>{text}</li>
            ))}
          </ul>
          <p className="rassvet-hint">{labels.memoryMergeAfter}</p>
          <p>{group.after}</p>
        </div>
      ))}
      {revertible ? (
        <div role="group" aria-label={labels.memoryMergeRevertFor(when)}>
          <Button icon="retry" name={labels.memoryMergeRevert} disabled={!onRevert} onPress={() => onRevert?.()} />
        </div>
      ) : (
        <p className="rassvet-hint">{labels.memoryMergeNotRevertible}</p>
      )}
    </article>
  );
}

/** Подтверждение — деталь `Dialog` пакета. */
export function RassvetMemoryConfirm({ target, pending, error, onConfirm, onCancel }: ComponentProps<MemorySkin["MemoryConfirm"]>) {
  const labels = useChatLabels();
  const note = target.kind === "note";
  return (
    <Dialog
      name={note ? labels.memoryDeleteTitle : labels.memoryClearTitle}
      onClose={onCancel}
      actions={[
        { name: labels.memoryConfirmCancel, onPress: onCancel },
        { name: note ? labels.memoryConfirmDelete : labels.memoryConfirmClear, main: true, working: pending, onPress: onConfirm },
      ]}
    >
      <p>{target.kind === "note" ? labels.memoryDeleteBody(target.content) : labels.memoryClearBody(target.total)}</p>
      {error && (
        <p role="alert" className="rassvet-fault">
          {error}
        </p>
      )}
    </Dialog>
  );
}
