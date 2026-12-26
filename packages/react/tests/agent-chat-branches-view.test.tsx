// @vitest-environment jsdom
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import type { ComponentProps } from "react";
import { describe, expect, it } from "vitest";
import type { ChatSkin } from "../src/skin-contract";
import { renderAgentChat, settle, setupChatDom } from "./support/chat-dom";
import { fakeChatServer } from "./support/fake-chat-server";
import type { HistoryMessage } from "./support/fake-chat-server";
import { stubSkin } from "./support/stub-skin";

/** Договор скина 43: `branches` — данные переключателя веток рядом с готовым `branchSwitcher`. */
setupChatDom();

type UserProps = ComponentProps<ChatSkin["UserMessage"]>;
type AgentProps = ComponentProps<ChatSkin["AgentMessage"]>;

const question = (id: string, text: string): HistoryMessage => ({ id, role: "user", parts: [{ type: "text", text }] });
const answer = (id: string, text: string): HistoryMessage => ({ id, role: "assistant", parts: [{ type: "text", text, state: "done" }], metadata: { status: "complete" } });

/** Скин, который запоминает последние свойства сообщений. */
function recordingSkin() {
  const last: { user?: UserProps; agent?: AgentProps } = {};
  const skin: ChatSkin = {
    ...stubSkin,
    UserMessage: (props) => {
      last.user = props;
      return <stubSkin.UserMessage {...props} />;
    },
    AgentMessage: (props) => {
      last.agent = props;
      return <stubSkin.AgentMessage {...props} />;
    },
  };
  return { last, skin };
}

function threeAnswers() {
  const siblingIds = ["a1", "a2", "a3"];
  const branch = (id: string, text: string) => ({ messages: [question("u1", "Привет"), answer(id, text)], forks: [{ messageId: id, siblingIds }] });
  const server = fakeChatServer({ history: [question("u1", "Привет"), answer("a2", "Второй ответ")] });
  server.state.forks = [{ messageId: "a2", siblingIds }];
  server.state.branchTo = { a1: branch("a1", "Первый ответ"), a2: branch("a2", "Второй ответ"), a3: branch("a3", "Третий ответ") };
  return server;
}

describe("договор скина 43: branches", () => {
  it("ответ с соседями получает место и число вариантов, «назад» и «вперёд» переключают ветку", async () => {
    const server = threeAnswers();
    const { last, skin } = recordingSkin();
    renderAgentChat(server, { skin });
    await screen.findByText("Второй ответ");
    expect(last.agent?.branches).toEqual({ position: 2, count: 3, onPrevious: expect.any(Function), onNext: expect.any(Function) });
    expect(last.agent?.branchSwitcher).toBeTruthy();
    // У вопроса соседей нет.
    expect(last.user).not.toHaveProperty("branches");

    act(() => last.agent!.branches!.onPrevious!());
    await screen.findByText("Первый ответ");
    expect(server.requestsTo("branch").at(-1)?.body).toEqual({ messageId: "a1" });
    await waitFor(() => expect(last.agent?.branches).toEqual({ position: 1, count: 3, onNext: expect.any(Function) }));

    act(() => last.agent!.branches!.onNext!());
    await screen.findByText("Второй ответ");
    expect(server.requestsTo("branch").at(-1)?.body).toEqual({ messageId: "a2" });
    await waitFor(() => expect(last.agent?.branches?.position).toBe(2));
  });

  it("сообщение человека с соседями получает branches", async () => {
    const server = fakeChatServer({ history: [question("u2", "Привет по-другому"), answer("a2", "Ответ")] });
    server.state.forks = [{ messageId: "u2", siblingIds: ["u1", "u2"] }];
    const { last, skin } = recordingSkin();
    renderAgentChat(server, { skin });
    await screen.findByText("Ответ");
    expect(last.user?.branches).toEqual({ position: 2, count: 2, onPrevious: expect.any(Function) });
    expect(last.agent).not.toHaveProperty("branches");
  });

  it("пока идёт ответ, числа есть, а обработчиков нет", async () => {
    const server = threeAnswers();
    let shown: AgentProps["branches"];
    const skin: ChatSkin = {
      ...stubSkin,
      AgentMessage: (props) => {
        if (props.branches) shown = props.branches;
        return <stubSkin.AgentMessage {...props} />;
      },
    };
    renderAgentChat(server, { skin });
    await screen.findByText("Второй ответ");
    fireEvent.change(screen.getByLabelText("поле"), { target: { value: "Ещё" } });
    fireEvent.submit(screen.getByLabelText("поле").closest("form")!);
    await waitFor(() => expect(server.streams).toHaveLength(1));
    await settle();
    expect(shown).toEqual({ position: 2, count: 3 });
    server.streams[0]!.end();
  });
});
