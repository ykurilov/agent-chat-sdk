import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clockAt, human, MSK, OWNER, tick } from "./timer-chat";
import { daysChat, iso, msk, systemOf, threeDays } from "./days-chat";
import type { AgentFlowOptions } from "../../src/runtime/flow-types";
import { decideAfterEnd } from "../../src/runtime/flow-finish";
import { fixtureJson } from "../flow-fixtures";

// 0.50, конец разговора по решению приложения (`flow.end`): человека перевели на другой продукт — «switched».

beforeEach(() => {
  process.env.TZ = "UTC";
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(msk(13, 15)) });
});
afterEach(() => {
  vi.useRealTimers();
  delete process.env.TZ;
});

async function started(chat = daysChat()) {
  const { id } = await chat.service.createChat(OWNER);
  await human(chat, id, "Курс по акварели", MSK);
  return { chat, id };
}

describe("flow.end: конец с причиной приложения", () => {
  it("событие конца как у остальных концов, сроки сняты, место — в той же ноде", async () => {
    const { chat, id } = await started();
    expect(await chat.store.getChat(id)).toMatchObject({ dueAt: iso(msk(14, 9)) });
    clockAt(msk(13, 16));
    expect(await chat.flow.end({ ownerId: OWNER, chatId: id, reason: "switched", outcome: "перешёл на курс масла" })).toEqual({ ended: true });
    await chat.flow.settled();
    expect(await chat.store.getChat(id)).toMatchObject({ endReason: "switched", endedAt: iso(msk(13, 16)), dueAt: null });
    expect(chat.finished).toEqual([
      expect.objectContaining({ ownerId: OWNER, chatId: id, reason: "switched", outcome: "перешёл на курс масла", day: 1, state: "intro", at: new Date(msk(13, 16)) }),
    ]);
    expect(await chat.flow.readRun(OWNER, id)).toMatchObject({ state: "intro", endReason: "switched", endedAt: msk(13, 16) });
    // Таймер дня больше не ведёт чат.
    clockAt(msk(14, 9));
    await tick(chat, id);
    expect(await chat.flow.readRun(OWNER, id)).toMatchObject({ state: "intro" });
  });

  it("после конца — как настроено: reply — ответ по инструкции «после конца»; второй конец не случается", async () => {
    const { chat, id } = await started();
    await chat.flow.end({ ownerId: OWNER, chatId: id, reason: "switched" });
    expect(await chat.flow.admit({ ownerId: OWNER, chatId: id })).toEqual({ kind: "ended", reason: "switched", afterEnd: "reply" });
    await human(chat, id, "А можно ещё вопрос?", MSK);
    expect(systemOf(chat.model.doStreamCalls.at(-1)!)).toContain("Программа закончилась");
    expect(await chat.flow.end({ ownerId: OWNER, chatId: id, reason: "other" })).toEqual({ ended: false });
    expect(chat.finished).toHaveLength(1);
    expect(chat.finished[0]).not.toHaveProperty("outcome");
  });

  it("silent: после конца агент молчит", async () => {
    const { chat, id } = await started(daysChat({ edit: (json) => (threeDays(json), (json.afterEnd = "silent")) }));
    await chat.flow.end({ ownerId: OWNER, chatId: id, reason: "switched" });
    expect(await chat.flow.admit({ ownerId: OWNER, chatId: id })).toEqual({ kind: "ended", reason: "switched", afterEnd: "silent" });
  });

  it("чат не по сценарию — ended: false; пустая причина — исключение", async () => {
    const chat = daysChat();
    expect(await chat.flow.end({ ownerId: OWNER, chatId: "нет-такого", reason: "switched" })).toEqual({ ended: false });
    const { id } = await started(chat);
    await expect(chat.flow.end({ ownerId: OWNER, chatId: id, reason: " " })).rejects.toThrow("reason");
  });
});

