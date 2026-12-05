/** Очередь с ограничением: одновременно идут не больше `maxRunning` действий, остальные ждут по порядку. */
export type LimitedQueue = <T>(action: () => Promise<T>) => Promise<T>;

export function createLimitedQueue(maxRunning: number): LimitedQueue {
  let running = 0;
  const waiting: Array<() => void> = [];
  return async function limited<T>(action: () => Promise<T>): Promise<T> {
    // Место либо свободно, либо его передаёт закончившее действие: счётчик тогда не меняется.
    if (running < maxRunning) running++;
    else await new Promise<void>((resolve) => waiting.push(resolve));
    try {
      return await action();
    } finally {
      const next = waiting.shift();
      if (next) next();
      else running--;
    }
  };
}
