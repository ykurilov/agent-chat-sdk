// @vitest-environment jsdom
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { ChatSkin } from "../src/skin-contract";
import { russianLabels } from "../src/labels";
import { fakeChatServer } from "./support/fake-chat-server";
import { steeringStubSkin } from "./support/stub-skin";
import { renderAgentChat, setupChatDom, submitQuestion } from "./support/chat-dom";

setupChatDom();

/*
 * Ответ без текста не рисуется пустой карточкой (договор скина 34): закрытый ради поправки без видимых частей не
 * показывается совсем, с шагами — только шаги (без строки «модель не дала ответа», без копирования и подписи модели);
 * остановленный и оборванный до первого слова — понятной строкой, «Повторить» на месте.
 */

/** Скин-заглушка, который показывает всё, что получает ответ: так видно, что решил слой поведения. */
const skin: ChatSkin = {
  ...steeringStubSkin,
  AgentMessage: ({ status, children, empty, emptyText, onRetry, onRegenerate, modelDetails, timedOut, fallbackModel }) => (
    <article data-kind="agent" data-status={status} data-empty={String(empty)} {...(emptyText !== undefined && { "data-empty-text": emptyText })} {...(modelDetails && { "data-model": modelDetails.modelId })} {...(timedOut && { "data-timed-out": "" })} {...(fallbackModel && { "data-fallback-model": fallbackModel.name ?? "", "data-fallback-reason": fallbackModel.reason ?? "" })}>
      <div data-parts>{children}</div>
      {onRetry && <button type="button">{russianLabels.retry}</button>}
      {onRegenerate && <button type="button">{russianLabels.regenerate}</button>}
    </article>
  ),
};

const steer = { type: "data-agent-steer", data: true };
const question = (id: string, text: string) => ({ id, role: "user", parts: [{ type: "text", text }] });
const hidden = [{ type: "data-frozen-context", data: { blocks: [] } }, { type: "step-start" }, { type: "data-answer-reasoning", data: { level: "low" } }];
const look = (id: string) => ({ type: "dynamic-tool", toolName: "view_result", toolCallId: id, state: "output-available", input: {}, output: { status: "ready" } });
const meta = (status: string) => ({ status, modelId: "m", providerId: "p" });

async function rendered(history: unknown[], forks?: { messageId: string; siblingIds: string[] }[]) {
  const server = fakeChatServer({ history: history as never });
  if (forks) server.state.forks = forks;
  const view = renderAgentChat(server, { skin, answerDetails: true });
  await screen.findByText("последний вопрос");
  return [...view.container.querySelectorAll<HTMLElement>('[data-kind="agent"]')];
}

