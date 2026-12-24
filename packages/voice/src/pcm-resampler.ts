/**
 * Меняет частоту звука одной дорожки: каждый выходной отсчёт — среднее входных, попавших в его окно (с долями на краях);
 * это же и сглаживание. Отсчёты можно подавать кусками любой длины.
 */
export function createResampler(inputRate: number, outputRate: number, emit: (sample: number) => void): (sample: number) => void {
  if (inputRate === outputRate) return emit;
  const step = inputRate / outputRate;
  let sum = 0;
  /** Сколько входных отсчётов уже вошло в текущий выходной. Дробное, если частоты не кратны. */
  let filled = 0;
  return (sample) => {
    let rest = 1;
    while (rest > 1e-9) {
      const take = Math.min(rest, step - filled);
      sum += sample * take;
      filled += take;
      rest -= take;
      if (filled >= step - 1e-9) {
        emit(sum / filled);
        sum = 0;
        filled = 0;
      }
    }
  };
}
