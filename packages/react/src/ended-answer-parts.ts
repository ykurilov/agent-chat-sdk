import type { AgentChatMessage } from "./chat-types";
import { STEP_RESET_PART_TYPE } from "./step-reset";

/**
 * Часы рассуждений последнего ответа на вкладке. Нужны, чтобы при «Стопе» и обрыве записать время рассуждения до
 * конца: поток уже оборван, и итог сервера с длительностями до вкладки не дойдёт. Ключ рассуждения — id ответа и его
 * порядковый номер в ответе (как в `reasoningDurationsMs`).
 */
export interface ReasoningClock {
  /** Начало рассуждения, появление которого вкладка видела сама. */
  readonly starts: Map<string, number>;
  /** Рассуждения, уже замеченные вкладкой; без записи в `starts` — начало неизвестно (страница открыта посреди него). */
  readonly seen: Set<string>;
  /** Когда пришёл последний живой кусок ответа. */
  readonly lastLiveAt: Map<string, number>;
  /** Сколько стёртых шагов (`data-step-reset`) у ответа уже учтено. */
  readonly resets: Map<string, number>;
  /** Ответ начат на глазах вкладки. Нет — он пришёл из истории или повтором потока после перезагрузки: начала не видны. */
  readonly witnessed: Map<string, boolean>;
}

export function createReasoningClock(): ReasoningClock {
  return { starts: new Map(), seen: new Set(), lastLiveAt: new Map(), resets: new Map(), witnessed: new Map() };
}

const keyOf = (messageId: string, ordinal: number) => `${messageId}:${ordinal}`;

/** Забыть рассуждения, для которых `drop` верно. */
function forgetKeys(clock: ReasoningClock, drop: (key: string) => boolean): void {
  for (const key of [...clock.seen]) {
    if (!drop(key)) continue;
    clock.seen.delete(key);
    clock.starts.delete(key);
  }
}

/** Часы нужны только последнему идущему ответу: всё о других ответах забыто. */
function keepOnly(clock: ReasoningClock, messageId: string | undefined): void {
  forgetKeys(clock, (key) => messageId === undefined || !key.startsWith(`${messageId}:`));
  for (const map of [clock.lastLiveAt, clock.resets, clock.witnessed]) for (const id of [...map.keys()]) if (id !== messageId) map.delete(id);
}

/**
 * Последний ответ ленты в очередном виде. `raw` — как пришёл (со стёртыми шагами), `shown` — каким его видит лента.
 * `live` — ответ сейчас идёт потоком; `fromHistory` — ответ впервые пришёл из истории сервера или повтором потока при
 * подключении к идущему ходу, а не начат на глазах вкладки. Начало рассуждения запоминается, только если вкладка видела
 * его появление; иначе оно неизвестно и длительность не выдумывается. Ответ кончился — его часы забыты.
 */
export function observeLastAnswer(
  clock: ReasoningClock,
  raw: AgentChatMessage | undefined,
  shown: AgentChatMessage | undefined,
  { live, fromHistory, now }: { live: boolean; fromHistory: boolean; now: number },
): void {
  const status = shown?.metadata?.status;
  if (shown?.role !== "assistant" || !raw || (status !== undefined && status !== "streaming")) {
    keepOnly(clock, undefined);
    return;
  }
  keepOnly(clock, shown.id);
  const known = clock.witnessed.has(shown.id);
  if (!known) clock.witnessed.set(shown.id, !fromHistory);
  // Шаг стёрт и начат заново: недописанные рассуждения под теми же номерами уже другие.
  const resets = raw.parts.filter((part) => part.type === STEP_RESET_PART_TYPE).length;
  if (known && resets !== clock.resets.get(shown.id)) {
    const finished = new Set<string>();
    let ordinal = 0;
    for (const part of shown.parts) {
      if (part.type !== "reasoning") continue;
      const key = keyOf(shown.id, ordinal++);
      if (part.state !== "streaming") finished.add(key);
    }
    forgetKeys(clock, (key) => key.startsWith(`${shown.id}:`) && !finished.has(key));
  }
  clock.resets.set(shown.id, resets);
  if (live) clock.lastLiveAt.set(shown.id, now);
  let ordinal = 0;
  for (const part of shown.parts) {
    if (part.type !== "reasoning") continue;
    const key = keyOf(shown.id, ordinal++);
    if (clock.seen.has(key)) continue;
    clock.seen.add(key);
    if (part.state === "streaming" && live && clock.witnessed.get(shown.id)) clock.starts.set(key, now);
  }
}

/** Когда последний ответ подал последний признак жизни на вкладке; не шёл на ней потоком — неизвестно. */
export function lastLiveAt(clock: ReasoningClock, messageId: string): number | undefined {
  return clock.lastLiveAt.get(messageId);
}

/**
 * Ответ кончился на экране («Стоп», обрыв): недописанные текст и рассуждения закрыты, как их закроет сервер, а у
 * рассуждения без длительности время — от его начала до `endedAt`. Начало или конец неизвестны — длительности нет:
 * сервер запишет свою, а экран не покажет выдуманное число.
 */
export function closeEndedAnswerParts(message: AgentChatMessage, clock: ReasoningClock, endedAt: number | undefined): AgentChatMessage {
  if (!message.parts.some((part) => (part.type === "text" || part.type === "reasoning") && part.state === "streaming")) return message;
  const durations = { ...message.metadata?.reasoningDurationsMs };
  let ordinal = 0;
  const parts = message.parts.map((part) => {
    if (part.type === "reasoning") {
      const key = String(ordinal);
      const startedAt = clock.starts.get(keyOf(message.id, ordinal++));
      if (part.state !== "streaming") return part;
      if (durations[key] === undefined && startedAt !== undefined && endedAt !== undefined) durations[key] = Math.max(0, endedAt - startedAt);
      return { ...part, state: "done" as const };
    }
    return part.type === "text" && part.state === "streaming" ? { ...part, state: "done" as const } : part;
  });
  return { ...message, parts, metadata: { ...message.metadata, reasoningDurationsMs: durations } };
}
