import { providerFailover } from "@ykurilov/agent-chat-core";
import type { AskModel, ChatService, RecordUsage } from "@ykurilov/agent-chat-core";
import { requestDecision } from "./decisions-client";
import type { FlowJudge, FlowJudgeEntry, JudgeMessage, JudgeSettings, JudgeVerdict } from "./flow-types";
import { buildJudgeContext, conditionQuestion, type JudgeContext } from "./judge-context";

export const DEFAULT_JUDGE_THRESHOLD = 0.7;
export const DEFAULT_JUDGE_MODEL = "microsoft/microsoft-decision-1";
export const DEFAULT_JUDGE_TIMEOUT_MS = 5000;

const OPENROUTER_BASE_URL = "https://openrouter.ai/api/v1";
/** Длина текста в журнале судьи, знаков. */
const JOURNAL_CHARS = 300;

/** Адрес API без хвоста `/v1`: `https://openrouter.ai/api/v1` → `https://openrouter.ai/api`. */
const apiRoot = (baseUrl: string) => baseUrl.replace(/\/+$/, "").replace(/\/v1$/, "");

/** Что подменяют тесты. Окружение — откуда берутся ключ и адрес OpenRouter, если в настройках судьи их нет. */
export interface JudgeDeps {
  fetch?: typeof fetch;
  env?: Record<string, string | undefined>;
  logError?: (message: string) => void;
  /** Сведения без сбоя: возврат судьи на основной прокси (`openrouter.fallback`). Нет — `console.info`. */
  logInfo?: (message: string) => void;
  /** Журнал судьи (`settings.journal`). Нет — журнала нет. */
  logJudge?: (entry: FlowJudgeEntry) => void;
}

interface Question {
  kind: FlowJudgeEntry["kind"];
  ownerId: string;
  chatId: string;
  goal?: string;
  task?: string;
  why?: string;
  messages: JudgeMessage[];
  conditions: Array<{ exitId: string; text: string }>;
  signal?: AbortSignal;
  testChat?: boolean;
}

const FALLBACK_INSTRUCTIONS =
  "Ты судья в диалоге человека с ИИ-агентом. Для каждого условия реши, выполнено ли оно по последним репликам. " +
  "Условие из нескольких частей выполнено, только если выполнена каждая часть. Цель и задача состояния (goal, task) объясняют смысл условия, " +
  "но не доказывают выполнение. Верни в met номера (id) только тех условий, которые явно выполнены. Сомневаешься — не включай.";

const FALLBACK_SCHEMA = {
  type: "object",
  properties: { met: { type: "array", items: { type: "string" } } },
  required: ["met"],
  additionalProperties: false,
};

const TEXT_JUDGE_INSTRUCTIONS = "Оцени выполнение каждого условия по переданным репликам. Цель и задача состояния (goal, task) объясняют смысл условия, но не доказывают выполнение. Условие из нескольких частей выполнено, только если выполнена каждая часть: нет хотя бы одной — вероятность низкая. Для каждого условия верни exitId, probability от 0 до 1 и короткий reason: какие сведения подтверждают выполнение или чего не хватает. Не добавляй условия и не принимай слова агента за доказательство сами по себе.";
const TEXT_JUDGE_SCHEMA = {
  type: "object", properties: { verdicts: { type: "array", items: { type: "object",
    properties: { exitId: { type: "string" }, probability: { type: "number", minimum: 0, maximum: 1 }, reason: { type: "string", minLength: 1, maxLength: 2000 } },
    required: ["exitId", "probability", "reason"], additionalProperties: false } } }, required: ["verdicts"], additionalProperties: false,
};

/** Что судье нужно от службы чата. */
export type JudgePort = Pick<ChatService, "assertWithinLimit"> & { askModel: AskModel; recordUsage: RecordUsage };

/** Срок попытки судьи до заголовков: 80 % его срока ответа, не меньше 1 с; срока ответа нет — свой срок не нужен. */
function judgeAttemptTimeoutMs(timeoutMs: number): number | undefined {
  return Number.isFinite(timeoutMs) && timeoutMs > 0 ? Math.max(1_000, Math.floor(timeoutMs * 0.8)) : undefined;
}