// Приложение само решает для закончившегося чата: отвечать или молчать (`afterEnd`), не меняя закрепления версии.
describe("afterEnd: решение приложения после конца", () => {
  const silentVersion = (json: Record<string, any>) => (threeDays(json), (json.afterEnd = "silent"));
  const replyVersion = (json: Record<string, any>) => (threeDays(json), (json.afterEnd = "reply"));

  async function endedChat(edit: (json: Record<string, any>) => void, afterEnd?: AgentFlowOptions["afterEnd"]) {
    const { chat, id } = await started(daysChat({ edit, ...(afterEnd && { options: { afterEnd } }) }));
    await chat.flow.end({ ownerId: OWNER, chatId: id, reason: "switched" });
    return { chat, id, calls: () => chat.model.doStreamCalls.length };
  }

  it("без хода приложения — как раньше: silent-версия молчит", async () => {
    const { chat, id, calls } = await endedChat(silentVersion);
    const before = calls();
    await human(chat, id, "А можно ещё вопрос?", MSK);
    expect(calls()).toBe(before);
  });

  it("reply при silent-версии — агент отвечает по правилам «после конца»; хук видит чат и закреплённую версию", async () => {
    const afterEnd = vi.fn(() => "reply" as const);
    const { chat, id, calls } = await endedChat(silentVersion, afterEnd);
    const before = calls();
    await human(chat, id, "А можно ещё вопрос?", MSK);
    expect(calls()).toBe(before + 1);
    expect(systemOf(chat.model.doStreamCalls.at(-1)!)).toContain("Программа закончилась");
    // Ворота хода спрашивают одно место решения — один вызов на сообщение.
    expect(afterEnd).toHaveBeenCalledTimes(1);
    expect(afterEnd).toHaveBeenCalledWith({ ownerId: OWNER, chatId: id, flowId: "sales-review", versionId: "v1", flow: expect.objectContaining({ afterEnd: "silent" }), endReason: "switched" });
    expect(await chat.flow.admit({ ownerId: OWNER, chatId: id })).toEqual({ kind: "ended", reason: "switched", afterEnd: "reply" });
  });

  it("silent при reply-версии — агент молчит, ход не начинается", async () => {
    const afterEnd = vi.fn(async () => "silent" as const);
    const { chat, id, calls } = await endedChat(replyVersion, afterEnd);
    expect(await chat.flow.admit({ ownerId: OWNER, chatId: id })).toEqual({ kind: "ended", reason: "switched", afterEnd: "silent" });
    const before = calls();
    await human(chat, id, "А можно ещё вопрос?", MSK);
    expect(calls()).toBe(before);
  });

  it("undefined — по версии чата", async () => {
    const silent = await endedChat(silentVersion, () => undefined);
    expect(await silent.chat.flow.admit({ ownerId: OWNER, chatId: silent.id })).toEqual({ kind: "ended", reason: "switched", afterEnd: "silent" });
    const reply = await endedChat(replyVersion, async () => undefined);
    expect(await reply.chat.flow.admit({ ownerId: OWNER, chatId: reply.id })).toEqual({ kind: "ended", reason: "switched", afterEnd: "reply" });
    const before = reply.calls();
    await human(reply.chat, reply.id, "А можно ещё вопрос?", MSK);
    expect(reply.calls()).toBe(before + 1);
  });

  it("незаконченный чат хук не спрашивает", async () => {
    const afterEnd = vi.fn(() => "silent" as const);
    const { chat, id } = await started(daysChat({ edit: replyVersion, options: { afterEnd } }));
    const before = chat.model.doStreamCalls.length;
    await human(chat, id, "Ещё вопрос", MSK);
    expect(chat.model.doStreamCalls.length).toBe(before + 1);
    expect(afterEnd).not.toHaveBeenCalled();
  });

  it("хук упал или вернул чужое — по версии чата и запись в журнал; ход не падает", async () => {
    const thrown = await endedChat(silentVersion, async () => {
      throw new Error("база недоступна");
    });
    expect(await thrown.chat.flow.admit({ ownerId: OWNER, chatId: thrown.id })).toEqual({ kind: "ended", reason: "switched", afterEnd: "silent" });
    expect(thrown.chat.logError).toHaveBeenCalledWith(expect.stringContaining("afterEnd упал"));
    const before = thrown.calls();
    await human(thrown.chat, thrown.id, "А можно ещё вопрос?", MSK);
    expect(thrown.calls()).toBe(before);

    const odd = await endedChat(replyVersion, () => "maybe" as never);
    expect(await odd.chat.flow.admit({ ownerId: OWNER, chatId: odd.id })).toEqual({ kind: "ended", reason: "switched", afterEnd: "reply" });
    expect(odd.chat.logError).toHaveBeenCalledWith(expect.stringContaining("afterEnd вернул"));
  });

  it("одно решение на сообщение и для мессенджера: проверка до хода и сам ход не спрашивают хук заново", async () => {
    let answer: "reply" | "silent" = "silent";
    const afterEnd = vi.fn(() => answer);
    const { chat, id, calls } = await endedChat(replyVersion, afterEnd);
    // Мессенджер сначала проверяет ход (`assertTurnAllowed`), потом шлёт сообщение: хук меняет ответ между ними.
    await chat.service.assertTurnAllowed(OWNER, id, "send");
    answer = "reply";
    const before = calls();
    await human(chat, id, "А можно ещё вопрос?", MSK);
    expect(calls()).toBe(before);
    expect(afterEnd).toHaveBeenCalledTimes(1);
    expect(await chat.flow.admit({ ownerId: OWNER, chatId: id })).toMatchObject({ afterEnd: "silent" });
    expect(afterEnd).toHaveBeenCalledTimes(1);
    // Память короткая: через полминуты — снова спрашивает.
    clockAt(Date.now() + 31_000);
    expect(await chat.flow.admit({ ownerId: OWNER, chatId: id })).toMatchObject({ afterEnd: "reply" });
    expect(afterEnd).toHaveBeenCalledTimes(2);
  });

  it("хук упал при reply-версии — агент отвечает", async () => {
    const { chat, id, calls } = await endedChat(replyVersion, () => {
      throw new Error("база недоступна");
    });
    const before = calls();
    await human(chat, id, "А можно ещё вопрос?", MSK);
    expect(calls()).toBe(before + 1);
    expect(chat.logError).toHaveBeenCalledWith(expect.stringContaining("afterEnd упал"));
  });

  it("reply хука при silent-версии подхватывает своё правило приложения (afterEndRules)", async () => {
    const { chat, id } = await started(daysChat({ edit: silentVersion, options: { afterEnd: () => "reply", afterEndRules: () => "# Своё правило после конца" } }));
    await chat.flow.end({ ownerId: OWNER, chatId: id, reason: "switched" });
    await human(chat, id, "А можно ещё вопрос?", MSK);
    const system = systemOf(chat.model.doStreamCalls.at(-1)!);
    expect(system).toContain("# Своё правило после конца");
    expect(system).not.toContain("Программа закончилась");
  });
});

describe("decideAfterEnd: срок хука", () => {
  it("хук не ответил за срок — по версии чата и запись в журнал", async () => {
    vi.useRealTimers();
    const json = fixtureJson("sales-review");
    json.afterEnd = "silent";
    const logError = vi.fn();
    const mode = await decideAfterEnd({
      hook: () => new Promise(() => {}),
      ownerId: OWNER,
      chatId: "c1",
      pinned: { flowId: "f", versionId: "v1", flow: json as never },
      endReason: "final",
      logError,
      timeoutMs: 20,
    });
    expect(mode).toBe("silent");
    expect(logError).toHaveBeenCalledWith(expect.stringContaining("afterEnd не ответил"));
  });
});
