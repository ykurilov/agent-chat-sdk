// @vitest-environment jsdom
import { renderHook } from "@testing-library/react";
import { createElement } from "react";
import type { ReactNode } from "react";
import { describe, expect, it } from "vitest";
import type { AgentChatMessage, ChatMessageMetadata } from "../src/chat-types";
import { useFeedAnnouncement } from "../src/feed-announcement";
import { ChatLabelsProvider, russianLabels } from "../src/labels";

const question: AgentChatMessage = { id: "u1", role: "user", parts: [{ type: "text", text: "Сколько будет 2+2?" }] };

const voiceQuestion: AgentChatMessage = { ...question, parts: [...question.parts, { type: "data-voice-mode", data: true }] };

/** Ответ, закрытый сроком хода: отметка ядра в частях. */
function timedOut(message: AgentChatMessage): AgentChatMessage {
  return { ...message, parts: [...message.parts, { type: "data-turn-timeout", data: true }] as AgentChatMessage["parts"] };
}

function answer(text: string, metadata: ChatMessageMetadata = { status: "complete" }): AgentChatMessage {
  return {
    id: "a1",
    role: "assistant",
    parts: text ? [{ type: "text", text, state: "done" }] : [],
    metadata,
  };
}

function watch(initial: { messages: AgentChatMessage[]; busy: boolean }) {
  return renderHook((props: { messages: AgentChatMessage[]; busy: boolean }) => useFeedAnnouncement(props.messages, props.busy), {
    initialProps: initial,
  });
}

/** Ответ шёл во вкладке и закончился: возвращает то, что услышит диктор. */
function finishedAnswer(final: AgentChatMessage) {
  const view = watch({ messages: [question, answer("", { status: "streaming" })], busy: true });
  view.rerender({ messages: [question, final], busy: false });
  return view.result.current;
}

