import type { LanguageModelV4StreamPart } from "@ai-sdk/provider";
import { APICallError } from "ai";
import type { UIMessageChunk } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MODEL_FALLBACK_PART_TYPE } from "../../../src/agent-run/model-fallback";
import type { ModelFallbackEvent } from "../../../src/agent-run/model-fallback";
import type { AgentTurnInput } from "../../../src/agent-run/run-agent-turn";
import { STEP_RESET_PART_TYPE, STEPS_MAY_RESET_PART_TYPE } from "../../../src/agent-run/step-reset";
import type { UsageRecord } from "../../../src/conversation/types";
import { extendCatalog } from "../../../src/models/catalog-changes";
import type { ModelCatalog } from "../../../src/models/model-catalog";
import { createProviderOutages, MODEL_FAILURE_SERIES, PROVIDER_OUTAGE_PAUSE_MS } from "../../../src/provider-errors/provider-outages";
import { onFakeClock } from "../support/fake-clock";
import { finishPart, mockCatalog, mockEnv, mockModelId, readAll, streamOf, streamStart, textParts } from "../support/mock-model";
import { savedAnswer, startTurn, storageWithQuestion, textOf } from "../support/turn-fixtures";

const spareModelId = "spare-model";
const secondSpareModelId = "spare-two";
const spareEnv = { ...mockEnv, SPARE_API_KEY: "не-настоящий-ключ" };
const primaryPrice = { inputPerMillion: 1, outputPerMillion: 2, cachedInputPerMillion: 0.1 };
const sparePrice = { inputPerMillion: 10, outputPerMillion: 20, cachedInputPerMillion: 1 };

function apiError(statusCode: number, body = "busy"): APICallError {
  return new APICallError({
    message: `ответ ${statusCode}`,
    url: "https://provider.test/v1/chat/completions",
    requestBodyValues: {},
    statusCode,
    responseBody: body,
    responseHeaders: { "retry-after-ms": "1" },
  });
}

const failingWith = (error: () => unknown) =>
  new MockLanguageModelV4({
    doStream: async () => {
      throw error();
    },
  });
const failing = (statusCode: number, body?: string) => failingWith(() => apiError(statusCode, body));

const answering = (text: string) =>
  new MockLanguageModelV4({ doStream: async () => ({ stream: streamOf([streamStart, ...textParts([text]), finishPart()]) }) });

/** Начинает отвечать и замолкает до отмены. */
const textThenSilent = (text: string) =>
  new MockLanguageModelV4({
    doStream: async ({ abortSignal }) => ({
      stream: new ReadableStream<LanguageModelV4StreamPart>({
        start(controller) {
          for (const part of [streamStart, { type: "text-start", id: "t" }, { type: "text-delta", id: "t", delta: text }] as LanguageModelV4StreamPart[]) controller.enqueue(part);
          abortSignal?.addEventListener("abort", () => controller.error(abortSignal.reason));
        },
      }),
    }),
  });

/** Молчит с самого начала до отмены. */
const silent = () =>
  new MockLanguageModelV4({
    doStream: async ({ abortSignal }) => ({
      stream: new ReadableStream<LanguageModelV4StreamPart>({
        start(controller) {
          abortSignal?.addEventListener("abort", () => controller.error(abortSignal.reason));
        },
      }),
    }),
  });

/**
 * Каталог: основная `mock-model` у `mock` и `mock-backup`, запасные `spare-model` и `spare-two` у своего провайдера
 * `spare` — со своим потолком вывода, уровнями рассуждений и ценой.
 */
