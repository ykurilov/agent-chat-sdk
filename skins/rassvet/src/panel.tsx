import { useChatLabels } from "@ykurilov/agent-chat-react";
import type { AgentPanelSkin } from "@ykurilov/agent-chat-react/panel";
import { Button, Icon, IconButton } from "@ykurilov/rassvet";
import { useEffect, useRef } from "react";
import type { ComponentProps, CSSProperties } from "react";
import { useScreenQuery } from "./screen-width";

/** Кнопка агента в углу страницы. Временно до п.59: кнопка пакета не отдаёт `ref`, нужный для возврата фокуса. */
export function RassvetAgentPanelLauncher({ open, busy, onToggle, buttonRef }: ComponentProps<AgentPanelSkin["AgentPanelLauncher"]>) {
  const labels = useChatLabels();
  return (
    <button ref={buttonRef} type="button" aria-expanded={open} aria-label={open ? labels.agentPanelClose : labels.agentPanelOpen} onClick={onToggle} className="rassvet-launcher">
      <Icon name="talk" />
      <span aria-hidden="true">{labels.agentPanelLauncher}</span>
      {busy && <span className="rassvet-aloud">{labels.agentPanelBusy}</span>}
    </button>
  );
}

/** Панель агента у правого края. Временно до п.59. Закрытая остаётся в разметке: чат внутри живёт. */
export function RassvetAgentPanel({ open, focusRequest = 0, mode, width, title, listOpen, onListOpenChange, onClose, onEscape, children, list }: ComponentProps<AgentPanelSkin["AgentPanel"]>) {
  const labels = useChatLabels();
  const narrow = useScreenQuery("(max-width: 640px)", false);
  const panelRef = useRef<HTMLElement>(null);
  // Фокус ждёт открытия или явного запроса и держится, пока поле не появится: чат может смонтироваться позже.
  const wasOpen = useRef(open);
  const lastFocusRequest = useRef(0);
  const focusPending = useRef(false);
  useEffect(() => {
    if (open && (!wasOpen.current || lastFocusRequest.current !== focusRequest)) focusPending.current = true;
    if (!open) focusPending.current = false;
    wasOpen.current = open;
    lastFocusRequest.current = focusRequest;
    if (!focusPending.current || listOpen) return;
    const field = panelRef.current?.querySelector<HTMLTextAreaElement>("textarea:not(:disabled)");
    if (field) {
      field.focus();
      focusPending.current = false;
    }
  }, [open, listOpen, focusRequest, children]);

  // Список закрылся, а фокус был в нём и пропал — вернуть в поле: следующий Escape дойдёт до панели.
  const wasListOpen = useRef(listOpen);
  useEffect(() => {
    const focused = document.activeElement;
    if (wasListOpen.current && !listOpen && (focused === null || focused === document.body)) {
      panelRef.current?.querySelector<HTMLElement>("textarea")?.focus();
    }
    wasListOpen.current = listOpen;
  }, [listOpen]);

  return (
    <aside
      ref={panelRef}
      aria-label={labels.agentPanelLabel}
      hidden={!open}
      inert={!open}
      data-mode={mode}
      onKeyDown={(event) => {
        if (event.key === "Escape" && !event.defaultPrevented) onEscape();
      }}
      style={{ "--agent-panel-width": `${width}px` } as CSSProperties}
      className="rassvet-panel"
    >
      <header className="rassvet-row rassvet-bar">
        <Button look="quiet" icon={listOpen ? "left" : "talk"} name={listOpen ? labels.agentPanelBackToChat : labels.agentPanelChats} open={listOpen} onPress={() => onListOpenChange(!listOpen)} />
        <h2>{title}</h2>
        {narrow ? <Button look="quiet" icon="close" name={labels.agentPanelCloseText} onPress={onClose} /> : <IconButton icon="close" name={labels.agentPanelClose} onPress={onClose} />}
      </header>
      <div className="rassvet-panel-body">
        <div inert={listOpen} className="rassvet-main">
          {children}
        </div>
        {listOpen && <div className="rassvet-panel-list">{list}</div>}
      </div>
    </aside>
  );
}
