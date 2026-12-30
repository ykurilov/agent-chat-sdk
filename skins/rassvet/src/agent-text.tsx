import type { ChatSkin, DiagramColors, DiagramView, LiveDemoColors, LiveDemoView } from "@ykurilov/agent-chat-react";
import { splitAnswerFences, useChatLabels } from "@ykurilov/agent-chat-react";
import { ReplyText } from "@ykurilov/rassvet";
import type { ComponentProps } from "react";
import { useAnnouncedText } from "./answer-text";

type AgentTextProps = ComponentProps<ChatSkin["AgentText"]>;

/** Слова агента: деталь `ReplyText` пакета, схемы и живые демонстрации на своих местах между её кусками. */
export function RassvetAgentText({ markdown, streaming, renderDiagram, onOpenDiagram, renderDemo }: AgentTextProps) {
  useAnnouncedText(markdown);
  if (!renderDiagram && !renderDemo) return <Prose text={markdown} writing={streaming} />;
  const next = { mermaid: 0, demo: 0 };
  const segments = splitAnswerFences(markdown, { diagrams: renderDiagram !== undefined, demos: renderDemo !== undefined }).map((segment) => ({
    ...segment,
    order: segment.kind === "markdown" ? 0 : next[segment.kind]++,
  }));
  return (
    <>
      {segments.map((segment, index) => {
        if (segment.kind === "mermaid" && renderDiagram) {
          return (
            <Diagram
              key={index}
              view={renderDiagram(segment.source, segment.order)}
              markdown={segment.markdown}
              {...(onOpenDiagram && { onOpen: (trigger: HTMLElement) => onOpenDiagram(segment.order, trigger) })}
            />
          );
        }
        if (segment.kind === "demo" && renderDemo) return <LiveDemo key={index} view={renderDemo(segment.source, segment.order)} markdown={segment.markdown} />;
        return <Prose key={index} text={segment.markdown} writing={streaming && index === segments.length - 1} />;
      })}
    </>
  );
}

function Prose({ text, writing = false }: { text: string; writing?: boolean }) {
  return text.trim() === "" ? null : <ReplyText text={text} writing={writing} />;
}

/** Временно до п.55. */
function Diagram({ view, markdown, onOpen }: { view: DiagramView; markdown: string; onOpen?: (trigger: HTMLElement) => void }) {
  const labels = useChatLabels();
  if (view.state === "streaming") {
    return (
      <div data-diagram="streaming" aria-busy="true" className="rassvet-card rassvet-hint">
        {labels.diagram.loading}
      </div>
    );
  }
  if (view.state === "failed") {
    return (
      <div data-diagram="failed">
        <Prose text={markdown} />
        <p className="rassvet-hint">{labels.diagram.failed}</p>
      </div>
    );
  }
  // SVG уже очищен пакетом схем.
  const canvas = <span aria-hidden="true" data-diagram-canvas="" className="rassvet-svg" dangerouslySetInnerHTML={{ __html: view.svg }} />;
  return (
    <div data-diagram="ready" className="rassvet-card">
      {onOpen ? (
        <button type="button" aria-label={labels.diagram.open} className="rassvet-open" onClick={(event) => onOpen(event.currentTarget)}>
          {canvas}
        </button>
      ) : (
        canvas
      )}
      <p className="rassvet-aloud">{`${labels.voice.diagramOnScreen}: ${view.source}`}</p>
    </div>
  );
}

/** Временно до п.56. */
function LiveDemo({ view, markdown }: { view: LiveDemoView; markdown: string }) {
  const labels = useChatLabels();
  if (view.state === "streaming") {
    return (
      <div data-live-demo="streaming" aria-busy="true" className="rassvet-card rassvet-hint">
        {labels.demo.loading}
      </div>
    );
  }
  if (view.state === "code") {
    return (
      <div data-live-demo="code">
        <Prose text={markdown} />
        <p className="rassvet-hint">{labels.demo[view.reason]}</p>
      </div>
    );
  }
  return (
    <div data-live-demo="ready" className="rassvet-card">
      {view.frame}
    </div>
  );
}

/** Скин только светлый: цвета одни и те же, даже если страница тёмная. Значения — из `tokens.css` пакета. */
export const rassvetDiagramColors = (): DiagramColors => ({
  background: "#FFFFFF",
  text: "#32363E",
  line: "#61666F",
  node: "#EFF7FE",
  accent: "#D95F0E",
  dark: false,
});

export const rassvetDemoColors = (): LiveDemoColors => ({
  background: "#FFFFFF",
  surface: "#FBFBFC",
  text: "#32363E",
  muted: "#6B7079",
  border: "#C2C8D1",
  accent: "#32363E",
  onAccent: "#FFFFFF",
  dark: false,
});
