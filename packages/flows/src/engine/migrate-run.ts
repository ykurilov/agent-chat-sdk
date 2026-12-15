import type { AgentFlow } from "../format/flow-format";
import type { FlowRun } from "./flow-run";
import { stateById } from "./flow-graph";
import { appendPath } from "./run-updates";

/** Куда перевести чаты: id состояния старой версии → id состояния новой. Работает и для состояний, что в новой версии есть. */
export type StateMap = Record<string, string>;

/**
 * Переводит чат на новую версию сценария (→ В11). Состояние есть в новой версии и в `map` его нет (или оно ведёт в себя) —
 * часы и путь целы. Есть в `map` с другой целью — вход в цель, как из удалённого (так человека уводят из ставшего
 * конечным состояния). Удалено — вход в состояние из `map`; без цели — ошибка (её ловит перевод чатов раньше).
 * Заметки чата — по совпадающим `id`.
 * Удалённые состояния в пути и в остановленных часах переименовываются по `map`: так «назад» ведёт туда, куда автор
 * отправил удалённое состояние.
 */
export function migrateRun(run: FlowRun, next: AgentFlow, map: StateMap, now: number): FlowRun {
  const exists = (id: string) => stateById(next, id) !== undefined;
  const target = (id: string): string | undefined => (Object.hasOwn(map, id) ? map[id] : undefined);
  const renamed = (id: string) => {
    const to = target(id);
    return !exists(id) && to !== undefined && exists(to) ? to : id;
  };
  const noteIds = new Set(next.chatNotes.map((field) => field.id));
  const notes = Object.fromEntries(Object.entries(run.notes).filter(([id]) => noteIds.has(id)));
  const path = run.path.map((entry) => ({ ...entry, state: renamed(entry.state), from: entry.from === null ? null : renamed(entry.from) }));
  const pausedClocks = Object.fromEntries(
    Object.entries(run.pausedClocks)
      .map(([id, ms]) => [renamed(id), ms] as const)
      .filter(([id]) => exists(id)),
  );
  const targetId = target(run.state);
  if (exists(run.state) && (targetId === undefined || targetId === run.state)) return { ...run, path, pausedClocks, notes };
  if (targetId === undefined) {
    throw new Error(`Состояния «${run.state}» нет в новой версии сценария «${next.id}», а куда перевести чат — не выбрано.`);
  }
  const entered = stateById(next, targetId);
  if (!entered) throw new Error(`Состояния «${targetId}» нет в новой версии сценария «${next.id}»: туда не перевести чат из «${run.state}».`);
  return {
    ...run,
    state: entered.id,
    enteredAt: now,
    pausedClocks: {},
    notes,
    path: appendPath(path, { state: entered.id, at: now, tags: entered.tags, from: run.state, exitId: null, decidedBy: "migrate" }),
    lastRejected: null,
  };
}

/**
 * Чат в состоянии, которого нет в новой версии и для которого цели нет: перевод отобрал его по отставшей записи, а чат
 * уже ушёл туда. Застревать нельзя — цель берётся сама: последнее состояние пути, что есть в новой версии, иначе начало.
 * `lost` — состояние, для которого цель выбрана так. Состояние есть в новой версии, а цель карты для него — нет:
 * запись карты отбрасывается, чат остаётся на месте (ход не должен падать).
 */
export function mapWithLostTarget(run: FlowRun, next: AgentFlow, map: StateMap): { map: StateMap; lost?: string } {
  if (stateById(next, run.state)) {
    if (!Object.hasOwn(map, run.state) || stateById(next, map[run.state]!)) return { map };
    const { [run.state]: _unreachable, ...rest } = map;
    return { map: rest };
  }
  if (Object.hasOwn(map, run.state) && stateById(next, map[run.state]!)) return { map };
  const renamed = (id: string) => (!stateById(next, id) && Object.hasOwn(map, id) ? map[id]! : id);
  const known = [...run.path].reverse().map((entry) => renamed(entry.state)).find((id) => stateById(next, id));
  const target = known ?? next.start ?? next.states[0]?.id;
  return target === undefined ? { map } : { map: { ...map, [run.state]: target }, lost: run.state };
}

/**
 * Запись «перевод» из ожидающих чата. `from` и `to` — шаг этого чата, записанный при переводе: где он стоял и куда его
 * вела карта. У записей, сделанных до шагов, их нет: тогда карта применяется к месту чата на ходе.
 */
export interface MigrateChange {
  map: StateMap;
  from?: string;
  to?: string;
}

export interface MigrateChangeResult {
  run: FlowRun;
  /** Куда ведёт цепочка записей, если цели последней записи в версии уже нет: следующая запись продолжает отсюда. */
  carried: string | null;
  /** Чат стоял в удалённом состоянии без цели: перевёлся в `target` сам. */
  lost?: { state: string; target: string };
}

/**
 * Применяет одну запись «перевод» на ходе и никогда не падает. Шаг записи работает ровно один раз: только если чат стоит
 * там, откуда его вела карта (после повторной записи или перехода до неё место другое — запись пропускается), и только
 * если цель есть в версии чата. Цепочка записей без хода между ними (a→b, потом b→c) проходится целиком: `carried`
 * держит место, где чат был бы после прежних записей. `last` — дальше записей «перевод» нет: чат в удалённом
 * состоянии без цели выбирает её сам.
 */
export function applyMigrateChange(run: FlowRun, next: AgentFlow, change: MigrateChange, now: number, options: { carried: string | null; last: boolean }): MigrateChangeResult {
  const exists = (id: string) => stateById(next, id) !== undefined;
  let current = run;
  let carried: string | null = null;
  if (change.from === undefined) {
    const { map, lost } = mapWithLostTarget(current, next, change.map);
    current = migrateRun(current, next, map, now);
    return { run: current, carried, ...(lost && { lost: { state: lost, target: map[lost]! } }) };
  }
  const here = options.carried ?? current.state;
  if (change.to !== undefined && change.from === here) {
    // Запись «в себя» цепочку не рвёт: место остаётся прежним, в том числе «в пути».
    if (change.to === change.from) carried = options.carried;
    else if (exists(change.to)) current = migrateRun(current, next, { ...change.map, [current.state]: change.to }, now);
    else carried = change.to;
  }
  if (!options.last || exists(current.state)) return { run: current, carried };
  const { map, lost } = mapWithLostTarget(current, next, change.map);
  return { run: migrateRun(current, next, map, now), carried, ...(lost && { lost: { state: lost, target: map[lost]! } }) };
}
