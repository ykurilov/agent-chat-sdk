import { createContext, useContext, useEffect, useState } from "react";
import type { ReactNode } from "react";
import { useChatLabels } from "../labels";

/** Как часто сменяется фраза ожидания. Таймер тикает раз в секунду, поэтому фраза держится 3–4 с. */
export const THINKING_PHRASE_MS = 3_500;
const TICK_MS = 1_000;

/** Номер следующей фразы: любой, кроме предыдущего. */
export function nextThinkingPhraseIndex(count: number, previous: number, random: () => number = Math.random): number {
  if (count <= 1) return 0;
  const shift = 1 + Math.min(count - 2, Math.floor(random() * (count - 1)));
  return (previous + shift) % count;
}

/** Часы одного ответа: когда началось ожидание, с какого момента ответ затих и в каком порядке идут фразы. */
interface ThinkingClock {
  startedAt: number;
  /**
   * С какого момента ответ затих на метке `quiet` (последней видимой части): та же метка подряд — запомненное время,
   * новая метка — сейчас. `null` — ответ не затих: время забывается, следующее затишье считается заново.
   */
  quietSince: (quiet: string | null) => number | null;
  phraseIndexAt: (step: number, count: number) => number;
}

function createThinkingClock(startedAt: number): ThinkingClock {
  let order: number[] = [0];
  let orderCount = 0;
  let quietMark: { quiet: string; since: number } | null = null;
  return {
    startedAt,
    quietSince(quiet) {
      if (quiet === null) quietMark = null;
      else if (quietMark?.quiet !== quiet) quietMark = { quiet, since: Date.now() };
      return quietMark?.since ?? null;
    },
    phraseIndexAt(step, count) {
      if (count !== orderCount) {
        order = [0];
        orderCount = count;
      }
      while (order.length <= step) order.push(nextThinkingPhraseIndex(count, order[order.length - 1]!));
      return order[step]!;
    },
  };
}

const ThinkingClockContext = createContext<ThinkingClock | null>(null);
/** С какого момента затих текущий шаг ответа; `null` — не затих или затишье не отслеживается. */
const ThinkingStepStartContext = createContext<number | null>(null);
const ThinkingClocksContext = createContext<Map<string, ThinkingClock> | null>(null);

/** Часы всех ответов чата по id: лента выгружает ответ, ушедший из вида, а его счёт сохраняется. */
export function ThinkingClocksProvider({ children }: { children: ReactNode }) {
  const [clocks] = useState(() => new Map<string, ThinkingClock>());
  return <ThinkingClocksContext.Provider value={clocks}>{children}</ThinkingClocksContext.Provider>;
}

/**
 * Общие часы ожидания одного ответа: строка «думает» без текста и блок рассуждений после неё продолжают тот же счёт
 * и ту же череду фраз. `AgentChat` ставит его вокруг каждого ответа агента. С `id` внутри `ThinkingClocksProvider` часы
 * переживают перемонтирование; ответ дописан (`waiting: false`) — часы забываются. `quiet` — метка затишья идущего
 * ответа (`AgentChat` даёт метку последней видимой части, пока шаг молчит, иначе `null`): часы шага (`from: "step"`)
 * считают с момента, когда появилась эта метка. Ответ ожил — время забывается, новое затишье считается с нуля.
 */
export function ThinkingClockProvider({ id, waiting = true, quiet, children }: { id?: string; waiting?: boolean; quiet?: string | null; children: ReactNode }) {
  const clocks = useContext(ThinkingClocksContext);
  const [clock] = useState(() => {
    const kept = id === undefined ? undefined : clocks?.get(id);
    if (kept) return kept;
    const created = createThinkingClock(Date.now());
    if (id !== undefined && waiting) clocks?.set(id, created);
    return created;
  });

  useEffect(() => {
    if (id !== undefined && !waiting) clocks?.delete(id);
  }, [clocks, id, waiting]);

  // Законченные куски ответа (до доставленной поправки) делят часы с идущим куском: затишье считает только идущий.
  const stepStartedAt = quiet === undefined || !waiting ? null : clock.quietSince(quiet);
  return (
    <ThinkingClockContext.Provider value={clock}>
      <ThinkingStepStartContext.Provider value={stepStartedAt}>{children}</ThinkingStepStartContext.Provider>
    </ThinkingClockContext.Provider>
  );
}

export interface ThinkingStatusOptions {
  /**
   * От чего считать время (договор скина 42): `"answer"` — от начала ответа (по умолчанию), `"step"` — от начала текущего
   * шага ответа, для строки «шаг молчит» (`AgentMessage.stepWaiting`). Без метки затишья — как `"answer"`.
   */
  from?: "answer" | "step";
}

export interface ThinkingStatus {
  /** Текущая фраза: из `labels.thinkingPhrases`, пустой набор — `labels.reasoningRunning`. */
  phrase: string;
  /** Секунды с начала ожидания ответа (с `from: "step"` — шага). */
  seconds: number;
  /** Те же секунды словами: «12 с», «1 мин 5 с» (`labels.thinkingElapsed`). */
  elapsed: string;
}

/**
 * Живая надпись, пока модель думает: фраза сменяется каждые 3–4 с без повтора подряд, рядом — время ожидания.
 * Неактивная (`active: false`) таймер не держит. Скин рисует фразу и время сам; для экранного диктора — постоянная
 * `labels.reasoningRunning`, а меняющиеся фразы от него скрыты, чтобы не зачитывались каждые три секунды.
 * `from: "step"` — время и фразы от начала текущего шага ответа.
 */
export function useThinkingStatus(active = true, { from = "answer" }: ThinkingStatusOptions = {}): ThinkingStatus {
  const labels = useChatLabels();
  const shared = useContext(ThinkingClockContext);
  const stepStartedAt = useContext(ThinkingStepStartContext);
  const [own] = useState(() => createThinkingClock(Date.now()));
  const clock = shared ?? own;
  const startedAt = from === "step" && stepStartedAt !== null ? stepStartedAt : clock.startedAt;
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), TICK_MS);
    return () => clearInterval(timer);
  }, [active]);

  const elapsedMs = Math.max(0, now - startedAt);
  const phrases = labels.thinkingPhrases.length > 0 ? labels.thinkingPhrases : [labels.reasoningRunning];
  const seconds = Math.floor(elapsedMs / 1000);
  return {
    phrase: phrases[clock.phraseIndexAt(Math.floor(elapsedMs / THINKING_PHRASE_MS), phrases.length)]!,
    seconds,
    elapsed: labels.thinkingElapsed(seconds),
  };
}
