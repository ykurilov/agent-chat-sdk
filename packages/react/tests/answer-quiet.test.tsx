// @vitest-environment jsdom
import { act, render, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ThinkingClockProvider, ThinkingClocksProvider, useAnswerQuiet, useThinkingStatus } from "../src/thinking-status/thinking-status";

/* Тишина идущего ответа (договор скина 42): таймер, повторный переход в «идёт» и часы, пережившие перемонтирование. */

const START = new Date("2026-12-12T10:00:00.000Z").getTime();

beforeEach(() => {
  vi.useFakeTimers({ now: START });
});
afterEach(() => {
  vi.useRealTimers();
});

const advance = (ms: number) => act(() => void vi.advanceTimersByTime(ms));

function quietHook(clocks: { wrapper: (props: { children: ReactNode }) => ReactNode }, initial: { change: string | null; armed: boolean }) {
  return renderHook(({ change, armed }) => useAnswerQuiet("a1", change, armed), { initialProps: initial, ...clocks });
}

describe("useAnswerQuiet", () => {
  it("таймер сработал на 1 мс раньше конца тишины — ставится ещё один, ответ всё равно затихает", () => {
    const { result } = quietHook({ wrapper: ThinkingClocksProvider }, { change: "x", armed: true });
    vi.setSystemTime(Date.now() - 1);
    advance(5_000);
    expect(result.current).toBeNull();
    advance(1);
    expect(result.current).toBe(START);
  });

  it("тот же ответ снова идёт с теми же частями — тишина считается от нового начала, а не от старого изменения", () => {
    const { result, rerender } = quietHook({ wrapper: ThinkingClocksProvider }, { change: "x", armed: true });
    advance(6_000);
    expect(result.current).toBe(START);

    rerender({ change: null, armed: false });
    advance(60_000);
    const resumedAt = Date.now();
    rerender({ change: "x", armed: true });
    expect(result.current).toBeNull();
    advance(5_000);
    expect(result.current).toBe(resumedAt);
  });
});

describe("часы ответа, который пошёл после монтирования", () => {
  it("тишина переживает перемонтирование", () => {
    const Quiet = ({ change }: { change: string | null }) => <span data-quiet={String(useAnswerQuiet("a1", change, change !== null))} />;
    const Feed = ({ shown, change }: { shown: boolean; change: string | null }) => <ThinkingClocksProvider>{shown && <Quiet change={change} />}</ThinkingClocksProvider>;
    const view = render(<Feed shown change={null} />);
    advance(1_000);
    const streamingAt = Date.now();
    view.rerender(<Feed shown change="x" />);
    advance(2_000);
    view.rerender(<Feed shown={false} change="x" />);
    view.rerender(<Feed shown change="x" />);
    advance(3_000);
    expect(view.container.querySelector("[data-quiet]")?.getAttribute("data-quiet")).toBe(String(streamingAt));
  });

  it("часы ответа переживают перемонтирование", () => {
    const Seconds = () => <span data-seconds={useThinkingStatus(true).seconds} />;
    const Feed = ({ shown, waiting }: { shown: boolean; waiting: boolean }) => (
      <ThinkingClocksProvider>
        {shown && (
          <ThinkingClockProvider id="a1" waiting={waiting}>
            <Seconds />
          </ThinkingClockProvider>
        )}
      </ThinkingClocksProvider>
    );
    const view = render(<Feed shown waiting={false} />);
    view.rerender(<Feed shown waiting />);
    advance(4_000);
    view.rerender(<Feed shown={false} waiting />);
    view.rerender(<Feed shown waiting />);
    advance(1_000);
    expect(Number(view.container.querySelector("[data-seconds]")?.getAttribute("data-seconds"))).toBeGreaterThanOrEqual(5);
  });
});
