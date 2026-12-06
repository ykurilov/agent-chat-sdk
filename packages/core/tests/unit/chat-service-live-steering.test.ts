import type { LanguageModelV4StreamPart } from "@ai-sdk/provider";
import type { ModelMessage } from "ai";
import { describe, expect, it, vi } from "vitest";
import { createChatService } from "../../src/chat-service";
import type { ChatService, LiveCorrection } from "../../src/chat-service";
import { createInMemoryChatStorage } from "../../src/storage/in-memory-storage";
import { DELIVERED_CORRECTION_PART_TYPE, STEER_PART_TYPE } from "../../src/steering/turn-steering";
import { finishPart, mockCatalog, mockEnv, mockModel, mockModelId, readAll, streamOf, streamStart, textParts } from "./support/mock-model";

/*
 * Поправка во внешний многошаговый ход (`deliverCorrection`): приложение передаёт её прямо в идущий ход внешнего агента.
 * Доставлена — сообщение человека в ветке, в ответе отметка места, нового хода нет. Не доставлена — прежняя очередь.
 */

const userMessage = (id: string, text: string) => ({ id, role: "user" as const, parts: [{ type: "text" as const, text }] });
const saying = (text: string): LanguageModelV4StreamPart[] => [streamStart, ...textParts([text]), finishPart()];

/** Долгий внешний ход: первый кусок текста, потом ждёт `release`, потом второй кусок. */
function longTurn(first: string, second: string) {
  let release!: () => void;
  let markStreaming!: () => void;
  const released = new Promise<void>((resolve) => (release = resolve));
  const streaming = new Promise<void>((resolve) => (markStreaming = resolve));
  const stream = (abortSignal?: AbortSignal) =>
    new ReadableStream<LanguageModelV4StreamPart>({
      async start(controller) {
        controller.enqueue(streamStart);
        controller.enqueue({ type: "text-start", id: "t1" });
        controller.enqueue({ type: "text-delta", id: "t1", delta: first });
        controller.enqueue({ type: "text-end", id: "t1" });
        markStreaming();
        await Promise.race([released, new Promise((resolve) => abortSignal?.addEventListener("abort", resolve))]);
        if (abortSignal?.aborted) {
          controller.error(abortSignal.reason);
          return;
        }
        controller.enqueue({ type: "text-start", id: "t2" });
        controller.enqueue({ type: "text-delta", id: "t2", delta: second });
        controller.enqueue({ type: "text-end", id: "t2" });
        controller.enqueue(finishPart());
        controller.close();
      },
    });
  return { stream, release, streaming };
}

function setup(deliverCorrection: ((correction: LiveCorrection) => boolean | Promise<boolean>) | undefined, turns: Array<(abortSignal?: AbortSignal) => ReadableStream<LanguageModelV4StreamPart>>) {
  let next = 0;
  const model = mockModel(({ abortSignal }) => (turns[next++] ?? (() => streamOf(saying("Учёл"))))(abortSignal));
  const logError = vi.fn();
  const service = createChatService({
    storage: createInMemoryChatStorage(),
    catalog: mockCatalog({ mock: model }),
    defaultChoice: { modelId: mockModelId, providerId: "mock" },
    agent: { instructions: "Ты помощник.", maxSteps: 1 },
    ...(deliverCorrection && { deliverCorrection }),
    env: mockEnv,
    logError,
  });
  return { model, service, logError };
}

/** Читает поток хода целиком; `shown` — первый кусок текста дошёл до экрана. */
function reading<T extends { type: string }>(stream: ReadableStream<T>) {
  let markShown!: () => void;
  const shown = new Promise<void>((resolve) => (markShown = resolve));
  const all = (async () => {
    const items: T[] = [];
    for await (const item of stream) {
      items.push(item);
      if (item.type === "text-delta") markShown();
    }
    return items;
  })();
  return { all, shown };
}

async function nextTurn(service: ChatService, chatId: string) {
  const stream = await service.subscribe("anna", chatId);
  expect(stream).not.toBeNull();
  return readAll(stream!);
}

/** Роли и тексты запроса к модели без системной инструкции и хвоста с датой. */
const dialogue = (prompt: readonly ModelMessage[]) =>
  prompt
    .filter((message) => message.role === "user" || message.role === "assistant")
    .map((message) => {
      const content = typeof message.content === "string" ? [{ type: "text", text: message.content }] : (message.content as Array<{ type: string; text?: string }>);
      const text = content
        .filter((part) => part.type === "text")
        .map((part) => part.text!)
        .filter((part) => !part.startsWith("\n\nСегодня") && !part.startsWith("Сегодня"))
        .join("");
      return `${message.role}:${text.trim()}`;
    });

