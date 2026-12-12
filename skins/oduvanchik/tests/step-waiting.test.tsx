// @vitest-environment jsdom
import { TooltipProvider } from "@tandem/ui";
import { act, cleanup, render, screen } from "@testing-library/react";
import { russianLabels } from "@ykurilov/agent-chat-react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OduvanchikAgentMessage } from "../src/agent-message";

beforeEach(() => {
  vi.useFakeTimers({ now: new Date("2026-12-12T10:00:00.000Z") });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const tick = (ms: number) => act(() => void vi.advanceTimersByTime(ms));

/** Ответ с показанной частью; `stepWaiting` — новый шаг пока молчит (договор 42). Часы шага ведёт AgentChat: здесь строка считает от своего появления. */
function Answer({ stepWaiting, status = "streaming" }: { stepWaiting: boolean; status?: "streaming" | "complete" }) {
  return (
    <TooltipProvider>
      <OduvanchikAgentMessage status={status} onCopy={vi.fn()} empty={false} stepWaiting={stepWaiting}>
        <p>Сначала посмотрю время.</p>
      </OduvanchikAgentMessage>
    </TooltipProvider>
  );
}

const line = (container: HTMLElement) => container.querySelector("[data-thinking-status]");

describe("Одуванчик: шаг ответа молчит (договор 42)", () => {
  it("после показанных частей — живая строка с фразой и временем от начала шага; пришла часть шага — строки нет", () => {
    const { container, rerender } = render(<Answer stepWaiting={false} />);
    expect(line(container)).toBeNull();
    tick(10_000);

    rerender(<Answer stepWaiting />);
    expect(screen.getByText("Сначала посмотрю время.")).toBeTruthy();
    expect(line(container)?.textContent).toContain(russianLabels.thinkingPhrases[0]);
    expect(line(container)?.textContent).toContain("0 с");
    tick(65_000);
    expect(line(container)?.textContent).toContain("1 мин 5 с");
    expect(screen.getByRole("status").textContent).toContain(russianLabels.reasoningRunning);

    rerender(<Answer stepWaiting={false} />);
    expect(line(container)).toBeNull();
  });

  it("законченный ответ строки не показывает и таймеров не держит", () => {
    const { container } = render(<Answer stepWaiting status="complete" />);
    expect(line(container)).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });
});