describe("текст для диктора", () => {
  it("при открытии чата — пустая строка: старые ответы не зачитываются", () => {
    const { result } = watch({ messages: [question, answer("Четыре")], busy: false });
    expect(result.current).toBe("");
  });

  it("теги голоса в ответе голосового хода диктору не зачитываются", () => {
    const view = watch({ messages: [voiceQuestion, answer("", { status: "streaming" })], busy: true });
    view.rerender({ messages: [voiceQuestion, answer("[laughs] Ну вот [sighs] четыре [1].")], busy: false });
    expect(view.result.current).toBe("Ну вот четыре [1].");
  });

  it("в ответе текстового хода скобки читаются как есть", () => {
    expect(finishedAnswer(answer("Смотри [docs] и [laughs]."))).toBe("Смотри [docs] и [laughs].");
  });

  it.each([
    ["жирный и курсив", "Это **Языковая модель** и *курсив*, а ещё __так__ и _так_.", "Это Языковая модель и курсив, а ещё так и так."],
    ["заголовки", "# Итог\n\n### Подробнее\nТекст", "Итог\n\nПодробнее\nТекст"],
    ["ссылка — остаётся текст", "Смотри [документацию](https://example.com/a_b_c) тут", "Смотри документацию тут"],
    ["картинка — подпись", "![схема](https://example.com/s.png)", "схема"],
    ["строчный код", "Вызови `run()` сейчас", "Вызови run() сейчас"],
    ["блок кода", "Пример:\n```ts\nconst a = 1;\n```\nвсё", "Пример:\nconst a = 1;\nвсё"],
    ["маркированный список", "- один\n* два\n+ три", "один\nдва\nтри"],
    ["нумерованный список", "1. один\n2. два", "1. один\n2. два"],
    ["цитата", "> мудрая мысль\n> вторая", "мудрая мысль\nвторая"],
    ["зачёркнутое и разделитель", "~~старое~~\n\n---\nновое", "старое\n\nновое"],
    ["скобки без ссылки остаются", "Смотри [1] и [docs]", "Смотри [1] и [docs]"],
    ["умножение не курсив", "2 * 3 * 4 и snake_case_name", "2 * 3 * 4 и snake_case_name"],
    ["умножение без пробелов", "Итого 5*6*7 = 210", "Итого 5*6*7 = 210"],
    ["шаблоны путей", "Смотри src/*.ts и lib/*.js", "Смотри src/*.ts и lib/*.js"],
    ["имя из кода с двумя подчёркиваниями", "Метод __init__ вызывается первым", "Метод __init__ вызывается первым"],
    ["«больше» в начале строки — не цитата", "> 100 000 ₽ — дорого\n>5 штук", "> 100 000 ₽ — дорого\n>5 штук"],
    ["решётка в конце обычной строки остаётся", "Пишу на C #", "Пишу на C #"],
    ["закрывающие решётки заголовка снимаются", "## Итог ##", "Итог"],
    ["выделение у скобок и кавычек", "(**важно**) и «*тихо*»", "(важно) и «тихо»"],
  ])("в ответе нет разметки: %s", (_, markdown, spoken) => {
    expect(finishedAnswer(answer(markdown))).toBe(spoken);
  });

  it("ответ закончился во вкладке — его текст", () => {
    expect(finishedAnswer(answer("Четыре"))).toBe("Четыре");
  });

  it.each([
    ["остановлен", answer("Че", { status: "stopped" }), russianLabels.answerStopped],
    ["прерван", answer("Че", { status: "interrupted" }), russianLabels.answerInterrupted],
    ["ошибка", answer("", { status: "error", error: { kind: "overloaded" } }), russianLabels.errors.overloaded],
    ["ошибка без вида", answer("", { status: "error" }), russianLabels.errors.other],
    ["пустой ответ", answer(""), russianLabels.answerEmpty],
    ["остановлен до первого слова", answer("", { status: "stopped" }), russianLabels.answerStoppedEmpty],
    ["оборвался до первого слова", answer("", { status: "interrupted" }), russianLabels.answerInterruptedEmpty],
    ["срок хода вышел до первого слова", timedOut(answer("", { status: "stopped" })), russianLabels.answerTimedOutEmpty],
    ["срок хода оборвал текст", timedOut(answer("Че", { status: "stopped" })), russianLabels.answerTimedOut],
  ])("ответ закончился: %s — надпись вместо текста", (_, final, label) => {
    expect(finishedAnswer(final)).toBe(label);
  });

  const correction: AgentChatMessage = { id: "s1", role: "user", parts: [{ type: "text", text: "И ярче" }, { type: "data-agent-steer", data: true }] as AgentChatMessage["parts"] };
  const endedBeforeCorrection = (final: AgentChatMessage) => {
    const view = watch({ messages: [question, answer("", { status: "streaming" })], busy: true });
    view.rerender({ messages: [question, final, correction], busy: false });
    return view.result.current;
  };

  it.each([
    ["остановлен до начала", answer("", { status: "stopped" }), russianLabels.answerStoppedEmpty],
    ["ошибка", answer("", { status: "error", error: { kind: "overloaded" } }), russianLabels.errors.overloaded],
    ["закончен с текстом", answer("Смотрю"), "Смотрю"],
  ])("ход кончился при ждущей поправке: %s — итог звучит", (_, final, spoken) => {
    expect(endedBeforeCorrection(final)).toBe(spoken);
  });

  it.each([
    ["только раздумье — начался", [{ type: "reasoning", text: "Думаю", state: "done" }], russianLabels.answerStopped],
    ["только подсказки ответа — не начался", [{ type: "tool-suggest_replies", toolCallId: "r1", state: "output-available", input: { replies: ["Да"] }, output: {} }], russianLabels.answerStoppedEmpty],
  ])("остановлен: %s — как на экране", (_, parts, spoken) => {
    expect(finishedAnswer({ id: "a1", role: "assistant", parts: parts as AgentChatMessage["parts"], metadata: { status: "stopped" } })).toBe(spoken);
  });

  it("ответ закрыт ради поправки: итога нет, «модель не дала ответа» не звучит", () => {
    const view = watch({ messages: [question, answer("", { status: "streaming" })], busy: true });
    const correction: AgentChatMessage = { id: "s1", role: "user", parts: [{ type: "text", text: "И ярче" }, { type: "data-agent-steer", data: true }] as AgentChatMessage["parts"] };
    view.rerender({ messages: [question, answer(""), correction], busy: false });
    expect(view.result.current).toBe("");
  });

  it("пока ответ растёт, прежний текст не меняется", () => {
    const view = watch({ messages: [question, answer("Четыре")], busy: false });
    view.rerender({ messages: [question, answer("Четыре"), { id: "u2", role: "user", parts: [{ type: "text", text: "А 3+3?" }] }], busy: true });
    view.rerender({
      messages: [question, answer("Четыре"), { id: "u2", role: "user", parts: [] }, { id: "a2", role: "assistant", parts: [{ type: "text", text: "Ше", state: "streaming" }], metadata: { status: "streaming" } }],
      busy: true,
    });

    expect(view.result.current).toBe("");
  });

  it("второй ответ во вкладке заменяет текст первого", () => {
    const view = watch({ messages: [question], busy: false });
    view.rerender({ messages: [question, answer("Четыре", { status: "streaming" })], busy: true });
    view.rerender({ messages: [question, answer("Четыре")], busy: false });
    expect(view.result.current).toBe("Четыре");

    const second: AgentChatMessage = { id: "a2", role: "assistant", parts: [{ type: "text", text: "Шесть", state: "done" }], metadata: { status: "complete" } };
    view.rerender({ messages: [question, answer("Четыре"), second], busy: true });
    view.rerender({ messages: [question, answer("Четыре"), second], busy: false });
    expect(view.result.current).toBe("Шесть");
  });

  it("новый ответ начался — текст прошлого убран, чтобы такой же итог прозвучал снова", () => {
    const view = watch({ messages: [question], busy: false });
    const stopped = answer("Че", { status: "stopped" });
    view.rerender({ messages: [question, answer("", { status: "streaming" })], busy: true });
    view.rerender({ messages: [question, stopped], busy: false });
    expect(view.result.current).toBe(russianLabels.answerStopped);

    view.rerender({ messages: [question, stopped, answer("", { status: "streaming" })], busy: true });
    expect(view.result.current).toBe("");
    view.rerender({ messages: [question, stopped, stopped], busy: false });
    expect(view.result.current).toBe(russianLabels.answerStopped);
  });

  it("чат сменился, пока шёл ответ: итог нового чата не зачитывается", () => {
    const view = renderHook((props: { messages: AgentChatMessage[]; busy: boolean; chatId: string }) => useFeedAnnouncement(props.messages, props.busy, props.chatId), {
      initialProps: { messages: [question, answer("", { status: "streaming" })], busy: true, chatId: "a" },
    });
    view.rerender({ messages: [question, answer("Четыре")], busy: false, chatId: "b" });
    expect(view.result.current).toBe("");
  });

  it("ответ с ошибкой и подписью errorText — диктор слышит её текст", () => {
    const final = answer("", { status: "error", error: { kind: "insufficient_funds", details: { providerId: "openrouter", modelId: "m", reason: "Key limit exceeded" } } });
    const view = renderHook((props: { messages: AgentChatMessage[]; busy: boolean }) => useFeedAnnouncement(props.messages, props.busy), {
      initialProps: { messages: [question, answer("", { status: "streaming" })], busy: true },
      wrapper: ({ children }: { children: ReactNode }) =>
        createElement(ChatLabelsProvider, { labels: { ...russianLabels, errorText: (error, plain) => `${plain} (${error.details?.reason ?? "?"})` }, children }),
    });
    view.rerender({ messages: [question, final], busy: false });
    expect(view.result.current).toBe(`${russianLabels.errors.insufficient_funds} (Key limit exceeded)`);
  });
});

