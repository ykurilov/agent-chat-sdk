import { afterEach, describe, expect, it, vi } from "vitest";
import { anna } from "../../../messengers/tests/fake-apis/rig";
import { vkChannel } from "../../../messengers/tests/integration/support/channels";
import { type RealChat, startRealChat } from "../../../messengers/tests/integration/support/real-chat";
import { buildAgentFlow } from "../../src/runtime/agent-flow";
import { memoryFlowStore } from "../../src/store/memory";
import { fixtureJson } from "../flow-fixtures";
import { emptyClientCard, fakeJudge } from "./flow-chat";

// Человек запретил боту писать, через время написал сам — без события «разрешил» (message_allow). Приложение открывает
// разговор в `beforeTurn` (`reopen` с `allowBlocked`), ответ агента доходит.

const REMIND = "Вы ещё здесь? Можем продолжить, когда будет удобно.";
const annaChat = { id: anna.id, type: "private" as const };

let real: RealChat | undefined;
afterEach(async () => {
  await real?.close();
  real = undefined;
});

async function vkFlow() {
  const { judge } = fakeJudge({ yes: [] });
  const flow = buildAgentFlow(
    {
      loadFlow: async () => ({ flowId: "sales-review", versionId: "v1", flow: fixtureJson("sales-review") }),
      store: memoryFlowStore(),
      judge: { fallback: { modelId: "mock-model", providerId: "mock" } },
      logError: () => {},
    },
    { judge, clientCard: emptyClientCard() },
  );
  const reopened: unknown[] = [];
  real = await startRealChat({
    channel: await vkChannel(),
    server: flow.withChat({
      agent: { instructions: "Ты помощник.", timeZone: "Europe/Moscow" },
      // Приложение: входящее сообщение человека — повод открыть разговор, закрытый блокировкой.
      beforeTurn: async ({ userId, chat, action }) => {
        if (action === "send") reopened.push(await flow.reopen({ ownerId: userId, chatId: chat.id, allowBlocked: true, reason: "человек написал сам" }));
        return undefined;
      },
    }),
    messengers: { onAnswerDelivery: (report) => flow.reportDelivery(report) },
  });
  flow.attach(real.service);
  await real.link(anna, "anna");
  real.model.script({ text: "Здравствуйте! О чём ваш курс?" });
  await real.human({ type: "text", chat: annaChat, from: anna, text: "Привет" });
  await flow.settled();
  return { flow, chat: real, reopened };
}

describe("blocked → сообщение человека → reopen → ответ агента", () => {
  it("без события message_allow: метка снята, разговор открыт, ответ доставлен, касания снова идут", async () => {
    const { flow, chat, reopened } = await vkFlow();
    const [conversation] = await chat.store.listConversationsOfUser("anna");
    const chatId = conversation!.currentChatId!;

    // Запретил писать; касание по тишине упирается в блокировку — разговор закончен `blocked`.
    await chat.human({ type: "blocked", from: anna });
    expect((await chat.store.getConversation(conversation!))?.blocked).toBe(true);
    vi.setSystemTime(Date.now() + 3 * 60 * 60 * 1000);
    await flow.tick();
    await flow.settled();
    await chat.settle();
    expect((await flow.readRun("anna", chatId))?.endReason).toBe("blocked");
    expect(chat.textsIn(annaChat.id)).not.toContain(REMIND);
    reopened.length = 0;

    // Написал сам, без «разрешил».
    chat.model.script({ text: "Рад, что вы вернулись! Продолжим." });
    await chat.human({ type: "text", chat: annaChat, from: anna, text: "Я разрешил, отвечаю на ваш вопрос" });
    await flow.settled();
    await chat.settle();
    expect(reopened[0]).toEqual({ reopened: true });
    expect(chat.textsIn(annaChat.id).at(-1)).toBe("Рад, что вы вернулись! Продолжим.");
    expect((await flow.readRun("anna", chatId))?.endedAt).toBeUndefined();
    expect((await chat.store.getConversation(conversation!))?.blocked).toBe(false);
    expect(chat.errors).toEqual([]);

    // Следующее касание по тишине доходит до человека.
    const sent = chat.channel.outgoing.length;
    vi.setSystemTime(Date.now() + 3 * 60 * 60 * 1000);
    await flow.tick();
    await flow.settled();
    await chat.until(() => chat.channel.outgoing.length > sent, "касание после открытия");
    expect(chat.textsIn(annaChat.id).at(-1)).toBe(REMIND);
    expect((await flow.readRun("anna", chatId))?.endedAt).toBeUndefined();
  });
});
