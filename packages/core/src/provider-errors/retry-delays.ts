/** Потолок одной паузы тихого повтора, мс: дольше человек решит, что чат завис. */
export const MAX_RETRY_DELAY_MS = 60_000;
/** Потолок суммы пауз, мс. */
export const MAX_RETRY_DELAYS_TOTAL_MS = 120_000;
/** Потолок числа повторов: паузы по нулю не должны долбить занятого провайдера. */
export const MAX_RETRY_DELAYS_COUNT = 10;

/**
 * Проверка списка пауз повторов (`providerFallback.retryDelaysMs`, `modelFallback.retryDelaysMs`) при создании службы:
 * массив без дыр, каждое значение — конечное число от 0 до 60 с, не больше 10 пауз и 120 с вместе. Иначе `TypeError`
 * с путём настройки `path`. `undefined` — настройки нет.
 */
export function checkRetryDelays(delays: unknown, path: string): void {
  if (delays === undefined) return;
  const rule = `ждём массив до ${MAX_RETRY_DELAYS_COUNT} чисел от 0 до ${MAX_RETRY_DELAY_MS} (мс), вместе не больше ${MAX_RETRY_DELAYS_TOTAL_MS}; [] — без повторов`;
  if (!Array.isArray(delays) || delays.length > MAX_RETRY_DELAYS_COUNT) throw new TypeError(`${path}: ${rule}`);
  let total = 0;
  // Обычный цикл, а не `some`: тот пропускает дыры массива.
  for (let index = 0; index < delays.length; index++) {
    const delay: unknown = delays[index];
    if (!(index in delays) || typeof delay !== "number" || !Number.isFinite(delay) || delay < 0 || delay > MAX_RETRY_DELAY_MS) {
      throw new TypeError(`${path}[${index}]: ${rule}`);
    }
    total += delay;
  }
  if (total > MAX_RETRY_DELAYS_TOTAL_MS) throw new TypeError(`${path}: сумма пауз ${total} мс — ${rule}`);
}
