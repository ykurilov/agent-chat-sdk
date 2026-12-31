// @vitest-environment jsdom
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { expect, it } from "vitest";
import { renderAgentChat, setupChatDom } from "./support/chat-dom";
import { fakeChatServer } from "./support/fake-chat-server";

setupChatDom();

/*
 * «Отправить», пока история чата ещё грузится. Скин пропускает нажатие, только когда `canSubmit` — `true`, поэтому
 * здесь нажимается сама кнопка: у недоступной кнопки нажатия нет.
 */

const sendButton = () => screen.getByRole("button", { name: "послать" }) as HTMLButtonElement;
const type = (text: string) => fireEvent.change(screen.getByLabelText("поле"), { target: { value: text } });

function serverWithHeldHistory() {
  const server = fakeChatServer();
  let releaseHistory!: () => void;
  server.state.gate.history = new Promise<void>((resolve) => (releaseHistory = resolve));
  return { server, releaseHistory };
}

it("нажатие до загрузки истории не теряется: сообщение уходит одно, как только история пришла", async () => {
  const { server, releaseHistory } = serverWithHeldHistory();
  renderAgentChat(server);
  expect(sendButton().disabled).toBe(true);
  type("Вопрос сразу");
  fireEvent.click(sendButton());
  fireEvent.click(sendButton());
  expect(server.requestsTo("messages")).toHaveLength(0);

  releaseHistory();
  await waitFor(() => expect(server.requestsTo("messages")).toHaveLength(1));
  expect(server.requestsTo("messages")[0]?.body).toMatchObject({ message: { parts: [{ type: "text", text: "Вопрос сразу" }] } });
  await waitFor(() => expect((screen.getByLabelText("поле") as HTMLTextAreaElement).value).toBe(""));
  expect(server.requestsTo("messages")).toHaveLength(1);
});

it("история не загрузилась — ждать нечего: кнопка недоступна, текст остаётся в поле", async () => {
  const server = fakeChatServer();
  server.state.fail.add("history");
  renderAgentChat(server);
  type("Вопрос");
  await waitFor(() => expect(server.requestsTo("history").length).toBeGreaterThan(0));
  await waitFor(() => expect(sendButton().disabled).toBe(true));
  expect((screen.getByLabelText("поле") as HTMLTextAreaElement).value).toBe("Вопрос");
  expect(server.requestsTo("messages")).toHaveLength(0);
});
