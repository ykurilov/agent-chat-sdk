import type { LanguageModelV4StreamPart } from "@ai-sdk/provider";
import { describe, expect, it, vi } from "vitest";
import { newStoredMessage } from "../../src/conversation/types";
import type { StoredMessage } from "../../src/conversation/types";
import { DENIED_BY_USER_REASON, RESULT_UNKNOWN_REASON } from "../../src/tool-approval/approval-parts";
import type { PrepareTurnContext } from "../../src/turn-hooks/prepare-turn";
import { finishPart, mockModelId, readAll, streamStart, textParts } from "./support/mock-model";
import { CHOICE_INPUT, answerAndFinish, ask, lastAnswer, promptText, removeTool, step, toolPart, userMessage, widgetCall, widgetChat } from "./support/widget-chat";

const say = (text: string) => [streamStart, ...textParts([text]), finishPart()];

describe("«Переделать» не теряет ответы человека на виджеты", () => {
  it("новая версия начинается с вопросов и ответов прежней; модель видит их и сейчас, и в следующем ходе", async () => {
    const { service, model } = widgetChat([step(widgetCall("w1", "ask_choice", CHOICE_INPUT)), say("Строю на тарифе Про"), say("Другой вариант")]);
    const { chat } = await ask(service);
    const first = await lastAnswer(service, chat.id);
    await answerAndFinish(service, chat.id, "w1", { выбрано: "Про" });

    const chunks = await readAll(await service.regenerate("anna", chat.id, first.id));
    const second = await lastAnswer(service, chat.id);
    expect(second.id).not.toBe(first.id);
    // Человек видит в новой версии свой ответ: он приходит и потоком, и из истории.
    expect(JSON.stringify(chunks)).toContain("Про");
    expect(toolPart(second, "w1")).toMatchObject({ state: "output-available", output: { выбрано: "Про" } });
    expect(JSON.stringify(second.parts)).toContain("Другой вариант");
    expect(JSON.stringify(second.parts)).not.toContain("Строю на тарифе Про");
    // Переделка видит ответ человека: запрос тот же, что был после ответа на виджет (префикс для кэша не меняется).
    expect(promptText(model, 2)).toContain("Про");
    expect(model.doStreamCalls[2]!.prompt).toEqual(model.doStreamCalls[1]!.prompt);

    await readAll(await service.sendMessage("anna", chat.id, userMessage("u2", "дальше")));
    expect(promptText(model, 3)).toContain("Какой тариф?");
    expect(promptText(model, 3)).toContain("Про");
  });

  it("пока новая версия пишется, чтение-история показывает перенесённые ответы, как экран; браузерной они придут потоком", async () => {
    let controller!: ReadableStreamDefaultController<LanguageModelV4StreamPart>;
    const held = new ReadableStream<LanguageModelV4StreamPart>({ start: (opened) => void (controller = opened) });
    const { service, model } = widgetChat([step(widgetCall("w1", "ask_choice", CHOICE_INPUT)), say("Строю"), held]);
    const { chat } = await ask(service);
    const first = await lastAnswer(service, chat.id);
    await answerAndFinish(service, chat.id, "w1", { выбрано: "Про" });

    const reading = readAll(await service.regenerate("anna", chat.id, first.id));
    await vi.waitFor(() => expect(model.doStreamCalls).toHaveLength(3));
    const peeked = (await service.peekHistory("anna", chat.id)).messages.at(-1)!;
    expect(peeked.role).toBe("assistant");
    expect(peeked.id).not.toBe(first.id);
    expect(toolPart(peeked, "w1")).toMatchObject({ state: "output-available", output: { выбрано: "Про" } });
    // Браузер получает перенесённое потоком (и при переподключении): в его истории основы нет, иначе задвоилось бы.
    expect((await service.getHistory("anna", chat.id)).messages.at(-1)!.role).toBe("user");

    controller.enqueue(streamStart);
    for (const part of textParts(["Другой вариант"])) controller.enqueue(part);
    controller.enqueue(finishPart());
    controller.close();
    await reading;
    const done = (await service.peekHistory("anna", chat.id)).messages.at(-1)!;
    expect(done.id).toBe(peeked.id);
    expect(JSON.stringify(done.parts)).toContain("Другой вариант");
  });

  /** Ответ модели, который пишется, пока тест его не закончит. */
  function heldAnswer() {
    let controller!: ReadableStreamDefaultController<LanguageModelV4StreamPart>;
    const stream = new ReadableStream<LanguageModelV4StreamPart>({ start: (opened) => void (controller = opened) });
    return {
      stream,
      finish(text: string) {
        controller.enqueue(streamStart);
        for (const part of textParts([text])) controller.enqueue(part);
        controller.enqueue(finishPart());
        controller.close();
      },
      fail: () => controller.error(new Error("модель упала")),
    };
  }

  /** Чтение-история и браузерная после хода сходятся: последний — записанный ответ, без следа основы. */
  async function settledHistories(service: Awaited<ReturnType<typeof widgetChat>>["service"], chatId: string) {
    const peeked = (await service.peekHistory("anna", chatId)).messages.at(-1)!;
    const browser = (await service.getHistory("anna", chatId)).messages.at(-1)!;
    expect(peeked).toEqual(browser);
    return peeked;
  }

  it("«Стоп» во время новой версии: после остановки чтение-история — записанный ответ, как у браузера", async () => {
    const held = heldAnswer();
    const { service, model } = widgetChat([step(widgetCall("w1", "ask_choice", CHOICE_INPUT)), say("Строю"), held.stream]);
    const { chat } = await ask(service);
    const first = await lastAnswer(service, chat.id);
    await answerAndFinish(service, chat.id, "w1", { выбрано: "Про" });

    const reading = readAll(await service.regenerate("anna", chat.id, first.id));
    await vi.waitFor(() => expect(model.doStreamCalls).toHaveLength(3));
    const running = (await service.peekHistory("anna", chat.id)).messages.at(-1)!;
    expect(toolPart(running, "w1")).toMatchObject({ output: { выбрано: "Про" } });
    await service.stop("anna", chat.id);
    await reading;
    const stopped = await settledHistories(service, chat.id);
    expect(stopped.id).toBe(running.id);
    expect(toolPart(stopped, "w1")).toMatchObject({ output: { выбрано: "Про" } });
  });

  it("модель упала во время новой версии, потом «Повторить»: чтение-история показывает перенесённое и в повторе", async () => {
    const failing = heldAnswer();
    const retried = heldAnswer();
    const { service, model } = widgetChat([step(widgetCall("w1", "ask_choice", CHOICE_INPUT)), say("Строю"), failing.stream, retried.stream]);
    const { chat } = await ask(service);
    const first = await lastAnswer(service, chat.id);
    await answerAndFinish(service, chat.id, "w1", { выбрано: "Про" });

    const reading = readAll(await service.regenerate("anna", chat.id, first.id));
    await vi.waitFor(() => expect(model.doStreamCalls).toHaveLength(3));
    failing.fail();
    await reading.catch(() => undefined);
    const failed = await settledHistories(service, chat.id);
    expect(failed.role).toBe("assistant");
    expect(toolPart(failed, "w1")).toMatchObject({ output: { выбрано: "Про" } });

    const again = readAll(await service.retry("anna", chat.id));
    await vi.waitFor(() => expect(model.doStreamCalls).toHaveLength(4));
    const running = (await service.peekHistory("anna", chat.id)).messages.at(-1)!;
    expect(running.role).toBe("assistant");
    expect(running.id).not.toBe(failed.id);
    expect(toolPart(running, "w1")).toMatchObject({ output: { выбрано: "Про" } });
    retried.finish("Получилось");
    await again;
    const done = await settledHistories(service, chat.id);
    expect(done.id).toBe(running.id);
    expect(JSON.stringify(done.parts)).toContain("Получилось");
  });

  it("переделка остановленной новой версии тоже сохраняет ответы", async () => {
    const { service, model } = widgetChat([step(widgetCall("w1", "ask_choice", CHOICE_INPUT)), say("Строю"), say("Вторая"), say("Третья")]);
    const { chat } = await ask(service);
    const first = await lastAnswer(service, chat.id);
    await answerAndFinish(service, chat.id, "w1", { выбрано: "Про" });
    await readAll(await service.regenerate("anna", chat.id, first.id));
    const second = await lastAnswer(service, chat.id);
    await readAll(await service.regenerate("anna", chat.id, second.id));
    expect(toolPart(await lastAnswer(service, chat.id), "w1")).toMatchObject({ output: { выбрано: "Про" } });
    expect(model.doStreamCalls[3]!.prompt).toEqual(model.doStreamCalls[1]!.prompt);
  });

  it("решение человека «Разрешить» тоже переносится: действие не выполняется второй раз", async () => {
    const remove = removeTool();
    const { service } = widgetChat(
      [step({ type: "tool-call", toolCallId: "r1", toolName: "remove", input: JSON.stringify({ path: "a" }) }), say("Удалил"), say("Готово иначе")],
      { agent: { tools: { remove } } },
    );
    const { chat } = await ask(service);
    const first = await lastAnswer(service, chat.id);
    const approvalId = (toolPart(first, "r1") as unknown as { approval: { id: string } }).approval.id;
    const result = await service.answerApproval("anna", chat.id, approvalId, "allow");
    if (result.resumed) await readAll((await service.subscribe("anna", chat.id))!);
    expect(remove.execute).toHaveBeenCalledTimes(1);
    await readAll(await service.regenerate("anna", chat.id, first.id));
    expect(remove.execute).toHaveBeenCalledTimes(1);
    expect(toolPart(await lastAnswer(service, chat.id), "r1")).toMatchObject({ state: "output-available" });
  });

  it("без ввода человека ответ переделывается с нуля, как раньше", async () => {
    const { service, model } = widgetChat([say("Первый"), say("Второй")]);
    const { chat } = await ask(service);
    const first = await lastAnswer(service, chat.id);
    await readAll(await service.regenerate("anna", chat.id, first.id));
    const second = await lastAnswer(service, chat.id);
    expect(JSON.stringify(second.parts)).not.toContain("Первый");
    expect(model.doStreamCalls[1]!.prompt).toEqual(model.doStreamCalls[0]!.prompt);
  });

  it("виджет, закрытый сообщением человека, — не ответ в виджете: ответ переделывается с нуля", async () => {
    const { service, model } = widgetChat([step(widgetCall("w1", "ask_choice", CHOICE_INPUT)), say("Ок"), say("Заново")]);
    const { chat } = await ask(service);
    const first = await lastAnswer(service, chat.id);
    await readAll(await service.sendMessage("anna", chat.id, userMessage("u2", "третий вариант")));
    await readAll(await service.regenerate("anna", chat.id, first.id));
    expect(toolPart(await lastAnswer(service, chat.id), "w1")).toBeUndefined();
    expect(model.doStreamCalls[2]!.prompt).toEqual(model.doStreamCalls[0]!.prompt);
  });
  it("несколько виджетов подряд: переносятся все ответы, запрос — тот же, что после последнего", async () => {
    const second = { question: "Когда оплачивать?", options: ["Сразу", "Позже"] };
    const { service, model } = widgetChat([step(widgetCall("w1", "ask_choice", CHOICE_INPUT)), step(widgetCall("w2", "ask_choice", second)), say("Итог"), say("Другой итог")]);
    const { chat } = await ask(service);
    const first = await lastAnswer(service, chat.id);
    await answerAndFinish(service, chat.id, "w1", { выбрано: "Про" });
    await answerAndFinish(service, chat.id, "w2", { выбрано: "Позже" });
    await readAll(await service.regenerate("anna", chat.id, first.id));
    const regenerated = await lastAnswer(service, chat.id);
    expect(toolPart(regenerated, "w1")).toMatchObject({ output: { выбрано: "Про" } });
    expect(toolPart(regenerated, "w2")).toMatchObject({ output: { выбрано: "Позже" } });
    expect(JSON.stringify(regenerated.parts)).toContain("Другой итог");
    expect(model.doStreamCalls[3]!.prompt).toEqual(model.doStreamCalls[2]!.prompt);
  });

  it("частично отвеченный ответ: переносится отвеченное, ждущий вопрос задаётся заново", async () => {
    const second = { question: "Когда оплачивать?", options: ["Сразу", "Позже"] };
    const { service, model } = widgetChat([step(widgetCall("w1", "ask_choice", CHOICE_INPUT)), step(widgetCall("w2", "ask_choice", second)), say("Без второго вопроса")]);
    const { chat } = await ask(service);
    const first = await lastAnswer(service, chat.id);
    await answerAndFinish(service, chat.id, "w1", { выбрано: "Про" });
    expect((await lastAnswer(service, chat.id)).metadata?.status).toBe("awaiting_approval");
    await readAll(await service.regenerate("anna", chat.id, first.id));
    const regenerated = await lastAnswer(service, chat.id);
    expect(toolPart(regenerated, "w1")).toMatchObject({ output: { выбрано: "Про" } });
    expect(toolPart(regenerated, "w2")).toBeUndefined();
    expect(regenerated.metadata?.status).toBe("complete");
    expect(model.doStreamCalls[2]!.prompt).toEqual(model.doStreamCalls[1]!.prompt);
  });

  it("«Отклонить» переносится: действие не выполняется, модель видит отказ человека", async () => {
    const remove = removeTool();
    const { service, model } = widgetChat(
      [step({ type: "tool-call", toolCallId: "r1", toolName: "remove", input: JSON.stringify({ path: "a" }) }), say("Не удаляю"), say("Иначе")],
      { agent: { tools: { remove } } },
    );
    const { chat } = await ask(service);
    const first = await lastAnswer(service, chat.id);
    const approvalId = (toolPart(first, "r1") as unknown as { approval: { id: string } }).approval.id;
    const result = await service.answerApproval("anna", chat.id, approvalId, "deny");
    if (result.resumed) await readAll((await service.subscribe("anna", chat.id))!);
    await readAll(await service.regenerate("anna", chat.id, first.id));
    expect(remove.execute).not.toHaveBeenCalled();
    expect(toolPart(await lastAnswer(service, chat.id), "r1")).toMatchObject({ state: "output-denied", approval: { approved: false, reason: DENIED_BY_USER_REASON } });
    // До результата вызова запрос тот же. Сам отказ из записи SDK собирает текстом ошибки, а сразу после решения — пометкой
    // отказа: так же его увидел бы любой следующий ход после прежнего ответа, перенос тут ни при чём.
    const regenerated = model.doStreamCalls[2]!.prompt;
    const afterDecision = model.doStreamCalls[1]!.prompt;
    expect(regenerated.slice(0, -1)).toEqual(afterDecision.slice(0, -1));
    expect(JSON.stringify(regenerated.at(-1))).toContain(DENIED_BY_USER_REASON);
  });

  it("версии 1/2 и 2/2 переключаются, новая версия читается из хранилища после перезапуска", async () => {
    const { service, storage, build } = widgetChat([step(widgetCall("w1", "ask_choice", CHOICE_INPUT)), say("Первая"), say("Вторая")]);
    const { chat } = await ask(service);
    const first = await lastAnswer(service, chat.id);
    await answerAndFinish(service, chat.id, "w1", { выбрано: "Про" });
    await readAll(await service.regenerate("anna", chat.id, first.id));
    const second = await lastAnswer(service, chat.id);
    await service.selectBranch("anna", chat.id, first.id);
    expect(JSON.stringify((await lastAnswer(service, chat.id)).parts)).toContain("Первая");
    await service.selectBranch("anna", chat.id, second.id);
    const reread = await lastAnswer(build(storage), chat.id);
    expect(reread.id).toBe(second.id);
    expect(toolPart(reread, "w1")).toMatchObject({ state: "output-available", output: { выбрано: "Про" } });
    expect(JSON.stringify(reread.parts)).toContain("Вторая");
    expect(JSON.stringify(reread.parts)).not.toContain("Первая");
  });

  it("хуки: «Переделать» с переносом — prepareTurn видит regenerate и resumed, beforeTurn — прежний ответ уходит", async () => {
    const prepared: PrepareTurnContext[] = [];
    const beforeTurn = vi.fn(() => undefined);
    const { service } = widgetChat([step(widgetCall("w1", "ask_choice", CHOICE_INPUT)), say("Строю"), say("Иначе")], {
      agent: { prepareTurn: (context) => void prepared.push(context) },
      service: { beforeTurn },
    });
    const { chat } = await ask(service);
    const first = await lastAnswer(service, chat.id);
    await answerAndFinish(service, chat.id, "w1", { выбрано: "Про" });
    await readAll(await service.regenerate("anna", chat.id, first.id));
    expect(prepared.at(-1)).toMatchObject({ action: "regenerate", resumed: true });
    expect(beforeTurn).toHaveBeenLastCalledWith(expect.objectContaining({ action: "regenerate", abandonedAnswerIds: [first.id], previousAnswerId: first.id }));
  });

  it("хуки: «Переделать» без ввода человека — resumed: false", async () => {
    const prepared: PrepareTurnContext[] = [];
    const { service } = widgetChat([say("Первый"), say("Второй")], { agent: { prepareTurn: (context) => void prepared.push(context) } });
    const { chat } = await ask(service);
    await readAll(await service.regenerate("anna", chat.id, (await lastAnswer(service, chat.id)).id));
    expect(prepared.at(-1)).toMatchObject({ action: "regenerate", resumed: false });
  });
});

