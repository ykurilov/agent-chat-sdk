import { createAttachments, createMemoryAttachmentStorage } from "@ykurilov/agent-chat-attachments";
import { createInMemoryChatStorage, SpendingLimitReachedError } from "@ykurilov/agent-chat-core";
import type { ImageRetryCall, UsageRecord } from "@ykurilov/agent-chat-core";
import { describe, expect, it } from "vitest";
import { createImageGeneration } from "../src/index";
import type { CreateImageGenerationOptions } from "../src/index";
import { executeOptions, fakeRunware, hanging, json, KEY } from "./support/fake-runware";

const input = { prompt: "Маяк", count: 3, aspectRatio: "1:1" };
const busy = () => json({ errors: [{ code: "providerRateLimitExceeded", message: "Too many requests" }] }, 429);
const refusedByContent = () => json({ errors: [{ code: "invalidProviderContent", message: "Content not allowed" }] }, 400);

function setup(runware = fakeRunware(), options: Partial<CreateImageGenerationOptions> = {}) {
  const chats = createInMemoryChatStorage();
  const usage: UsageRecord[] = [];
  const storage = { ...chats, insertUsageRecord: async (record: UsageRecord) => void usage.push(record) };
  const images = createImageGeneration({
    attachments: createAttachments({ storage: createMemoryAttachmentStorage() }),
    env: { RUNWARE_API_KEY: KEY },
    fetch: runware.fetch,
    spending: { storage },
    ...options,
  });
  const order = async (fields: Record<string, unknown> = {}): Promise<ImageRetryCall> => {
    const ordered = { ...input, ...fields };
    const output = await images.tools({ ownerId: "anna", chatId: "c1" }).generate_images!.execute!(ordered as never, executeOptions());
    return { toolCallId: "g1", state: "output-available", input: ordered, output };
  };
  const draw = (call: ImageRetryCall, number: number, abortSignal = new AbortController().signal) => images.retry!.draw({ ownerId: "anna", chatId: "c1", call, number, abortSignal });
  return { runware, images, usage, order, draw };
}

