import type { LanguageModelV4StreamPart } from "@ai-sdk/provider";
import { tool } from "ai";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { createChatService, declareResultAfterStop } from "../../src/index";
import type { ChatService, StoredMessage } from "../../src/index";
import { createResultsAfterStop, MAX_RESULT_AFTER_STOP_MS } from "../../src/agent-run/result-after-stop";
import { createInMemoryChatStorage } from "../../src/storage/in-memory-storage";
import { HANGING_TOOL_CALL_REASON } from "../../src/tool-approval/approval-parts";
import { finishPart, mockCatalog, mockEnv, mockModel, mockModelId, readAll, streamOf, streamStart, textParts } from "./support/mock-model";

/*
 * Инструмент с меткой `declareResultAfterStop` после «Стопа» сам быстро отдаёт итог: сделанное (и оплаченное) остаётся
 * в ответе. Инструменты без метки закрываются как раньше.
 */

const userMessage = (id: string, text: string) => ({ id, role: "user" as const, parts: [{ type: "text" as const, text }] });
const partial = { создано: 3, заказано: 8, остановлено: true };

const callOf = (toolCallId: string, toolName: string): LanguageModelV4StreamPart => ({ type: "tool-call", toolCallId, toolName, input: "{}" });

/** Инструмент: `started` — запущен; после отмены делает `afterStop`. */
function stoppable(afterStop: () => Promise<unknown>) {
  let markStarted = () => {};
  const started = new Promise<void>((resolve) => (markStarted = resolve));
  const build = () =>
    tool({
      description: "Рисует.",
      inputSchema: z.object({}),
      execute: async (_input, { abortSignal }) => {
        markStarted();
        await new Promise<void>((resolve) => abortSignal!.addEventListener("abort", () => resolve(), { once: true }));
        return afterStop();
      },
    });
  return { build, started };
}

function setup(tools: Record<string, ReturnType<ReturnType<typeof stoppable>["build"]>>, calls: LanguageModelV4StreamPart[]) {
  let step = 0;
  const model = mockModel(() => streamOf(step++ === 0 ? [streamStart, ...calls, finishPart("tool-calls")] : [streamStart, ...textParts(["Готово"]), finishPart()]));
  const service = createChatService({
    storage: createInMemoryChatStorage(),
    catalog: mockCatalog({ mock: model }),
    defaultChoice: { modelId: mockModelId, providerId: "mock" },
    agent: { instructions: "Ты помощник.", tools },
    env: mockEnv,
  });
  return { service, model };
}

async function lastAnswer(service: ChatService, chatId: string) {
  const { messages } = await service.getHistory("anna", chatId);
  return messages.filter((message) => message.role === "assistant").at(-1)!;
}

type Part = StoredMessage["parts"][number];
const callIn = (parts: readonly Part[], toolCallId: string) => parts.find((part) => (part as { toolCallId?: string }).toolCallId === toolCallId);

/** Вопрос, запуск инструментов, «Стоп», конец хода: куски потока и чат. */
async function stopped(service: ChatService, started: Promise<unknown>) {
  const chat = await service.createChat("anna");
  const reading = readAll(await service.sendMessage("anna", chat.id, userMessage("u1", "Нарисуй")));
  await started;
  await service.stop("anna", chat.id);
  return { chatId: chat.id, chunks: await reading };
}

