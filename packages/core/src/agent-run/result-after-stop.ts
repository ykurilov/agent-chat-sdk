import type { ToolSet } from "ai";

/**
 * Метка на объекте инструмента: её ставит `declareResultAfterStop`. `Symbol.for` — одна метка у всех копий пакета; копия
 * объекта (`{ ...tool }`) метку сохраняет.
 */
export const RESULT_AFTER_STOP: unique symbol = Symbol.for("@ykurilov/agent-chat.resultAfterStopMs");

/** Дольше этого итог после «Стопа» не ждётся, какой бы срок ни объявил инструмент: чат в это время занят. */
export const MAX_RESULT_AFTER_STOP_MS = 5_000;

/**
 * Инструмент объявляет: после «Стопа» (отмены `abortSignal`) он сам быстро отдаёт итог сделанного — например, уже готовые
 * и оплаченные картинки. Ядро ждёт этот итог не дольше `waitMs` (и не дольше 5 с) и сохраняет его в ответе. Не успел или упал — вызов
 * закрывается ошибкой, как у инструмента без метки: его ядро после «Стопа» не ждёт.
 * Только для обычного `execute`: у `async function*` и у инструментов помощника метка не действует.
 */
export function declareResultAfterStop<T extends object>(tool: T, waitMs: number): T {
  (tool as Record<symbol, unknown>)[RESULT_AFTER_STOP] = waitMs;
  return tool;
}

function declaredWait(tool: unknown): number | undefined {
  const value = (tool as Record<symbol, unknown> | null)?.[RESULT_AFTER_STOP];
  return typeof value === "number" && value > 0 && !Number.isNaN(value) ? Math.min(value, MAX_RESULT_AFTER_STOP_MS) : undefined;
}

export interface ResultsAfterStop {
  /** Те же инструменты; вызовы помеченных запоминаются. Надевается снаружи обрезки: итог — тот, что увидит модель. */
  watch(tools: ToolSet | undefined): ToolSet | undefined;
  /** Итоги этих вызовов: каждый ждётся не дольше срока своего инструмента. Упавших и не успевших в списке нет. */
  collect(toolCallIds: readonly string[]): Promise<Array<{ toolCallId: string; output: unknown }>>;
}

/** Вызовы помеченных инструментов одного хода. После «Стопа» поток модели оборван, и их итог больше взять негде. */
export function createResultsAfterStop(): ResultsAfterStop {
  const calls = new Map<string, { result: Promise<unknown>; waitMs: number }>();
  return {
    watch(tools) {
      if (!tools) return tools;
      const watched: ToolSet = { ...tools };
      for (const [name, original] of Object.entries(tools)) {
        const waitMs = declaredWait(original);
        const execute = original.execute;
        if (waitMs === undefined || !execute) continue;
        watched[name] = {
          ...original,
          execute: (input: unknown, callOptions: Parameters<typeof execute>[1]) => {
            const result: unknown = execute(input, callOptions);
            // Поток промежуточных результатов читает только SDK: второй читатель забрал бы его значения.
            if (result instanceof Promise) calls.set(callOptions.toolCallId, { result, waitMs });
            return result;
          },
        };
      }
      return watched;
    },
    async collect(toolCallIds) {
      const found = await Promise.all(
        toolCallIds.map(async (toolCallId) => {
          const call = calls.get(toolCallId);
          if (!call) return [];
          const output = await withinTime(call.result, call.waitMs);
          return output === undefined ? [] : [{ toolCallId, output }];
        }),
      );
      return found.flat();
    },
  };
}

/** Значение обещания; не успело за `ms` или отклонено — `undefined`. */
function withinTime(promise: Promise<unknown>, ms: number): Promise<unknown> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(undefined), ms);
    const settle = (value: unknown) => {
      clearTimeout(timer);
      resolve(value);
    };
    promise.then(settle, () => settle(undefined));
  });
}
