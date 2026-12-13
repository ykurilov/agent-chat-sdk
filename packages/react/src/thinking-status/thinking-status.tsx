import { createContext, useContext, useEffect, useReducer, useRef, useState } from "react";
import type { ReactNode } from "react";
import { useChatLabels } from "../labels";

/** Как часто сменяется фраза ожидания. Таймер тикает раз в секунду, поэтому фраза держится 3–4 с. */
export const THINKING_PHRASE_MS = 3_500;
const TICK_MS = 1_000;
/** Сколько идущий ответ должен молчать, чтобы показать строку «думает» по тишине (договор скина 42). */
export const ANSWER_QUIET_MS = 5_000;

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
  quietSince: (quiet: string | null, since?: number) => number | null;
  /**
   * Когда ответ последний раз изменился: метка `change` та же — запомненное время, новая — сейчас. `restart` — ответ
   * только что снова пошёл: отсчёт с этого момента, даже если части те же.
   */
  changedAt: (change: string, restart?: boolean) => number;
  phraseIndexAt: (step: number, count: number) => number;
}

function createThinkingClock(startedAt: number): ThinkingClock {
  let order: number[] = [0];
  let orderCount = 0;
  let quietMark: { quiet: string; since: number } | null = null;
  let changeMark: { change: string; at: number } | null = null;
  return {
    startedAt,
    quietSince(quiet, since) {
      if (quiet === null) quietMark = null;
      else if (quietMark?.quiet !== quiet || (since !== undefined && quietMark.since !== since)) quietMark = { quiet, since: since ?? Date.now() };
      return quietMark?.since ?? null;
    },
    changedAt(change, restart = false) {
      if (restart || changeMark?.change !== change) changeMark = { change, at: Date.now() };
      return changeMark.at;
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
export function ThinkingClockProvider({
  id,
  waiting = true,
  quiet,
  quietFrom,
  children,
}: {
  id?: string;
  waiting?: boolean;
  quiet?: string | null;
  /** С какого момента считать новое затишье `quiet`; без него — с момента, когда метка появилась. */
  quietFrom?: number;
  children: ReactNode;
}) {
  const clocks = useContext(ThinkingClocksContext);
  const clock = useAnswerClock(id, waiting);

  useEffect(() => {
    if (id !== undefined && !waiting) clocks?.delete(id);
  }, [clocks, id, waiting]);

  // Законченные куски ответа (до доставленной поправки) делят часы с идущим куском: затишье считает только идущий.
  const stepStartedAt = quiet === undefined || !waiting ? null : clock.quietSince(quiet, quietFrom);
  return (
    <ThinkingClockContext.Provider value={clock}>
      <ThinkingStepStartContext.Provider value={stepStartedAt}>{children}</ThinkingStepStartContext.Provider>
    </ThinkingClockContext.Provider>
  );
}

/**
 * Часы ответа `id`: сохранённые в часах чата или свои. Свои запоминаются, как только ответ идёт, — и при монтировании,
 * и при позднем переходе в «идёт»: так часы переживают перемонтирование.
 */
function useAnswerClock(id: string | undefined, waiting: boolean): ThinkingClock {
  const clocks = useContext(ThinkingClocksContext);
  const [own] = useState(() => (id === undefined ? undefined : clocks?.get(id)) ?? createThinkingClock(Date.now()));
  const kept = id === undefined ? undefined : clocks?.get(id);
  if (kept) return kept;
  if (id !== undefined && waiting) clocks?.set(id, own);
  return own;
}

/**
 * Ответ затих: с последнего изменения идущего ответа прошло `ANSWER_QUIET_MS`. `change` — метка содержимого ответа
 * (`null` — ответ не идёт, изменения не считаются), `armed` — затишье сейчас стоит показать. Возвращает момент последнего
 * изменения, если ответ затих, иначе `null`. Один таймер на ответ: будит его ровно к концу тишины, а не каждую секунду.
 * Время изменения хранится в часах ответа и переживает перемонтирование.
 */
export function useAnswerQuiet(id: string, change: string | null, armed: boolean): number | null {
  const clock = useAnswerClock(id, change !== null);
  // Ответ снова пошёл (повтор, продолжение) — отсчёт заново, даже с теми же частями. Монтирование идущего ответа — не
  // переход: перемонтированный ответ продолжает прежнюю тишину.
  const wasGoing = useRef(change !== null);
  const restarted = change !== null && !wasGoing.current;
  wasGoing.current = change !== null;
  const changedAt = change === null ? null : clock.changedAt(change, restarted);
  const quietAt = changedAt === null ? null : changedAt + ANSWER_QUIET_MS;
  const watching = armed && quietAt !== null;
  const quiet = watching && Date.now() >= quietAt;
  const [wakes, wake] = useReducer((count: number) => count + 1, 0);

  // Таймер может сработать чуть раньше срока: тогда тишина ещё не набрана, и после пробуждения ставится следующий.
  useEffect(() => {
    if (!watching || quiet) return;
    const timer = setTimeout(wake, Math.max(0, quietAt - Date.now()));
    return () => clearTimeout(timer);
  }, [watching, quiet, quietAt, wakes]);

  return quiet ? changedAt : null;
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
