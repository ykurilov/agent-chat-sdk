import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { userTexts, systemOf } from "./flow-chat";
import { flowChat, newChat, OWNER, runOf, say } from "./flow-chat";
import { memoryFlowStore } from "../../src/store/memory";
import { miniV1, miniV2, miniV3 } from "./migrate-flows";

beforeEach(() => vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-10-13T10:00:00Z") }));
afterEach(() => vi.useRealTimers());

/** Три чата на v1: два в «Работе», один в «Отложено» (его в v2 нет). */
async function threeChats() {
  const chat = flowChat({ flowJson: miniV1() });
  const first = await newChat(chat.service);
  const second = await newChat(chat.service);
  const parked = await newChat(chat.service);
  await say(chat.service, first.id, "раз");
  await say(chat.service, second.id, "раз");
  await say(chat.service, parked.id, "раз");
  await say(chat.service, parked.id, "два");
  await chat.flow.settled();
  return { chat, ids: { first: first.id, second: second.id, parked: parked.id } };
}

describe("T091 flow.chatsByState", () => {
  it("считает чаты по версиям и состояниям; можно не показывать уже переведённые", async () => {
    const { chat } = await threeChats();
    const rows = await chat.flow.chatsByState("mini");
    expect(rows).toEqual([
      { versionId: "v1", stateId: "parked", chats: 1 },
      { versionId: "v1", stateId: "work", chats: 2 },
    ]);
    expect(await chat.flow.chatsByState("mini", { exceptVersionId: "v1" })).toEqual([]);
    expect(await chat.flow.chatsByState("нет такого")).toEqual([]);
  });
});

describe("T091 flow.migrateChats", () => {
  it("удалённое состояние с чатами без цели — отказ, ничего не тронуто", async () => {
    const { chat } = await threeChats();
    await expect(chat.flow.migrateChats({ flowId: "mini", toVersionId: "v2", map: {}, flow: miniV2() })).rejects.toThrow(/parked|Отложено/);
    expect(await chat.flow.chatsByState("mini")).toEqual([
      { versionId: "v1", stateId: "parked", chats: 1 },
      { versionId: "v1", stateId: "work", chats: 2 },
    ]);
    expect(await chat.store.getVersion("mini", "v2")).toBeNull();
  });

  it("цель, которой нет в новой версии, — отказ", async () => {
    const { chat } = await threeChats();
    await expect(chat.flow.migrateChats({ flowId: "mini", toVersionId: "v2", map: { parked: "nowhere" }, flow: miniV2() })).rejects.toThrow(/nowhere/);
    expect((await chat.flow.chatsByState("mini")).every((row) => row.versionId === "v1")).toBe(true);
  });

  it("удалённое состояние без чатов цели не требует", async () => {
    const chat = flowChat({ flowJson: miniV1() });
    const { id } = await newChat(chat.service);
    await say(chat.service, id, "раз");
    await chat.flow.settled();
    await expect(chat.flow.migrateChats({ flowId: "mini", toVersionId: "v2", map: {}, flow: miniV2() })).resolves.toEqual({ moved: 1 });
  });

  it("новой версии нет ни в хранилище, ни в запросе — отказ с понятным текстом", async () => {
    const { chat } = await threeChats();
    await expect(chat.flow.migrateChats({ flowId: "mini", toVersionId: "v2", map: { parked: "waiting" } })).rejects.toThrow(/v2/);
  });

  it("сценарий с ошибками или другой под тем же номером — отказ", async () => {
    const { chat } = await threeChats();
    const broken = { ...miniV2(), start: null };
    await expect(chat.flow.migrateChats({ flowId: "mini", toVersionId: "v2", map: { parked: "waiting" }, flow: broken })).rejects.toThrow();
    expect(await chat.store.getVersion("mini", "v2")).toBeNull();
    await chat.flow.migrateChats({ flowId: "mini", toVersionId: "v2", map: { parked: "waiting" }, flow: miniV2() });
    const other = { ...miniV2(), name: "Другой сценарий" };
    await expect(chat.flow.migrateChats({ flowId: "mini", toVersionId: "v2", map: { parked: "waiting" }, flow: other })).rejects.toThrow(/v2/);
  });

  it("SC-007: три чата на старой версии, один в удалённом состоянии — после перевода все идут по новой", async () => {
    const { chat, ids } = await threeChats();
    const result = await chat.flow.migrateChats({ flowId: "mini", toVersionId: "v2", map: { parked: "waiting" }, flow: miniV2() });
    expect(result).toEqual({ moved: 3 });

    // Версия и подсчёт меняются сразу, до первого хода чата.
    expect(await chat.flow.chatsByState("mini")).toEqual([
      { versionId: "v2", stateId: "waiting", chats: 1 },
      { versionId: "v2", stateId: "work", chats: 2 },
    ]);
    expect(await chat.store.getVersion("mini", "v2")).toMatchObject({ flow: { name: "Мини v2" } });
    expect((await runOf(chat.service, ids.parked))?.state).toBe("parked");

    // В начале следующего хода чат переходит: «Отложено» → «Ожидание», потом сообщение двигает его дальше; «Общее» — новой версии.
    await say(chat.service, ids.parked, "что там?");
    await chat.flow.settled();
    const calls = chat.model.doStreamCalls;
    const last = calls[calls.length - 1]!;
    expect(systemOf(last)).toContain("Версия 2");
    expect(userTexts(last)).toContain("Готово");
    const run = await runOf(chat.service, ids.parked);
    expect(run?.path.map((entry) => `${entry.state}:${entry.decidedBy}`)).toEqual(["intro:start", "work:event", "waiting:event", "waiting:migrate", "done:event"]);

    await say(chat.service, ids.first, "ещё");
    await chat.flow.settled();
    expect((await runOf(chat.service, ids.first))?.path.map((entry) => entry.state)).toEqual(["intro", "work", "waiting"]);
    expect((await chat.store.getChat(ids.first))?.versionId).toBe("v2");
    expect((await chat.store.getChat(ids.first))?.pending).toEqual([]);
  });

  it("таймеры пересчитаны сразу: по новой версии и с новым местом чата", async () => {
    const { chat, ids } = await threeChats();
    chat.timers.reschedule.mockClear();
    await chat.flow.migrateChats({ flowId: "mini", toVersionId: "v2", map: { parked: "waiting" }, flow: miniV2() });
    const rescheduled = new Map(chat.timers.reschedule.mock.calls.map(([call]) => [call.chatId, call.run.state]));
    expect(rescheduled).toEqual(new Map([[ids.first, "work"], [ids.second, "work"], [ids.parked, "waiting"]]));
    for (const [call] of chat.timers.reschedule.mock.calls) expect(call.ownerId).toBe(OWNER);
  });

  it("не удалось пересчитать таймер одного чата — остальные переведены, строка в журнал", async () => {
    const { chat, ids } = await threeChats();
    chat.timers.reschedule.mockRejectedValueOnce(new Error("сбой"));
    await expect(chat.flow.migrateChats({ flowId: "mini", toVersionId: "v2", map: { parked: "waiting" }, flow: miniV2() })).resolves.toEqual({ moved: 3 });
    expect(chat.logError).toHaveBeenCalledWith(expect.stringContaining("таймер не пересчитан"));
    expect((await chat.store.getChat(ids.parked))?.versionId).toBe("v2");
  });

  it("чат ушёл в удалённое состояние уже после отбора — следующий ход не застревает: место — последнее из пути, что есть в новой версии (аудит deepseek#1)", async () => {
    const { chat, ids } = await threeChats();
    // Запись отстала от чата: отбор видит «Работу», а чат уже в «Отложено», которого в v2 нет и для которого цели нет.
    // Перевод переименовывает и путь (как в SC-007): запись «Отложено» становится выбранной целью.
    await chat.store.updateChat(ids.parked, { stateId: "work" }, new Date().toISOString());
    await expect(chat.flow.migrateChats({ flowId: "mini", toVersionId: "v2", map: {}, flow: miniV2() })).resolves.toEqual({ moved: 3 });

    await say(chat.service, ids.parked, "что там?");
    await chat.flow.settled();
    const run = await runOf(chat.service, ids.parked);
    expect(run?.path.map((entry) => `${entry.state}:${entry.decidedBy}`)).toEqual(["intro:start", "work:event", "work:event", "work:migrate", "waiting:event"]);
    expect((await chat.store.getChat(ids.parked))?.pending).toEqual([]);
    expect(chat.logError).toHaveBeenCalledWith(expect.stringContaining("«parked»"));
  });

  it("состояние есть в новой версии и в карте — чаты из него уходят в цель; чаты других состояний остаются", async () => {
    const { chat, ids } = await threeChats();
    chat.timers.reschedule.mockClear();
    await expect(chat.flow.migrateChats({ flowId: "mini", toVersionId: "v2", map: { parked: "waiting", work: "done" }, flow: miniV2() })).resolves.toEqual({ moved: 3 });
    expect(await chat.flow.chatsByState("mini")).toEqual([
      { versionId: "v2", stateId: "done", chats: 2 },
      { versionId: "v2", stateId: "waiting", chats: 1 },
    ]);
    // Таймер — по новому месту, как у чата из удалённого состояния.
    const rescheduled = new Map(chat.timers.reschedule.mock.calls.map(([call]) => [call.chatId, call.run.state]));
    expect(rescheduled).toEqual(new Map([[ids.first, "done"], [ids.second, "done"], [ids.parked, "waiting"]]));

    // В начале следующего хода чат входит в цель: запись «перевод» в пути, остановленные часы не переносятся.
    await say(chat.service, ids.first, "ещё");
    await chat.flow.settled();
    const run = await runOf(chat.service, ids.first);
    expect(run?.state).toBe("done");
    expect(run?.path.map((entry) => `${entry.state}:${entry.decidedBy}`)).toEqual(["intro:start", "work:event", "done:migrate"]);
    expect((await chat.store.getChat(ids.first))?.pending).toEqual([]);
  });

  it("состояние есть в новой версии, но в карте его нет — чат остаётся на месте", async () => {
    const { chat, ids } = await threeChats();
    await chat.flow.migrateChats({ flowId: "mini", toVersionId: "v2", map: { parked: "waiting" }, flow: miniV2() });
    expect((await chat.store.getChat(ids.first))?.stateId).toBe("work");
    await say(chat.service, ids.first, "ещё");
    expect((await runOf(chat.service, ids.first))?.state).toBe("waiting");
    expect((await runOf(chat.service, ids.first))?.path.map((entry) => entry.decidedBy)).toEqual(["start", "event", "event"]);
  });

  it("запись «то же состояние → то же» — чат на месте, перевод не пишет «перевод» в путь", async () => {
    const { chat, ids } = await threeChats();
    await expect(chat.flow.migrateChats({ flowId: "mini", toVersionId: "v2", map: { parked: "waiting", work: "work" }, flow: miniV2() })).resolves.toEqual({ moved: 3 });
    await say(chat.service, ids.first, "ещё");
    expect((await runOf(chat.service, ids.first))?.path.map((entry) => `${entry.state}:${entry.decidedBy}`)).toEqual(["intro:start", "work:event", "waiting:event"]);
  });

  it("цепочка переводов без хода между ними: нода из первой карты в третьей версии удалена — ход не падает, чат идёт по цепочке", async () => {
    const { chat, ids } = await threeChats();
    // v2: «Работа» → «Ожидание» (обе есть в v2). v3: «Ожидание» удалено, из неё — в «Готово». Чат между переводами хода не делал.
    await chat.flow.migrateChats({ flowId: "mini", toVersionId: "v2", map: { parked: "waiting", work: "waiting" }, flow: miniV2() });
    await chat.flow.migrateChats({ flowId: "mini", toVersionId: "v3", map: { waiting: "done" }, flow: miniV3() });
    expect((await chat.store.getChat(ids.first))?.pending).toHaveLength(2);

    await say(chat.service, ids.first, "ещё");
    await chat.flow.settled();
    const run = await runOf(chat.service, ids.first);
    expect(run?.state).toBe("done");
    expect(run?.path.at(-1)).toMatchObject({ state: "done", decidedBy: "migrate" });
    expect((await chat.store.getChat(ids.first))?.pending).toEqual([]);
  });

  it("таймер считается и по висящим записям: висящее work→waiting и новый перевод waiting→done — таймер по «done»", async () => {
    const { chat, ids } = await threeChats();
    await chat.flow.migrateChats({ flowId: "mini", toVersionId: "v2", map: { parked: "waiting", work: "waiting" }, flow: miniV2() });
    chat.timers.reschedule.mockClear();
    await chat.flow.migrateChats({ flowId: "mini", toVersionId: "v3", map: { waiting: "done" }, flow: miniV3() });
    const rescheduled = new Map(chat.timers.reschedule.mock.calls.map(([call]) => [call.chatId, call.run.state]));
    expect(rescheduled.get(ids.first)).toBe("done");
    expect(rescheduled.get(ids.parked)).toBe("done");
  });

  it("карта с записью для существующего состояния и целью, которой нет в новой версии, не отказывает: запись пропущена, остальные переведены", async () => {
    const { chat, ids } = await threeChats();
    await expect(chat.flow.migrateChats({ flowId: "mini", toVersionId: "v2", map: { parked: "waiting", work: "nowhere" }, flow: miniV2() })).resolves.toEqual({ moved: 3 });
    expect((await chat.store.getChat(ids.first))?.stateId).toBe("work");
    expect((await chat.store.getChat(ids.parked))?.stateId).toBe("waiting");
  });

  it("закончившиеся чаты (includeEnded): место меняется только из удалённого состояния, из существующего — остаётся", async () => {
    const { chat, ids } = await threeChats();
    await chat.store.endChat(ids.first, { reason: "final", at: new Date().toISOString() });
    await chat.store.endChat(ids.parked, { reason: "final", at: new Date().toISOString() });
    await chat.flow.migrateChats({ flowId: "mini", toVersionId: "v2", map: { parked: "waiting", work: "done" }, flow: miniV2(), includeEnded: true });
    expect(await chat.store.getChat(ids.first)).toMatchObject({ versionId: "v2", stateId: "work" });
    expect(await chat.store.getChat(ids.parked)).toMatchObject({ versionId: "v2", stateId: "waiting" });
    // Живой чат того же состояния уходит по карте.
    expect(await chat.store.getChat(ids.second)).toMatchObject({ versionId: "v2", stateId: "done" });
  });

  it("пачками: все чаты переведены, хранилище зовётся несколько раз", async () => {
    const store = memoryFlowStore();
    const chat = flowChat({ flowJson: miniV1(), store });
    await chat.flow.settled();
    for (let index = 0; index < 250; index += 1) {
      await store.pinChat({ chatId: `bulk-${index}`, ownerId: OWNER, flowId: "mini", versionId: "v1", stateId: "work", timeZone: "UTC", at: new Date().toISOString() });
    }
    const spy = vi.spyOn(store, "migrateBatch");
    const result = await chat.flow.migrateChats({ flowId: "mini", toVersionId: "v2", map: { parked: "waiting" }, flow: miniV2() });
    expect(result).toEqual({ moved: 250 });
    expect(spy.mock.calls.length).toBeGreaterThanOrEqual(3);
    expect(await store.countChatsByState({ flowId: "mini" })).toEqual([{ versionId: "v2", stateId: "work", chats: 250 }]);
  });

  it("повторный перевод на ту же версию ничего не делает", async () => {
    const { chat } = await threeChats();
    const input = { flowId: "mini", toVersionId: "v2", map: { parked: "waiting" }, flow: miniV2() };
    await chat.flow.migrateChats(input);
    await expect(chat.flow.migrateChats(input)).resolves.toEqual({ moved: 0 });
  });
});
