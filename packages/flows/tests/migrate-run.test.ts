import { describe, expect, it } from "vitest";
import { applyMigrateChange, applyTransition, migrateRun, nextTransition, noteAgentAnswer, startRun, type AgentFlow, type FlowRun } from "../src/format";
import { MIN, fixtureFlow } from "./flow-fixtures";

const T0 = Date.UTC(2026, 9, 13, 6, 0);
const v1 = fixtureFlow("sales-review");
/** Версия 2: «Работа с сомнениями» и «Поиск затыка» удалены, заметка «Причина сомнений» убрана, появилась «Бюджет». */
const v2 = fixtureFlow("sales-review", (json) => {
  json.states = json.states.filter((state: { id: string }) => state.id !== "doubts" && state.id !== "block");
  json.states.find((state: { id: string }) => state.id === "intro").exits[0].to = "offer";
  for (const state of json.states) {
    for (const exit of state.exits ?? []) if (exit.to === "doubts") exit.to = "soft";
  }
  json.chatNotes = json.chatNotes.filter((note: { id: string }) => note.id !== "doubt");
  json.chatNotes.push({ id: "budget", name: "Бюджет" });
});

function walk(flow: AgentFlow, states: string[]): FlowRun {
  let run = startRun(flow, T0);
  states.forEach((state, index) => {
    const at = T0 + (index + 1) * MIN;
    run = noteAgentAnswer(applyTransition(flow, run, { from: run.state, to: state, exitId: "test", decidedBy: "event", tags: [], at }), at);
  });
  return run;
}

describe("перевод чата на новую версию (В11)", () => {
  it("то же состояние есть — часы, путь и счётчики целы, заметки — по совпадающим id", () => {
    const run = { ...walk(v1, ["block", "offer"]), notes: { main_block: "Не доверяют", doubt: "Дорого" }, pausedClocks: {} };
    const moved = migrateRun(run, v2, {}, T0 + 10 * MIN);
    expect(moved).toEqual({ ...run, notes: { main_block: "Не доверяют" } });
  });

  it("состояния нет — вход в выбранное, запись «перевод» в пути", () => {
    const run = walk(v1, ["block", "offer", "doubts"]);
    const moved = migrateRun(run, v2, { doubts: "soft", block: "offer" }, T0 + 10 * MIN);
    expect(moved).toMatchObject({ state: "soft", enteredAt: T0 + 10 * MIN, startedAt: T0, pausedClocks: {}, lastRejected: null });
    expect(moved.path.at(-1)).toEqual({ state: "soft", at: T0 + 10 * MIN, tags: [], from: "doubts", exitId: null, decidedBy: "migrate" });
  });

  it("«назад» после перевода ведёт туда, куда отправили удалённое основное состояние", () => {
    const run = walk(v1, ["block", "remind"]);
    const moved = migrateRun(run, v2, { block: "offer" }, T0 + 10 * MIN);
    expect(moved.state).toBe("remind");
    expect(nextTransition(v2, moved, { type: "event", event: "message" }, T0 + 11 * MIN)).toMatchObject({ to: "offer", returned: true });
  });

  it("остановленные часы удалённого состояния переходят к выбранному", () => {
    const run = { ...walk(v1, ["block", "remind"]), pausedClocks: { block: 7 * MIN } };
    expect(migrateRun(run, v2, { block: "offer" }, T0 + 10 * MIN).pausedClocks).toEqual({ offer: 7 * MIN });
  });

  it("состояние есть в новой версии и в карте — чат уходит в цель: вход в неё, часы остановлены не переносятся, запись «перевод» в пути", () => {
    const run = { ...walk(v1, ["block", "offer"]), pausedClocks: { offer: 7 * MIN } };
    const moved = migrateRun(run, v2, { offer: "soft" }, T0 + 10 * MIN);
    expect(moved).toMatchObject({ state: "soft", enteredAt: T0 + 10 * MIN, startedAt: T0, pausedClocks: {}, lastRejected: null });
    expect(moved.path.at(-1)).toEqual({ state: "soft", at: T0 + 10 * MIN, tags: [], from: "offer", exitId: null, decidedBy: "migrate" });
  });

  it("состояние есть в новой версии, но в карте его нет — чат на месте, часы и путь целы", () => {
    const run = { ...walk(v1, ["block", "offer"]), pausedClocks: { offer: 7 * MIN } };
    expect(migrateRun(run, v2, { soft: "offer" }, T0 + 10 * MIN)).toEqual(run);
  });

  it("запись «то же состояние → то же состояние» ничего не меняет", () => {
    const run = { ...walk(v1, ["block", "offer"]), pausedClocks: { offer: 3 * MIN } };
    expect(migrateRun(run, v2, { offer: "offer" }, T0 + 10 * MIN)).toEqual(run);
  });

  it("состояние есть и в карте, а цели нет в новой версии — ошибка", () => {
    const run = walk(v1, ["block", "offer"]);
    expect(() => migrateRun(run, v2, { offer: "nowhere" }, T0)).toThrow(/nowhere/);
  });

  it("состояния нет, а цель не выбрана или её нет в новой версии — ошибка", () => {
    const run = walk(v1, ["block"]);
    expect(() => migrateRun(run, v2, {}, T0)).toThrow(/block/);
    expect(() => migrateRun(run, v2, { block: "nowhere" }, T0)).toThrow(/nowhere/);
  });
});

