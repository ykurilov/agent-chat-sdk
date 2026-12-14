// @vitest-environment jsdom
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChatSkin, WidgetView } from "../src/skin-contract";
import { fakeChatServer, type HistoryMessage } from "./support/fake-chat-server";
import { renderAgentChat, setupChatDom } from "./support/chat-dom";
import { stubSkin } from "./support/stub-skin";
import { stubWorkSkin } from "./support/stub-work-skin";

setupChatDom();

/*
 * Пауза хода после ответа на виджет (договор скина 42): человек ответил, ход продолжился, а следующий шаг молчит.
 * Отвеченный виджет работу уже не показывает — нужна строка шага. Ждущий ответа виджет — строки нет.
 */

const ProbeWidget = (view: WidgetView) => (
  <div data-kind="widget">
    {view.kind === "choice" &&
      view.options.map((option) => (
        <button key={option} type="button" disabled={!view.onChoose || view.pending} onClick={() => view.onChoose?.(option)}>
          {option}
        </button>
      ))}
  </div>
);

const skin: ChatSkin = {
  ...stubSkin,
  Widget: ProbeWidget,
  AgentMessage: ({ status, children, stepWaiting }) => (
    <article data-kind="agent-answer" data-status={status} {...(stepWaiting && { "data-step-waiting": "" })}>
      {children}
    </article>
  ),
};

const simpleSkin: ChatSkin = {
  ...skin,
  ...stubWorkSkin,
  Widget: ProbeWidget,
  AgentMessage: skin.AgentMessage,
  WorkSteps: (view) => (view.state === "live" ? <p data-kind="work-live">{view.phrase}</p> : <div data-kind="work-done" />),
};

const history: HistoryMessage[] = [
  { id: "u1", role: "user", parts: [{ type: "text", text: "Куда поедем?" }] },
  {
    id: "a1",
    role: "assistant",
    parts: [
      { type: "step-start" },
      { type: "text", text: "Покажу варианты.", state: "done" },
      { type: "tool-ask_choice", toolCallId: "w1", state: "input-available", input: { question: "Куда?", options: ["Море", "Горы"] } },
    ],
    metadata: { status: "awaiting_approval", reasoningDurationsMs: {} },
  },
];

const answer = () => document.querySelector<HTMLElement>('[data-kind="agent-answer"]');
const waiting = () => answer()?.hasAttribute("data-step-waiting") ?? false;

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true, now: new Date("2026-12-12T10:00:00.000Z") });
});
afterEach(() => {
  vi.useRealTimers();
});

async function answerWidget(simple = false) {
  const server = fakeChatServer({ history, resumable: true });
  renderAgentChat(server, simple ? { skin: simpleSkin, workView: "simple" } : { skin });
  await screen.findByText("Море");
  expect(waiting()).toBe(false);
  fireEvent.click(screen.getByText("Море"));
  await waitFor(() => expect(server.resumed).toHaveLength(1));
  return server.resumed[0]!;
}

describe("AgentChat: пауза после ответа на виджет", () => {
  it("виджет ждёт человека — строки нет; ответ ушёл и ещё не принят — строки нет", async () => {
    const server = fakeChatServer({ history, resumable: true });
    server.state.hang.add("widget");
    renderAgentChat(server, { skin });
    await screen.findByText("Море");
    await vi.advanceTimersByTimeAsync(6_000);
    expect(waiting()).toBe(false);
    fireEvent.click(screen.getByText("Море"));
    await waitFor(() => expect(server.requestsTo("widget")).toHaveLength(1));
    await vi.advanceTimersByTimeAsync(6_000);
    expect(waiting()).toBe(false);
  });

  it("ответ на виджет принят, ход продолжился и молчит — строка шага сразу; пришёл текст — строки нет", async () => {
    const stream = await answerWidget();
    act(() => {
      stream.push({ type: "start", messageId: "a1" });
      stream.push({ type: "start-step" });
    });
    await waitFor(() => expect(answer()?.getAttribute("data-status")).toBe("streaming"));
    await waitFor(() => expect(waiting()).toBe(true));
    act(() => {
      stream.push({ type: "text-start", id: "t2" });
      stream.push({ type: "text-delta", id: "t2", delta: "Строю." });
    });
    await screen.findByText("Строю.");
    expect(waiting()).toBe(false);
  });

  it("после ответа на виджет вызов следующего шага закончен, дальше тишина — строка шага", async () => {
    const stream = await answerWidget();
    act(() => {
      stream.push({ type: "start", messageId: "a1" });
      stream.push({ type: "start-step" });
      stream.push({ type: "tool-input-available", toolCallId: "c1", toolName: "start_build", input: {} });
    });
    await waitFor(() => expect(document.querySelector('[data-kind=tool][data-state="running"]')).not.toBeNull());
    expect(waiting()).toBe(false);
    act(() => {
      stream.push({ type: "tool-output-available", toolCallId: "c1", output: "ok" });
      stream.push({ type: "finish-step" });
    });
    await waitFor(() => expect(document.querySelector('[data-kind=tool][data-state="done"]')).not.toBeNull());
    await waitFor(() => expect(waiting()).toBe(true));
  });

  it("после ответа на виджет текст и 5 с тишины — строка шага", async () => {
    const stream = await answerWidget();
    act(() => {
      stream.push({ type: "start", messageId: "a1" });
      stream.push({ type: "start-step" });
      stream.push({ type: "text-start", id: "t2" });
      stream.push({ type: "text-delta", id: "t2", delta: "Начинаю." });
    });
    await screen.findByText("Начинаю.");
    expect(waiting()).toBe(false);
    await vi.advanceTimersByTimeAsync(5_000);
    await waitFor(() => expect(waiting()).toBe(true));
  });

  it("простой вид: после ответа на виджет вызов закончен, шаг молчит — строка шага, живой строки шагов нет", async () => {
    const stream = await answerWidget(true);
    act(() => {
      stream.push({ type: "start", messageId: "a1" });
      stream.push({ type: "start-step" });
      stream.push({ type: "tool-input-available", toolCallId: "c1", toolName: "start_build", input: {} });
      stream.push({ type: "tool-output-available", toolCallId: "c1", output: "ok" });
      stream.push({ type: "finish-step" });
    });
    await waitFor(() => expect(waiting()).toBe(true));
    expect(document.querySelector('[data-kind="work-live"]')).toBeNull();
  });
});
