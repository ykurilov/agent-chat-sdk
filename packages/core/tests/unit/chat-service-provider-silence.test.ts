import type { LanguageModelV4StreamPart } from "@ai-sdk/provider";
import type { UIMessageChunk } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createChatService } from "../../src/chat-service";
import { extendCatalog } from "../../src/models/catalog-changes";
import type { ModelCatalog } from "../../src/models/model-catalog";
import { createDeepSeekProvider } from "../../src/models/providers/deepseek";
import { createFireworksProvider } from "../../src/models/providers/fireworks";
import { createOpenRouterProvider } from "../../src/models/providers/openrouter";
import { createTogetherProvider } from "../../src/models/providers/together";
import { standardCatalog } from "../../src/models/standard-catalog";
import { createInMemoryChatStorage } from "../../src/storage/in-memory-storage";
import { finishPart, mockCatalog, mockEnv, mockModelId, readAll, streamOf, streamStart, textParts } from "./support/mock-model";

const user = (id: string) => ({ id, role: "user" as const, parts: [{ type: "text" as const, text: "Привет" }] });

/** Модель по сценарию: `silent` — поток открыт, но молчит до отмены. */
function scriptedModel(scripts: Array<"silent" | string>) {
  let call = 0;
  return new MockLanguageModelV4({
    doStream: async ({ abortSignal }) => {
      const script = scripts[call++] ?? "silent";
      if (script !== "silent") return { stream: streamOf([streamStart, ...textParts([script]), finishPart()]) };
      return {
        stream: new ReadableStream<LanguageModelV4StreamPart>({
          start(controller) {
            controller.enqueue(streamStart);
            abortSignal?.addEventListener("abort", () => controller.error(abortSignal.reason));
          },
        }),
      };
    },
  });
}

/** Каталог заглушек, где у провайдеров свои сроки молчания (как от фабрики провайдера). */
function withProviderSilence(catalog: ModelCatalog, silence: Record<string, { firstChunkMs?: number; betweenChunksMs?: number }>): ModelCatalog {
  return { ...catalog, providers: catalog.providers.map((provider) => (silence[provider.id] ? { ...provider, modelSilenceTimeout: silence[provider.id] } : provider)) };
}

const finalStatus = (chunks: UIMessageChunk[]) =>
  chunks.flatMap((chunk) => (chunk.type === "message-metadata" ? [(chunk.messageMetadata as { status?: string }).status] : [])).filter(Boolean).at(-1);

afterEach(() => {
  vi.useRealTimers();
});

describe("срок молчания модели у поставщика", () => {
  it("фабрики провайдеров принимают общее поле modelSilenceTimeout и проверяют его", () => {
    const silence = { firstChunkMs: 3_000 };
    for (const create of [createTogetherProvider, createFireworksProvider, createDeepSeekProvider, createOpenRouterProvider]) {
      expect(create({ modelSilenceTimeout: silence }).modelSilenceTimeout).toEqual(silence);
      expect(create().modelSilenceTimeout).toBeUndefined();
      expect(() => create({ modelSilenceTimeout: { firstChunkMs: 500 } })).toThrow(/modelSilenceTimeout\.firstChunkMs/);
    }
    expect(createTogetherProvider({ modelSilenceTimeout: false }).modelSilenceTimeout).toBe(false);
  });

  it("провайдер, собранный вручную: extendCatalog проверяет срок той же проверкой, что фабрики", () => {
    const handBuilt = { ...createTogetherProvider(), id: "my-together" };
    expect(() => extendCatalog(standardCatalog, { addProviders: [{ ...handBuilt, modelSilenceTimeout: { firstChunkMs: 500 } }] })).toThrow(
      /my-together: modelSilenceTimeout\.firstChunkMs/,
    );
    expect(() => extendCatalog(standardCatalog, { addProviders: [{ ...handBuilt, modelSilenceTimeout: "долго" as never }] })).toThrow(/my-together: modelSilenceTimeout/);
    const ok = extendCatalog(standardCatalog, { addProviders: [{ ...handBuilt, modelSilenceTimeout: { firstChunkMs: 3_000 } }] });
    expect(ok.providers.find((provider) => provider.id === "my-together")?.modelSilenceTimeout).toEqual({ firstChunkMs: 3_000 });
  });

  it("подключение через прокси (connectProviders) сохраняет срок поставщика", () => {
    const catalog = extendCatalog(standardCatalog, {
      addProviders: [createTogetherProvider({ modelSilenceTimeout: { firstChunkMs: 3_000 } })],
      connectProviders: { together: { baseURL: "https://proxy.example.com/together/v1" } },
    });
    const together = catalog.providers.find((provider) => provider.id === "together")!;
    expect(together.modelSilenceTimeout).toEqual({ firstChunkMs: 3_000 });
    expect(together.connection?.baseURL).toBe("https://proxy.example.com/together/v1");
  });

  it("свой срок перекрывает общий: быстрый поставщик сдаётся за 3 с, запасной ждёт 30 с (providerFallback)", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const fast = scriptedModel(["silent", "Ответил быстрый."]);
    const backup = scriptedModel(["silent", "Ответил запасной."]);
    const service = createChatService({
      storage: createInMemoryChatStorage(),
      catalog: withProviderSilence(mockCatalog({ mock: fast, "mock-backup": backup }), { mock: { firstChunkMs: 3_000 }, "mock-backup": { firstChunkMs: 30_000 } }),
      defaultChoice: { modelId: mockModelId, providerId: "mock" },
      // Общий срок длиннее: без срока поставщика быстрый ждал бы 90 с.
      agent: { instructions: "Ты помощник.", modelSilenceTimeout: { firstChunkMs: 90_000 } },
      compaction: false,
      env: mockEnv,
      logError: () => {},
    });
    const chat = await service.createChat("anna");
    const reading = readAll(await service.sendMessage("anna", chat.id, user("u1")));

    // Быстрый промолчал свои 3 с — ход сразу у запасного, без повтора у быстрого.
    await vi.advanceTimersByTimeAsync(3_000 + 500);
    expect(fast.doStreamCalls).toHaveLength(1);
    expect(backup.doStreamCalls).toHaveLength(1);
    // Запасной молчит 25 с — это ещё в его сроке: ход идёт.
    await vi.advanceTimersByTimeAsync(25_000);
    expect(backup.doStreamCalls).toHaveLength(1);
    // Его 30 с вышли — второе молчание за ход: ход закрыт без нового захода.
    await vi.advanceTimersByTimeAsync(5_000 + 1_250);
    expect(backup.doStreamCalls).toHaveLength(1);
    expect(finalStatus(await reading)).toBe("error");
  });
});