describe("итог инструмента после «Стопа» (declareResultAfterStop)", () => {
  it("помеченный инструмент: итог записан и ушёл клиенту; соседний без метки закрыт ошибкой, как раньше", async () => {
    const draw = stoppable(async () => partial);
    const other = stoppable(async () => "поздно");
    const { service } = setup({ draw: declareResultAfterStop(draw.build(), 1000), other: other.build() }, [callOf("c1", "draw"), callOf("c2", "other")]);
    const { chatId, chunks } = await stopped(service, Promise.all([draw.started, other.started]));

    const answer = await lastAnswer(service, chatId);
    expect(answer.metadata?.status).toBe("stopped");
    expect(callIn(answer.parts, "c1")).toMatchObject({ state: "output-available", output: partial });
    expect(callIn(answer.parts, "c2")).toMatchObject({ state: "output-error", errorText: HANGING_TOOL_CALL_REASON });
    expect(chunks).toContainEqual(expect.objectContaining({ type: "tool-output-available", toolCallId: "c1", output: partial }));
  });

  it("вызов, который человек сначала разрешил: итог после «Стопа» тоже остаётся", async () => {
    const draw = stoppable(async () => partial);
    const { service } = setup({ draw: declareResultAfterStop({ ...draw.build(), needsApproval: true }, 1000) }, [callOf("c1", "draw")]);
    const chat = await service.createChat("anna");
    await readAll(await service.sendMessage("anna", chat.id, userMessage("u1", "Нарисуй")));
    const { approval } = callIn((await lastAnswer(service, chat.id)).parts, "c1") as { approval: { id: string } };
    await service.answerApproval("anna", chat.id, approval.id, "allow");
    await draw.started;
    await service.stop("anna", chat.id);
    await vi.waitFor(async () => expect((await lastAnswer(service, chat.id)).metadata?.status).toBe("stopped"));
    expect(callIn((await lastAnswer(service, chat.id)).parts, "c1")).toMatchObject({ state: "output-available", output: partial });
  });

  it("не успел за свой срок или упал — вызов закрыт ошибкой, как раньше", async () => {
    const slow = stoppable(() => new Promise(() => {}));
    const broken = stoppable(async () => {
      throw new Error("сбой");
    });
    const { service } = setup(
      { slow: declareResultAfterStop(slow.build(), 30), broken: declareResultAfterStop(broken.build(), 1000) },
      [callOf("c1", "slow"), callOf("c2", "broken")],
    );
    const { chatId } = await stopped(service, Promise.all([slow.started, broken.started]));
    const { parts, metadata } = await lastAnswer(service, chatId);
    expect(metadata?.status).toBe("stopped");
    for (const id of ["c1", "c2"]) expect(callIn(parts, id)).toMatchObject({ state: "output-error", errorText: HANGING_TOOL_CALL_REASON });
  });

  it("модель на следующих ходах видит итог вызова, и он не меняется от хода к ходу (кэш модели)", async () => {
    const draw = stoppable(async () => partial);
    const { service, model } = setup({ draw: declareResultAfterStop(draw.build(), 1000) }, [callOf("c1", "draw")]);
    const { chatId } = await stopped(service, draw.started);
    for (const id of ["u2", "u3"]) await readAll(await service.sendMessage("anna", chatId, userMessage(id, "Что вышло?")));

    const [second, third] = [1, 2].map((call) => model.doStreamCalls[call]!.prompt);
    expect(JSON.stringify(second!.find(({ role }) => role === "tool"))).toContain('"остановлено":true');
    expect(third!.slice(0, second!.length)).toEqual(second);
  });

  it("сообщение, отправленное, пока инструмент доделывает итог, ждёт его, а не получает «занято»", async () => {
    let release = () => {};
    const finishing = vi.fn(() => new Promise<unknown>((resolve) => (release = () => resolve(partial))));
    const draw = stoppable(finishing);
    const { service } = setup({ draw: declareResultAfterStop(draw.build(), 5000) }, [callOf("c1", "draw")]);
    const chat = await service.createChat("anna");
    const reading = readAll(await service.sendMessage("anna", chat.id, userMessage("u1", "Нарисуй")));
    await draw.started;
    await service.stop("anna", chat.id);
    await vi.waitFor(() => expect(finishing).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 20));
    const next = service.sendMessage("anna", chat.id, userMessage("u2", "А теперь?"));
    next.catch(() => {});
    await new Promise((resolve) => setTimeout(resolve, 20));
    release();
    await readAll(await next);
    await reading;
    const { messages } = await service.getHistory("anna", chat.id);
    expect(messages.map(({ role }) => role)).toEqual(["user", "assistant", "user", "assistant"]);
    expect(callIn(messages[1]!.parts, "c1")).toMatchObject({ state: "output-available", output: partial });
  });

  /** Ход остановлен, а инструмент доделывает итог, пока тест не скажет `release`. */
  async function finishingAfterStop() {
    let release = () => {};
    const draw = stoppable(() => new Promise<unknown>((resolve) => (release = () => resolve(partial))));
    const { service, model } = setup({ draw: declareResultAfterStop(draw.build(), 5000) }, [callOf("c1", "draw")]);
    const chat = await service.createChat("anna");
    const reading = readAll(await service.sendMessage("anna", chat.id, userMessage("u1", "Нарисуй")));
    await draw.started;
    await service.stop("anna", chat.id);
    return { service, model, chatId: chat.id, reading, release: () => release() };
  }

  it("сообщение в тот же миг, что и «Стоп», тоже ждёт, а не получает «занято»", async () => {
    const { service, chatId, reading, release } = await finishingAfterStop();
    const next = service.sendMessage("anna", chatId, userMessage("u2", "А теперь?"));
    next.catch(() => {});
    await new Promise((resolve) => setTimeout(resolve, 20));
    release();
    await readAll(await next);
    await reading;
    expect((await lastAnswer(service, chatId)).metadata?.status).toBe("complete");
  });

  it("второй «Стоп» без id хода, пока новое сообщение ждёт, останавливает новый ход", async () => {
    const { service, chatId, reading, release } = await finishingAfterStop();
    const next = service.sendMessage("anna", chatId, userMessage("u2", "А теперь?"));
    next.catch(() => {});
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(await service.stop("anna", chatId)).toBe(true);
    release();
    await readAll(await next);
    await reading;
    const { messages } = await service.getHistory("anna", chatId);
    expect(messages.at(-1)).toMatchObject({ role: "assistant", metadata: { status: "stopped" } });
    expect(messages).toHaveLength(4);
  });

  it("история называет ответ, который ещё закрывается после «Стопа»; закрылся — поля нет", async () => {
    const { service, chatId, reading, release } = await finishingAfterStop();
    expect(await service.getHistory("anna", chatId)).toMatchObject({ running: true, stoppingAnswerId: expect.any(String) });
    release();
    await reading;
    await vi.waitFor(async () => expect((await service.getHistory("anna", chatId)).running).toBe(false));
    expect(await service.getHistory("anna", chatId)).not.toHaveProperty("stoppingAnswerId");
  });

  it("срок ожидания ограничен сверху, какой бы ни объявил инструмент", async () => {
    vi.useFakeTimers();
    try {
      const results = createResultsAfterStop();
      const never = declareResultAfterStop({ ...stoppable(async () => partial).build(), execute: () => new Promise(() => {}) }, 600_000);
      void results.watch({ never })!.never!.execute!({}, { toolCallId: "c1", messages: [], context: undefined } as never);
      const collected = vi.fn();
      void results.collect(["c1"]).then(collected);
      await vi.advanceTimersByTimeAsync(MAX_RESULT_AFTER_STOP_MS);
      expect(collected).toHaveBeenCalledWith([]);
    } finally {
      vi.useRealTimers();
    }
  });
});
