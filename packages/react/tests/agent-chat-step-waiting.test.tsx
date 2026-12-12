// @vitest-environment jsdom
import { act, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChatSkin } from "../src/skin-contract";
import { useThinkingStatus } from "../src/index";
import { fakeChatServer } from "./support/fake-chat-server";
import { stubSkin } from "./support/stub-skin";
import { renderAgentChat, sendQuestion, setupChatDom } from "./support/chat-dom";

setupChatDom();

/*
 * Шаг ответа молчит (договор скина 42): после показанных частей начался новый шаг, а от него ещё ничего не видно —
 * скин получает `stepWaiting`, а часы «думает» с `from: "step"` считают от начала этого шага. Начало шага — все вызовы
 * прошлого шага с результатом: часть `step-start` вкладка видит только вместе с первым куском нового шага.
 */

function StepClock() {
  const { seconds } = useThinkingStatus(true, { from: "step" });
  return <span data-step-seconds={seconds} />;
}

function AnswerClock() {
  const { seconds } = useThinkingStatus(true);
  return <span data-answer-seconds={seconds} />;
}

const skin: ChatSkin = {
  ...stubSkin,
  AgentMessage: ({ status, children, stepWaiting }) => (
    <article data-kind="agent-answer" data-status={status} {...(stepWaiting && { "data-step-waiting": "" })}>
      {children}
      {stepWaiting && <StepClock />}
      {status === "streaming" && <AnswerClock />}
    </article>
  ),
};

const answer = () => document.querySelector<HTMLElement>('[data-kind="agent-answer"]');
const waiting = () => answer()?.hasAttribute("data-step-waiting") ?? false;
const stepSeconds = () => Number(answer()?.querySelector("[data-step-seconds]")?.getAttribute("data-step-seconds"));
const answerSeconds = () => Number(answer()?.querySelector("[data-answer-seconds]")?.getAttribute("data-answer-seconds"));

beforeEach(() => {
  // Подменены только часы: таймеры настоящие, поток и ожидания `waitFor` идут как обычно.
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-12T10:00:00.000Z") });
});
afterEach(() => {
  vi.useRealTimers();
});

const later = (ms: number) => vi.setSystemTime(Date.now() + ms);

describe("AgentChat: шаг ответа молчит", () => {
  it("вызовы шага с результатом — следующий шаг молчит: stepWaiting, часы шага — от его начала; пришла часть шага — строки нет", async () => {
    const server = fakeChatServer();
    renderAgentChat(server, { skin });
    const stream = await sendQuestion(server, "Посмотри время");
    stream.push({ type: "start", messageId: "a1" });
    stream.push({ type: "start-step" });
    stream.push({ type: "text-start", id: "t1" });
    stream.push({ type: "text-delta", id: "t1", delta: "Сначала посмотрю время." });
    stream.push({ type: "text-end", id: "t1" });
    stream.push({ type: "tool-input-available", toolCallId: "c1", toolName: "current_time", input: {} });
    await screen.findByText("Сначала посмотрю время.");
    await waitFor(() => expect(document.querySelector("[data-kind=tool]")).not.toBeNull());
    expect(waiting()).toBe(false);

    later(10_000);
    stream.push({ type: "tool-output-available", toolCallId: "c1", output: "15:00" });
    stream.push({ type: "finish-step" });
    await waitFor(() => expect(waiting()).toBe(true));
    expect(stepSeconds()).toBe(0);

    // Пришли `step-start` и пустой текст: шаг тот же и всё ещё молчит. Часы шага — 5 с, ответа — 15 с.
    later(5_000);
    stream.push({ type: "start-step" });
    stream.push({ type: "text-start", id: "t2" });
    // Часы обновляются раз в секунду: ждём тика у обеих строк.
    await waitFor(() => expect([answerSeconds(), stepSeconds()]).toEqual([15, 5]), { timeout: 3_000 });
    expect(waiting()).toBe(true);

    stream.push({ type: "text-delta", id: "t2", delta: "Сейчас 15:00." });
    await screen.findByText("Сейчас 15:00.");
    expect(waiting()).toBe(false);
  });

  it("вызовы друг за другом в одном шаге: после следующего вызова часы шага идут с его результата, а не с первого затишья", async () => {
    const server = fakeChatServer();
    renderAgentChat(server, { skin });
    const stream = await sendQuestion(server, "Посмотри время");
    stream.push({ type: "start", messageId: "a1" });
    stream.push({ type: "start-step" });
    stream.push({ type: "tool-input-available", toolCallId: "c1", toolName: "current_time", input: {} });
    stream.push({ type: "tool-output-available", toolCallId: "c1", output: "15:00" });
    await waitFor(() => expect(waiting()).toBe(true));
    expect(stepSeconds()).toBe(0);

    later(10_000);
    stream.push({ type: "tool-input-available", toolCallId: "c2", toolName: "current_time", input: {} });
    await waitFor(() => expect(waiting()).toBe(false));

    later(7_000);
    stream.push({ type: "tool-output-available", toolCallId: "c2", output: "15:01" });
    await waitFor(() => expect(waiting()).toBe(true));
    expect(stepSeconds()).toBe(0);
    later(3_000);
    await waitFor(() => expect([answerSeconds(), stepSeconds()]).toEqual([20, 3]), { timeout: 3_000 });
  });

  it("вызов ещё идёт — не stepWaiting: его строка сама показывает работу", async () => {
    const server = fakeChatServer();
    renderAgentChat(server, { skin });
    const stream = await sendQuestion(server, "Посмотри время");
    stream.push({ type: "start", messageId: "a1" });
    stream.push({ type: "start-step" });
    stream.push({ type: "tool-input-available", toolCallId: "c1", toolName: "current_time", input: {} });
    stream.push({ type: "tool-input-available", toolCallId: "c2", toolName: "current_time", input: {} });
    stream.push({ type: "tool-output-available", toolCallId: "c1", output: "15:00" });
    await waitFor(() => expect(document.querySelectorAll('[data-kind=tool][data-state="done"]')).toHaveLength(1));
    expect(waiting()).toBe(false);
    stream.push({ type: "tool-output-available", toolCallId: "c2", output: "16:00" });
    await waitFor(() => expect(waiting()).toBe(true));
  });

  it("первый шаг, от которого ещё ничего нет, — не stepWaiting: скин сам показывает ожидание ответа без частей", async () => {
    const server = fakeChatServer();
    renderAgentChat(server, { skin });
    const stream = await sendQuestion(server, "Привет");
    stream.push({ type: "start", messageId: "a1" });
    stream.push({ type: "start-step" });
    await waitFor(() => expect(answer()?.getAttribute("data-status")).toBe("streaming"));
    await act(async () => {});
    expect(waiting()).toBe(false);
  });

  it("законченный ответ — не stepWaiting", async () => {
    const server = fakeChatServer();
    renderAgentChat(server, { skin });
    const stream = await sendQuestion(server, "Привет");
    stream.push({ type: "start", messageId: "a1" });
    stream.push({ type: "start-step" });
    stream.push({ type: "text-start", id: "t1" });
    stream.push({ type: "text-delta", id: "t1", delta: "Готово." });
    stream.push({ type: "text-end", id: "t1" });
    stream.push({ type: "finish-step" });
    stream.push({ type: "start-step" });
    stream.push({ type: "message-metadata", messageMetadata: { status: "complete" } });
    stream.push({ type: "finish" });
    stream.end();
    await waitFor(() => expect(answer()?.getAttribute("data-status")).toBe("complete"));
    expect(waiting()).toBe(false);
  });
});
