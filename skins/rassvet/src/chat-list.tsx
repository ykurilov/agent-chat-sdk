import type { ChatListSkin } from "@ykurilov/agent-chat-react";
import { useChatLabels } from "@ykurilov/agent-chat-react";
import { Button, Dialog, IconButton, Menu } from "@ykurilov/rassvet";
import { useEffect, useRef, useState } from "react";
import type { ComponentProps } from "react";
import { useScreenQuery } from "./screen-width";

/** Список чатов. Временно до п.37: строки `PickList` пакета без меню, пометок и переименования на месте. */
export function RassvetChatList({ status, items, onSelect, onCreate, creating, onRename, onRequestDelete, deleteRequest, error, onRetry }: ComponentProps<ChatListSkin["ChatList"]>) {
  const labels = useChatLabels();
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const listRef = useRef<HTMLUListElement>(null);
  /** Чат, чья строка получит фокус, когда поле переименования уйдёт. */
  const focusRowOf = useRef<string | null>(null);
  useEffect(() => {
    if (renamingId !== null || focusRowOf.current === null) return;
    const chatId = focusRowOf.current;
    focusRowOf.current = null;
    // Не сразу: Enter ещё дожимается на поле, и кнопка приняла бы его за своё нажатие.
    const timer = setTimeout(() => {
      const row = [...(listRef.current?.querySelectorAll<HTMLElement>("[data-chat-id]") ?? [])].find((element) => element.dataset.chatId === chatId);
      row?.querySelector<HTMLElement>("button")?.focus();
    }, 0);
    return () => clearTimeout(timer);
  }, [renamingId]);

  return (
    <nav aria-label={labels.chatListHeading} className="rassvet-list">
      <Button icon="plus" name={labels.chatListNewChat} disabled={creating} onPress={onCreate} />
      {status === "loading" && <p className="rassvet-hint">{labels.chatListLoading}</p>}
      {error && (
        <p role="alert" className="rassvet-fault">
          {error}
        </p>
      )}
      {onRetry && <Button look="quiet" icon="retry" name={labels.retry} onPress={onRetry} />}
      <ul ref={listRef}>
        {items.map((item) => {
          const title = item.title ?? labels.chatListUntitled;
          return (
            <li key={item.id} data-chat-id={item.id}>
              {renamingId === item.id ? (
                <RenameField
                  title={item.title ?? ""}
                  onDone={(next, keepFocus) => {
                    if (keepFocus) focusRowOf.current = item.id;
                    setRenamingId(null);
                    if (next !== undefined) onRename(item.id, next);
                  }}
                />
              ) : (
                <>
                  <button type="button" aria-current={item.active ? "true" : undefined} onClick={() => onSelect(item.id)}>
                    {title}
                  </button>
                  {item.origin && (
                    <span data-chat-origin={item.origin} className="rassvet-hint">
                      {labels.chatListOrigin[item.origin]}
                    </span>
                  )}
                  {item.closed && (
                    <span data-chat-closed={item.closed.code} title={item.closed.message} className="rassvet-hint">
                      {labels.chatListClosed}
                    </span>
                  )}
                  <Menu
                    name={labels.chatListRowMenu(title)}
                    button={{ icon: "more" }}
                    items={[
                      { name: labels.chatListRename, icon: "brush", onPress: () => setRenamingId(item.id) },
                      { name: labels.chatListDelete, icon: "bin", onPress: () => onRequestDelete(item.id) },
                    ]}
                  />
                </>
              )}
            </li>
          );
        })}
      </ul>
      {deleteRequest && (
        <Dialog
          name={labels.chatListDeleteTitle}
          onClose={deleteRequest.onCancel}
          actions={[
            { name: labels.chatListDeleteCancel, onPress: deleteRequest.onCancel },
            { name: labels.chatListDeleteConfirm, main: true, working: deleteRequest.pending, onPress: deleteRequest.onConfirm },
          ]}
        >
          <p>{labels.chatListDeleteBody(deleteRequest.title)}</p>
        </Dialog>
      )}
    </nav>
  );
}

/** Enter и уход из поля сохраняют, Escape отменяет. Пустое и прежнее название не уходит. Временно до п.37. */
function RenameField({ title, onDone }: { title: string; onDone: (title: string | undefined, keepFocus: boolean) => void }) {
  const labels = useChatLabels();
  const finished = useRef(false);
  const finish = (value: string | undefined, keepFocus: boolean) => {
    if (finished.current) return;
    finished.current = true;
    const changed = value !== undefined && value.trim() !== "" && value.trim() !== title.trim();
    onDone(changed ? value : undefined, keepFocus);
  };
  return (
    <input
      autoFocus
      aria-label={labels.chatListRenameField}
      defaultValue={title}
      maxLength={100}
      onFocus={(event) => event.currentTarget.select()}
      onBlur={(event) => finish(event.currentTarget.value, false)}
      onKeyDown={(event) => {
        if (event.key === "Enter" && !event.nativeEvent.isComposing) finish(event.currentTarget.value, true);
        if (event.key === "Escape") {
          // Escape закрывает только поле: окно со списком на телефоне остаётся.
          event.preventDefault();
          event.stopPropagation();
          finish(undefined, true);
        }
      }}
    />
  );
}

/**
 * Список рядом с чатом. Временно до п.38. На узком экране он открывается окном пакета. Чат всегда на одном месте
 * разметки: смена ширины и права на список его не перерисовывают.
 */
export function RassvetChatWorkspace({ list, children, activeTitle, listOpen, onListOpenChange }: ComponentProps<ChatListSkin["ChatWorkspace"]>) {
  const labels = useChatLabels();
  const wide = useScreenQuery("(min-width: 48rem)", true);
  const hasList = list !== undefined;
  return (
    <div className="rassvet-workspace">
      {hasList && wide && (
        <aside key="side" className="rassvet-side">
          <h2>{labels.chatListHeading}</h2>
          {list}
        </aside>
      )}
      {hasList && !wide && (
        <div key="bar" className="rassvet-row rassvet-bar">
          <IconButton name={labels.chatListHeading} icon="menu" open={listOpen} onPress={() => onListOpenChange(!listOpen)} />
          <span className="rassvet-loud">{activeTitle}</span>
        </div>
      )}
      <div key="chat" className="rassvet-main">
        {children}
      </div>
      {hasList && !wide && listOpen && (
        <Dialog key="window" name={labels.chatListHeading} onClose={() => onListOpenChange(false)}>
          {list}
        </Dialog>
      )}
    </div>
  );
}
