// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { useAgentChat } from "../src/use-agent-chat";
import { renderChatHook } from "./support/chat-dom";
import { fakeChatServer } from "./support/fake-chat-server";
import type { HistoryMessage } from "./support/fake-chat-server";

afterEach(cleanup);

const question: HistoryMessage = { id: "u1", role: "user", parts: [{ type: "text", text: "Куда поедем?" }] };
const waiting: HistoryMessage = {
  id: "a1",
  role: "assistant",
  parts: [
    { type: "step-start" },
    { type: "tool-ask_choice", toolCallId: "w1", state: "input-available", input: { question: "Куда?", options: ["Море", "Горы"] } },
    { type: "tool-book", toolCallId: "b1", state: "approval-requested", input: {}, approval: { id: "p1" } },
  ],
  metadata: { status: "awaiting_approval" },
};
const finished: HistoryMessage = {
  ...waiting,
  parts: [...waiting.parts.slice(0, 2), { type: "text", text: "Едем на море", state: "done" }],
  metadata: { status: "complete" },
};

const gate = () => {
  let open!: () => void;
  const opened = new Promise<void>((resolve) => { open = resolve; });
  return { opened, open };
};
const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 50)); });

/** Чат ждёт ответа человека, а вкладка уже перечитывает историю (открылась подписка): её ответ придёт по `history.open()`. */
async function chatWithRereadInFlight(endpoint: "widget" | "approval") {
  const server = fakeChatServer({ history: [question, waiting], resumable: true });
  server.state.watch = true;
  const history = gate();
  const reply = gate();
  let historyReads = 0;
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const isHistory = (init?.method ?? "GET") === "GET" && String(input) === "/api/chat/c1";
    if (isHistory && ++historyReads === 2) await history.opened;
    return server.fetch(input, init);
  };
  server.state.gate[endpoint] = reply.opened;
  const hook = renderChatHook(server, { fetch });
  await waitFor(() => expect(historyReads).toBe(2));
  return { ...hook, server, history, reply };
}

/** Сервер продолжил ход: история отдаётся без идущего ответа, он целиком придёт потоком. */
function continueTurn(server: ReturnType<typeof fakeChatServer>) {
  server.state.running = true;
  server.state.history = [question];
}

const textOf = (message: { parts: ReadonlyArray<{ type: string }> } | undefined) =>
  (message?.parts ?? []).map((part) => (part.type === "text" ? (part as unknown as { text: string }).text : "")).join("");

describe("useAgentChat: история перечитывается, пока ответ человека идёт на сервер", () => {
  it.each(["widget", "approval"] as const)("%s: вкладка подключается к продолжению один раз, вопрос не пропадает", async (endpoint) => {
    const { result, server, history, reply } = await chatWithRereadInFlight(endpoint);
    act(() => {
      if (endpoint === "widget") void result.current.answerWidget("w1", { "выбрано": "Море" });
      else void result.current.respondToApproval("p1", "allow");
    });
    await waitFor(() => expect(server.requestsTo(endpoint)).toHaveLength(1));
    continueTurn(server);
    history.open();
    await settle();
    reply.open();
    await waitFor(() => expect(server.resumed.length).toBeGreaterThan(0));
    await settle();

    // Каждое подключение получает продолжение целиком, с начала хода.
    server.state.running = false;
    server.state.history = [question, finished];
    await act(async () => {
      for (const stream of server.resumed) stream.push({ type: "start", messageId: "a1" });
      for (const stream of server.resumed) stream.push({ type: "text-start", id: "t" });
      for (const stream of server.resumed) stream.push({ type: "text-delta", id: "t", delta: "Едем на море" });
      await new Promise((resolve) => setTimeout(resolve, 30));
    });
    expect.soft(textOf(result.current.messages.at(-1))).toBe("Едем на море");
    expect.soft(result.current.messages.at(-1)?.parts.some((part) => part.type === "tool-ask_choice")).toBe(true);
    expect(server.requestsTo("stream")).toHaveLength(1);

    act(() => { for (const stream of server.resumed) stream.finish(); });
    await waitFor(() => expect(result.current.busy).toBe(false));
    expect(textOf(result.current.messages.at(-1))).toBe("Едем на море");
  });

  it("ответ на виджет не дошёл: отложенное перечитывание не теряется", async () => {
    const { result, server, history, reply } = await chatWithRereadInFlight("widget");
    act(() => void result.current.answerWidget("w1", { "выбрано": "Море" }));
    await waitFor(() => expect(server.requestsTo("widget")).toHaveLength(1));
    const added: HistoryMessage = { id: "n1", role: "user", parts: [{ type: "text", text: "Задача готова" }] };
    server.state.history = [question, waiting, added];
    server.state.fail.add("widget");
    history.open();
    await settle();
    reply.open();
    await waitFor(() => expect(result.current.widgetFailure?.kind).toBe("connection"));
    await waitFor(() => expect(result.current.messages.map((message) => message.id)).toEqual(["u1", "a1", "n1"]));
  });

  it("приложение попросило перечитать чат (reloadKey), пока ответ на виджет в пути: чтение ждёт конца хода и не теряется", async () => {
    const server = fakeChatServer({ history: [question, waiting], resumable: true });
    const reply = gate();
    server.state.gate.widget = reply.opened;
    const { result, rerender } = renderHook(({ reloadKey }) => useAgentChat({ api: "/api/chat", chatId: "c1", fetch: server.fetch, reloadKey }), {
      initialProps: { reloadKey: 0 },
    });
    await waitFor(() => expect(result.current.messages).toHaveLength(2));
    act(() => void result.current.answerWidget("w1", { "выбрано": "Море" }));
    await waitFor(() => expect(server.requestsTo("widget")).toHaveLength(1));
    continueTurn(server);
    rerender({ reloadKey: 1 });
    await settle();
    reply.open();
    await waitFor(() => expect(server.resumed.length).toBeGreaterThan(0));
    await settle();
    expect(server.requestsTo("stream")).toHaveLength(1);
    const readsDuringTurn = server.requestsTo("history").length;

    server.state.running = false;
    server.state.history = [question, finished];
    act(() => server.resumed[0]!.answer("Едем на море"));
    await waitFor(() => expect(server.requestsTo("history").length).toBeGreaterThan(readsDuringTurn));
    await waitFor(() => expect(textOf(result.current.messages.at(-1))).toBe("Едем на море"));
  });
});
