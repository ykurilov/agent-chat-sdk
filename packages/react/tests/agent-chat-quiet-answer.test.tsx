// @vitest-environment jsdom
import { screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChatSkin } from "../src/skin-contract";
import { useThinkingStatus } from "../src/index";
import { fakeChatServer } from "./support/fake-chat-server";
import { stubSkin } from "./support/stub-skin";
import { stubWorkSkin } from "./support/stub-work-skin";
import { renderAgentChat, sendQuestion, setupChatDom } from "./support/chat-dom";

setupChatDom();

/*
 * Ответ затих (договор скина 42): модель написала текст и молча готовит вызов. В идущий ответ 5 с ничего не приходило —
 * скин получает `stepWaiting`, часы шага считают от последнего изменения ответа: строка появляется сразу с «5 с».
 * Первое новое изменение ответа убирает строку, следующее затишье считается заново.
 */

function StepClock() {
  const { seconds } = useThinkingStatus(true, { from: "step" });
  return <span data-step-seconds={seconds} />;
}

const answerView = (base: ChatSkin): ChatSkin => ({
  ...base,
  AgentMessage: ({ status, children, stepWaiting }) => (
    <article data-kind="agent-answer" data-status={status} {...(stepWaiting && { "data-step-waiting": "" })}>
      {children}
      {stepWaiting && <StepClock />}
    </article>
  ),
});
const skin = answerView(stubSkin);
const simpleSkin: ChatSkin = {
  ...answerView(stubWorkSkin),
  WorkSteps: (view) => (view.state === "live" ? <p data-kind="work-live">{view.phrase}</p> : <div data-kind="work-done" />),
};

const answer = () => document.querySelector<HTMLElement>('[data-kind="agent-answer"]');
const waiting = () => answer()?.hasAttribute("data-step-waiting") ?? false;
const stepSeconds = () => Number(answer()?.querySelector("[data-step-seconds]")?.getAttribute("data-step-seconds"));

beforeEach(() => {
  // Подменённые часы и таймеры идут и сами, как настоящие: поток и `waitFor` работают как обычно, а затишье проматывается.
  vi.useFakeTimers({ shouldAdvanceTime: true, now: new Date("2026-12-12T10:00:00.000Z") });
});
afterEach(() => {
  vi.useRealTimers();
});

/** Промотать тишину: часы и таймеры уходят вперёд разом. */
const quietFor = async (ms: number) => vi.advanceTimersByTimeAsync(ms);

async function textThenQuiet(skinOf: ChatSkin = skin) {
  const server = fakeChatServer();
  renderAgentChat(server, { skin: skinOf });
  const stream = await sendQuestion(server, "Сделай отчёт");
  stream.push({ type: "start", messageId: "a1" });
  stream.push({ type: "start-step" });
  stream.push({ type: "text-start", id: "t1" });
  stream.push({ type: "text-delta", id: "t1", delta: "Сейчас сделаю." });
  await screen.findByText("Сейчас сделаю.");
  return stream;
}

describe("AgentChat: ответ затих после текста", () => {
  it("текст и 5 с тишины — строка шага сразу с «5 с», время идёт дальше", async () => {
    await textThenQuiet();
    expect(waiting()).toBe(false);

    await quietFor(4_000);
    expect(waiting()).toBe(false);
    await quietFor(1_000);
    await waitFor(() => expect(waiting()).toBe(true));
    expect(stepSeconds()).toBe(5);

    await quietFor(3_000);
    await waitFor(() => expect(stepSeconds()).toBe(8));
  });

  it("пришла новая дельта — строки нет, следующее затишье считается заново", async () => {
    const stream = await textThenQuiet();
    await quietFor(6_000);
    await waitFor(() => expect(waiting()).toBe(true));

    stream.push({ type: "text-delta", id: "t1", delta: " Ещё строка." });
    await screen.findByText("Сейчас сделаю. Ещё строка.");
    expect(waiting()).toBe(false);

    await quietFor(4_000);
    expect(waiting()).toBe(false);
    await quietFor(1_000);
    await waitFor(() => expect(waiting()).toBe(true));
    expect(stepSeconds()).toBe(5);
  });

  it("тишина меньше 5 с между дельтами — строки нет", async () => {
    const stream = await textThenQuiet();
    await quietFor(3_000);
    stream.push({ type: "text-delta", id: "t1", delta: " Ещё." });
    await screen.findByText("Сейчас сделаю. Ещё.");
    await quietFor(3_000);
    expect(waiting()).toBe(false);
  });

  it("идёт инструмент — строки по таймеру нет", async () => {
    const stream = await textThenQuiet();
    stream.push({ type: "tool-input-available", toolCallId: "c1", toolName: "current_time", input: {} });
    await waitFor(() => expect(document.querySelector("[data-kind=tool]")).not.toBeNull());
    await quietFor(10_000);
    expect(waiting()).toBe(false);
  });

  it("идёт раздумье — строки по таймеру нет: раздумье само показывает работу", async () => {
    const stream = await textThenQuiet();
    stream.push({ type: "reasoning-start", id: "r1" });
    stream.push({ type: "reasoning-delta", id: "r1", delta: "думаю" });
    await waitFor(() => expect(document.querySelector("[data-kind=reasoning]")).not.toBeNull());
    await quietFor(10_000);
    expect(waiting()).toBe(false);
  });

  it("простой вид: один живой признак — строка шага, без живой строки шагов", async () => {
    const server = fakeChatServer();
    renderAgentChat(server, { skin: simpleSkin, workView: "simple" });
    const stream = await sendQuestion(server, "Сделай отчёт");
    stream.push({ type: "start", messageId: "a1" });
    stream.push({ type: "start-step" });
    stream.push({ type: "tool-input-available", toolCallId: "c1", toolName: "current_time", input: {} });
    stream.push({ type: "tool-output-available", toolCallId: "c1", output: "15:00" });
    stream.push({ type: "finish-step" });
    stream.push({ type: "start-step" });
    stream.push({ type: "text-start", id: "t1" });
    stream.push({ type: "text-delta", id: "t1", delta: "Сейчас сделаю." });
    await screen.findByText("Сейчас сделаю.");
    expect(waiting()).toBe(false);

    await quietFor(5_000);
    await waitFor(() => expect(waiting()).toBe(true));
    expect(document.querySelector("[data-kind=work-live]")).toBeNull();
    expect(document.querySelector("[data-kind=work-done]")).not.toBeNull();
  });

  it("законченный ответ — строки нет", async () => {
    const stream = await textThenQuiet();
    stream.push({ type: "text-end", id: "t1" });
    stream.push({ type: "finish-step" });
    stream.push({ type: "message-metadata", messageMetadata: { status: "complete" } });
    stream.push({ type: "finish" });
    stream.end();
    await waitFor(() => expect(answer()?.getAttribute("data-status")).toBe("complete"));
    await quietFor(10_000);
    expect(waiting()).toBe(false);
  });
});