describe("«Разрешить», оборванное «Стопом» до результата", () => {
  type Part = StoredMessage["parts"][number];
  const unknownResult = { type: "tool-remove", toolCallId: "r1", state: "output-denied", input: { path: "a" }, approval: { id: "ap1", approved: false, reason: RESULT_UNKNOWN_REASON } } as Part;

  async function stoppedChat(parts: Part[]) {
    const remove = removeTool();
    const setup = widgetChat([say("Дальше")], { agent: { tools: { remove } } });
    await setup.storage.createChat({ id: "c1", ownerId: "anna", modelId: mockModelId, providerId: "mock" });
    await setup.storage.insertMessage(newStoredMessage({ id: "u1", chatId: "c1", role: "user", parts: [{ type: "text", text: "помоги" }], createdAt: "2026-01-01T00:00:00.000Z" }));
    await setup.storage.insertMessage(
      newStoredMessage({ id: "a1", chatId: "c1", parentId: "u1", role: "assistant", status: "stopped", modelId: mockModelId, providerId: "mock", parts, createdAt: "2026-01-01T00:00:01.000Z" }),
    );
    return { ...setup, remove };
  }

  it("в новой версии решение человека — «разрешено», итог — «результат неизвестен», действие не повторяется", async () => {
    const { service, model, remove } = await stoppedChat([
      { type: "step-start" },
      { type: "tool-ask_choice", toolCallId: "w1", state: "output-available", input: CHOICE_INPUT, output: { выбрано: "Про" } } as Part,
      unknownResult,
    ]);
    await readAll(await service.regenerate("anna", "c1", "a1"));
    const regenerated = await lastAnswer(service, "c1");
    expect(regenerated.id).not.toBe("a1");
    expect(toolPart(regenerated, "w1")).toMatchObject({ output: { выбрано: "Про" } });
    expect(toolPart(regenerated, "r1")).toMatchObject({ state: "output-error", errorText: RESULT_UNKNOWN_REASON, approval: { id: "ap1", approved: true } });
    expect(remove.execute).not.toHaveBeenCalled();
    expect(promptText(model, 0)).toContain(RESULT_UNKNOWN_REASON.slice(0, 40));
  });

  it("само «Разрешить» без результата — тоже ввод человека: переносится, а не выполняется заново", async () => {
    const { service, remove } = await stoppedChat([{ type: "step-start" }, unknownResult]);
    await readAll(await service.regenerate("anna", "c1", "a1"));
    expect(toolPart(await lastAnswer(service, "c1"), "r1")).toMatchObject({ state: "output-error", approval: { approved: true } });
    expect(remove.execute).not.toHaveBeenCalled();
  });
});
