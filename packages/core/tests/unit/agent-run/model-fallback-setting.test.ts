import { APICallError } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { describe, expect, it } from "vitest";
import { checkModelFallback, MODEL_FALLBACK_RETRY_DELAYS_MS, modelFallbackReason, modelFallbackRetryDelays, modelFallbackRoutes } from "../../../src/agent-run/model-fallback";
import { extendCatalog } from "../../../src/models/catalog-changes";
import { mockCatalog, mockEnv, mockModelId } from "../support/mock-model";

const model = new MockLanguageModelV4();
const catalog = extendCatalog(mockCatalog({ mock: model, "mock-backup": model }), {
  addProviders: [
    { id: "spare", displayName: "Spare", apiKeyEnv: "SPARE_API_KEY", createLanguageModel: () => model, requestOptions: () => ({}), reasoningRequest: (level) => ({ reasoning: level === "high" ? "high" : "low" }) },
    { id: "keyless", displayName: "Keyless", apiKeyEnv: "KEYLESS_API_KEY", createLanguageModel: () => model, requestOptions: () => ({}), reasoningRequest: (level) => ({ reasoning: level === "high" ? "high" : "low" }) },
  ],
  addModels: [
    {
      id: "spare-model",
      displayName: "Spare",
      contextWindowTokens: 2000,
      acceptsImages: false,
      reasoning: { replayPastTurns: false, levels: ["low", "high"], defaultLevel: "low" },
      providerModelIds: { keyless: "spare-k", spare: "spare-v1" },
    },
  ],
});
const env = { ...mockEnv, SPARE_API_KEY: "ключ" };

describe("checkModelFallback: настройка при создании службы", () => {
  it.each([
    ["неверная форма", { byModel: [] }],
    ["основной модели нет в каталоге", { byModel: { "нет-такой": { modelId: "spare-model" } } }],
    ["запасной нет в каталоге", { byModel: { [mockModelId]: { modelId: "нет-такой" } } }],
    ["запасная совпадает с основной", { byModel: { [mockModelId]: { modelId: mockModelId } } }],
    ["провайдера нет", { byModel: { [mockModelId]: { modelId: "spare-model", providerId: "нет" } } }],
    ["провайдер не обслуживает модель", { byModel: { [mockModelId]: { modelId: "spare-model", providerId: "mock" } } }],
    ["чужой уровень рассуждений", { byModel: { [mockModelId]: [{ modelId: "spare-model", reasoning: "max" }] } }],
  ])("%s — TypeError", (_name, setting) => {
    expect(() => checkModelFallback(setting as never, catalog)).toThrow(TypeError);
  });

  it("верная настройка и false проходят", () => {
    expect(() => checkModelFallback({ byModel: { [mockModelId]: [{ modelId: "spare-model", providerId: "spare", reasoning: "high" }] } }, catalog)).not.toThrow();
    expect(() => checkModelFallback(false, catalog)).not.toThrow();
  });
});

describe("modelFallbackRoutes: запасные модели хода", () => {
  it("провайдер не задан — первый с ключом; без ключа и повторы пропускаются; потолок — по пределам службы", () => {
    const routes = modelFallbackRoutes({
      setting: { byModel: { [mockModelId]: [{ modelId: "spare-model", reasoning: "high" }, { modelId: "spare-model", providerId: "keyless" }, { modelId: "spare-model", providerId: "spare" }] } },
      catalog,
      modelId: mockModelId,
      env,
      maxOutputTokensOf: (id) => (id === "spare-model" ? 500 : undefined),
    });
    expect(routes).toEqual([{ modelId: "spare-model", providerId: "spare", reasoning: "high", maxOutputTokens: 500 }]);
  });

  it("нет настройки для модели — пусто", () => {
    expect(modelFallbackRoutes({ setting: { byModel: {} }, catalog, modelId: mockModelId, env })).toEqual([]);
    expect(modelFallbackRoutes({ setting: false, catalog, modelId: mockModelId, env })).toEqual([]);
  });
});

describe("modelFallbackReason: поможет ли другая модель", () => {
  const apiError = (statusCode: number, responseBody = "") => new APICallError({ message: "сбой", url: "https://x.test", requestBodyValues: {}, statusCode, responseBody });
  it("404 и «model not found» — model_not_found; переполнение и плохой запрос — нет", () => {
    expect(modelFallbackReason("other", apiError(404))).toBe("model_not_found");
    expect(modelFallbackReason("other", apiError(400, '{"error":"The model `muse` does not exist"}'))).toBe("model_not_found");
    expect(modelFallbackReason("other", apiError(400, "bad request"))).toBeUndefined();
    expect(modelFallbackReason("other", apiError(400, '{"error":{"code":"model_not_found"}}'))).toBe("model_not_found");
    expect(modelFallbackReason("other", apiError(400, "Unknown parameter 'top_k' for this model"))).toBeUndefined();
    expect(modelFallbackReason("other", apiError(400, "Parameter 'reasoning' is not available for this model"))).toBeUndefined();
    expect(modelFallbackReason("other", new Error("unknown model setting: temperature"))).toBeUndefined();
    expect(modelFallbackReason("context_overflow", apiError(400, "context length exceeded"))).toBeUndefined();
  });
});