/** Вид сбоя, с которым закончился ход: из метаданных ответа. */
const finalErrorKind = (chunks: UIMessageChunk[]) =>
  chunks.flatMap((chunk) => (chunk.type === "message-metadata" ? [(chunk.messageMetadata as { error?: { kind?: string } }).error?.kind] : [])).filter(Boolean).at(-1);

describe("молчание до первого куска: повтор только разовый, второе молчание закрывает ход", () => {
  function setup(primary: MockLanguageModelV4, backup: MockLanguageModelV4, agent: Record<string, unknown> = {}) {
    const storage = createInMemoryChatStorage();
    const service = createChatService({
      storage,
      catalog: mockCatalog({ mock: primary, "mock-backup": backup }),
      defaultChoice: { modelId: mockModelId, providerId: "mock" },
      agent: { instructions: "Ты помощник.", modelSilenceTimeout: { firstChunkMs: 90_000 }, ...agent },
      compaction: false,
      env: mockEnv,
      logError: () => {},
    });
    return { service, storage };
  }

  it("основной промолчал раз, запасной есть — сразу к запасному, без второго ожидания у основного", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const primary = scriptedModel(["silent", "Ответил основной."]);
    const backup = scriptedModel(["Ответил запасной."]);
    const { service } = setup(primary, backup);
    const chat = await service.createChat("anna");
    const reading = readAll(await service.sendMessage("anna", chat.id, user("u1")));

    await vi.advanceTimersByTimeAsync(90_000 + 1_000);
    expect(primary.doStreamCalls).toHaveLength(1);
    expect(backup.doStreamCalls).toHaveLength(1);
    expect(finalStatus(await reading)).toBe("complete");
  });

  it("молчат основной и запасной — ход кончается после второго молчания (~3 мин, не 6): «модель не ответила»", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const primary = scriptedModel([]);
    const backup = scriptedModel([]);
    const { service, storage } = setup(primary, backup);
    const chat = await service.createChat("anna");
    const reading = readAll(await service.sendMessage("anna", chat.id, user("u1")));

    await vi.advanceTimersByTimeAsync(2 * 90_000 + 2_000);
    const chunks = await reading;
    expect(primary.doStreamCalls).toHaveLength(1);
    expect(backup.doStreamCalls).toHaveLength(1);
    expect(finalStatus(chunks)).toBe("error");
    expect(finalErrorKind(chunks)).toBe("no_reply");
    const saved = (await storage.listMessages(chat.id)).filter((message) => message.role === "assistant").at(-1)!;
    expect(saved).toMatchObject({ status: "error", error: { kind: "no_reply" } });
  });

  it("запасного нет — один тихий повтор у того же провайдера; второе молчание закрывает ход «модель не ответила»", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const primary = scriptedModel([]);
    const backup = scriptedModel([]);
    const { service } = setup(primary, backup, { providerFallback: false });
    const chat = await service.createChat("anna");
    const reading = readAll(await service.sendMessage("anna", chat.id, user("u1")));

    await vi.advanceTimersByTimeAsync(2 * 90_000 + 2_000);
    const chunks = await reading;
    expect(primary.doStreamCalls).toHaveLength(2);
    expect(backup.doStreamCalls).toHaveLength(0);
    expect(finalErrorKind(chunks)).toBe("no_reply");
  });

  it("переход при молчании (restart-step-on-next): запасной промолчал — без тихого повтора у него, ход кончается", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const primary = scriptedModel([]);
    const backup = scriptedModel([]);
    const { service } = setup(primary, backup, { providerFallback: { onSilence: "restart-step-on-next" } });
    const chat = await service.createChat("anna");
    const reading = readAll(await service.sendMessage("anna", chat.id, user("u1")));

    await vi.advanceTimersByTimeAsync(2 * 90_000 + 2_000);
    const chunks = await reading;
    expect(primary.doStreamCalls).toHaveLength(1);
    expect(backup.doStreamCalls).toHaveLength(1);
    expect(finalErrorKind(chunks)).toBe("no_reply");
  });
});
