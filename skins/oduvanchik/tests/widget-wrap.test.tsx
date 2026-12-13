// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { TooltipProvider } from "@tandem/ui";
import type { WidgetView } from "@ykurilov/agent-chat-react";
import { ChatLabelsProvider, russianLabels } from "@ykurilov/agent-chat-react";
import { oduvanchikSkin } from "../src/index";
import { OduvanchikWidget } from "../src/widgets/widget";

afterEach(cleanup);

const longOption = "Всё для кошачьей вечеринки — валерьянка, игрушки, угощения";
const forbidden = /whitespace-nowrap|truncate|overflow-hidden|text-ellipsis|\bh-\d|\bh-\[/;
const base = { toolCallId: "w1", active: true, pending: false, answeredByMessage: false } as const;
const choice: WidgetView = { ...base, kind: "choice", question: "Что главное?", options: [longOption, "Реши сам"], onChoose: vi.fn() };
const multi: WidgetView = { ...base, kind: "multi_choice", question: "Что взять?", options: [longOption, "Реши сам"], min: 1, max: 2, onSubmit: vi.fn() };

it("выбор одного: длинный вариант переносится, кнопка может сжиматься", () => {
  render(<ChatLabelsProvider labels={russianLabels}><OduvanchikWidget {...choice} /></ChatLabelsProvider>);
  const option = screen.getByRole("radio", { name: longOption });
  const text = within(option).getByText(longOption);
  expect(option.className).not.toMatch(forbidden);
  expect(text.className).not.toMatch(forbidden);
  expect(option.className).toContain("max-w-full");
  expect(text.className).toContain("min-w-0");
  expect(text.className).toContain("whitespace-pre-wrap");
});

it("несколько вариантов: текст может сжиматься и переноситься", () => {
  render(<ChatLabelsProvider labels={russianLabels}><OduvanchikWidget {...multi} /></ChatLabelsProvider>);
  const text = screen.getByText(longOption);
  expect(text.className).not.toMatch(forbidden);
  expect(text.className).toContain("min-w-0");
});

it("подпись модели называет уровень полным словом: «Высокий», а не «Высоко»", () => {
  const { AgentMessage } = oduvanchikSkin;
  render(
    <ChatLabelsProvider labels={russianLabels}><TooltipProvider>
      <AgentMessage status="complete" empty={false} onCopy={() => undefined} modelDetails={{ modelId: "m", modelName: "Muse Ember 1.1", providerId: "p", providerName: "Meta", reasoning: "high" }}>
        <p>Ответ</p>
      </AgentMessage>
    </TooltipProvider></ChatLabelsProvider>,
  );
  expect(screen.getByText(/Muse Ember 1.1 · Meta · Высокий/)).toBeTruthy();
});
