// @vitest-environment jsdom
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ImagesClient } from "../src/agent-chat-extensions";
import { fakeChatServer } from "./support/fake-chat-server";
import type { HistoryMessage } from "./support/fake-chat-server";
import { renderAgentChat, sendQuestion, setupChatDom } from "./support/chat-dom";
import { stubSkin } from "./support/stub-skin";

setupChatDom();

afterEach(() => vi.useRealTimers());

const question: HistoryMessage = { id: "u1", role: "user", parts: [{ type: "text", text: "Собери экран" }] };

/** Ответ, сохранённый старой версией сервера: ход остановлен, а рассуждение и текст записаны «идущими». */
function oldStoppedAnswer(status: string): HistoryMessage {
  return {
    id: "a1",
    role: "assistant",
    parts: [
      { type: "step-start" },
      { type: "reasoning", text: "Собираю экран", state: "streaming" },
      { type: "text", text: "Начал", state: "streaming" },
      { type: "data-answer-reasoning", data: "high" },
    ],
    metadata: { status, reasoningDurationsMs: { "0": 4000 } },
  } as HistoryMessage;
}

const reasoning = () => document.querySelector('[data-kind="reasoning"]');
const text = () => document.querySelector('[data-kind="text"]');

describe("AgentChat: части законченного ответа не живые", () => {
  for (const status of ["stopped", "error", "interrupted", "complete"]) {
    it(`старое сообщение ${status} с рассуждением streaming — рассуждение и текст законченные, время из метаданных`, async () => {
      renderAgentChat(fakeChatServer({ history: [question, oldStoppedAnswer(status)] }));
      await waitFor(() => expect(reasoning()).not.toBeNull());
      expect(reasoning()?.getAttribute("data-streaming")).toBe("false");
      expect(reasoning()?.getAttribute("data-duration")).toBe("4000");
      expect(text()?.getAttribute("data-streaming")).toBe("false");
    });
  }

  it("«Стоп» посреди рассуждения: часть закрыта, время — до остановки, а не до «сейчас»", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ["Date"] });
    const server = fakeChatServer();
    renderAgentChat(server);
    const stream = await sendQuestion(server, "Вопрос");
    stream.push({ type: "start", messageId: "a1", messageMetadata: { modelId: "m", providerId: "p" } });
    stream.push({ type: "start-step" });
    stream.push({ type: "reasoning-start", id: "reasoning-0" });
    stream.push({ type: "reasoning-delta", id: "reasoning-0", delta: "Думаю" });
    await waitFor(() => expect(reasoning()?.getAttribute("data-streaming")).toBe("true"));

    vi.setSystemTime(Date.now() + 7_000);
    fireEvent.click(screen.getByRole("button", { name: "Остановить" }));
    await waitFor(() => expect(document.querySelector('[data-kind="agent"]')?.getAttribute("data-status")).toBe("stopped"));
    expect(reasoning()?.getAttribute("data-streaming")).toBe("false");
    const stoppedAt = Number(reasoning()?.getAttribute("data-duration"));
    expect(stoppedAt).toBeGreaterThanOrEqual(7_000);
    expect(stoppedAt).toBeLessThan(10_000);

    // Время больше не растёт.
    vi.setSystemTime(Date.now() + 60_000);
    await act(async () => {});
    expect(Number(reasoning()?.getAttribute("data-duration"))).toBe(stoppedAt);
  });

  it("страница открыта посреди рассуждения: после «Стопа» рассуждение закрыто, выдуманного числа нет", async () => {
    const server = fakeChatServer({ history: [question], running: true, resumable: true });
    renderAgentChat(server);
    await waitFor(() => expect(server.resumed).toHaveLength(1));
    // Повтор потока с начала: рассуждение шло уже минуты, вкладка его начала не видела.
    const stream = server.resumed[0]!;
    stream.push({ type: "start", messageId: "a1", messageMetadata: { modelId: "m", providerId: "p" } });
    stream.push({ type: "start-step" });
    stream.push({ type: "reasoning-start", id: "reasoning-0" });
    stream.push({ type: "reasoning-delta", id: "reasoning-0", delta: "Собираю экран" });
    await waitFor(() => expect(reasoning()?.getAttribute("data-streaming")).toBe("true"));

    fireEvent.click(screen.getByRole("button", { name: "Остановить" }));
    await waitFor(() => expect(document.querySelector('[data-kind="agent"]')?.getAttribute("data-status")).toBe("stopped"));
    expect(reasoning()?.getAttribute("data-streaming")).toBe("false");
    expect(reasoning()?.getAttribute("data-duration")).toBe("null");
  });
});

/** Клиент картинок с договором пакета images: без результата — заглушки, ошибка вызова — «остановлено». */
const images: ImagesClient = {
  toolName: "generate_images",
  describe: ({ part }) => ({
    ordered: 8,
    aspectRatio: "1:1",
    items: part.state === "output-error" ? [] : Array.from({ length: 8 }, (_, index) => ({ state: "loading" as const, key: String(index) })),
    stopped: part.state === "output-error",
  }),
};
const imagesSkin = {
  ...stubSkin,
  GeneratedImages: ({ items, stopped }: { items: readonly unknown[]; stopped: boolean }) => <div data-kind="images" data-items={items.length} data-stopped={String(stopped)} />,
};
const pictures = () => document.querySelector<HTMLElement>('[data-kind="images"]');
const toolRow = () => document.querySelector<HTMLElement>('[data-kind="tool"]');