describe("modelFallback.retryDelaysMs: повторы основной перед запасной", () => {
  const to = { modelId: "spare-model" };

  it("своя настройка модели главнее общей; нет ни той, ни другой — 1/3/6 с", () => {
    expect(modelFallbackRetryDelays({ byModel: { [mockModelId]: { to, retryDelaysMs: [500] } }, retryDelaysMs: [2_000, 2_000] }, mockModelId)).toEqual([500]);
    expect(modelFallbackRetryDelays({ byModel: { [mockModelId]: { to, retryDelaysMs: [] } }, retryDelaysMs: [2_000] }, mockModelId)).toEqual([]);
    expect(modelFallbackRetryDelays({ byModel: { [mockModelId]: { to } }, retryDelaysMs: [2_000] }, mockModelId)).toEqual([2_000]);
    expect(modelFallbackRetryDelays({ byModel: { [mockModelId]: to } }, mockModelId)).toEqual(MODEL_FALLBACK_RETRY_DELAYS_MS);
    expect(MODEL_FALLBACK_RETRY_DELAYS_MS).toEqual([1_000, 3_000, 6_000]);
  });

  it("форма { to, retryDelaysMs } даёт те же запасные модели", () => {
    const routes = modelFallbackRoutes({ setting: { byModel: { [mockModelId]: { to: [{ modelId: "spare-model", providerId: "spare" }], retryDelaysMs: [] } } }, catalog, modelId: mockModelId, env });
    expect(routes).toEqual([{ modelId: "spare-model", providerId: "spare" }]);
  });

  it.each([null, -1, "fast", [NaN], [Infinity], [-1], ["100"], [60_001], [60_000, 60_000, 1], Object.assign(new Array(3), { 0: 1, 2: 2 }), Array(11).fill(0)])("неверные паузы %j — TypeError и в общей, и в своей настройке", (retryDelaysMs) => {
    expect(() => checkModelFallback({ byModel: { [mockModelId]: to }, retryDelaysMs } as never, catalog)).toThrow(/modelFallback.retryDelaysMs/);
    expect(() => checkModelFallback({ byModel: { [mockModelId]: { to, retryDelaysMs } } } as never, catalog)).toThrow(/modelFallback.byModel\[".+"\].retryDelaysMs/);
  });

  it("паузы рядом с modelId запасной не действуют — TypeError с подсказкой формы { to, retryDelaysMs }", () => {
    expect(() => checkModelFallback({ byModel: { [mockModelId]: { modelId: "spare-model", retryDelaysMs: [] } } } as never, catalog)).toThrow(/retryDelaysMs рядом с modelId.*\{ to: \{ modelId \}, retryDelaysMs \}/);
    expect(() => checkModelFallback({ byModel: { [mockModelId]: [{ modelId: "spare-model", retryDelaysMs: [] }] } } as never, catalog)).toThrow(/retryDelaysMs рядом с modelId/);
    expect(() => checkModelFallback({ byModel: { [mockModelId]: { to: { modelId: "spare-model", retryDelaysMs: [] } } } } as never, catalog)).toThrow(/retryDelaysMs рядом с modelId/);
    expect(() => checkModelFallback({ byModel: { [mockModelId]: { to, modelId: "spare-model" } } } as never, catalog)).toThrow(/внутри to/);
  });

  it("потолки: 60 с на паузу, 120 с вместе, 10 пауз — проходят", () => {
    expect(() => checkModelFallback({ byModel: { [mockModelId]: to }, retryDelaysMs: [60_000, 60_000] }, catalog)).not.toThrow();
    expect(() => checkModelFallback({ byModel: { [mockModelId]: to }, retryDelaysMs: Array(10).fill(0) }, catalog)).not.toThrow();
  });

  it("{ retryDelaysMs } без to — TypeError; верная форма проходит", () => {
    expect(() => checkModelFallback({ byModel: { [mockModelId]: { retryDelaysMs: [] } } } as never, catalog)).toThrow(TypeError);
    expect(() => checkModelFallback({ byModel: { [mockModelId]: { to: { modelId: "нет-такой" } } } } as never, catalog)).toThrow(TypeError);
    expect(() => checkModelFallback({ byModel: { [mockModelId]: { to: [to], retryDelaysMs: [0, 1_000] } }, retryDelaysMs: [] }, catalog)).not.toThrow();
  });
});
