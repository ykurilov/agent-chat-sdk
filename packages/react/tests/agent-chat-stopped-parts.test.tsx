// @vitest-environment jsdom
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fakeChatServer } from "./support/fake-chat-server";
import type { HistoryMessage } from "./support/fake-chat-server";
import { renderAgentChat, sendQuestion, setupChatDom } from "./support/chat-dom";

setupChatDom();

afterEach(() => vi.useRealTimers());

const question: HistoryMessage = { id: "u1", role: "user", parts: [{ type: "text", text: "Собери экран" }] };

/** Ответ, сохранённый старой версией сервера: ход остановлен, а рассуждение и текст записаны «идущими». */
function oldStoppedAnswer(status: string): HistoryMessage {
  return {
    id: "a1",
    role: "assistant",
    parts: [
      { type: "step-start" },
      { type: "reasoning", text: "Собираю экран", state: "streaming" },
      { type: "text", text: "Начал", state: "streaming" },
      { type: "data-answer-reasoning", data: "high" },
    ],
    metadata: { status, reasoningDurationsMs: { "0": 4000 } },
  } as HistoryMessage;
}

const reasoning = () => document.querySelector('[data-kind="reasoning"]');
const text = () => document.querySelector('[data-kind="text"]');

describe("AgentChat: части законченного ответа не живые", () => {
  for (const status of ["stopped", "error", "interrupted", "complete"]) {
    it(`старое сообщение ${status} с рассуждением streaming — рассуждение и текст законченные, время из метаданных`, async () => {
      renderAgentChat(fakeChatServer({ history: [question, oldStoppedAnswer(status)] }));
      await waitFor(() => expect(reasoning()).not.toBeNull());
      expect(reasoning()?.getAttribute("data-streaming")).toBe("false");
      expect(reasoning()?.getAttribute("data-duration")).toBe("4000");
      expect(text()?.getAttribute("data-streaming")).toBe("false");
    });
  }

  it("«Стоп» посреди рассуждения: часть закрыта, время — до остановки, а не до «сейчас»", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ["Date"] });
    const server = fakeChatServer();
    renderAgentChat(server);
    const stream = await sendQuestion(server, "Вопрос");
    stream.push({ type: "start", messageId: "a1", messageMetadata: { modelId: "m", providerId: "p" } });
    stream.push({ type: "start-step" });
    stream.push({ type: "reasoning-start", id: "reasoning-0" });
    stream.push({ type: "reasoning-delta", id: "reasoning-0", delta: "Думаю" });
    await waitFor(() => expect(reasoning()?.getAttribute("data-streaming")).toBe("true"));

    vi.setSystemTime(Date.now() + 7_000);
    fireEvent.click(screen.getByRole("button", { name: "Остановить" }));
    await waitFor(() => expect(document.querySelector('[data-kind="agent"]')?.getAttribute("data-status")).toBe("stopped"));
    expect(reasoning()?.getAttribute("data-streaming")).toBe("false");
    const stoppedAt = Number(reasoning()?.getAttribute("data-duration"));
    expect(stoppedAt).toBeGreaterThanOrEqual(7_000);
    expect(stoppedAt).toBeLessThan(10_000);

    // Время больше не растёт.
    vi.setSystemTime(Date.now() + 60_000);
    await act(async () => {});
    expect(Number(reasoning()?.getAttribute("data-duration"))).toBe(stoppedAt);
  });

  it("страница открыта посреди рассуждения: после «Стопа» рассуждение закрыто, выдуманного числа нет", async () => {
    const server = fakeChatServer({ history: [question], running: true, resumable: true });
    renderAgentChat(server);
    await waitFor(() => expect(server.resumed).toHaveLength(1));
    // Повтор потока с начала: рассуждение шло уже минуты, вкладка его начала не видела.
    const stream = server.resumed[0]!;
    stream.push({ type: "start", messageId: "a1", messageMetadata: { modelId: "m", providerId: "p" } });
    stream.push({ type: "start-step" });
    stream.push({ type: "reasoning-start", id: "reasoning-0" });
    stream.push({ type: "reasoning-delta", id: "reasoning-0", delta: "Собираю экран" });
    await waitFor(() => expect(reasoning()?.getAttribute("data-streaming")).toBe("true"));

    fireEvent.click(screen.getByRole("button", { name: "Остановить" }));
    await waitFor(() => expect(document.querySelector('[data-kind="agent"]')?.getAttribute("data-status")).toBe("stopped"));
    expect(reasoning()?.getAttribute("data-streaming")).toBe("false");
    expect(reasoning()?.getAttribute("data-duration")).toBe("null");
  });
});