describe("повтор одной картинки: генерация", () => {
  it("одна задача и одна запись расхода; картинка встаёт на своё место, соседи те же", async () => {
    const { runware, images, usage, order, draw } = setup(fakeRunware({ tasks: { 2: busy } }));
    const call = await order();
    expect(images.retry!.placeState(call, 1)).toBe("ready");
    expect(images.retry!.placeState(call, 2)).toBe("retryable");
    expect(images.retry!.placeState(call, 4)).toBe("none");
    const paid = usage.length;

    const outcome = await draw(call, 2);
    expect(runware.sent).toHaveLength(4);
    expect(runware.sent[3]!.task).toMatchObject({ positivePrompt: "Маяк" });
    expect(usage).toHaveLength(paid + 1);
    if (outcome.status !== "ready") throw new Error("ждали картинку");
    const before = call.output as { картинки: Array<{ номер: number }> };
    const after = outcome.place(call) as { картинки: Array<{ номер: number }> };
    expect(after).toEqual({ создано: 3, заказано: 3, картинки: [before.картинки[0], expect.objectContaining({ номер: 2, id: expect.any(String) }), before.картинки[1]] });
  });

  it("остановленный вызов: одна картинка готова, остальные места остаются остановленными", async () => {
    const { images, draw } = setup();
    const call: ImageRetryCall = { toolCallId: "g1", state: "output-error", input };
    expect([1, 2, 3].map((number) => images.retry!.placeState(call, number))).toEqual(["retryable", "retryable", "retryable"]);
    const outcome = await draw(call, 2);
    if (outcome.status !== "ready") throw new Error("ждали картинку");
    const output = outcome.place(call);
    expect(output).toMatchObject({ создано: 1, заказано: 3, картинки: [{ номер: 2 }], остановлено: true });
    expect(images.retry!.placeState({ ...call, state: "output-available", output }, 1)).toBe("retryable");
  });

  it("последнее остановленное место готово — пометки «остановлено» больше нет", async () => {
    const { draw } = setup();
    const call: ImageRetryCall = { toolCallId: "g1", state: "output-error", input: { ...input, count: 1 } };
    const outcome = await draw(call, 1);
    if (outcome.status !== "ready") throw new Error("ждали картинку");
    expect(outcome.place(call)).not.toHaveProperty("остановлено");
  });

  it("отказ всего вызова: после повтора одной остальные — с той же причиной", async () => {
    const { draw } = setup();
    const call: ImageRetryCall = { toolCallId: "g1", state: "output-available", input, output: { отказ: "лимит расходов исчерпан" } };
    const outcome = await draw(call, 1);
    if (outcome.status !== "ready") throw new Error("ждали картинку");
    expect(outcome.place(call)).toMatchObject({ создано: 1, заказано: 3, картинки: [{ номер: 1 }], ошибки: [{ номер: 2, причина: "лимит расходов исчерпан" }, { номер: 3, причина: "лимит расходов исчерпан" }] });
  });

  it("лимит расходов исчерпан — провайдеру ничего не ушло, повторить можно позже", async () => {
    const { runware, draw } = setup(fakeRunware(), {
      spending: {
        storage: createInMemoryChatStorage(),
        limits: { assertWithinLimit: async () => { throw new SpendingLimitReachedError({ scope: "user", period: "day", resetsAt: null }); } },
      },
    });
    expect(await draw({ toolCallId: "g1", state: "output-error", input }, 1)).toEqual({ status: "failed", reason: "лимит расходов исчерпан", retryable: true });
    expect(runware.sent).toHaveLength(0);
  });

  it("отказ по содержанию: место помечено в итоге вызова, повтор не предлагается", async () => {
    const { images, order, draw } = setup(fakeRunware({ tasks: { 1: refusedByContent, 3: busy, 4: refusedByContent } }));
    const call = await order();
    expect(call.output).toMatchObject({ ошибки: [{ номер: 1, повтор: false }, { номер: 3 }] });
    expect(images.retry!.placeState(call, 1)).toBe("final");
    expect(images.retry!.placeState(call, 3)).toBe("retryable");
    expect(await draw(call, 3)).toMatchObject({ status: "failed", retryable: false });
  });

  it("старая запись без пометки: отказ по содержанию узнаётся по причине", () => {
    const { images } = setup();
    const call: ImageRetryCall = { toolCallId: "g1", state: "output-available", input, output: { создано: 0, заказано: 1, картинки: [], ошибки: [{ номер: 1, причина: "Your request was rejected by the safety system" }] } };
    expect(images.retry!.placeState(call, 1)).toBe("final");
  });

  it("сверх предела за ход и недописанный вход — повтора нет", async () => {
    const { images, order } = setup(fakeRunware(), { maxImagesPerTurn: 2 });
    expect(images.retry!.placeState(await order(), 3)).toBe("final");
    expect(images.retry!.placeState({ toolCallId: "g1", state: "input-streaming", input: { prompt: "Ма" } }, 1)).toBe("none");
    expect(images.retry!.placeState({ toolCallId: "g1", state: "output-error", input: { count: 1 } }, 1)).toBe("final");
  });

  const states = (images: ReturnType<typeof setup>["images"], call: ImageRetryCall, calls?: ImageRetryCall[]) =>
    Array.from({ length: (call.input as { count: number }).count }, (_, index) => images.retry!.placeState(call, index + 1, calls));
  const eight = { ...input, count: 8 };
  const fourOfEight = [...Array(4).fill("retryable"), ...Array(4).fill("final")];

  it("предел 4, заказано 8: после «Стопа», общего отказа и в старой записи повторяемы только четыре места", () => {
    const { images } = setup(fakeRunware(), { maxImagesPerTurn: 4 });
    expect(images.retry!.maxImagesPerAnswer).toBe(4);
    expect(states(images, { toolCallId: "g1", state: "output-error", input: eight })).toEqual(fourOfEight);
    expect(states(images, { toolCallId: "g1", state: "output-available", input: eight, output: { создано: 0, заказано: 8, картинки: [], остановлено: true } })).toEqual(fourOfEight);
    expect(states(images, { toolCallId: "g1", state: "output-available", input: eight, output: { отказ: "лимит расходов исчерпан" } })).toEqual(fourOfEight);
    const old = Array.from({ length: 8 }, (_, index) => ({ номер: index + 1, причина: index < 4 ? "сбой" : "не больше 4 картинок за ход" }));
    expect(states(images, { toolCallId: "g1", state: "output-available", input: eight, output: { создано: 0, заказано: 8, картинки: [], ошибки: old } })).toEqual(fourOfEight);
  });

  it("предел общий на вызовы ответа, а повтор ответ сверх предела не доводит", async () => {
    const { images, draw } = setup(fakeRunware(), { maxImagesPerTurn: 4 });
    const first: ImageRetryCall = { toolCallId: "g0", state: "output-available", input, output: { создано: 3, заказано: 3, картинки: [1, 2, 3].map((n) => ({ номер: n, id: `i${n}`, ширина: 1, высота: 1 })) } };
    const second: ImageRetryCall = { toolCallId: "g1", state: "output-error", input };
    expect(states(images, second, [first, second])).toEqual(["retryable", "final", "final"]);

    const stopped: ImageRetryCall = { toolCallId: "g1", state: "output-error", input: eight };
    const outcome = await draw(stopped, 4);
    if (outcome.status !== "ready") throw new Error("ждали картинку");
    expect(states(images, { ...stopped, state: "output-available", output: outcome.place(stopped) })).toEqual(["retryable", "retryable", "retryable", "ready", "final", "final", "final", "final"]);
  });

  it("остановка сервера обрывает повтор", async () => {
    const { draw } = setup(fakeRunware({ tasks: { 1: hanging } }));
    const stop = new AbortController();
    const drawing = draw({ toolCallId: "g1", state: "output-error", input }, 1, stop.signal);
    setTimeout(() => stop.abort(), 5);
    await expect(drawing).rejects.toBeDefined();
  });

  it("фоновый режим и свой приёмник повтора не дают: у них свой путь", () => {
    expect(setup(fakeRunware(), { mode: "background" }).images.retry).toBeUndefined();
    expect(setup(fakeRunware(), { deliver: () => ({}) }).images.retry).toBeUndefined();
  });
});
