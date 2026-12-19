import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FlowDeliveryOutcome, FlowOutgoing } from "../../src/runtime/flow-types";
import { clockAt, human, OWNER, tick, timerChat } from "./timer-chat";
import { msk, promptText } from "./days-chat";
import { withoutSilenceTimers } from "../flow-fixtures";

// `flow.reopen` с `allowBlocked`: человек запретил боту писать, потом разрешил и ответил — разговор продолжается.

beforeEach(() => {
  process.env.TZ = "UTC";
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(msk(14, 10)) });
});
afterEach(() => {
  vi.useRealTimers();
  delete process.env.TZ;
});

/** Касания 15 мин и 1 ч; программа `lengthDays` дней. */
const nudging = (lengthDays?: number) => (json: Record<string, any>) => {
  withoutSilenceTimers(json);
  json.schedule = { dayStart: "09:00", nightFrom: "21:00", ...(lengthDays && { lengthDays }), nudges: { afterSilence: [{ amount: 15, unit: "min" }, { amount: 1, unit: "h" }] } };
};

/** Чат с доставкой приложения: исходы по очереди, дальше — `delivered`. */
function appChannel(outcomes: FlowDeliveryOutcome[] = [], lengthDays?: number) {
  const chat = timerChat({ edit: nudging(lengthDays) });
  const sent: FlowOutgoing[] = [];
  chat.flow.attach({
    portFor: () => chat.service,
    deliver: async (message) => {
      sent.push(message);
      return outcomes.shift() ?? { status: "delivered" };
    },
  });
  return { ...chat, sent };
}

/** Человек пишет в 10:00, касание в 10:15 не доставлено: человек заблокировал бота. */
async function blockedByDelivery(lengthDays?: number) {
  const chat = appChannel([{ status: "blocked" }], lengthDays);
  const { id } = await chat.service.createChat(OWNER);
  await human(chat, id, "Курс по акварели");
  clockAt(msk(14, 10, 15));
  await tick(chat, id);
  expect(await chat.store.getChat(id)).toMatchObject({ endReason: "blocked", dueAt: null });
  return { chat, id };
}

const MIN = 60_000;

