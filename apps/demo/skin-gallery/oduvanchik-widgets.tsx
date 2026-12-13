import { TooltipProvider } from "@tandem/ui";
import { ChatLabelsProvider, russianLabels } from "@ykurilov/agent-chat-react";
import type { WidgetView } from "@ykurilov/agent-chat-react";
import { oduvanchikSkin } from "@ykurilov/agent-chat-skin-oduvanchik";
import { createRoot } from "react-dom/client";
import "./oduvanchik-widgets.css";

/*
 * Виджеты вопроса Одуванчика с длинными вариантами в ленте ответа — для проверки переноса на любой ширине.
 *   theme=light|dark, width=<px> — ширина колонки чата
 */
const params = new URLSearchParams(location.search);
document.documentElement.dataset.theme = params.get("theme") ?? "light";
const width = Number(params.get("width") ?? 0);

const { AgentMessage } = oduvanchikSkin;
const Widget = oduvanchikSkin.Widget!;
const noop = () => undefined;
const base = { toolCallId: "w", active: true, pending: false, answeredByMessage: false } as const;
const options = [
  "Валерьянка в разных видах — спрей, капли, подушечки",
  "Всё для кошачьей вечеринки — валерьянка, игрушки, угощения",
  "Подписка котика — коробка счастья каждый месяц",
  "НевероятноДлинноеСловоБезПробеловКоторомуНекудаПереноситьсяНоОноДолжноУместиться",
  "Свой вариант",
  "Реши сам",
];
const views: WidgetView[] = [
  { ...base, kind: "choice", question: "Что будет главным в магазине?", options, onChoose: noop },
  { ...base, kind: "multi_choice", question: "Что положить в коробку?", options, min: 1, max: 3, onSubmit: noop },
];

createRoot(document.getElementById("root")!).render(
  <ChatLabelsProvider labels={russianLabels}>
    <TooltipProvider>
      <main className="oduvanchik-chat oduvanchik-widgets-page">
        <div data-column style={width ? { width, maxWidth: "100%" } : undefined}>
          <AgentMessage status="complete" empty={false} onCopy={noop} modelDetails={{ modelId: "muse", modelName: "Muse Ember 1.1", providerId: "meta", providerName: "Meta", reasoning: "high" }}>
            {views.map((view, index) => <Widget key={index} {...view} />)}
          </AgentMessage>
        </div>
      </main>
    </TooltipProvider>
  </ChatLabelsProvider>,
);