describe("запись «перевод» на ходе: шаг чата", () => {
  const options = { carried: null, last: true };

  it("шаг работает один раз: запись, применённая повторно (ход упал, запись вернулась), чат дальше не двигает — ни цепочка, ни цикл", () => {
    const run = walk(v1, ["block", "offer"]);
    for (const map of [{ offer: "soft", soft: "offer" }, { offer: "soft", soft: "intro" }]) {
      const change = { map, from: "offer", to: "soft" };
      const once = applyMigrateChange(run, v2, change, T0 + 10 * MIN, options).run;
      expect(once.state).toBe("soft");
      const twice = applyMigrateChange(once, v2, change, T0 + 11 * MIN, options).run;
      expect(twice).toEqual(once);
    }
  });

  it("чат стоит не там, откуда вела карта (до записи был переход), — запись пропущена, ход не падает", () => {
    const run = walk(v1, ["block", "offer"]);
    const result = applyMigrateChange(run, v2, { map: { soft: "intro" }, from: "soft", to: "intro" }, T0 + 10 * MIN, options);
    expect(result.run).toEqual(run);
  });

  it("цели нет в версии чата: чат на месте, цепочка помнит, куда вела запись", () => {
    const run = walk(v1, ["block", "offer"]);
    const first = applyMigrateChange(run, v2, { map: { offer: "gone" }, from: "offer", to: "gone" }, T0 + 10 * MIN, { carried: null, last: false });
    expect(first).toEqual({ run, carried: "gone" });
    const second = applyMigrateChange(run, v2, { map: { gone: "soft" }, from: "gone", to: "soft" }, T0 + 10 * MIN, { carried: first.carried, last: true });
    expect(second.run.state).toBe("soft");
  });

  it("запись «в себя» цепочку не рвёт: a→gone, gone→gone, gone→soft доходит до soft", () => {
    const run = walk(v1, ["block", "offer"]);
    let carried: string | null = null;
    for (const [from, to] of [["offer", "gone"], ["gone", "gone"]] as const) {
      carried = applyMigrateChange(run, v2, { map: { [from]: to }, from, to }, T0, { carried, last: false }).carried;
    }
    expect(carried).toBe("gone");
    expect(applyMigrateChange(run, v2, { map: { gone: "soft" }, from: "gone", to: "soft" }, T0 + MIN, { carried, last: true }).run.state).toBe("soft");
  });

  it("старая запись без шага с целью, которой нет, на существующем состоянии не падает", () => {
    const run = walk(v1, ["block", "offer"]);
    expect(applyMigrateChange(run, v2, { map: { offer: "gone" } }, T0, options).run).toEqual(run);
  });
});

