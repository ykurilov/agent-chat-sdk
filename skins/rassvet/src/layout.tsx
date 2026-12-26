import { useChatLabels, useChatViewport } from "@ykurilov/agent-chat-react";
import type { ChatSkin } from "@ykurilov/agent-chat-react";
import { Talk, Words } from "@ykurilov/rassvet";
import { createElement, useRef } from "react";
import type { ComponentProps } from "react";
import { useRassvetWords } from "./words";

/** Лента и поле внизу — деталь `Talk` пакета: она отдаёт прокрутку слою поведения и произносит его объявления. */
export function RassvetLayout({ feed, composer, notice, scrollRef, announcement, header, completion }: ComponentProps<ChatSkin["Layout"]>) {
  const viewportRef = useRef<HTMLDivElement>(null);
  useChatViewport(viewportRef);
  return (
    <Words words={useRassvetWords()}>
      <div ref={viewportRef} className="rassvet-chat">
        <Talk
          scroll={scrollRef}
          said={announcement}
          safeBottom="--agent-chat-safe-area-bottom"
          head={
            header && (
              <header className="rassvet-header">
                {createElement(`h${header.headingLevel ?? 1}`, null, header.title)}
                {header.aside}
              </header>
            )
          }
          end={completion}
          foot={
            <>
              {notice && <div className="rassvet-notice-slot">{notice}</div>}
              <div data-agent-chat-composer="" hidden={completion != null && completion !== false}>
                {composer}
              </div>
            </>
          }
        >
          <div role="log" aria-live="off">
            {feed}
          </div>
        </Talk>
      </div>
    </Words>
  );
}

/** Временно до п.51. */
export function RassvetChatNotFound() {
  const labels = useChatLabels();
  return (
    <main className="rassvet-not-found">
      <h1>{labels.chatNotFound}</h1>
    </main>
  );
}