function catalogOf(models: { primary: MockLanguageModelV4; backup?: MockLanguageModelV4; spare: MockLanguageModelV4; spareTwo?: MockLanguageModelV4 }): ModelCatalog {
  const base = mockCatalog({ mock: models.primary, ...(models.backup && { "mock-backup": models.backup }) }, { pricing: primaryPrice });
  const spares: Record<string, MockLanguageModelV4 | undefined> = { "spare-v1": models.spare, "spare-two-v1": models.spareTwo };
  return extendCatalog(base, {
    addProviders: [
      {
        id: "spare",
        displayName: "Spare",
        apiKeyEnv: "SPARE_API_KEY",
        createLanguageModel: (providerModelId) => {
          const model = spares[providerModelId];
          if (!model) throw new Error(`модель ${providerModelId} не задана`);
          return model;
        },
        requestOptions: () => ({}),
        reasoningRequest: (level) => ({ reasoning: level === "high" ? "high" : "low" }),
      },
    ],
    addModels: [
      {
        id: spareModelId,
        displayName: "Spare Model",
        contextWindowTokens: 2000,
        maxOutputTokens: 777,
        acceptsImages: false,
        reasoning: { replayPastTurns: false, levels: ["low", "high"], defaultLevel: "low" },
        providerModelIds: { spare: "spare-v1" },
        pricing: { spare: sparePrice },
      },
      {
        id: secondSpareModelId,
        displayName: "Spare Two",
        contextWindowTokens: 2000,
        acceptsImages: false,
        reasoning: { replayPastTurns: false },
        providerModelIds: { spare: "spare-two-v1" },
      },
    ],
  });
}

const toSpare = [{ modelId: spareModelId, providerId: "spare", reasoning: "high", maxOutputTokens: 777 }] as const;

async function turn(catalog: ModelCatalog, primary: MockLanguageModelV4, extra: Partial<AgentTurnInput> = {}) {
  const storage = await storageWithQuestion();
  const logged: string[] = [];
  const events: ModelFallbackEvent[] = [];
  const chunks = await readAll(
    startTurn(storage, primary, {
      catalog,
      env: spareEnv,
      providerFallback: false,
      modelFallback: toSpare,
      onModelFallback: (event) => {
        events.push(event);
      },
      ownerId: "anna",
      logError: (line) => logged.push(line),
      logInfo: (line) => logged.push(line),
      ...extra,
    }),
  );
  const answer = await savedAnswer(storage);
  if (!answer) throw new Error("ответ не сохранён");
  return { storage, chunks, answer, logged, events };
}

const marks = (parts: readonly { type: string }[]) => parts.filter((part) => part.type === MODEL_FALLBACK_PART_TYPE);
const finalMetadata = (chunks: UIMessageChunk[]) =>
  chunks.filter((chunk): chunk is Extract<UIMessageChunk, { type: "message-metadata" }> => chunk.type === "message-metadata").at(-1)?.messageMetadata as Record<string, unknown> | undefined;