describe("flow.reopen и конец blocked", () => {
  it("без allowBlocked — отказ blocked, как раньше (и с allowFinal тоже)", async () => {
    const { chat, id } = await blockedByDelivery();
    clockAt(msk(14, 10, 45));
    expect(await chat.flow.reopen({ ownerId: OWNER, chatId: id })).toEqual({ reopened: false, reason: "blocked" });
    expect(await chat.flow.reopen({ ownerId: OWNER, chatId: id, allowFinal: true })).toEqual({ reopened: false, reason: "blocked" });
    expect((await chat.store.getChat(id))?.endReason).toBe("blocked");
  });

  it("с allowBlocked — открыт: конец blocked, поставленный самим SDK по ответу доставки", async () => {
    const { chat, id } = await blockedByDelivery();
    clockAt(msk(14, 10, 45));
    expect(await chat.flow.reopen({ ownerId: OWNER, chatId: id, allowBlocked: true, reason: "разрешил писать" })).toEqual({ reopened: true });
    expect(await chat.store.getChat(id)).toMatchObject({ endedAt: null, endReason: null });
    expect(await chat.flow.admit({ ownerId: OWNER, chatId: id })).toEqual({ kind: "answer" });
  });

  it("с allowBlocked — открыт и конец blocked, поставленный приложением (end)", async () => {
    const chat = appChannel();
    const { id } = await chat.service.createChat(OWNER);
    await human(chat, id, "Курс");
    await chat.flow.end({ ownerId: OWNER, chatId: id, reason: "blocked" });
    expect(await chat.flow.reopen({ ownerId: OWNER, chatId: id })).toEqual({ reopened: false, reason: "blocked" });
    expect(await chat.flow.reopen({ ownerId: OWNER, chatId: id, allowBlocked: true })).toEqual({ reopened: true });
  });

  it("allowBlocked не открывает deadline и final", async () => {
    for (const reason of ["deadline", "final"]) {
      const chat = appChannel();
      const { id } = await chat.service.createChat(OWNER);
      await human(chat, id, "Курс");
      await chat.flow.end({ ownerId: OWNER, chatId: id, reason });
      expect(await chat.flow.reopen({ ownerId: OWNER, chatId: id, allowBlocked: true })).toEqual({ reopened: false, reason });
    }
  });

  it("endedAfter: закончился раньше — ended_too_long_ago", async () => {
    const { chat, id } = await blockedByDelivery();
    clockAt(msk(14, 12));
    expect(await chat.flow.reopen({ ownerId: OWNER, chatId: id, allowBlocked: true, endedAfter: new Date(msk(14, 11)) })).toEqual({ reopened: false, reason: "ended_too_long_ago" });
    expect((await chat.store.getChat(id))?.endReason).toBe("blocked");
    expect(await chat.flow.reopen({ ownerId: OWNER, chatId: id, allowBlocked: true, endedAfter: new Date(msk(14, 10)) })).toEqual({ reopened: true });
  });

  it("срок программы вышел — deadline_passed", async () => {
    const { chat, id } = await blockedByDelivery(1);
    clockAt(msk(16, 12));
    expect(await chat.flow.reopen({ ownerId: OWNER, chatId: id, allowBlocked: true })).toEqual({ reopened: false, reason: "deadline_passed" });
    expect((await chat.store.getChat(id))?.endReason).toBe("blocked");
  });

  it("после открытия ход идёт с историей, недоставленное модель не видит; доставка работает и касания назначаются", async () => {
    const { chat, id } = await blockedByDelivery();
    const lost = chat.sent[0]!.text;
    clockAt(msk(14, 10, 45));
    await chat.flow.reopen({ ownerId: OWNER, chatId: id, allowBlocked: true });
    expect(await chat.store.getChat(id)).toMatchObject({ windowClosed: false, delivery: null });

    clockAt(msk(14, 10, 50));
    await human(chat, id, "Я разрешил, отвечаю на ваш вопрос");
    const prompt = promptText(chat.model.doStreamCalls.at(-1)!);
    expect(prompt).toContain("Курс по акварели");
    expect(prompt).toContain("Я разрешил, отвечаю на ваш вопрос");
    expect(prompt).not.toContain(lost);
    expect((await chat.store.getChat(id))?.endedAt).toBeNull();
    // Ответ хода доставляет канал SDK; касание назначено от ответа агента.
    const afterTurn = await chat.store.getChat(id);
    expect(afterTurn?.dueAt).not.toBeNull();
    expect(Date.parse(afterTurn!.dueAt!)).toBeGreaterThanOrEqual(msk(14, 10, 50) + 15 * MIN);

    const sentBefore = chat.sent.length;
    clockAt(Date.parse(afterTurn!.dueAt!));
    await tick(chat, id);
    expect(chat.sent).toHaveLength(sentBefore + 1);
    expect(chat.sent.at(-1)).toMatchObject({ reasons: [{ kind: "silence", step: 1 }], attempt: 1 });
    expect((await chat.store.getChat(id))?.endedAt).toBeNull();
  });

  it("без ответа человека касания идут от открытия (шаг 1), а не сразу и не никогда", async () => {
    const { chat, id } = await blockedByDelivery();
    clockAt(msk(14, 10, 45));
    await chat.flow.reopen({ ownerId: OWNER, chatId: id, allowBlocked: true });
    const due = (await chat.store.getChat(id))?.dueAt;
    expect(due).not.toBeNull();
    expect(Date.parse(due!)).toBeGreaterThanOrEqual(msk(14, 10, 45) + 15 * MIN);
    const sentBefore = chat.sent.length;
    clockAt(Date.parse(due!));
    await tick(chat, id);
    expect(chat.sent).toHaveLength(sentBefore + 1);
    expect(chat.sent.at(-1)).toMatchObject({ reasons: [{ kind: "silence", step: 1 }] });
  });

  it("повторная блокировка после открытия снова ставит blocked, повторное открытие работает", async () => {
    const { chat, id } = await blockedByDelivery();
    clockAt(msk(14, 10, 45));
    await chat.flow.reopen({ ownerId: OWNER, chatId: id, allowBlocked: true });
    const message = (await chat.service.peekHistory(OWNER, id)).messages.at(-1)!;
    await chat.flow.reportDelivery({ chatId: id, messageId: message.id, outcome: { status: "blocked" } });
    await chat.flow.settled();
    expect((await chat.store.getChat(id))?.endReason).toBe("blocked");
    clockAt(msk(14, 11, 30));
    expect(await chat.flow.reopen({ ownerId: OWNER, chatId: id, allowBlocked: true })).toEqual({ reopened: true });
  });
});