/** Судья: decision-1, при сбое — запасная модель через `askModel`; расход — в журнал с `source: "judge"`. Служба — та, что ведёт чат вопроса. */
export function createFlowJudge(settings: JudgeSettings, port: (chat: { ownerId: string; chatId: string }) => JudgePort | Promise<JudgePort>, deps: JudgeDeps = {}): FlowJudge {
  const threshold = settings.threshold ?? DEFAULT_JUDGE_THRESHOLD;
  const model = settings.model ?? DEFAULT_JUDGE_MODEL;
  const timeoutMs = settings.timeoutMs ?? DEFAULT_JUDGE_TIMEOUT_MS;
  const env = deps.env ?? process.env;
  const logError = deps.logError ?? (() => {});
  const journal = settings.journal;
  const baseUrl = settings.openrouter?.baseUrl ?? env.OPENROUTER_BASE_URL ?? OPENROUTER_BASE_URL;
  // Запасной прокси — один на судью: память о мёртвом основном общая для всех вопросов. Ошибка настройки — сразу.
  // Судья ходит в `…/api/alpha/decisions`, рядом с `…/api/v1`: база перехода — адрес без `/v1`.
  const fallback = settings.openrouter?.fallback;
  const failover = providerFailover(
    "Судья OpenRouter",
    {
      baseURL: apiRoot(baseUrl),
      ...(settings.openrouter?.headers && { headers: settings.openrouter.headers }),
      ...(fallback && {
        fallback: {
          ...fallback,
          ...(typeof fallback.baseURL === "string" && { baseURL: apiRoot(fallback.baseURL) }),
          // Свой срок попытки судьи короче его срока ответа: зависший основной — сбой пути, следующие вопросы — через запасной.
          ...(fallback.attemptTimeoutMs === undefined && judgeAttemptTimeoutMs(timeoutMs) !== undefined && { attemptTimeoutMs: { other: judgeAttemptTimeoutMs(timeoutMs) } }),
        },
      }),
    },
    apiRoot(OPENROUTER_BASE_URL),
  );
  const failoverLog = { logError, ...(deps.logInfo && { logInfo: deps.logInfo }) };

  /** Вход и ответ — в журнал: всегда, в тестовом чате или когда условие подтверждено. Сбой журнала решение не трогает. */
  function writeJournal(question: Question, context: JudgeContext, verdicts: JudgeVerdict[] | null): void {
    if (!deps.logJudge || journal === "off") return;
    const confirmed = verdicts?.some((verdict) => verdict.confirmed) ?? false;
    // Тексты реплик в общем журнале сервера — только по явной настройке: у людей в них бывают пароли и телефоны.
    const withTexts = journal === "always" || question.testChat === true || (journal === "transitions" && confirmed);
    if (!withTexts && !confirmed) return;
    const { goal, task, conversation, agent_words: agentWords } = context.state;
    try {
      deps.logJudge({
        ownerId: question.ownerId,
        chatId: question.chatId,
        kind: question.kind,
        model: settings.textModel?.modelId ?? model,
        threshold,
        source: verdicts?.[0]?.source ?? null,
        ...(goal !== undefined && { goal: clip(goal) }),
        ...(task !== undefined && { task: clip(task) }),
        ...(withTexts && agentWords !== undefined && { agentWords: clip(agentWords) }),
        ...(withTexts && { conversation: conversation.map(({ role, text }) => ({ role, text: clip(text) })) }),
        replies: conversation.map(({ role, text }) => ({ role, length: text.length })),
        conditions: context.conditions.map(({ exitId, text }) => {
          const verdict = verdicts?.find((item) => item.exitId === exitId);
          return { exitId, text: clip(text), probability: verdict?.probability ?? null, confirmed: verdict?.confirmed ?? false };
        }),
      });
    } catch (error) {
      logError(`Судья: журнал не записан — ${errorText(error)}`);
    }
  }

  /** Вероятности основного судьи по `id` условий; `null` — не ответил. Расход записывается, даже если ответ негодный. */
  async function askDecision(question: Question, conditions: Question["conditions"], state: unknown): Promise<Record<string, number> | null> {
    const apiKey = settings.openrouter?.apiKey ?? env.OPENROUTER_API_KEY;
    if (!apiKey) {
      logError("Судья: нет ключа OpenRouter, работает запасная модель");
      return null;
    }
    // `deps.fetch` (подмена в тестах) главнее настройки приложения: тест не должен случайно уйти в сеть через боевой транспорт.
    const judgeFetch = failover.via(deps.fetch ?? settings.openrouter?.fetch, failoverLog);
    const signal = AbortSignal.any([AbortSignal.timeout(timeoutMs), ...(question.signal ? [question.signal] : [])]);
    try {
      const response = await requestDecision(
        { apiKey, baseUrl, ...(settings.openrouter?.headers && { headers: settings.openrouter.headers }), ...(judgeFetch && { fetch: judgeFetch }) },
        { model, state, questions: conditions.map(({ exitId, text }) => ({ id: exitId, instructions: conditionQuestion(text) })), signal },
      );
      try {
        await (await port(question)).recordUsage({
          ownerId: question.ownerId,
          chatId: question.chatId,
          source: "judge",
          cost: response.cost,
          inputTokens: response.inputTokens,
          outputTokens: response.outputTokens,
          modelId: model,
          providerId: "openrouter",
        });
      } catch (error) {
        logError(`Судья: расход не записан — ${errorText(error)}`);
      }
      if (conditions.some(({ exitId }) => response.answers[exitId] === undefined)) {
        logError("Судья: ответ без части вопросов, работает запасная модель");
        return null;
      }
      return response.answers;
    } catch (error) {
      logError(`Судья ${model}: ${errorText(error)}`);
      return null;
    }
  }

  /** Номера условий, которые запасная модель признала выполненными; `null` — не ответила. */
  async function askFallback(question: Question, conditions: Question["conditions"], state: unknown): Promise<Set<string> | null> {
    try {
      const result = await (await port(question)).askModel({
        ownerId: question.ownerId,
        chatId: question.chatId,
        model: settings.fallback,
        system: FALLBACK_INSTRUCTIONS,
        prompt: JSON.stringify({ ...(state as object), conditions: conditions.map(({ exitId, text }) => ({ id: exitId, text })) }),
        schema: FALLBACK_SCHEMA,
        source: "judge",
        ...(question.signal && { signal: question.signal }),
      });
      const met = (result.object as { met?: unknown } | undefined)?.met;
      if (!Array.isArray(met) || !met.every((id) => typeof id === "string")) throw new Error("ответ не по схеме");
      return new Set(met as string[]);
    } catch (error) {
      logError(`Судья, запасная модель: ${errorText(error)}`);
      return null;
    }
  }

  /** Решение по каждому условию (выполнено или нет), в порядке условий. `null` — не проверено. */
  async function judge(question: Question): Promise<JudgeVerdict[] | null> {
    const context = buildJudgeContext({
      ...(question.goal !== undefined && { goal: question.goal }),
      ...(question.task !== undefined && { task: question.task }),
      ...(question.why !== undefined && { why: question.why }),
      messages: question.messages,
      conditions: question.conditions,
    });
    // Лимит расходов исчерпан — не платить ни decision-1, ни запасной: «не проверено».
    try {
      await (await port(question)).assertWithinLimit(question.ownerId, question.chatId);
    } catch (error) {
      logError(`Судья не спрошен: ${errorText(error)}`);
      return null;
    }
    const verdicts = await ask(question, context);
    writeJournal(question, context, verdicts);
    return verdicts;
  }

  async function ask(question: Question, context: JudgeContext): Promise<JudgeVerdict[] | null> {
    if (settings.textModel) {
      try {
        const result = await (await port(question)).askModel({ ownerId: question.ownerId, chatId: question.chatId, model: settings.textModel,
          system: TEXT_JUDGE_INSTRUCTIONS, prompt: JSON.stringify(context), schema: TEXT_JUDGE_SCHEMA, source: "judge",
          ...(question.signal && { signal: question.signal }) });
        const raw = (result.object as { verdicts?: unknown } | undefined)?.verdicts;
        if (!Array.isArray(raw) || raw.length !== context.conditions.length) throw new Error("ответ текстового судьи не по схеме");
        const values = new Map<string, JudgeVerdict>();
        for (const item of raw) {
          if (!item || typeof item.exitId !== "string" || values.has(item.exitId) || !context.conditions.some(condition => condition.exitId === item.exitId)
            || typeof item.probability !== "number" || !Number.isFinite(item.probability) || item.probability < 0 || item.probability > 1
            || typeof item.reason !== "string" || !item.reason.trim()) throw new Error("ответ текстового судьи не по схеме");
          values.set(item.exitId, { exitId: item.exitId, probability: item.probability, confirmed: item.probability >= threshold, reason: item.reason.trim().slice(0, 2000), source: "text" });
        }
        return context.conditions.map(condition => values.get(condition.exitId)!);
      } catch (error) { logError(`Текстовый судья: ${errorText(error)}`); return null; }
    }
    const answers = await askDecision(question, context.conditions, context.state);
    if (answers) {
      return context.conditions.map(({ exitId }) => ({ exitId, probability: answers[exitId]!, confirmed: answers[exitId]! >= threshold, source: "decision" }));
    }
    if (question.signal?.aborted) return null;
    const met = await askFallback(question, context.conditions, context.state);
    if (!met) return null;
    return context.conditions.map(({ exitId }) => ({ exitId, probability: met.has(exitId) ? 1 : 0, confirmed: met.has(exitId), source: "fallback" }));
  }

  return {
    async checkClaim({ ownerId, chatId, exitId, condition, goal, task, why, messages, signal, testChat }) {
      const verdicts = await judge({
        kind: "claim",
        ownerId,
        chatId,
        ...(goal !== undefined && { goal }),
        ...(task !== undefined && { task }),
        ...(why !== undefined && { why }),
        messages,
        conditions: [{ exitId, text: condition }],
        ...(signal && { signal }),
        ...(testChat && { testChat }),
      });
      return verdicts?.[0] ?? null;
    },
    async checkAll({ ownerId, chatId, goal, task, conditions, messages, signal, testChat, includeRejected }) {
      if (conditions.length === 0) return [];
      const verdicts = await judge({
        kind: "after_turn",
        ownerId,
        chatId,
        ...(goal !== undefined && { goal }),
        ...(task !== undefined && { task }),
        messages,
        conditions,
        ...(signal && { signal }),
        ...(testChat && { testChat }),
      });
      return (includeRejected ? verdicts : verdicts?.filter((verdict) => verdict.confirmed)) ?? [];
    },
  };
}

const clip = (text: string) => (text.length <= JOURNAL_CHARS ? text : `${text.slice(0, JOURNAL_CHARS - 1)}…`);

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
