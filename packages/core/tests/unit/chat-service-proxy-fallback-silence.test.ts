import { MockLanguageModelV4 } from "ai/test";
import { describe, expect, it } from "vitest";
import { createChatService } from "../../src/chat-service";
import type { ModelCatalog, ProviderFallbackConnection } from "../../src/models/model-catalog";
import { createInMemoryChatStorage } from "../../src/storage/in-memory-storage";
import { mockCatalog, mockEnv, mockModelId } from "./support/mock-model";

/** Срок молчания до первого куска не длиннее срока попытки потока запасного прокси — строка в logError при создании. */

function catalogWithFallback(fallback: ProviderFallbackConnection, firstChunkMs?: number): ModelCatalog {
  const catalog = mockCatalog({ mock: new MockLanguageModelV4() });
  return {
    ...catalog,
    providers: catalog.providers.map((provider) =>
      provider.id !== "mock"
        ? provider
        : { ...provider, connection: { baseURL: "https://proxy-main.example.com/v1", fallback }, ...(firstChunkMs !== undefined && { modelSilenceTimeout: { firstChunkMs } }) },
    ),
  };
}

function warningsFor(catalog: ModelCatalog, agentFirstChunkMs?: number): string[] {
  const errors: string[] = [];
  createChatService({
    storage: createInMemoryChatStorage(),
    catalog,
    defaultChoice: { modelId: mockModelId, providerId: "mock" },
    agent: { instructions: "Ты помощник.", ...(agentFirstChunkMs !== undefined && { modelSilenceTimeout: { firstChunkMs: agentFirstChunkMs } }) },
    compaction: false,
    env: mockEnv,
    logError: (line) => void errors.push(line),
  });
  return errors.filter((line) => line.startsWith("[запасной прокси]"));
}

describe("запасной прокси и срок молчания модели", () => {
  it("по умолчанию (90 с против 30 с) — без предупреждения", () => {
    expect(warningsFor(catalogWithFallback({ baseURL: "https://proxy-spare.example.com/v1" }))).toEqual([]);
  });

  it("срок молчания агента не длиннее срока попытки потока — одна строка, служба создаётся", () => {
    const warnings = warningsFor(catalogWithFallback({ baseURL: "https://proxy-spare.example.com/v1" }), 30_000);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatch(/30000 мс.*attemptTimeoutMs\.stream = 30000 мс/);
  });

  it("свой срок провайдера и свой срок потока учитываются", () => {
    expect(warningsFor(catalogWithFallback({ baseURL: "https://proxy-spare.example.com/v1", attemptTimeoutMs: { stream: 10_000 } }, 20_000))).toEqual([]);
    expect(warningsFor(catalogWithFallback({ baseURL: "https://proxy-spare.example.com/v1", attemptTimeoutMs: 0 }, 20_000))).toHaveLength(1);
  });
});