describe("поправка во внешний ход (deliverCorrection)", () => {
  it("доставлена: сообщение человека в ветке, в ответе отметка места, второго хода нет, история модели по порядку", async () => {
    const turn = longTurn("Начал.", "Учёл синий, готово.");
    const delivered: LiveCorrection[] = [];
    const { service, model } = setup((correction) => {
      delivered.push(correction);
      return true;
    }, [turn.stream]);
    const chat = await service.createChat("anna");
    const answering = reading(await service.sendMessage("anna", chat.id, userMessage("u1", "сделай сайт")));
    const first = answering.all;
    await answering.shown;

    expect(await service.steer("anna", chat.id, userMessage("p1", "сделай синим"))).toEqual({ status: "delivered", messageId: "p1" });
    expect(delivered).toHaveLength(1);
    expect(delivered[0]).toMatchObject({ chatId: chat.id, ownerId: "anna", userId: "anna", messageId: "p1", text: "сделай синим" });
    expect(delivered[0]!.content).toEqual([{ type: "text", text: "сделай синим" }]);
    expect(delivered[0]!.abortSignal).toBeInstanceOf(AbortSignal);

    turn.release();
    const chunks = await first;
    expect(chunks.some((chunk) => chunk.type === DELIVERED_CORRECTION_PART_TYPE)).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(model.doStreamCalls).toHaveLength(1);

    const { messages, running } = await service.getHistory("anna", chat.id);
    expect(running).toBe(false);
    expect(messages.map((message) => message.id)).toEqual(["u1", delivered[0]!.answerId, "p1"]);
    const answer = messages[1]!;
    const types = answer.parts.map((part) => part.type);
    const marker = types.indexOf(DELIVERED_CORRECTION_PART_TYPE);
    expect(marker).toBeGreaterThan(types.indexOf("text"));
    expect(marker).toBeLessThan(types.lastIndexOf("text"));
    expect((answer.parts[marker] as { data: { messageId: string } }).data.messageId).toBe("p1");
    expect(messages[2]!.parts.some((part) => part.type === STEER_PART_TYPE)).toBe(true);

    // Следующий вопрос: поправка в истории модели между частями ответа и не идёт второй раз после него.
    await readAll(await service.sendMessage("anna", chat.id, userMessage("u2", "а теперь шрифт")));
    expect(dialogue(model.doStreamCalls[1]!.prompt)).toEqual([
      "user:сделай сайт",
      "assistant:Начал.",
      "user:сделай синим",
      "assistant:Учёл синий, готово.",
      "user:а теперь шрифт",
    ]);
  });

  it("две поправки за ход: каждая сразу и по порядку, без хода в конце", async () => {
    const turn = longTurn("Начал.", "Готово.");
    const seen: string[] = [];
    const { service, model } = setup((correction) => {
      seen.push(correction.messageId);
      return true;
    }, [turn.stream]);
    const chat = await service.createChat("anna");
    const answering = reading(await service.sendMessage("anna", chat.id, userMessage("u1", "сделай сайт")));
    const first = answering.all;
    await answering.shown;
    const [a, b] = await Promise.all([service.steer("anna", chat.id, userMessage("p1", "синим")), service.steer("anna", chat.id, userMessage("p2", "и крупнее"))]);
    expect([a.status, b.status]).toEqual(["delivered", "delivered"]);
    expect(seen).toEqual(["p1", "p2"]);
    turn.release();
    await first;
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(model.doStreamCalls).toHaveLength(1);
    const { messages } = await service.getHistory("anna", chat.id);
    expect(messages.map((message) => message.id).slice(-2)).toEqual(["p1", "p2"]);
    const markers = messages[1]!.parts.filter((part) => part.type === DELIVERED_CORRECTION_PART_TYPE).map((part) => (part as { data: { messageId: string } }).data.messageId);
    expect(markers).toEqual(["p1", "p2"]);
  });

  it("не доставлена: прежняя очередь и новый ход; следующая поправка того же хода тоже ждёт, чтобы не обогнать", async () => {
    const turn = longTurn("Начал.", "Готово.");
    const deliver = vi.fn(() => false);
    const { service, model } = setup(deliver, [turn.stream]);
    const chat = await service.createChat("anna");
    const answering = reading(await service.sendMessage("anna", chat.id, userMessage("u1", "сделай сайт")));
    const first = answering.all;
    await answering.shown;
    expect(await service.steer("anna", chat.id, userMessage("p1", "синим"))).toEqual({ status: "queued", messageId: "p1" });
    expect(await service.steer("anna", chat.id, userMessage("p2", "крупнее"))).toEqual({ status: "queued", messageId: "p2" });
    expect(deliver).toHaveBeenCalledTimes(1);
    turn.release();
    await first;
    await nextTurn(service, chat.id);
    expect(model.doStreamCalls).toHaveLength(2);
    expect(dialogue(model.doStreamCalls[1]!.prompt).at(-1)).toBe("user:синим\n\nкрупнее");
  });

  it("функция упала: поправка ждёт и уходит новым ходом, ошибка в журнале", async () => {
    const turn = longTurn("Начал.", "Готово.");
    const { service, model, logError } = setup(() => {
      throw new Error("сокет закрыт");
    }, [turn.stream]);
    const chat = await service.createChat("anna");
    const answering = reading(await service.sendMessage("anna", chat.id, userMessage("u1", "сделай сайт")));
    const first = answering.all;
    await answering.shown;
    expect(await service.steer("anna", chat.id, userMessage("p1", "синим"))).toEqual({ status: "queued", messageId: "p1" });
    expect(logError.mock.calls.some(([message]) => String(message).includes("сокет закрыт"))).toBe(true);
    turn.release();
    await first;
    await nextTurn(service, chat.id);
    expect(model.doStreamCalls).toHaveLength(2);
  });

  it("ответ модели кончился, пока шла доставка: ход ждёт её итога, отметка — в конце ответа, второго хода нет", async () => {
    const turn = longTurn("Начал.", "Готово.");
    let answer!: (delivered: boolean) => void;
    let asked!: () => void;
    const askedPromise = new Promise<void>((resolve) => (asked = resolve));
    const { service, model } = setup(() => {
      asked();
      return new Promise<boolean>((resolve) => (answer = resolve));
    }, [turn.stream]);
    const chat = await service.createChat("anna");
    const answering = reading(await service.sendMessage("anna", chat.id, userMessage("u1", "сделай сайт")));
    const first = answering.all;
    await answering.shown;
    const steered = service.steer("anna", chat.id, userMessage("p1", "синим"));
    await askedPromise;
    turn.release();
    await new Promise((resolve) => setTimeout(resolve, 20));
    answer(true);
    expect(await steered).toEqual({ status: "delivered", messageId: "p1" });
    await first;
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(model.doStreamCalls).toHaveLength(1);
    const { messages } = await service.getHistory("anna", chat.id);
    expect(messages.map((message) => message.id).at(-1)).toBe("p1");
    expect(messages[1]!.parts.at(-1)?.type === DELIVERED_CORRECTION_PART_TYPE || messages[1]!.parts.some((part) => part.type === DELIVERED_CORRECTION_PART_TYPE)).toBe(true);
  });

  it("«Стоп» после доставки: доставленная остаётся в ветке и в ответе, нового хода нет", async () => {
    const turn = longTurn("Начал.", "Готово.");
    const { service, model } = setup(() => true, [turn.stream]);
    const chat = await service.createChat("anna");
    const answering = reading(await service.sendMessage("anna", chat.id, userMessage("u1", "сделай сайт")));
    const first = answering.all;
    await answering.shown;
    expect((await service.steer("anna", chat.id, userMessage("p1", "синим"))).status).toBe("delivered");
    expect(await service.stop("anna", chat.id)).toBe(true);
    await first;
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(model.doStreamCalls).toHaveLength(1);
    const { messages } = await service.getHistory("anna", chat.id);
    expect(messages.map((message) => message.id).at(-1)).toBe("p1");
    expect(messages[1]!.metadata?.status).toBe("stopped");
    expect(messages[1]!.parts.some((part) => part.type === DELIVERED_CORRECTION_PART_TYPE)).toBe(true);
  });

  it("«Стоп», пока приложение доставляет, и оно всё же доставило: поправка доставлена, отметка в остановленном ответе, второго хода нет", async () => {
    const turn = longTurn("Начал.", "Готово.");
    let asked!: () => void;
    const askedPromise = new Promise<void>((resolve) => (asked = resolve));
    // Приложение не слушает отмену: «да» приходит уже после «Стопа».
    const { service, model } = setup(() => {
      asked();
      return new Promise<boolean>((resolve) => setTimeout(() => resolve(true), 50));
    }, [turn.stream]);
    const chat = await service.createChat("anna");
    const answering = reading(await service.sendMessage("anna", chat.id, userMessage("u1", "сделай сайт")));
    const first = answering.all;
    await answering.shown;
    const steered = service.steer("anna", chat.id, userMessage("p1", "синим"));
    await askedPromise;
    expect(await service.stop("anna", chat.id)).toBe(true);
    expect(await steered).toEqual({ status: "delivered", messageId: "p1" });
    await first;
    await vi.waitFor(async () => {
      const { messages } = await service.getHistory("anna", chat.id);
      expect(messages[1]!.parts.some((part) => part.type === DELIVERED_CORRECTION_PART_TYPE)).toBe(true);
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(model.doStreamCalls).toHaveLength(1);
    const { messages } = await service.getHistory("anna", chat.id);
    expect(messages.map((message) => message.id)).toEqual(["u1", messages[1]!.id, "p1"]);
    expect(messages[1]!.metadata?.status).toBe("stopped");
  });

  it("повтор того же запроса поправки отвечает тем же итогом и не доставляет второй раз", async () => {
    const turn = longTurn("Начал.", "Готово.");
    const deliver = vi.fn(() => true);
    const { service } = setup(deliver, [turn.stream]);
    const chat = await service.createChat("anna");
    const answering = reading(await service.sendMessage("anna", chat.id, userMessage("u1", "сделай сайт")));
    const first = answering.all;
    await answering.shown;
    expect((await service.steer("anna", chat.id, userMessage("p1", "синим"))).status).toBe("delivered");
    expect(await service.steer("anna", chat.id, userMessage("p1", "синим"))).toEqual({ status: "delivered", messageId: "p1" });
    expect(deliver).toHaveBeenCalledTimes(1);
    turn.release();
    await first;
  });
});
