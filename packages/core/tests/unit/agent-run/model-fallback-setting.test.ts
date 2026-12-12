import { APICallError } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { describe, expect, it } from "vitest";
import { checkModelFallback, modelFallbackReason, modelFallbackRoutes } from "../../../src/agent-run/model-fallback";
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
