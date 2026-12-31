import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MockLanguageModelV4 } from "ai/test";
import {
  ActionForbiddenError,
  AnswerEditError,
  ChatBusyError,
  ChatClosedError,
  ChatNotFoundError,
  createChatEvents,
  createChatService,
  createInMemoryChatStorage,
  CURRENT_FORMAT_VERSION,
  extendCatalog,
  ImageRetryError,
  SpendingLimitReachedError,
  standardCatalog,
  TurnRefusedError,
} from "../src/index";
import { toAgentChatMessage } from "../src/conversation/to-agent-chat-message";
import type { ChatEvent, ChatStorage, ImageRetry, ImageRetryOutcome, StoredMessage } from "../src/index";

type Part = StoredMessage["parts"][number];

const model = new MockLanguageModelV4({});
const catalog = extendCatalog(standardCatalog, {
  addProviders: [{ id: "mock", displayName: "mock", apiKeyEnv: "MOCK_API_KEY", createLanguageModel: () => model, requestOptions: () => ({}) }],
  addModels: [{ id: "mock-model", displayName: "Mock", contextWindowTokens: 1000, acceptsImages: false, reasoning: { replayPastTurns: true }, providerModelIds: { mock: "mock-v1" } }],
});

interface DrawOutput {
  ready: number[];
}

/** Рисовальщик-заглушка: каждый повтор ждёт, пока тест скажет, чем он кончился. */
function fakePainter() {
  const draws: Array<{ number: number; signal: AbortSignal; finish(outcome: ImageRetryOutcome): void }> = [];
  const imageRetry: ImageRetry = {
    toolName: "draw",
    timeoutMs: 60_000,
    placeState: (call, number) => {
      if (((call.output as DrawOutput | undefined)?.ready ?? []).includes(number)) return "ready";
      return number === 9 ? "final" : number <= 3 ? "retryable" : "none";
    },
    draw: ({ number, abortSignal }) =>
      new Promise((resolve, reject) => {
        draws.push({ number, signal: abortSignal, finish: resolve });
        abortSignal.addEventListener("abort", () => reject(abortSignal.reason), { once: true });
      }),
  };
  const ready = (number: number): ImageRetryOutcome => ({
    status: "ready",
    place: (call) => ({ ready: [...((call.output as DrawOutput | undefined)?.ready ?? []), number].sort() }),
  });
  return { imageRetry, draws, ready };
}

const call = (fields: Record<string, unknown> = {}): Part =>
  ({ type: "tool-draw", toolCallId: "g1", state: "output-available", input: { count: 3 }, output: { ready: [1] }, ...fields }) as unknown as Part;
const text = (value: string): Part => ({ type: "text", text: value, state: "done" }) as Part;

async function chatWith(parts: Part[], fields: Partial<StoredMessage> = {}, wrap: (storage: ChatStorage) => ChatStorage = (storage) => storage) {
  const storage = wrap(createInMemoryChatStorage());
  const painter = fakePainter();
  const service = (options: Partial<Parameters<typeof createChatService>[0]> = {}) => {
    const events: ChatEvent[] = [];
    const chatEvents = createChatEvents();
    chatEvents.subscribe((event) => events.push(event));
    return Object.assign(
      createChatService({ storage, catalog, env: { MOCK_API_KEY: "x" }, defaultChoice: { modelId: "mock-model", providerId: "mock" }, agent: { instructions: "Тест" }, logError: () => undefined, imageRetry: painter.imageRetry, chatEvents, ...options }),
      { events },
    );
  };
  const at = new Date().toISOString();
  await storage.createChat({ id: "c1", ownerId: "anna", modelId: "mock-model", providerId: "mock", createdAt: at });
  const base = { chatId: "c1", formatVersion: CURRENT_FORMAT_VERSION, modelId: null, providerId: null, usage: null, reasoningDurationsMs: {}, error: null };
  await storage.insertMessage({ ...base, id: "u1", parentId: null, role: "user", parts: [text("нарисуй")], status: "complete", createdAt: "2026-10-01T10:00:00.000Z" });
  await storage.insertMessage({ ...base, id: "m1", parentId: "u1", role: "assistant", parts, status: "complete", createdAt: "2026-10-01T10:00:01.000Z", ...fields });
  const answer = async () => (await storage.getMessage("m1"))!;
  const shown = async (from: { getHistory(userId: string, chatId: string): Promise<{ messages: Array<{ id: string; metadata?: unknown }> }> }) =>
    ((await from.getHistory("anna", "c1")).messages.find((message) => message.id === "m1")?.metadata as { imageRetries?: unknown } | undefined)?.imageRetries;
  return { storage, painter, service, answer, shown };
}