describe("AgentChat: вызов, остановленный до запуска инструмента, не «выполняется»", () => {
  const input = { prompt: "Восемь котов", count: 8 };
  const stoppedCall = (status: string, fields: Record<string, unknown>): HistoryMessage[] => [
    question,
    { id: "a1", role: "assistant", parts: [{ type: "step-start" }, { toolCallId: "g1", input, ...fields }], metadata: { status } } as HistoryMessage,
  ];

  it("«Стоп», пока модель дописывает заказ картинок: заглушек нет, создание остановлено", async () => {
    const server = fakeChatServer();
    renderAgentChat(server, { skin: imagesSkin, images });
    const stream = await sendQuestion(server, "Нарисуй восемь картинок");
    stream.push({ type: "start", messageId: "a1", messageMetadata: { modelId: "m", providerId: "p" } });
    stream.push({ type: "start-step" });
    stream.push({ type: "tool-input-start", toolCallId: "g1", toolName: "generate_images" });
    stream.push({ type: "tool-input-delta", toolCallId: "g1", inputTextDelta: '{"prompt":"Восемь котов","count":8,"asp' });
    await waitFor(() => expect(pictures()?.dataset).toMatchObject({ items: "8", stopped: "false" }));

    fireEvent.click(screen.getByRole("button", { name: "Остановить" }));
    await waitFor(() => expect(document.querySelector('[data-kind="agent"]')?.getAttribute("data-status")).toBe("stopped"));
    expect(pictures()?.dataset).toMatchObject({ items: "0", stopped: "true" });
  });

  for (const status of ["stopped", "error", "interrupted", "complete"]) {
    it(`сохранённый ответ ${status} с недописанным заказом картинок: вечных заглушек нет`, async () => {
      renderAgentChat(fakeChatServer({ history: stoppedCall(status, { type: "tool-generate_images", state: "input-streaming" }) }), { skin: imagesSkin, images });
      await waitFor(() => expect(pictures()?.dataset).toMatchObject({ items: "0", stopped: "true" }));
    });
  }

  it("«Стоп», а сервер сохранил готовые картинки: они появляются без перезагрузки страницы", async () => {
    const server = fakeChatServer();
    server.state.watch = true;
    const client: ImagesClient = {
      ...images,
      describe: (view) => (view.part.state === "output-available" ? { ordered: 8, aspectRatio: "1:1", items: [{ state: "loading", key: "готовая" }], stopped: true } : images.describe(view)),
    };
    renderAgentChat(server, { skin: imagesSkin, images: client });
    const stream = await sendQuestion(server, "Нарисуй восемь картинок");
    stream.push({ type: "start", messageId: "a1", messageMetadata: { modelId: "m", providerId: "p" } });
    stream.push({ type: "start-step" });
    stream.push({ type: "tool-input-available", toolCallId: "g1", toolName: "generate_images", input });
    await waitFor(() => expect(pictures()?.dataset).toMatchObject({ items: "8", stopped: "false" }));
    server.state.history = stoppedCall("stopped", { type: "tool-generate_images", state: "output-available", output: { остановлено: true } });

    fireEvent.click(screen.getByRole("button", { name: "Остановить" }));
    await waitFor(() => expect(pictures()?.dataset).toMatchObject({ items: "1", stopped: "true" }));
  });

  for (const watch of [false, true]) {
    it(`сервер досохраняет картинки после «Стопа» (события ${watch ? "есть" : "нет"}): ответ не оживает, готовые появляются сами`, async () => {
      const server = fakeChatServer({ resumable: true });
      server.state.watch = watch;
      const client: ImagesClient = {
        ...images,
        describe: (view) => (view.part.state === "output-available" ? { ordered: 8, aspectRatio: "1:1", items: [{ state: "loading", key: "готовая" }], stopped: true } : images.describe(view)),
      };
      renderAgentChat(server, { skin: imagesSkin, images: client });
      const stream = await sendQuestion(server, "Нарисуй восемь картинок");
      stream.push({ type: "start", messageId: "a1", messageMetadata: { modelId: "m", providerId: "p" } });
      stream.push({ type: "start-step" });
      stream.push({ type: "tool-input-available", toolCallId: "g1", toolName: "generate_images", input });
      await waitFor(() => expect(pictures()?.dataset).toMatchObject({ items: "8", stopped: "false" }));

      // Пока сервер досохраняет, история — без ответа и с признаком «закрывается».
      Object.assign(server.state, { history: [question], running: true, stoppingAnswerId: "a1" });
      fireEvent.click(screen.getByRole("button", { name: "Остановить" }));
      const status = () => document.querySelector('[data-kind="agent"]')?.getAttribute("data-status");
      await waitFor(() => expect(status()).toBe("stopped"));
      const reads = server.requestsTo("history").length;
      await waitFor(() => expect(server.requestsTo("history").length).toBeGreaterThan(reads));
      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(status()).toBe("stopped");
      expect(screen.queryByRole("button", { name: "Остановить" })).toBeNull();
      expect(server.requestsTo("stream")).toHaveLength(0);

      Object.assign(server.state, { history: stoppedCall("stopped", { type: "tool-generate_images", state: "output-available", output: { остановлено: true } }), running: false, stoppingAnswerId: undefined });
      await waitFor(() => expect(pictures()?.dataset).toMatchObject({ items: "1", stopped: "true" }), { timeout: 3000 });
      expect(server.requestsTo("stream")).toHaveLength(0);
    });
  }

  it("ответ остановлен другой вкладкой: запущенный вызов без результата тоже закрыт", async () => {
    renderAgentChat(fakeChatServer({ history: stoppedCall("stopped", { type: "tool-generate_images", state: "input-available" }) }), { skin: imagesSkin, images });
    await waitFor(() => expect(pictures()?.dataset).toMatchObject({ items: "0", stopped: "true" }));
  });

  it("недописанный вызов обычного инструмента — ошибка «не запускался», а не «выполняется»", async () => {
    renderAgentChat(fakeChatServer({ history: stoppedCall("stopped", { type: "tool-search", state: "input-streaming" }) }));
    await waitFor(() => expect(toolRow()?.dataset.state).toBe("error"));
    expect(toolRow()?.dataset.error).toContain("не запускался");
  });

  it("недописанный вопрос виджетом остаётся скрытым", async () => {
    renderAgentChat(
      fakeChatServer({ history: stoppedCall("stopped", { type: "tool-ask_choice", state: "input-streaming", input: { question: "Какой тариф?", options: ["Базовый", "Про"] } }) }),
    );
    await waitFor(() => expect(document.querySelector('[data-kind="agent"]')).not.toBeNull());
    expect(toolRow()).toBeNull();
    expect(screen.queryByText(/Какой тариф/)).toBeNull();
  });

  describe("сервер не сказал, чем кончился ответ: ход может ещё идти, вызов не закрыт как «не запускался»", () => {
    const status = () => document.querySelector('[data-kind="agent"]')?.getAttribute("data-status");
    const unfinished = (state: string) => stoppedCall(state, { type: "tool-generate_images", state: "input-streaming" });

    async function orderingPictures(server: ReturnType<typeof fakeChatServer>) {
      renderAgentChat(server, { skin: imagesSkin, images, liveness: { reconnectDelaysMs: [0] } });
      const stream = await sendQuestion(server, "Нарисуй восемь картинок");
      stream.push({ type: "start", messageId: "a1", messageMetadata: { modelId: "m", providerId: "p" } });
      stream.push({ type: "tool-input-start", toolCallId: "g1", toolName: "generate_images" });
      stream.push({ type: "tool-input-delta", toolCallId: "g1", inputTextDelta: '{"prompt":"Восемь котов","count":8,"asp' });
      await waitFor(() => expect(pictures()?.dataset).toMatchObject({ items: "8", stopped: "false" }));
      return stream;
    }

    it("связь пропала, попытки кончились — вызов не закрыт; сервер вернулся и прервал ответ — закрыт", async () => {
      const server = fakeChatServer();
      const stream = await orderingPictures(server);
      server.state.down = true;
      act(() => stream.break());
      await waitFor(() => expect(status()).toBe("interrupted"));
      expect(pictures()?.dataset).toMatchObject({ items: "8", stopped: "false" });

      server.state.down = false;
      server.state.history = unfinished("interrupted");
      fireEvent.click(screen.getByRole("button", { name: "Повторить" }));
      await waitFor(() => expect(pictures()?.dataset).toMatchObject({ items: "0", stopped: "true" }));
    });

    it("сервер 30 с не отдал итог отсоединённого ответа — вызов не закрыт", async () => {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
      const server = fakeChatServer({ history: unfinished("streaming") });
      server.state.detachedAnswer = true;
      renderAgentChat(server, { skin: imagesSkin, images });
      for (let step = 0; step < 100 && !pictures(); step++) await act(() => vi.advanceTimersByTimeAsync(20));
      for (let second = 0; second < 32; second++) await act(() => vi.advanceTimersByTimeAsync(1_000));
      expect(status()).toBe("interrupted");
      expect(pictures()?.dataset).toMatchObject({ items: "8", stopped: "false" });
    });

    it("страница вернулась из кэша браузера и ждёт историю — вызов не закрыт", async () => {
      const server = fakeChatServer();
      await orderingPictures(server);
      server.state.hang.add("history");
      const asked = server.requestsTo("history").length;
      act(() => void window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true })));
      act(() => void window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true })));
      await waitFor(() => expect(server.requestsTo("history").length).toBeGreaterThan(asked));
      expect(status()).not.toBe("streaming");
      expect(pictures()?.dataset).toMatchObject({ items: "8", stopped: "false" });
    });
  });
});