describe("runAgentTurn: запасная другая модель (modelFallback)", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("все провайдеры основной перегружены — ход дописывает запасная модель со своим потолком и уровнем; пометка в ответе, журнал, метаданные", async () => {
    const primary = failing(503);
    const backup = failing(503);
    const spare = answering("Ответ запасной модели");

    const { answer, chunks, logged, events } = await turn(catalogOf({ primary, backup, spare }), primary, { providerFallback: {} });

    expect(primary.doStreamCalls.length).toBeGreaterThanOrEqual(1);
    expect(backup.doStreamCalls.length).toBeGreaterThanOrEqual(1);
    expect(spare.doStreamCalls).toHaveLength(1);
    expect(spare.doStreamCalls[0]!.maxOutputTokens).toBe(777);
    expect(spare.doStreamCalls[0]!.reasoning).toBe("high");
    expect(answer.status).toBe("complete");
    expect(answer.modelId).toBe(spareModelId);
    expect(answer.providerId).toBe("spare");
    expect(textOf(answer.parts)).toBe("Ответ запасной модели");
    expect(marks(answer.parts)).toEqual([
      { type: MODEL_FALLBACK_PART_TYPE, data: expect.objectContaining({ modelId: spareModelId, providerId: "spare", fromModelId: mockModelId, fromProviderId: "mock-backup", reason: "overloaded" }) },
    ]);
    expect(chunks.some((chunk) => chunk.type === MODEL_FALLBACK_PART_TYPE)).toBe(true);
    expect(chunks.some((chunk) => chunk.type === "error")).toBe(false);
    expect(finalMetadata(chunks)).toMatchObject({ modelId: spareModelId, providerId: "spare", reasoningLevel: "high" });
    expect(logged).toContain(`[запасная модель] чат=chat-1 с=${mockModelId}/mock-backup на=${spareModelId}/spare причина=overloaded кэш потерян`);
    expect(events).toEqual([
      expect.objectContaining({ chatId: "chat-1", messageId: "a1", from: { modelId: mockModelId, providerId: "mock-backup" }, to: { modelId: spareModelId, providerId: "spare" }, reason: "overloaded" }),
    ]);
  });

  it.each([
    ["кончились деньги (402)", () => apiError(402, '{"error":{"message":"Insufficient Balance"}}'), "insufficient_funds"],
    ["ключ не принят (401)", () => apiError(401, '{"error":{"message":"Authentication Fails"}}'), "invalid_key"],
    ["лимит запросов (429)", () => apiError(429), "rate_limited"],
    ["модели нет (404)", () => apiError(404, '{"error":{"message":"model not found"}}'), "model_not_found"],
    ["сеть", () => new TypeError("fetch failed"), "overloaded"],
  ])("%s — переход к запасной модели, причина %s", async (_name, error, reason) => {
    const primary = failingWith(error);
    const spare = answering("Запасная");

    const { answer } = await onFakeClock(() => turn(catalogOf({ primary, spare }), primary));

    expect(answer.status).toBe("complete");
    expect(answer.modelId).toBe(spareModelId);
    expect(marks(answer.parts)[0]).toMatchObject({ data: { reason } });
  });

  it.each([
    ["запрос плох (400)", 400, "bad request"],
    ["модерация (403)", 403, '{"error":{"message":"flagged by moderation","metadata":{"reasons":["violence"]}}}'],
  ])("%s — другая модель не поможет: ошибка как раньше, запасная не зовётся", async (_name, status, body) => {
    const primary = failing(status, body);
    const spare = answering("Запасная");

    const { answer } = await turn(catalogOf({ primary, spare }), primary);

    expect(answer.status).toBe("error");
    expect(spare.doStreamCalls).toHaveLength(0);
    expect(marks(answer.parts)).toEqual([]);
  });

  it("модель молчит до первого куска — запасная модель, причина no_reply", async () => {
    vi.useFakeTimers();
    const primary = silent();
    const spare = answering("После молчания");
    const storage = await storageWithQuestion();
    const reading = readAll(
      startTurn(storage, primary, {
        catalog: catalogOf({ primary, spare }),
        env: spareEnv,
        providerFallback: false,
        modelFallback: toSpare,
        modelSilence: { firstChunkMs: 1_000, betweenChunksMs: 1_000 },
        logError: () => {},
      }),
    );
    await vi.advanceTimersByTimeAsync(10_000);
    await reading;
    const answer = (await savedAnswer(storage))!;

    expect(answer.status).toBe("complete");
    expect(answer.modelId).toBe(spareModelId);
    expect(textOf(answer.parts)).toBe("После молчания");
    expect(marks(answer.parts)[0]).toMatchObject({ data: { reason: "no_reply" } });
  });

  it("посреди ответа модель замолчала (restart-step-on-next) — шаг стирается, его пишет запасная модель; расход каждой модели по её цене", async () => {
    vi.useFakeTimers();
    const primary = textThenSilent("Начало ответа");
    const spare = answering("Ответ целиком");
    const storage = await storageWithQuestion();
    const written: UsageRecord[] = [];
    const recording = {
      ...storage,
      insertUsageRecord: async (record: UsageRecord) => {
        written.push(record);
        await storage.insertUsageRecord(record);
      },
    };
    const reading = readAll(
      startTurn(recording, primary, {
        catalog: catalogOf({ primary, spare }),
        env: spareEnv,
        ownerId: "anna",
        // Других провайдеров у основной нет: после молчания — сразу запасная модель.
        providerFallback: { onSilence: "restart-step-on-next", byModel: { [mockModelId]: [] } },
        modelFallback: toSpare,
        modelSilence: { firstChunkMs: 1_000, betweenChunksMs: 1_000 },
        logError: () => {},
      }),
    );
    await vi.advanceTimersByTimeAsync(10_000);
    const chunks = await reading;
    const answer = (await savedAnswer(storage))!;

    expect(chunks.some((chunk) => chunk.type === STEPS_MAY_RESET_PART_TYPE)).toBe(true);
    expect(chunks.filter((chunk) => chunk.type === STEP_RESET_PART_TYPE)).toHaveLength(1);
    expect(answer.status).toBe("complete");
    expect(textOf(answer.parts)).toBe("Ответ целиком");
    expect(answer.modelId).toBe(spareModelId);
    expect(marks(answer.parts)[0]).toMatchObject({ data: { reason: "no_reply", fromModelId: mockModelId } });
    expect(written.map((record) => `${record.modelId}/${record.providerId}`).sort()).toEqual([`${mockModelId}/mock`, `${spareModelId}/spare`]);
    const spareRecord = written.find((record) => record.modelId === spareModelId)!;
    // 40 без кэша, 60 из кэша, 30 на выходе — по ценам запасной модели.
    expect(spareRecord.costUsd).toBeCloseTo((40 * 10 + 60 * 1 + 30 * 20) / 1_000_000, 10);
  });

  it("список по порядку: первая запасная тоже упала — отвечает вторая", async () => {
    const primary = failing(503);
    const spare = failing(503);
    const spareTwo = answering("Вторая запасная");

    const { answer, logged } = await turn(catalogOf({ primary, spare, spareTwo }), primary, {
      modelFallback: [...toSpare, { modelId: secondSpareModelId, providerId: "spare" }],
    });

    expect(answer.status).toBe("complete");
    expect(answer.modelId).toBe(secondSpareModelId);
    expect(textOf(answer.parts)).toBe("Вторая запасная");
    expect(marks(answer.parts).at(-1)).toMatchObject({ data: { modelId: secondSpareModelId, fromModelId: spareModelId } });
    expect(logged).toContain(`[запасная модель] чат=chat-1 с=${spareModelId}/spare на=${secondSpareModelId}/spare причина=overloaded кэш потерян`);
  });

  it("запасные кончились — ошибка; запасная лишь занята — человеку «попробуйте позже», как у запасных провайдеров", async () => {
    const primary = failing(402, '{"error":{"message":"Insufficient Balance"}}');
    const spare = failing(503);

    const { answer } = await turn(catalogOf({ primary, spare }), primary);

    expect(answer.status).toBe("error");
    expect(answer.error?.kind).toBe("overloaded");
    expect(marks(answer.parts)[0]).toMatchObject({ data: { reason: "insufficient_funds" } });
  });

  it("нет ключа запасной модели — она пропускается", async () => {
    const primary = failing(503);
    const spare = answering("Запасная");

    const { answer } = await turn(catalogOf({ primary, spare }), primary, { env: mockEnv });

    expect(answer.status).toBe("error");
    expect(spare.doStreamCalls).toHaveLength(0);
  });

  it("сбой обработчика onModelFallback не ломает ход: строка в журнал", async () => {
    const primary = failing(503);
    const spare = answering("Запасная");

    const { answer, logged } = await turn(catalogOf({ primary, spare }), primary, {
      onModelFallback: () => {
        throw new Error("учёт упал");
      },
    });

    expect(answer.status).toBe("complete");
    expect(logged.some((line) => line.includes("onModelFallback") && line.includes("учёт упал"))).toBe(true);
  });

  it(`после ${MODEL_FAILURE_SERIES} ходов подряд без основной модели она на паузе: ходы сразу на запасной; после паузы — проба`, async () => {
    let time = 0;
    const logged: string[] = [];
    const providerOutages = createProviderOutages({ now: () => time, logError: (line) => logged.push(line) });
    const primary = failing(503);
    const spare = answering("Запасная");
    const catalog = catalogOf({ primary, spare });

    for (let index = 0; index < MODEL_FAILURE_SERIES; index++) {
      const { answer } = await turn(catalog, primary, { providerOutages });
      expect(answer.modelId).toBe(spareModelId);
    }
    expect(logged.filter((line) => line.startsWith("[ВНИМАНИЕ модель]"))).toEqual([
      `[ВНИМАНИЕ модель] ${mockModelId}: ${MODEL_FAILURE_SERIES} хода подряд не ответила — ходы идут через запасную ${spareModelId}`,
    ]);
    const callsBeforePause = primary.doStreamCalls.length;

    const paused = await turn(catalog, primary, { providerOutages });
    expect(primary.doStreamCalls).toHaveLength(callsBeforePause);
    expect(paused.answer.modelId).toBe(spareModelId);
    expect(marks(paused.answer.parts)[0]).toMatchObject({ data: { reason: "paused" } });

    time += PROVIDER_OUTAGE_PAUSE_MS + 1;
    await turn(catalog, primary, { providerOutages });
    expect(primary.doStreamCalls.length).toBeGreaterThan(callsBeforePause);
  });

  it(`${MODEL_FAILURE_SERIES} молчания основной подряд паузы не дают: молчание — дело запроса, а не модели для всех`, async () => {
    vi.useFakeTimers();
    const logged: string[] = [];
    const providerOutages = createProviderOutages({ now: () => 0, logError: (line) => logged.push(line) });
    const primary = silent();
    const spare = answering("Запасная");
    const catalog = catalogOf({ primary, spare });
    const silentTurn = async () => {
      const storage = await storageWithQuestion();
      const reading = readAll(
        startTurn(storage, primary, {
          catalog,
          env: spareEnv,
          providerFallback: false,
          modelFallback: toSpare,
          modelSilence: { firstChunkMs: 1_000, betweenChunksMs: 1_000 },
          providerOutages,
          logError: (line) => logged.push(line),
        }),
      );
      await vi.advanceTimersByTimeAsync(10_000);
      await reading;
      return (await savedAnswer(storage))!;
    };

    for (let index = 0; index < MODEL_FAILURE_SERIES; index++) {
      const answer = await silentTurn();
      expect(marks(answer.parts)[0]).toMatchObject({ data: { reason: "no_reply" } });
    }
    const calls = primary.doStreamCalls.length;
    const next = await silentTurn();

    expect(primary.doStreamCalls.length).toBeGreaterThan(calls);
    expect(marks(next.parts)[0]).toMatchObject({ data: { reason: "no_reply" } });
    expect(logged.some((line) => line.startsWith("[ВНИМАНИЕ модель]"))).toBe(false);
  });

  it("сбой подготовки хода (хранилище недоступно) — без перехода к запасной: у неё тот же сбой", async () => {
    const primary = answering("Основная");
    const spare = answering("Запасная");
    const storageDown = Object.assign(new Error("connect ECONNREFUSED 127.0.0.1:5432"), { code: "ECONNREFUSED" });

    const { answer } = await turn(catalogOf({ primary, spare }), primary, {
      tools: () => {
        throw storageDown;
      },
    });

    expect(answer.status).toBe("error");
    expect(spare.doStreamCalls).toHaveLength(0);
    expect(marks(answer.parts)).toEqual([]);
  });

  it("основная ответила — счёт сбоев сброшен: пауза не наступает", async () => {
    const providerOutages = createProviderOutages({ now: () => 0, logError: () => {} });
    let fail = true;
    const primary = new MockLanguageModelV4({
      doStream: async () => {
        if (fail) throw apiError(503);
        return { stream: streamOf([streamStart, ...textParts(["Основная"]), finishPart()]) };
      },
    });
    const spare = answering("Запасная");
    const catalog = catalogOf({ primary, spare });

    for (let index = 0; index < MODEL_FAILURE_SERIES - 1; index++) await turn(catalog, primary, { providerOutages });
    fail = false;
    expect((await turn(catalog, primary, { providerOutages })).answer.modelId).toBe(mockModelId);
    fail = true;
    for (let index = 0; index < MODEL_FAILURE_SERIES - 1; index++) await turn(catalog, primary, { providerOutages });
    const calls = primary.doStreamCalls.length;
    await turn(catalog, primary, { providerOutages });
    expect(primary.doStreamCalls.length).toBeGreaterThan(calls);
  });

  it("основная отвечает — ход как раньше: без пометки и без STEPS_MAY_RESET без onSilence", async () => {
    const primary = answering("Основная");
    const spare = answering("Запасная");

    const { answer, chunks } = await turn(catalogOf({ primary, spare }), primary);

    expect(answer.modelId).toBe(mockModelId);
    expect(marks(answer.parts)).toEqual([]);
    expect(chunks.some((chunk) => chunk.type === STEPS_MAY_RESET_PART_TYPE)).toBe(false);
    expect(spare.doStreamCalls).toHaveLength(0);
  });
});

