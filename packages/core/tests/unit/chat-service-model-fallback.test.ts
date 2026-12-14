import { APICallError } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { describe, expect, it, vi } from "vitest";
import { MODEL_FALLBACK_PART_TYPE } from "../../src/agent-run/model-fallback";
import type { ModelFallbackEvent, ModelFallbackSetting } from "../../src/agent-run/model-fallback";
import { createChatService } from "../../src/chat-service";
import type { ChatServiceOptions } from "../../src/chat-service";
import type { UsageRecord } from "../../src/conversation/types";
import { extendCatalog } from "../../src/models/catalog-changes";
import type { ModelCatalog } from "../../src/models/model-catalog";
import { createInMemoryChatStorage } from "../../src/storage/in-memory-storage";
import { finishPart, mockCatalog, mockEnv, mockModelId, readAll, streamOf, streamStart, textParts } from "./support/mock-model";

const userMessage = (id: string) => ({ id, role: "user" as const, parts: [{ type: "text" as const, text: "Привет" }] });
const env = { ...mockEnv, SPARE_API_KEY: "не-настоящий-ключ" };
const toSpare: ModelFallbackSetting = { byModel: { [mockModelId]: { modelId: "spare-model", reasoning: "high" } } };

const busy = () =>
  new MockLanguageModelV4({
    doStream: async () => {
      throw new APICallError({ message: "ответ 503", url: "https://provider.test/v1", requestBodyValues: {}, statusCode: 503, responseBody: "busy", responseHeaders: { "retry-after-ms": "1" } });
    },
  });
const answering = (text: string) => new MockLanguageModelV4({ doStream: async () => ({ stream: streamOf([streamStart, ...textParts([text]), finishPart()]) }) });

function catalogOf(primary: MockLanguageModelV4, spare: MockLanguageModelV4): ModelCatalog {
  return extendCatalog(mockCatalog({ mock: primary }), {
    addProviders: [{ id: "spare", displayName: "Spare", apiKeyEnv: "SPARE_API_KEY", createLanguageModel: () => spare, requestOptions: () => ({}), reasoningRequest: (level) => ({ reasoning: level === "high" ? "high" : "low" }) }],
    addModels: [
      {
        id: "spare-model",
        displayName: "Spare Model",
        contextWindowTokens: 2000,
        acceptsImages: false,
        reasoning: { replayPastTurns: false, levels: ["low", "high"], defaultLevel: "low" },
        providerModelIds: { spare: "spare-v1" },
        pricing: { spare: { inputPerMillion: 10, outputPerMillion: 20 } },
      },
    ],
  });
}

function setup(primary: MockLanguageModelV4, extra: Partial<ChatServiceOptions> = {}, modelFallback: ModelFallbackSetting = toSpare) {
  const storage = createInMemoryChatStorage();
  const usage: UsageRecord[] = [];
  const events: ModelFallbackEvent[] = [];
  const finished: Array<{ modelId: string; providerId: string }> = [];
  const service = createChatService({
    storage: { ...storage, insertUsageRecord: async (record) => void usage.push(record) },
    catalog: catalogOf(primary, answering("Ответ запасной")),
    defaultChoice: { modelId: mockModelId, providerId: "mock" },
    agent: { instructions: "Ты помощник.", providerFallback: false, modelFallback },
    env,
    logError: () => {},
    onModelFallback: (event) => void events.push(event),
    onTurnFinished: (turn) => void finished.push({ modelId: turn.modelId, providerId: turn.providerId }),
    ...extra,
  });
  return { storage, service, usage, events, finished };
}