describe("ответ без текста — не пустая карточка", () => {
  it("закрытый ради поправки без видимых частей не показывается; ответ на поправку — на месте", async () => {
    const answers = await rendered([
      question("u1", "Посмотри"),
      { id: "a1", role: "assistant", parts: hidden, metadata: meta("complete") },
      { id: "s1", role: "user", parts: [{ type: "text", text: "И ярче" }, steer] },
      { id: "a2", role: "assistant", parts: [{ type: "text", text: "Сделал ярче" }], metadata: meta("complete") },
      question("u2", "последний вопрос"),
      { id: "a3", role: "assistant", parts: [{ type: "text", text: "Ответ" }], metadata: meta("complete") },
    ]);
    expect(answers.map((answer) => answer.textContent)).toEqual(["Сделал ярче", expect.stringContaining("Ответ")]);
  });

  it("закрытый ради поправки с шагами: только шаги — без строки, копирования и подписи модели", async () => {
    const answers = await rendered([
      question("u1", "Посмотри"),
      { id: "a1", role: "assistant", parts: [...hidden.slice(0, 2), look("c1"), look("c2"), hidden[2]], metadata: meta("complete") },
      { id: "s1", role: "user", parts: [{ type: "text", text: "И ярче" }, steer] },
      { id: "a2", role: "assistant", parts: [{ type: "text", text: "Сделал ярче" }], metadata: meta("complete") },
      question("u2", "последний вопрос"),
    ]);
    const closed = answers[0]!;
    expect(closed.querySelectorAll('[data-parts] > *').length).toBe(2);
    expect(closed.getAttribute("data-empty")).toBe("false");
    expect(closed.getAttribute("data-empty-text")).toBe("");
    expect(closed.hasAttribute("data-model")).toBe(false);
    expect(answers[1]!.getAttribute("data-model")).toBe("m");
    expect(answers[1]!.hasAttribute("data-empty-text")).toBe(false);
  });

  it("«Стоп» до первого слова: строка «ответ остановлен», «Повторить» на месте", async () => {
    const answers = await rendered([
      question("u1", "последний вопрос"),
      { id: "a1", role: "assistant", parts: [...hidden, { type: "text", text: "  " }], metadata: meta("stopped") },
    ]);
    const stopped = answers.at(-1)!;
    expect(stopped.getAttribute("data-empty")).toBe("true");
    expect(stopped.getAttribute("data-empty-text")).toBe(russianLabels.answerStoppedEmpty);
    // Пустой текст — не часть ответа: тела у такого ответа нет.
    expect(stopped.querySelectorAll('[data-parts] > *').length).toBe(0);
    expect(screen.getByRole("button", { name: russianLabels.retry })).toBeTruthy();
  });

  it("срок хода вышел до первого слова (в т.ч. из записи после перезагрузки): «модель не ответила вовремя», «Повторить» на месте", async () => {
    const answers = await rendered([
      question("u1", "последний вопрос"),
      { id: "a1", role: "assistant", parts: [...hidden, { type: "data-turn-timeout", data: true }], metadata: meta("stopped") },
    ]);
    const timedOut = answers.at(-1)!;
    expect(timedOut.getAttribute("data-empty-text")).toBe(russianLabels.answerTimedOutEmpty);
    expect(timedOut.hasAttribute("data-timed-out")).toBe(true);
    expect(timedOut.querySelectorAll("[data-parts] > *").length).toBe(0);
    expect(screen.getByRole("button", { name: russianLabels.retry })).toBeTruthy();
  });

  it("срок хода оборвал ответ посреди текста: строки нет, скин получает timedOut; «Стоп» человека — без timedOut", async () => {
    const answers = await rendered([
      question("u1", "Раз"),
      { id: "a1", role: "assistant", parts: [{ type: "text", text: "Начало" }], metadata: meta("stopped") },
      question("u2", "последний вопрос"),
      { id: "a2", role: "assistant", parts: [{ type: "text", text: "Нача" }, { type: "data-turn-timeout", data: true }], metadata: meta("stopped") },
    ]);
    expect(answers[0]!.hasAttribute("data-timed-out")).toBe(false);
    expect(answers[1]!.hasAttribute("data-timed-out")).toBe(true);
    expect(answers[1]!.hasAttribute("data-empty-text")).toBe(false);
  });

  it("ответила запасная модель (договор 41): скин получает fallbackModel и после перезагрузки; пустая пометка — без имени", async () => {
    const answers = await rendered([
      question("u1", "Раз"),
      { id: "a1", role: "assistant", parts: [{ type: "data-model-fallback", data: {} }, { type: "text", text: "Ответ" }], metadata: meta("complete") },
      question("u2", "Два"),
      { id: "a2", role: "assistant", parts: [{ type: "text", text: "Ответ основной" }], metadata: meta("complete") },
      question("u3", "последний вопрос"),
      { id: "a3", role: "assistant", parts: [{ type: "data-model-fallback", data: { modelId: "spare-model", reason: "overloaded" } }, { type: "text", text: "Ответ" }], metadata: meta("complete") },
    ]);
    expect(answers[0]!.getAttribute("data-fallback-model")).toBe("");
    expect(answers[1]!.hasAttribute("data-fallback-model")).toBe(false);
    expect(answers[2]!.getAttribute("data-fallback-model")).toBe("spare-model");
    expect(answers[2]!.getAttribute("data-fallback-reason")).toBe("overloaded");
  });

  it("обрыв до первого слова — своя строка; модель промолчала — прежняя «модель не дала ответа»", async () => {
    const answers = await rendered([
      question("u1", "Раз"),
      { id: "a1", role: "assistant", parts: hidden, metadata: meta("interrupted") },
      question("u2", "последний вопрос"),
      { id: "a2", role: "assistant", parts: hidden, metadata: meta("complete") },
    ]);
    expect(answers.map((answer) => answer.getAttribute("data-empty-text"))).toEqual([russianLabels.answerInterruptedEmpty, russianLabels.answerEmpty]);
  });

  it("остановлен на шагах без текста: без строки — шаги и отметка «Остановлено» всё объясняют", async () => {
    const answers = await rendered([
      question("u1", "последний вопрос"),
      { id: "a1", role: "assistant", parts: [...hidden, look("c1")], metadata: meta("stopped") },
    ]);
    expect(answers.at(-1)!.getAttribute("data-empty")).toBe("true");
    expect(answers.at(-1)!.getAttribute("data-empty-text")).toBe("");
  });

  it("«Стоп» при ждущей поправке до первого слова: ответ виден, строка «остановлен до начала»", async () => {
    const answers = await rendered([
      question("u1", "Посмотри"),
      { id: "a1", role: "assistant", parts: hidden, metadata: meta("stopped") },
      { id: "s1", role: "user", parts: [{ type: "text", text: "последний вопрос" }, steer] },
    ]);
    expect(answers).toHaveLength(1);
    expect(answers[0]!.getAttribute("data-status")).toBe("stopped");
    expect(answers[0]!.getAttribute("data-empty-text")).toBe(russianLabels.answerStoppedEmpty);
  });

  it.each([
    ["с ошибкой", { parts: hidden, metadata: { ...meta("error"), error: { kind: "overloaded" } } }],
    ["ждёт подтверждения", { parts: hidden, metadata: meta("awaiting_approval") }],
    ["обрезан по длине", { parts: [...hidden, { type: "data-length-cut", data: true }], metadata: meta("complete") }],
    ["не доставлен", { parts: hidden, metadata: { ...meta("complete"), undelivered: true } }],
  ])("закрытый ради поправки без текста, но %s — остаётся на экране", async (_, answer) => {
    const answers = await rendered([
      question("u1", "Посмотри"),
      { id: "a1", role: "assistant", ...answer },
      { id: "s1", role: "user", parts: [{ type: "text", text: "последний вопрос" }, steer] },
    ]);
    expect(answers.map((element) => element.getAttribute("data-status"))).toEqual([answer.metadata.status]);
  });

  it("закрытый ради поправки без текста, но с соседними вариантами — остаётся: переключатель веток на месте", async () => {
    const answers = await rendered(
      [
        question("u1", "Посмотри"),
        { id: "a1", role: "assistant", parts: hidden, metadata: meta("complete") },
        { id: "s1", role: "user", parts: [{ type: "text", text: "последний вопрос" }, steer] },
      ],
      [{ messageId: "a1", siblingIds: ["a0", "a1"] }],
    );
    expect(answers).toHaveLength(1);
    expect(answers[0]!.getAttribute("data-empty-text")).toBe("");
  });

  it.each([
    ["только раздумье — ответ начался: без строки", [{ type: "reasoning", text: "Думаю", state: "done" }], ""],
    ["только подсказки ответа — не начался", [{ type: "tool-suggest_replies", toolCallId: "r1", state: "output-available", input: { replies: ["Да"] }, output: {} }], russianLabels.answerStoppedEmpty],
  ])("остановлен: %s — как у диктора", async (_, parts, line) => {
    const answers = await rendered([
      question("u1", "последний вопрос"),
      { id: "a1", role: "assistant", parts, metadata: meta("stopped") },
    ]);
    expect(answers.at(-1)!.getAttribute("data-empty-text")).toBe(line);
  });

  it("ответ с текстом — как раньше: строки нет", async () => {
    const answers = await rendered([
      question("u1", "последний вопрос"),
      { id: "a1", role: "assistant", parts: [{ type: "text", text: "Начал" }], metadata: meta("stopped") },
    ]);
    expect(answers.at(-1)!.getAttribute("data-empty")).toBe("false");
    expect(answers.at(-1)!.hasAttribute("data-empty-text")).toBe(false);
  });
});