describe("текст для диктора: скин убирает то, что прячет на экране", () => {
  const hideData = (markdown: string) => markdown.replace(/```result[^\n]*\n[\s\S]*?\n```/g, "").trim();
  const spoken = (final: AgentChatMessage, spokenAnswer?: (markdown: string) => string) => {
    const view = renderHook(
      (props: { messages: AgentChatMessage[]; busy: boolean }) => useFeedAnnouncement(props.messages, props.busy, undefined, spokenAnswer),
      { initialProps: { messages: [question, answer("", { status: "streaming" })], busy: true } },
    );
    view.rerender({ messages: [question, final], busy: false });
    return view.result.current;
  };
  const withData = answer('Разберём тему.\n\n```result\n{"topic":"дроби"}\n```\n\nГотово.');

  it("без настройки читается всё содержимое ответа", () => {
    expect(spoken(withData)).toContain("topic");
  });
  it("`spokenAnswer` скина получает текст ответа до снятия разметки, диктор читает его результат", () => {
    const heard = spoken(withData, hideData);
    expect(heard).not.toContain("topic");
    expect(heard).not.toContain("result");
    expect(heard).toContain("Разберём тему.");
    expect(heard).toContain("Готово.");
  });
  it("если после скина ничего не осталось, звучит «пустой ответ»", () => {
    expect(spoken(answer('```result\n{"topic":"дроби"}\n```'), hideData)).toBe(russianLabels.answerEmpty);
  });
});

describe("useFeedAnnouncement: вопрос виджетом без текста", () => {
  it("закрытый сообщением человека — без «модель не дала ответа»; пустой без виджета — с ней", () => {
    const ask = { type: "tool-ask_choice", toolCallId: "w1", state: "output-available", input: { question: "Куда?", options: ["Море"] }, output: { "ответ": "сообщением" } };
    const closed = { ...answer(""), parts: [ask] } as AgentChatMessage;
    expect(finishedAnswer(closed)).toBe("");
    expect(finishedAnswer(answer(""))).toBe(russianLabels.answerEmpty);
  });
});
