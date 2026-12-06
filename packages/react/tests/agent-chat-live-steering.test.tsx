// @vitest-environment jsdom
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { russianLabels } from "../src/labels";
import { fakeChatServer } from "./support/fake-chat-server";
import { steeringStubSkin } from "./support/stub-skin";
import { kinds, renderAgentChat, sendQuestion, setupChatDom } from "./support/chat-dom";

setupChatDom();

const steer = { type: "data-agent-steer", data: true };
const delivered = (messageId: string, text: string) => ({ type: "data-agent-steer-delivered", data: { messageId, parts: [{ type: "text", text }] } });
/** Тексты ленты по порядку: сообщения человека и куски ответов. */
const feedTexts = (container: ParentNode = document) =>
  [...container.querySelectorAll('[data-kind="user"], [data-kind="text"]')].map((node) => node.textContent);

describe("AgentChat: поправка, доставленная в идущий ход", () => {
  it("живой ход: поправка встаёт внутрь ответа на месте доставки, без «учтёт на следующем шаге»", async () => {
    const server = fakeChatServer();
    server.state.steer.result = "delivered";
    renderAgentChat(server, { skin: steeringStubSkin });
    const stream = await sendQuestion(server, "Нарисуй кнопку");
    stream.push({ type: "start", messageId: "a1" });
    stream.push({ type: "text-start", id: "t1" });
    stream.push({ type: "text-delta", id: "t1", delta: "Рисую" });
    stream.push({ type: "text-end", id: "t1" });
    await screen.findByText("Рисую");
    fireEvent.change(screen.getByLabelText("поле"), { target: { value: "Сделай синей" } });
    fireEvent.submit(screen.getByLabelText("поле").closest("form")!);
    await waitFor(() => expect(server.requestsTo("steer")).toHaveLength(1));
    const id = (server.requestsTo("steer")[0]!.body as { message: { id: string } }).message.id;

    stream.push(delivered(id, "Сделай синей"));
    stream.push({ type: "text-start", id: "t2" });
    stream.push({ type: "text-delta", id: "t2", delta: "Учёл синий" });
    await screen.findByText("Учёл синий");
    expect(feedTexts()).toEqual(["Нарисуй кнопку", "Рисую", "Сделай синей", "Учёл синий"]);
    expect(screen.queryByText(russianLabels.steeringPending)).toBeNull();

    stream.finish("t2");
    stream.end();
    await waitFor(() => expect(screen.getByLabelText("поле").closest("form")!.getAttribute("data-busy")).toBe("false"));
    expect(feedTexts()).toEqual(["Нарисуй кнопку", "Рисую", "Сделай синей", "Учёл синий"]);
  });

  it("после перезагрузки: тот же порядок, поправка одна и без пометки", async () => {
    const server = fakeChatServer({
      history: [
        { id: "u1", role: "user", parts: [{ type: "text", text: "Нарисуй кнопку" }] },
        { id: "a1", role: "assistant", parts: [{ type: "text", text: "Рисую" }, delivered("p1", "Сделай синей"), { type: "text", text: "Учёл синий" }], metadata: { status: "complete" } },
        { id: "p1", role: "user", parts: [{ type: "text", text: "Сделай синей" }, steer] },
      ],
    });
    const { container } = renderAgentChat(server, { skin: steeringStubSkin });
    await screen.findByText("Учёл синий");
    expect(feedTexts(container)).toEqual(["Нарисуй кнопку", "Рисую", "Сделай синей", "Учёл синий"]);
    expect(screen.queryByText(russianLabels.steeringPending)).toBeNull();
    // Ответ один для человека: у него одна пара кнопок, а не у каждого куска.
    expect(kinds(container).filter((kind) => kind === "answer-retry")).toHaveLength(0);
  });

  it("другая вкладка посреди хода: ждущая на сервере, но уже доставленная — внутри ответа, один раз", async () => {
    const server = fakeChatServer({
      history: [
        { id: "u1", role: "user", parts: [{ type: "text", text: "Нарисуй кнопку" }] },
        { id: "a1", role: "assistant", parts: [{ type: "text", text: "Рисую" }, delivered("p1", "Сделай синей"), { type: "text", text: "Учёл синий" }], metadata: { status: "complete" } },
      ],
    });
    server.state.pendingMessages = [{ id: "p1", role: "user", parts: [{ type: "text", text: "Сделай синей" }, steer] }];
    const { container } = renderAgentChat(server, { skin: steeringStubSkin });
    await screen.findByText("Учёл синий");
    expect(feedTexts(container)).toEqual(["Нарисуй кнопку", "Рисую", "Сделай синей", "Учёл синий"]);
    expect(screen.queryByText(russianLabels.steeringPending)).toBeNull();
  });

  it("доставлена после «Стопа»: отметка в конце остановленного ответа — поправка после ответа, без «остановлен до начала»", async () => {
    const server = fakeChatServer({
      history: [
        { id: "u1", role: "user", parts: [{ type: "text", text: "Нарисуй кнопку" }] },
        { id: "a1", role: "assistant", parts: [{ type: "text", text: "Рисую" }, delivered("p1", "Сделай синей")], metadata: { status: "stopped" } },
        { id: "p1", role: "user", parts: [{ type: "text", text: "Сделай синей" }, steer] },
      ],
    });
    const { container } = renderAgentChat(server, { skin: steeringStubSkin });
    await screen.findByText("Сделай синей");
    expect(feedTexts(container)).toEqual(["Нарисуй кнопку", "Рисую", "Сделай синей"]);
    expect(screen.queryByText(russianLabels.answerStoppedEmpty)).toBeNull();
    expect(screen.queryByText(russianLabels.answerEmpty)).toBeNull();
    expect(screen.queryByText(russianLabels.steeringPending)).toBeNull();
  });
});
