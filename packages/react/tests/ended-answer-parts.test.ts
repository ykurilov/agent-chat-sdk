import { describe, expect, it } from "vitest";
import type { AgentChatMessage } from "../src/chat-types";
import { closeEndedAnswerParts, createReasoningClock, lastLiveAt, observeLastAnswer } from "../src/ended-answer-parts";
import { withoutResetSteps } from "../src/step-reset";

function answer(parts: AgentChatMessage["parts"], id = "a1"): AgentChatMessage {
  return { id, role: "assistant", parts, metadata: { status: "streaming" } } as AgentChatMessage;
}
const thinking = (state: "streaming" | "done" = "streaming") => ({ type: "reasoning", text: "Думаю", state }) as AgentChatMessage["parts"][number];
const live = (now: number, fromHistory = false) => ({ live: true, fromHistory, now });
const durationOf = (message: AgentChatMessage, ordinal = 0) => message.metadata?.reasoningDurationsMs?.[String(ordinal)];

describe("часы рассуждений вкладки", () => {
  it("рассуждение на глазах вкладки: длительность от его появления до конца", () => {
    const clock = createReasoningClock();
    const message = answer([{ type: "step-start" }, thinking()]);
    observeLastAnswer(clock, message, message, live(1_000));
    const closed = closeEndedAnswerParts(message, clock, 8_000);
    expect(durationOf(closed)).toBe(7_000);
    expect(closed.parts[1]).toMatchObject({ state: "done" });
  });

  it("ответ из истории или повтора потока (перезагрузка посреди рассуждения): начало неизвестно — длительность не выдумывается", () => {
    const clock = createReasoningClock();
    const message = answer([{ type: "step-start" }, thinking()]);
    observeLastAnswer(clock, message, message, live(100_000, true));
    // Следующее рассуждение того же ответа тоже не засчитывается: повтор потока мог прийти частями.
    const more = answer([{ type: "step-start" }, thinking("done"), { type: "step-start" }, thinking()]);
    observeLastAnswer(clock, more, more, live(101_000));
    const closed = closeEndedAnswerParts(more, clock, 105_000);
    expect(durationOf(closed, 0)).toBeUndefined();
    expect(durationOf(closed, 1)).toBeUndefined();
    expect(closed.parts.every((part) => !("state" in part) || part.state === "done")).toBe(true);
  });

  it("серверная длительность остаётся, своя не ставится поверх", () => {
    const clock = createReasoningClock();
    const message = answer([thinking()]);
    observeLastAnswer(clock, message, message, live(0));
    const withServer = { ...message, metadata: { ...message.metadata, reasoningDurationsMs: { "0": 180_000 } } } as AgentChatMessage;
    expect(durationOf(closeEndedAnswerParts(withServer, clock, 5_000))).toBe(180_000);
  });

  it("обрыв: конец — последний живой кусок, а не миг отказа", () => {
    const clock = createReasoningClock();
    const message = answer([thinking()]);
    observeLastAnswer(clock, message, message, live(1_000));
    const grown = answer([{ ...thinking(), text: "Думаю дольше" } as AgentChatMessage["parts"][number]]);
    observeLastAnswer(clock, grown, grown, live(4_000));
    observeLastAnswer(clock, grown, grown, { live: false, fromHistory: false, now: 60_000 });
    expect(lastLiveAt(clock, "a1")).toBe(4_000);
    expect(durationOf(closeEndedAnswerParts(grown, clock, lastLiveAt(clock, "a1")))).toBe(3_000);
  });

  it("шаг стёрт и начат заново: рассуждение под тем же номером считается с нового начала", () => {
    const clock = createReasoningClock();
    const first = answer([{ type: "step-start" }, thinking()]);
    observeLastAnswer(clock, first, first, live(1_000));
    const raw = answer([{ type: "step-start" }, thinking(), { type: "data-step-reset", data: {} }, { type: "step-start" }, thinking()] as AgentChatMessage["parts"]);
    const shown = { ...raw, parts: withoutResetSteps(raw.parts) };
    observeLastAnswer(clock, raw, shown, live(5_000));
    expect(durationOf(closeEndedAnswerParts(shown, clock, 6_000))).toBe(1_000);
  });

  it("ответ кончился или сменился — его часы забыты", () => {
    const clock = createReasoningClock();
    const message = answer([thinking()]);
    observeLastAnswer(clock, message, message, live(1_000));
    const finished = { ...message, metadata: { status: "stopped" } } as AgentChatMessage;
    observeLastAnswer(clock, finished, finished, live(2_000));
    expect(clock.starts.size + clock.seen.size + clock.lastLiveAt.size + clock.resets.size + clock.witnessed.size).toBe(0);

    observeLastAnswer(clock, message, message, live(3_000));
    const next = answer([thinking()], "a2");
    observeLastAnswer(clock, next, next, live(4_000));
    expect([...clock.seen]).toEqual(["a2:0"]);
  });
});