describe("runAgentTurn: повторы основной модели перед запасной (modelFallback.retryDelaysMs)", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  /** 503 без `retry-after`: паузы — наши. */
  const busy503 = () => new APICallError({ message: "ответ 503", url: "https://provider.test/v1", requestBodyValues: {}, statusCode: 503, responseBody: "busy" });

  /** Отвечает `failures` ошибками подряд, затем текстом. */
  const failsThenAnswers = (failures: number, error: () => unknown, text: string) => {
    let calls = 0;
    return new MockLanguageModelV4({
      doStream: async () => {
        if (calls++ < failures) throw error();
        return { stream: streamOf([streamStart, ...textParts([text]), finishPart()]) };
      },
    });
  };

  const retryLines = (logged: string[]) => logged.filter((line) => line.startsWith("[повтор]"));
  const pauseOf = (line: string) => Number(/пауза=(\d+)мс/.exec(line)![1]);

  it("два 503 подряд, третья попытка ответила — перехода нет, кэш не потерян, строка «думает» не обрывается", async () => {
    const primary = failsThenAnswers(2, busy503, "Основная ответила");
    const spare = answering("Запасная");

    const { answer, logged, events, chunks } = await onFakeClock(() => turn(catalogOf({ primary, spare }), primary));

    expect(primary.doStreamCalls).toHaveLength(3);
    expect(spare.doStreamCalls).toHaveLength(0);
    expect(answer).toMatchObject({ status: "complete", modelId: mockModelId });
    expect(textOf(answer.parts)).toBe("Основная ответила");
    expect(marks(answer.parts)).toEqual([]);
    expect(events).toEqual([]);
    expect(logged.some((line) => line.includes("кэш потерян"))).toBe(false);
    const retries = retryLines(logged);
    expect(retries).toHaveLength(2);
    expect(retries[0]).toMatch(/попытка=2 код=503 пауза=\d+мс/);
    expect(retries[1]).toMatch(/попытка=3 код=503 пауза=\d+мс/);
    // Ответ открыт сразу и не закрывается, пока идут повторы: ни ошибки, ни конца до текста.
    expect(chunks[0]!.type).toBe("start");
    expect(chunks.some((chunk) => chunk.type === "error")).toBe(false);
    const firstText = chunks.findIndex((chunk) => chunk.type === "text-delta");
    expect(chunks.slice(0, firstText).some((chunk) => chunk.type === "finish" || chunk.type === "abort")).toBe(false);
  });

  it("по умолчанию — три повтора с паузами 1/3/6 с, вместе 10 с, затем запасная модель", async () => {
    const primary = failingWith(busy503);
    const spare = answering("Запасная");
    const { answer, logged } = await onFakeClock(() => turn(catalogOf({ primary, spare }), primary));

    expect(primary.doStreamCalls).toHaveLength(4);
    expect(spare.doStreamCalls).toHaveLength(1);
    expect(answer.modelId).toBe(spareModelId);
    expect(marks(answer.parts)[0]).toMatchObject({ data: { reason: "overloaded" } });
    // Разброс до +25% у каждой паузы, но вместе — не дольше 10 с: последняя добирает остаток запаса.
    const pauses = retryLines(logged).map(pauseOf);
    expect(pauses).toHaveLength(3);
    expect(pauses[0]).toBeGreaterThanOrEqual(1_000);
    expect(pauses[0]).toBeLessThanOrEqual(1_250);
    expect(pauses[1]).toBeGreaterThanOrEqual(3_000);
    expect(pauses[1]).toBeLessThanOrEqual(3_750);
    expect(pauses.reduce((sum, pause) => sum + pause, 0)).toBe(10_000);
    expect(logged.some((line) => line.startsWith("[запасная модель]") && line.includes("кэш потерян"))).toBe(true);
  });

  it("заданные паузы: число повторов — длина списка; [] — сразу к запасной", async () => {
    for (const delays of [[], [100, 200]]) {
      const primary = failingWith(busy503);
      const spare = answering("Запасная");
      const { answer } = await onFakeClock(() => turn(catalogOf({ primary, spare }), primary, { modelFallbackRetryDelaysMs: delays }));
      expect(primary.doStreamCalls).toHaveLength(delays.length + 1);
      expect(answer.modelId).toBe(spareModelId);
    }
  });

  it("«Стоп» в паузе между повторами обрывает её сразу: без перехода, ход остановлен", async () => {
    vi.useFakeTimers();
    const controller = new AbortController();
    const primary = failingWith(busy503);
    const spare = answering("Запасная");
    const storage = await storageWithQuestion();
    const logged: string[] = [];
    let done = false;
    const reading = readAll(
      startTurn(storage, primary, {
        catalog: catalogOf({ primary, spare }),
        env: spareEnv,
        providerFallback: false,
        modelFallback: toSpare,
        modelFallbackRetryDelaysMs: [60_000],
        abortSignal: controller.signal,
        logError: (line) => logged.push(line),
      }),
    ).finally(() => {
      done = true;
    });
    await vi.advanceTimersByTimeAsync(100);
    expect(primary.doStreamCalls).toHaveLength(1);
    expect(retryLines(logged)).toHaveLength(1);
    controller.abort();
    await vi.advanceTimersByTimeAsync(50);
    expect(done).toBe(true);
    await reading;

    const answer = (await savedAnswer(storage))!;
    expect(answer.status).toBe("stopped");
    expect(primary.doStreamCalls).toHaveLength(1);
    expect(spare.doStreamCalls).toHaveLength(0);
    expect(logged.some((line) => line.startsWith("[запасная модель]"))).toBe(false);
  });

  it("Retry-After у 429 учитывается, если влезает в запас пауз; длинный — не дольше запаса", async () => {
    const rateLimited = (seconds: string) => () =>
      new APICallError({ message: "ответ 429", url: "https://provider.test/v1", requestBodyValues: {}, statusCode: 429, responseBody: "slow down", responseHeaders: { "retry-after": seconds } });

    const short = failsThenAnswers(1, rateLimited("2"), "Основная");
    const first = await onFakeClock(() => turn(catalogOf({ primary: short, spare: answering("Запасная") }), short));
    expect(retryLines(first.logged).map(pauseOf)).toEqual([2_000]);
    expect(first.answer.modelId).toBe(mockModelId);

    // Провайдер просит ждать дольше запаса: раньше срока не стучим — сразу к запасной.
    const long = failingWith(rateLimited("120"));
    const second = await onFakeClock(() => turn(catalogOf({ primary: long, spare: answering("Запасная") }), long));
    expect(long.doStreamCalls).toHaveLength(1);
    expect(retryLines(second.logged)).toEqual([]);
    expect(second.answer.modelId).toBe(spareModelId);
  });

  it("Retry-After съел весь запас пауз — повторов без паузы нет, сразу к запасной", async () => {
    const error = () =>
      new APICallError({ message: "ответ 429", url: "https://provider.test/v1", requestBodyValues: {}, statusCode: 429, responseBody: "slow down", responseHeaders: { "retry-after": "2" } });
    const primary = failingWith(error);
    const { answer, logged } = await onFakeClock(() => turn(catalogOf({ primary, spare: answering("Запасная") }), primary, { modelFallbackRetryDelaysMs: [1_000, 1_000, 1_000] }));
    // 2 с из 3 с запаса, потом остаток 1 с меньше просьбы — переход; ни одной паузы 0.
    expect(retryLines(logged).map(pauseOf)).toEqual([2_000]);
    expect(primary.doStreamCalls).toHaveLength(2);
    expect(answer.modelId).toBe(spareModelId);
  });

  it("с запасным провайдером: у основного — паузы providerFallback, у последнего провайдера модели — паузы modelFallback", async () => {
    const primary = failingWith(busy503);
    const backup = failingWith(busy503);
    const spare = answering("Запасная");

    const { answer } = await onFakeClock(() =>
      turn(catalogOf({ primary, backup, spare }), primary, { providerFallback: { retryDelaysMs: [] }, modelFallbackRetryDelaysMs: [100, 100] }),
    );

    expect(primary.doStreamCalls).toHaveLength(1);
    expect(backup.doStreamCalls).toHaveLength(3);
    expect(answer.modelId).toBe(spareModelId);
  });
});