describe("«Стоп», пока модель только рассуждает", () => {
  it.each([
    ["с текстом рассуждения — без строки", "Думаю над ответом", ""],
    ["рассуждение без текста (скрытое у провайдера) — «остановлен до начала»", "", russianLabels.answerStoppedEmpty],
  ])("%s, а не «модель не дала ответа»", async (_, thought, line) => {
    const server = fakeChatServer({ history: [question("u1", "последний вопрос")] as never, running: true, resumable: true });
    const view = renderAgentChat(server, { skin, answerDetails: true });
    await waitFor(() => expect(server.resumed).toHaveLength(1));
    const stream = server.resumed[0]!;
    stream.push({ type: "start", messageId: "a1" });
    stream.push({ type: "start-step" });
    stream.push({ type: "reasoning-start", id: "r1" });
    if (thought) stream.push({ type: "reasoning-delta", id: "r1", delta: thought });
    await waitFor(() => expect(view.container.querySelector('[data-kind="agent"]')).not.toBeNull());
    await act(async () => {
      fireEvent.click(view.container.querySelector('[data-action="stop"]')!);
    });
    await waitFor(() => expect(view.container.querySelector('[data-kind="agent"]')!.getAttribute("data-status")).toBe("stopped"));
    const answer = view.container.querySelector('[data-kind="agent"]')!;
    expect(answer.getAttribute("data-empty-text")).toBe(line);
    expect(view.container.textContent).not.toContain(russianLabels.answerEmpty);
  });
});

