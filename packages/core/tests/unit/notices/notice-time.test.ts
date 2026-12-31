import { describe, expect, it } from "vitest";
import type { AgentNotice } from "../../../src/notices/agent-notice";
import { noticesOfPart, noticeText } from "../../../src/notices/notices-for-model";
import { askInNewChat, doneNotice, lastUserTexts, noticeService, scriptedModel, waitTurn } from "../support/notice-chat";

const NOW = "2026-10-05T12:00:00.000Z";
const EARLIER = "2026-10-05T11:20:00.000Z";

async function chatWith(notices: AgentNotice[], wakeAgent = true) {
  let time = NOW;
  const model = scriptedModel();
  const { service } = noticeService(model, { now: () => new Date(time) });
  const chat = await askInNewChat(service);
  const deliver = () => service.deliverNotices({ ownerId: "anna", chatId: chat.id, notices, wakeAgent, deliveryKey: "k1" });
  await deliver();
  await waitTurn(service, chat.id);
  const stored = async () => (await service.getHistory("anna", chat.id))!.messages.flatMap((message) => message.parts.flatMap(noticesOfPart));
  return { model, stored, deliver, setTime: (next: string) => void (time = next) };
}

describe("время уведомления", () => {
  it("нет своего — время записи в чат; повтор доставки его не меняет", async () => {
    const { stored, deliver, setTime } = await chatWith([{ kind: "conversation_started", title: "Поздоровайся" }], false);
    expect(await stored()).toEqual([{ kind: "conversation_started", title: "Поздоровайся", at: NOW }]);
    setTime("2026-10-06T09:00:00.000Z");
    await deliver();
    expect((await stored()).map(({ at }) => at)).toEqual([NOW]);
  });

  it("время события важнее времени записи", async () => {
    const { stored } = await chatWith([{ ...doneNotice("Отчёт", "готов"), at: EARLIER }], false);
    expect((await stored())[0]!.at).toBe(EARLIER);
  });

  it("модель времени, названия действия и подписей полей не видит", async () => {
    const plain: AgentNotice = { kind: "task_awaiting_approval", taskId: "t1", title: "Уборка", approval: { approvalId: "a", toolName: "clean", input: { folder: "x" } } };
    const full: AgentNotice = { ...plain, at: EARLIER, approval: { ...plain.approval!, title: "Очистить", fieldLabels: { folder: "Папка" } } };
    expect(noticeText(full)).toBe(noticeText(plain));
    const { model } = await chatWith([full]);
    expect(lastUserTexts(model.doStreamCalls.at(-1)!)[0]).toBe(noticeText(plain));
  });
});
