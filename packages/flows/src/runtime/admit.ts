import type { AgentFlowOptions, FlowAdmitDecision, FlowAdmitInput, FlowPort } from "./flow-types";
import { runOutsideTurn, type FlowRuntime, type PinnedFlow } from "./flow-events";
import { afterEndOf, decideAfterEnd } from "./flow-finish";
import type { FlowAfterEnd } from "../format/flow-format";
import type { FlowEndReason } from "../engine/flow-run";
import { chatTime } from "./test-clock";
import { flowDay } from "../engine/flow-days";
import { frameState, hardFrameText, humanMessagesToday } from "../engine/day-frame";
import { noteHeldUntilMorning } from "./held-messages";

// Решение о входящем: конец разговора, пауза, рамки дня. По plan.md, «Рамки дня и решение о входящем».

export type FlowAdmit = (input: FlowAdmitInput) => Promise<FlowAdmitDecision>;

/**
 * Сколько помнить решение хука `afterEnd` для чата с тем же концом (`endedAt`). Мессенджер проверяет ход до сообщения
 * (`assertTurnAllowed`), потом ход идёт через те же ворота: оба раза — одно решение, хук спрашивается один раз.
 */
const AFTER_END_MEMORY_MS = 30_000;

/**
 * Решение для сообщения, которое только пришло: оно ещё не посчитано в `run.dayCounts` (счёт ведёт ход, а сообщение
 * без хода — «промолчать» — не считается). Поэтому оно `счёт + 1`-е за день: на `hardAt`-м — готовая фраза один раз,
 * дальше — молчание до начала следующего дня, а в его начале — ответ на накопленное. Без рамок дня, паузы и конца разговора — `answer`, как в 0.48.
 */
export function createFlowAdmit({
  runtime,
  port,
  afterEnd,
}: {
  runtime: FlowRuntime;
  port: (chat: { ownerId: string; chatId: string }) => Promise<FlowPort>;
  /** Решение приложения после конца (`AgentFlowOptions.afterEnd`). */
  afterEnd?: AgentFlowOptions["afterEnd"];
}): FlowAdmit {
  const remembered = new Map<string, { endedAt: string; until: number; mode: Promise<FlowAfterEnd> }>();
  function decideOnce(input: { ownerId: string; chatId: string; pinned: PinnedFlow; endedAt: string; endReason: FlowEndReason }): Promise<FlowAfterEnd> {
    const at = runtime.now();
    const known = remembered.get(input.chatId);
    if (known && known.endedAt === input.endedAt && known.until > at) return known.mode;
    for (const [chatId, entry] of remembered) if (entry.until <= at) remembered.delete(chatId);
    const { endedAt, ...rest } = input;
    const mode = decideAfterEnd({ hook: afterEnd, ...rest, logError: runtime.logError });
    remembered.set(input.chatId, { endedAt, until: at + AFTER_END_MEMORY_MS, mode });
    return mode;
  }

  return async ({ ownerId, chatId, messages }) => {
    const record = await runtime.store.getChat(chatId);
    if (!record || record.ownerId !== ownerId) return { kind: "answer" };
    // Человек написал — окно канала снова открыто, даже если ответа не будет (пауза, рамка дня, конец разговора).
    if (record.windowClosed) await runtime.store.setWindowClosed(chatId, false);
    const pinned = await runtime.chatFlow(ownerId, chatId);
    if (record.endedAt) {
      const reason = record.endReason ?? "final";
      const mode = !pinned ? "reply" : afterEnd ? await decideOnce({ ownerId, chatId, pinned, endedAt: record.endedAt, endReason: reason }) : afterEndOf(pinned.flow);
      return { kind: "ended", reason, afterEnd: mode };
    }
    if (record.pausedUntil && Date.parse(record.pausedUntil) > runtime.now()) return { kind: "paused" };
    const schedule = pinned?.flow.schedule;
    if (!pinned || !schedule?.dayFrame) return { kind: "answer" };

    const chatPort = await port({ ownerId, chatId });
    const { values } = await chatPort.getChatState(ownerId, chatId);
    // Перенесённый чат до первого хода — по записи переноса: счёт дня старой системы идёт в рамки.
    const run = await runOutsideTurn(runtime, { ownerId, chatId }, pinned.flow, values, runtime.now(), record);
    const at = chatTime(run, runtime.now());
    const timeZone = runtime.timeZones ? await runtime.timeZones.of(ownerId, chatId) : record.timeZone || "UTC";
    // Пачка сообщений — все разом: первое уже за рамкой — отложить до утра; пачка дошла до рамки — готовая фраза один раз.
    const today = humanMessagesToday(run, at, timeZone, schedule);
    const first = frameState(today + 1, schedule.dayFrame);
    const last = frameState(today + Math.max(1, Math.floor(messages ?? 1)), schedule.dayFrame);
    if (first === "closed") {
      const morningAt = flowDay(run, at, timeZone, schedule).nextDayStartAt - (run.timeOffset ?? 0);
      await noteHeldUntilMorning({ store: runtime.store, port: chatPort, record, at, morningAt, logError: runtime.logError });
      return { kind: "hold", until: new Date(morningAt) };
    }
    if (last === "last" || last === "closed") return { kind: "reply", text: hardFrameText(schedule.dayFrame) };
    return { kind: "answer" };
  };
}