describe("вопрос виджетом, на который ответили сообщением", () => {
  const ask = (output?: unknown) => ({
    type: "tool-ask_choice",
    toolCallId: "w1",
    state: output === undefined ? "input-available" : "output-available",
    input: { question: "Куда?", options: ["Море", "Горы"] },
    ...(output !== undefined && { output }),
  });

  it("после перезагрузки: ответ с виджетом — не «модель не дала ответа»; пустой без виджета — по-прежнему", async () => {
    const answers = await rendered([
      question("u1", "Раз"),
      { id: "a1", role: "assistant", parts: [...hidden, ask({ "ответ": "сообщением" })], metadata: meta("complete") },
      question("u2", "последний вопрос"),
      { id: "a2", role: "assistant", parts: hidden, metadata: meta("complete") },
    ]);
    expect(answers[0]!.getAttribute("data-empty-text")).toBe("");
    expect(answers[1]!.getAttribute("data-empty-text")).toBe(russianLabels.answerEmpty);
  });

  it("сразу: человек пишет сообщение вместо ответа на виджет — подписи нет", async () => {
    const server = fakeChatServer({ history: [question("u1", "Куда поедем?"), { id: "a1", role: "assistant", parts: [...hidden, ask()], metadata: meta("awaiting_approval") }] as never });
    const view = renderAgentChat(server, { skin, answerDetails: true });
    await screen.findByText("Куда поедем?");
    submitQuestion("Давай в лес");
    await waitFor(() => expect(server.streams).toHaveLength(1));
    const first = view.container.querySelector<HTMLElement>('[data-kind="agent"]')!;
    expect(first.getAttribute("data-status")).not.toBe("awaiting_approval");
    expect(first.getAttribute("data-empty-text") ?? "").toBe("");
    expect(view.container.textContent).not.toContain(russianLabels.answerEmpty);
  });
});
