// @vitest-environment jsdom
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { setupChatDom } from "../../../packages/react/tests/support/chat-dom";
import { ChatLabelsProvider, englishLabels } from "@ykurilov/agent-chat-react";
import { fakeChatServer } from "../../../packages/react/tests/support/fake-chat-server";
import { AgentChat } from "../src/chat";
import { setupBrowserStubs } from "./browser-stubs";

setupChatDom();
setupBrowserStubs();

type Server = ReturnType<typeof fakeChatServer>;

function openChat(server: Server) {
  vi.stubGlobal("fetch", server.fetch);
  return render(<AgentChat api="/api/chat" chatId="c1" />);
}

const field = () => screen.findByRole("textbox", { name: "Сообщение" });
const feed = () => within(screen.getByRole("log"));

async function ask(server: Server, text: string) {
  const input = await field();
  fireEvent.change(input, { target: { value: text } });
  fireEvent.keyDown(input, { key: "Enter" });
  await waitFor(() => expect(server.streams).toHaveLength(1));
  return server.streams[0]!;
}

describe("чат в скине «Рассвет»", () => {
  it("вопрос уходит по Enter и виден в ленте, поле пустеет, ответ приходит", async () => {
    const server = fakeChatServer();
    openChat(server);
    const input = (await field()) as HTMLTextAreaElement;
    fireEvent.keyDown(input, { key: "Enter" });
    expect(server.streams).toHaveLength(0);
    fireEvent.change(input, { target: { value: "Привет" } });
    fireEvent.keyDown(input, { key: "Enter", shiftKey: true });
    expect(server.streams).toHaveLength(0);

    const stream = await ask(server, "Привет");
    await feed().findByText("Привет");
    expect(input.value).toBe("");
    await act(async () => stream.answer("Здравствуйте"));
    await waitFor(() => expect(screen.getByRole("log").textContent).toContain("Здравствуйте"));
  });

  it("ответ растёт по мере потока", async () => {
    const server = fakeChatServer();
    openChat(server);
    const stream = await ask(server, "Вопрос");
    await act(async () => {
      stream.push({ type: "start", messageId: "a1" });
      stream.push({ type: "text-start", id: "t" });
      stream.push({ type: "text-delta", id: "t", delta: "Начало" });
    });
    await waitFor(() => expect(screen.getByRole("log").textContent).toContain("Начало"));
    await act(async () => stream.push({ type: "text-delta", id: "t", delta: " и конец" }));
    await waitFor(() => expect(screen.getByRole("log").textContent).toContain("Начало и конец"));
    await act(async () => stream.finish());
  });

  it("«Стоп» останавливает ответ и остаётся, когда в поле уже набран текст", async () => {
    const server = fakeChatServer();
    openChat(server);
    const stream = await ask(server, "Вопрос");
    await act(async () => {
      stream.push({ type: "start", messageId: "a1" });
      stream.push({ type: "text-start", id: "t" });
      stream.push({ type: "text-delta", id: "t", delta: "Начало" });
    });
    await screen.findByRole("button", { name: "Остановить" });
    fireEvent.change(await field(), { target: { value: "Ещё мысль" } });
    fireEvent.click(await screen.findByRole("button", { name: "Остановить" }));
    await waitFor(() => expect(server.requests.some((request) => request.url.endsWith("/stop"))).toBe(true));
    await act(async () => stream.finish());
  });

  it("надписи деталей берутся из словаря приложения", async () => {
    const server = fakeChatServer({
      history: [
        { id: "u1", role: "user", parts: [{ type: "text", text: "Hi" }] },
        { id: "a1", role: "assistant", parts: [{ type: "text", text: "Hello" }] },
      ],
    });
    vi.stubGlobal("fetch", server.fetch);
    render(
      <ChatLabelsProvider labels={englishLabels}>
        <AgentChat api="/api/chat" chatId="c1" />
      </ChatLabelsProvider>,
    );
    await screen.findByRole("textbox", { name: "Message" });
    await screen.findByRole("button", { name: "Copy answer" });
    screen.getByRole("button", { name: "Send" });
  });

  it("история с рассуждением и вызовом инструмента показывается вместе с ответом", async () => {
    const server = fakeChatServer({
      history: [
        { id: "u1", role: "user", parts: [{ type: "text", text: "Какая погода?" }] },
        {
          id: "a1",
          role: "assistant",
          parts: [
            { type: "reasoning", text: "Надо посмотреть", state: "done" },
            { type: "tool-weather", toolCallId: "t1", state: "output-available", input: { city: "Убуд" }, output: { sky: "ясно" } },
            { type: "text", text: "Ясно и **тепло**" },
          ],
        },
      ],
    });
    openChat(server);
    await waitFor(() => feed().getByText("Какая погода?"));
    expect(feed().getByText("тепло").closest("strong, b")).not.toBeNull();
    expect(feed().getAllByText(/weather/).length).toBeGreaterThan(0);
  });

  const asks = (id: string, folder: string) => ({ type: "tool-delete_notes", title: "Удалить заметки", toolCallId: id, state: "approval-requested", input: { folder }, approval: { id } });
  const helperAsks = (id: string, folder: string) => ({
    type: "tool-helper_editor",
    toolCallId: id,
    state: "output-available",
    input: { task: "Удали" },
    output: { task: "Удали", steps: [], text: "", status: "awaiting_approval", pendingApproval: { approvalId: id, toolName: "delete_notes", title: "Удалить заметки", input: { folder } } },
  });

  it.each([
    ["агент", asks],
    ["помощники", helperAsks],
  ])("%s, два запроса сразу: нажатие на второй, пока решение по первому в пути, его не запирает", async (_name, part) => {
    const server = fakeChatServer({
      history: [
        { id: "u1", role: "user", parts: [{ type: "text", text: "Удали" }] },
        { id: "a1", role: "assistant", parts: [part("ap1", "первая"), part("ap2", "вторая")], metadata: { status: "awaiting_approval" } },
      ],
    });
    server.state.approval = { status: 200, body: { resumed: false } };
    let release = () => {};
    server.state.gate.approval = new Promise<void>((resolve) => (release = resolve));
    openChat(server);
    const allow = (folder: string) => within(screen.getAllByRole("group", { name: "Агент хочет: Удалить заметки" }).find((group) => group.textContent?.includes(folder))!).getByRole("button", { name: "Разрешить" });
    await screen.findAllByRole("button", { name: "Разрешить" });
    fireEvent.click(allow("первая"));
    fireEvent.click(allow("вторая"));
    expect(server.requestsTo("approval")).toHaveLength(1);
    await act(async () => release());
    await waitFor(() => expect(screen.getAllByRole("button", { name: "Разрешить" })).toHaveLength(1));
    await waitFor(() => expect(allow("вторая").getAttribute("aria-disabled")).toBeNull());
    fireEvent.click(allow("вторая"));
    await waitFor(() => expect(server.requestsTo("approval").map(({ url }) => url.split("/").at(-1))).toEqual(["ap1", "ap2"]));
  });
});