describe("служба: запасная модель (agent.modelFallback)", () => {
  it("настройка с моделью не из каталога — исключение при создании службы", () => {
    expect(() => setup(answering("x"), {}, { byModel: { [mockModelId]: { modelId: "нет-такой" } } })).toThrow(TypeError);
  });

  it("основная упала — ответ запасной: модель в ответе, пометка, событие с владельцем, расход и итог хода на запасную", async () => {
    const { service, storage, usage, events, finished } = setup(busy());
    const chat = await service.createChat("anna");
    await readAll(await service.sendMessage("anna", chat.id, userMessage("u1")));

    const answer = (await storage.listMessages(chat.id)).filter((message) => message.role === "assistant").at(-1)!;
    expect(answer).toMatchObject({ status: "complete", modelId: "spare-model", providerId: "spare" });
    expect(answer.parts.find((part) => part.type === MODEL_FALLBACK_PART_TYPE)).toMatchObject({ data: { modelId: "spare-model", fromModelId: mockModelId, reason: "overloaded" } });
    expect(events).toEqual([expect.objectContaining({ userId: "anna", chatId: chat.id, to: { modelId: "spare-model", providerId: "spare" }, reason: "overloaded" })]);
    await vi.waitFor(() => expect(finished).toEqual([{ modelId: "spare-model", providerId: "spare" }]));
    expect(usage.at(-1)).toMatchObject({ modelId: "spare-model", providerId: "spare" });
    // Выбор чата не меняется: следующий ход снова пробует основную.
    expect(await storage.getChat(chat.id)).toMatchObject({ modelId: mockModelId });

    // Без права errorDetails пометка уходит без причины и подробностей сбоя.
    const shown = (await service.getHistory("anna", chat.id)).messages.at(-1)!;
    const mark = shown.parts.find((part) => part.type === MODEL_FALLBACK_PART_TYPE) as { data: Record<string, unknown> };
    expect(mark.data).toMatchObject({ modelId: "spare-model" });
    expect(mark.data).not.toHaveProperty("reason");
    expect(mark.data).not.toHaveProperty("details");
  });

  it("с правом errorDetails причина и подробности сбоя видны и в истории, и в потоке", async () => {
    const { service } = setup(busy(), { chatCapabilities: () => ({ errorDetails: true }) });
    const chat = await service.createChat("anna");
    const chunks = await readAll(await service.sendMessage("anna", chat.id, userMessage("u1")));
    expect(chunks.find((chunk) => chunk.type === MODEL_FALLBACK_PART_TYPE)).toMatchObject({ data: { reason: "overloaded", details: expect.anything() } });
    const shown = (await service.getHistory("anna", chat.id)).messages.at(-1)!;
    expect(shown.parts.find((part) => part.type === MODEL_FALLBACK_PART_TYPE)).toMatchObject({ data: { reason: "overloaded", details: expect.anything() } });
  });

  it("modelDetails: false — пометка пустая и в истории, и в потоке", async () => {
    const { service } = setup(busy(), { chatCapabilities: () => ({ modelDetails: false }) });
    const chat = await service.createChat("anna");
    const chunks = await readAll(await service.sendMessage("anna", chat.id, userMessage("u1")));
    expect(chunks.find((chunk) => chunk.type === MODEL_FALLBACK_PART_TYPE)).toMatchObject({ data: {} });
    const shown = (await service.getHistory("anna", chat.id)).messages.at(-1)!;
    expect(shown.parts.find((part) => part.type === MODEL_FALLBACK_PART_TYPE)).toEqual({ type: MODEL_FALLBACK_PART_TYPE, data: {} });
  });

  it("основная отвечает — ни пометки, ни события", async () => {
    const { service, storage, events } = setup(answering("Ответ основной"));
    const chat = await service.createChat("anna");
    await readAll(await service.sendMessage("anna", chat.id, userMessage("u1")));
    const answer = (await storage.listMessages(chat.id)).at(-1)!;
    expect(answer).toMatchObject({ modelId: mockModelId, providerId: "mock" });
    expect(answer.parts.some((part) => part.type === MODEL_FALLBACK_PART_TYPE)).toBe(false);
    expect(events).toEqual([]);
  });

  it.each([
    ["по умолчанию — три повтора", toSpare, 4],
    ["общая retryDelaysMs: [] — сразу к запасной", { ...toSpare, retryDelaysMs: [] }, 1],
    ["своя настройка модели главнее общей", { byModel: { [mockModelId]: { to: { modelId: "spare-model" }, retryDelaysMs: [5] } }, retryDelaysMs: [] }, 2],
  ] as const)("повторы основной перед запасной: %s", async (_name, modelFallback, primaryCalls) => {
    const primary = busy();
    const { service, storage } = setup(primary, {}, modelFallback as ModelFallbackSetting);
    const chat = await service.createChat("anna");
    await readAll(await service.sendMessage("anna", chat.id, userMessage("u1")));

    expect(primary.doStreamCalls).toHaveLength(primaryCalls);
    const answer = (await storage.listMessages(chat.id)).filter((message) => message.role === "assistant").at(-1)!;
    expect(answer).toMatchObject({ status: "complete", modelId: "spare-model" });
  });

  it("неверные паузы повторов — исключение при создании службы", () => {
    expect(() => setup(answering("x"), {}, { ...toSpare, retryDelaysMs: [-1] })).toThrow(/modelFallback.retryDelaysMs/);
  });
});