const place = (number = 2) => ({ messageId: "m1", toolCallId: "g1", number });
/** С запасом на паузу между попытками записи: соседние места пишут в один ответ. */
const settle = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
  await vi.advanceTimersByTimeAsync(200);
};

beforeEach(() => void vi.useFakeTimers({ now: new Date("2026-10-03T10:00:00.000Z") }));
afterEach(() => void vi.useRealTimers());

describe("повтор одной картинки: служба чата", () => {
  it("рисуется одно место; итог ложится в тот же вызов, соседи и текст не тронуты", async () => {
    const { painter, service, answer, shown } = await chatWith([text("Рисую"), call(), text("Готово")]);
    const chat = service();
    expect(await chat.retryImage("anna", "c1", place())).toEqual({ status: "started" });
    expect(await shown(chat)).toEqual([{ toolCallId: "g1", number: 2, state: "running", expiresAfterMs: 90_000 }]);
    expect(chat.events.filter((event) => event.type === "image-retry-changed")).toEqual([{ type: "image-retry-changed", ownerId: "anna", chatId: "c1", messageId: "m1" }]);

    painter.draws[0]!.finish(painter.ready(2));
    await settle();
    expect(painter.draws.map((draw) => draw.number)).toEqual([2]);
    expect((await answer()).parts).toEqual([text("Рисую"), call({ output: { ready: [1, 2] } }), text("Готово")]);
    expect(await shown(chat)).toBeUndefined();
    expect(chat.events.filter((event) => event.type === "image-retry-changed")).toHaveLength(2);
  });

  it("двойное нажатие и нажатие на другой копии сервера — одна генерация", async () => {
    const { painter, service } = await chatWith([call()]);
    const [first, second] = [service(), service()];
    const statuses = await Promise.all([first.retryImage("anna", "c1", place()), first.retryImage("anna", "c1", place()), second.retryImage("anna", "c1", place())]);
    expect(statuses.map(({ status }) => status).sort()).toEqual(["running", "running", "started"]);
    expect(painter.draws).toHaveLength(1);
  });

  it("место уже готово — ничего не рисуется", async () => {
    const { painter, service } = await chatWith([call()]);
    expect(await service().retryImage("anna", "c1", place(1))).toEqual({ status: "ready" });
    expect(painter.draws).toHaveLength(0);
  });

  it("два места одного вызова повторяются вместе: оба результата на месте", async () => {
    const { painter, service, answer } = await chatWith([call()]);
    const chat = service();
    await Promise.all([chat.retryImage("anna", "c1", place(2)), chat.retryImage("anna", "c1", place(3))]);
    for (const draw of painter.draws) draw.finish(painter.ready(draw.number));
    await settle();
    expect((await answer()).parts).toEqual([call({ output: { ready: [1, 2, 3] } })]);
  });

  it("снова не вышло — сбой с новой причиной, итог вызова прежний; повторить можно ещё раз", async () => {
    const { painter, service, answer, shown } = await chatWith([call()]);
    const chat = service();
    await chat.retryImage("anna", "c1", place());
    painter.draws[0]!.finish({ status: "failed", reason: "Провайдер недоступен", retryable: true });
    await settle();
    expect(await shown(chat)).toEqual([{ toolCallId: "g1", number: 2, state: "failed", reason: "Провайдер недоступен", retryable: true }]);
    expect((await answer()).parts[0]).toEqual(call());
    expect(await chat.retryImage("anna", "c1", place())).toEqual({ status: "started" });
  });

  it("повтор бесполезен (место, итог повтора) — отказ без генерации", async () => {
    const { painter, service } = await chatWith([call()]);
    const chat = service();
    await expect(chat.retryImage("anna", "c1", place(9))).rejects.toMatchObject({ kind: "not_retryable" });
    await chat.retryImage("anna", "c1", place());
    painter.draws[0]!.finish({ status: "failed", reason: "Отказ по содержанию", retryable: false });
    await settle();
    await expect(chat.retryImage("anna", "c1", place())).rejects.toMatchObject({ kind: "not_retryable" });
    expect(painter.draws).toHaveLength(1);
  });

  it("beforeTurn ответил готовым текстом или «позже» — отказ: ничего не рисуется и не платится", async () => {
    for (const decision of [{ reply: { text: "Урок закончен" } }, { hold: true as const }]) {
      const turnNotStarted = vi.fn();
      const { painter, service, answer } = await chatWith([call()]);
      await expect(service({ beforeTurn: () => decision, turnNotStarted }).retryImage("anna", "c1", place())).rejects.toBeInstanceOf(TurnRefusedError);
      expect(painter.draws).toHaveLength(0);
      expect((await answer()).parts).toEqual([call()]);
      expect(turnNotStarted).not.toHaveBeenCalled();
    }
  });

  it("beforeTurn узнаёт повтор картинки; начатый повтор не закрывается turnNotStarted, неначатый — закрывается", async () => {
    const beforeTurn = vi.fn();
    const turnNotStarted = vi.fn();
    const { painter, service } = await chatWith([call()]);
    const chat = service({ beforeTurn, turnNotStarted });
    const both = await Promise.all([chat.retryImage("anna", "c1", place()), chat.retryImage("anna", "c1", place())]);
    expect(both.map(({ status }) => status).sort()).toEqual(["running", "started"]);
    expect(beforeTurn).toHaveBeenCalledWith(expect.objectContaining({ action: "retry", imageRetry: place() }));
    expect(turnNotStarted).toHaveBeenCalledTimes(1);
    expect(turnNotStarted).toHaveBeenCalledWith(expect.objectContaining({ action: "retry", imageRetry: place(), reason: "no_turn" }));
    painter.draws[0]!.finish({ status: "failed", reason: "сбой", retryable: true });
    await settle();
    expect(turnNotStarted).toHaveBeenCalledTimes(1);
  });

  it("лимит расходов исчерпан — отказ, как у обычного хода; рисовальщик не зовётся", async () => {
    const turnNotStarted = vi.fn();
    const { painter, service, answer } = await chatWith([call()]);
    const assertWithinLimit = vi.fn(async () => {
      throw new SpendingLimitReachedError({ scope: "user", period: "day", resetsAt: null });
    });
    const chat = service({ limits: { assertWithinLimit } as never, turnNotStarted });
    await expect(chat.retryImage("anna", "c1", place())).rejects.toBeInstanceOf(SpendingLimitReachedError);
    expect(assertWithinLimit).toHaveBeenCalledWith({ userId: "anna", chatId: "c1" });
    expect(painter.draws).toHaveLength(0);
    expect((await answer()).parts).toEqual([call()]);
    expect(turnNotStarted).toHaveBeenCalledWith(expect.objectContaining({ reason: "spending_limit", imageRetry: place() }));
  });

  it("пока картинка рисуется, правка ответа и общий «Повторить» — занято; потом снова можно", async () => {
    const { storage, painter, service } = await chatWith([text("Рисую"), call()], { status: "stopped" });
    const chat = service();
    await chat.retryImage("anna", "c1", place());
    await expect(chat.retry("anna", "c1")).rejects.toBeInstanceOf(ChatBusyError);
    expect(await storage.listMessages("c1")).toHaveLength(2);

    const done = await chatWith([text("Рисую"), call()]);
    const editing = done.service();
    await editing.retryImage("anna", "c1", place());
    const refused = await editing.editAnswer("anna", "c1", "m1", { text: "Поправил" }).catch((error: unknown) => error);
    expect(refused).toBeInstanceOf(AnswerEditError);
    expect(refused).toMatchObject({ kind: "answer_busy" });
    expect(await done.storage.listMessages("c1")).toHaveLength(2);

    done.painter.draws[0]!.finish(done.painter.ready(2));
    await settle();
    const edited = await editing.editAnswer("anna", "c1", "m1", { text: "Поправил" });
    expect(edited.parts).toContainEqual(call({ output: { ready: [1, 2] } }));
    expect(painter.draws).toHaveLength(1);
  });

  it("повтор картинки, нажатый посреди правки ответа, не начинается: картинка не уйдёт в прежнюю ветку", async () => {
    let release = () => {};
    let reached = () => {};
    const inserting = new Promise<void>((resolve) => (reached = resolve));
    const { painter, service, answer } = await chatWith([text("Рисую"), call()], {}, (storage) => ({
      ...storage,
      insertMessage: async (message, ...rest) => {
        if (message.parentId === "u1" && message.id !== "m1") {
          reached();
          await new Promise<void>((resolve) => (release = resolve));
        }
        return storage.insertMessage(message, ...rest);
      },
    }));
    const chat = service();
    const editing = chat.editAnswer("anna", "c1", "m1", { text: "Поправил" });
    await inserting;
    await expect(chat.retryImage("anna", "c1", place())).rejects.toBeInstanceOf(ChatBusyError);
    release();
    await editing;
    expect(painter.draws).toHaveLength(0);
    expect((await answer()).parts).toEqual([text("Рисую"), call()]);
  });

  it("не успела к сроку — сбой с причиной и повтором, а не молчание", async () => {
    const { service, shown, answer } = await chatWith([call()]);
    const chat = service();
    await chat.retryImage("anna", "c1", place());
    await vi.advanceTimersByTimeAsync(60_000);
    await settle();
    expect(await shown(chat)).toEqual([{ toolCallId: "g1", number: 2, state: "failed", reason: expect.stringContaining("не успела"), retryable: true }]);
    expect((await answer()).parts[0]).toEqual(call());
    expect(await chat.retryImage("anna", "c1", place())).toEqual({ status: "started" });
  });

  it("место видит остальные вызовы картинок ответа: по ним считается предел", async () => {
    const { painter, service } = await chatWith([call({ toolCallId: "g0" }), text("и ещё"), call()]);
    const placeState = vi.spyOn(painter.imageRetry, "placeState");
    painter.imageRetry.maxImagesPerAnswer = 4;
    const chat = service();
    expect(await chat.getHistory("anna", "c1")).toHaveProperty("imageRetryLimit", 4);
    await chat.retryImage("anna", "c1", place());
    expect(placeState.mock.calls[0]![2]!.map(({ toolCallId }) => toolCallId)).toEqual(["g0", "g1"]);
  });

  it("остановленный вызов после повтора становится законченным", async () => {
    const { painter, service, answer } = await chatWith([call({ state: "output-error", output: undefined, errorText: "Выполнение прервано" })], { status: "stopped" });
    await service().retryImage("anna", "c1", place());
    painter.draws[0]!.finish(painter.ready(2));
    await settle();
    const stored = await answer();
    expect(stored.status).toBe("stopped");
    expect(stored.parts).toEqual([call({ output: { ready: [2] } })]);
  });

  it("чужой чат, нет места, ответ ещё идёт, нет права, чат закрыт, отказ приложения — без генерации", async () => {
    const { storage, painter, service } = await chatWith([call()]);
    const chat = service();
    await expect(chat.retryImage("boris", "c1", place())).rejects.toBeInstanceOf(ChatNotFoundError);
    for (const wrong of [{ messageId: "нет" }, { messageId: "u1" }, { toolCallId: "нет" }, { number: 7 }]) {
      await expect(chat.retryImage("anna", "c1", { ...place(), ...wrong })).rejects.toMatchObject({ kind: "not_found" });
    }
    await expect(service({ chatCapabilities: () => ({ retry: false }) }).retryImage("anna", "c1", place())).rejects.toBeInstanceOf(ActionForbiddenError);
    await expect(service({ beforeTurn: () => ({ code: "no_money", message: "Пополните счёт" }) }).retryImage("anna", "c1", place())).rejects.toBeInstanceOf(TurnRefusedError);
    await storage.insertMessage({ ...(await storage.getMessage("m1"))!, id: "m2", status: "streaming", createdAt: "2026-10-01T10:00:02.000Z" });
    await expect(chat.retryImage("anna", "c1", { ...place(), messageId: "m2" })).rejects.toMatchObject({ kind: "answer_busy" });
    const closing = await chatWith([call()]);
    const closed = closing.service();
    await closed.closeChat({ ownerId: "anna", chatId: "c1", code: "done", message: "Закрыто" });
    await expect(closed.retryImage("anna", "c1", place())).rejects.toBeInstanceOf(ChatClosedError);
    expect([...painter.draws, ...closing.painter.draws]).toHaveLength(0);
  });

  it("сервер упал посреди повтора — после срока место прежнее и повторяется снова", async () => {
    const { painter, service, shown } = await chatWith([call()]);
    await service().retryImage("anna", "c1", place());
    // Упавшая копия: её рисовальщик не вернётся, итог писать некому.
    const restarted = service();
    expect(await shown(restarted)).toHaveLength(1);
    vi.setSystemTime(Date.now() + 10 * 60_000);
    expect(await shown(restarted)).toBeUndefined();
    expect(await restarted.retryImage("anna", "c1", place())).toEqual({ status: "started" });
    expect(painter.draws).toHaveLength(2);
  });

  it("штатная остановка сервера и удаление чата обрывают повтор; место снова как до него", async () => {
    const { painter, service, answer, shown } = await chatWith([call()]);
    const chat = service();
    await chat.retryImage("anna", "c1", place());
    await chat.flush();
    expect(painter.draws[0]!.signal.aborted).toBe(true);
    expect((await answer()).parts).toEqual([call()]);
    expect(await shown(chat)).toBeUndefined();

    await chat.retryImage("anna", "c1", place());
    await chat.deleteChat("anna", "c1");
    expect(painter.draws[1]!.signal.aborted).toBe(true);
  });

  it("запись о повторе не уходит модели и не едет частью ответа", async () => {
    const { service, answer } = await chatWith([call(), text("Готово")]);
    const before = toAgentChatMessage(await answer()).parts;
    await service().retryImage("anna", "c1", place());
    expect(toAgentChatMessage(await answer()).parts).toEqual(before);
  });

  it("история заявляет повтор, только если он подключён; без него метод отказывает", async () => {
    const { service } = await chatWith([call()]);
    expect(await service().getHistory("anna", "c1")).toHaveProperty("imageRetry", true);
    const without = service({ imageRetry: undefined });
    expect(await without.getHistory("anna", "c1")).not.toHaveProperty("imageRetry");
    await expect(without.retryImage("anna", "c1", place())).rejects.toBeInstanceOf(ImageRetryError);
  });

  it("хранилище без условной записи частей — ошибка при создании службы", async () => {
    const { service } = await chatWith([call()], {}, ({ replaceFinishedMessageParts: _, ...rest }) => rest as ChatStorage);
    expect(() => service()).toThrow(/replaceFinishedMessageParts/);
  });
});
