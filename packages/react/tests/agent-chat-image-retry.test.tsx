// @vitest-environment jsdom
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { ImagesClient } from "../src/agent-chat-extensions";
import type { ChatSkin, GeneratedImagesView } from "../src/skin-contract";
import { renderAgentChat, sendQuestion, setupChatDom } from "./support/chat-dom";
import { fakeChatServer } from "./support/fake-chat-server";
import type { HistoryMessage } from "./support/fake-chat-server";
import { stubSkin } from "./support/stub-skin";

setupChatDom();

/** Клиент-заглушка: одно место с номером 2, состояние — из повтора. */
const images: ImagesClient = {
  toolName: "generate_images",
  describe: ({ part, retry }) => {
    const place = retry?.places.find((item) => item.number === 2);
    const done = part.state === "output-available" && (part.output as { ready?: boolean }).ready === true;
    const start = retry?.start;
    return {
      ordered: 1,
      aspectRatio: "1:1",
      stopped: false,
      items: done
        ? [{ state: "ready", key: "img-2", src: "/img-2", alt: "кот", onOpen: () => undefined }]
        : place?.state === "running"
          ? [{ state: "loading", key: "g1:2" }]
          : [{ state: "failed", key: "g1:2", reason: place?.reason ?? "сбой", ...(start && { onRetry: () => start(2) }) }],
    };
  },
};
function GeneratedImages({ items }: GeneratedImagesView) {
  return (
    <div>
      {items.map((item) => (
        <span key={item.key} data-place={item.state}>
          {item.state === "failed" && item.reason}
          {item.state === "failed" && item.onRetry && <button onClick={item.onRetry}>заново</button>}
        </span>
      ))}
    </div>
  );
}
const skin: ChatSkin = { ...stubSkin, GeneratedImages };

const history = (call: Record<string, unknown> = {}, metadata: Record<string, unknown> = {}): HistoryMessage[] => [
  { id: "u1", role: "user", parts: [{ type: "text", text: "нарисуй" }] },
  {
    id: "m1",
    role: "assistant",
    parts: [{ type: "tool-generate_images", toolCallId: "g1", state: "output-available", input: {}, output: {}, ...call }, { type: "text", text: "Готово", state: "done" }],
    metadata: { status: "complete", ...metadata },
  },
];
const running = { imageRetries: [{ toolCallId: "g1", number: 2, state: "running" }] };
const place = () => document.querySelector("[data-place]")?.getAttribute("data-place");

function open(messages = history(), change: (server: ReturnType<typeof fakeChatServer>) => void = () => undefined) {
  const server = fakeChatServer({ history: messages });
  server.state.imageRetry = true;
  server.state.watch = true;
  change(server);
  renderAgentChat(server, { skin, images });
  return server;
}

describe("AgentChat: повтор одной картинки", () => {
  it("нажатие сразу показывает «рисуется»; двойное нажатие — один запрос; событие приносит картинку", async () => {
    const server = open();
    const button = await screen.findByRole("button", { name: "заново" });
    server.state.history = history({}, running);
    act(() => {
      fireEvent.click(button);
      fireEvent.click(button);
    });
    expect(place()).toBe("loading");
    await waitFor(() => expect(server.requestsTo("imageRetry")).toEqual([{ method: "POST", url: "/api/chat/c1/messages/m1/image-retry", body: { toolCallId: "g1", number: 2 } }]));
    await waitFor(() => expect(server.watches.length).toBeGreaterThan(0));
    expect(place()).toBe("loading");

    server.state.history = history({ output: { ready: true } });
    act(() => server.emit({ type: "image-retry-changed", messageId: "m1" }));
    await waitFor(() => expect(place()).toBe("ready"));
  });

  it("повтор кончился раньше, чем пришёл ответ на нажатие: события уже прошли, картинка всё равно появляется", async () => {
    const server = open();
    const button = await screen.findByRole("button", { name: "заново" });
    await waitFor(() => expect(server.watches.length).toBeGreaterThan(0));
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    server.state.history = history({ output: { ready: true } });
    act(() => {
      fireEvent.click(button);
      // Чтения по этим событиям застают ленту до ответа на нажатие.
      server.emit({ type: "image-retry-changed", messageId: "m1" });
      server.emit({ type: "image-retry-changed", messageId: "m1" });
    });
    await waitFor(() => expect(server.requestsTo("imageRetry")).toHaveLength(1));
    await waitFor(() => expect(place()).toBe("ready"));
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    expect(place()).toBe("ready");
  });

  it("идущий повтор виден после перезагрузки, и без событий итог приходит сам", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const server = open(history({}, running), ({ state }) => { state.watch = false; });
      await waitFor(() => expect(place()).toBe("loading"));
      server.state.history = history({}, { imageRetries: [{ toolCallId: "g1", number: 2, state: "failed", reason: "снова сбой", retryable: true }] });
      await act(() => vi.advanceTimersByTimeAsync(6000));
      await waitFor(() => expect(screen.getByText("снова сбой")).toBeTruthy());
      const reads = server.requestsTo("history").length;
      await act(() => vi.advanceTimersByTimeAsync(20_000));
      expect(server.requestsTo("history")).toHaveLength(reads);
    } finally {
      vi.useRealTimers();
    }
  });

  it("поток событий открыт — история не опрашивается; повтор упавшего сервера снимается, когда вышел его срок", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const server = open(history({}, { imageRetries: [{ ...running.imageRetries[0], expiresAfterMs: 90_000 }] }));
      await waitFor(() => expect(place()).toBe("loading"));
      await waitFor(() => expect(server.watches.length).toBeGreaterThan(0));
      await act(() => vi.advanceTimersByTimeAsync(1000));
      const reads = server.requestsTo("history").length;
      await act(() => vi.advanceTimersByTimeAsync(20_000));
      expect(server.requestsTo("history")).toHaveLength(reads);
      server.state.history = history();
      for (let i = 0; i < 9; i++) {
        act(() => server.emit({ type: "tasks-changed" }));
        await act(() => vi.advanceTimersByTimeAsync(10_000));
      }
      await waitFor(() => expect(place()).toBe("failed"));
    } finally {
      vi.useRealTimers();
    }
  });

  it("поток событий оборвался и не открывается — история опрашивается", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const server = open(history({}, running));
      await waitFor(() => expect(server.watches.length).toBeGreaterThan(0));
      await act(() => vi.advanceTimersByTimeAsync(1000));
      server.state.watch = false;
      server.state.history = history({ output: { ready: true } });
      await act(async () => server.watches.at(-1)!.end());
      await act(() => vi.advanceTimersByTimeAsync(6000));
      await waitFor(() => expect(place()).toBe("ready"));
    } finally {
      vi.useRealTimers();
    }
  });

  it("лимит расходов исчерпан — место снова со сбоем, экран говорит о лимите", async () => {
    const server = fakeChatServer({ history: history() });
    server.state.imageRetry = true;
    server.state.refuse.imageRetry = { status: 429, kind: "spending_limit_reached", body: { error: { kind: "spending_limit_reached", scope: "user", period: "day", resetsAt: null } } };
    renderAgentChat(server, { skin, images, spendingLimits: true });
    fireEvent.click(await screen.findByRole("button", { name: "заново" }));
    await waitFor(() => expect(server.requestsTo("imageRetry")).toHaveLength(1));
    await waitFor(() => expect(place()).toBe("failed"));
    await waitFor(() => expect(document.querySelector('[data-kind="spending-notice"]')!.getAttribute("data-state")).toBe("exhausted"));
  });

  it("клиент картинок получает предел и все вызовы ответа", async () => {
    const seen = vi.fn();
    const server = fakeChatServer({ history: history() });
    Object.assign(server.state, { imageRetry: true, imageRetryLimit: 4 });
    renderAgentChat(server, { skin, images: { ...images, describe: (call) => (seen(call.retry?.limit), images.describe(call)) } });
    await screen.findByRole("button", { name: "заново" });
    expect(seen).toHaveBeenLastCalledWith({ maxImages: 4, calls: [expect.objectContaining({ toolCallId: "g1" })] });
  });

  it("сервер отказал — место снова со сбоем и повтором, причина отказа приложения видна", async () => {
    const server = open(history(), ({ state }) => {
      state.refuse.imageRetry = { status: 403, kind: "turn_refused", body: { error: { kind: "turn_refused", code: "no_money", message: "Пополните счёт" } } };
    });
    fireEvent.click(await screen.findByRole("button", { name: "заново" }));
    expect(place()).toBe("loading");
    await screen.findByRole("button", { name: "заново" });
    await screen.findByText("Пополните счёт");
    expect(server.requestsTo("imageRetry")).toHaveLength(1);
  });

  it("агент ещё дописывает ответ — повтора нет, закончил — есть", async () => {
    const server = open([]);
    const stream = await sendQuestion(server, "нарисуй");
    act(() => {
      stream.push({ type: "start", messageId: "m1" });
      stream.push({ type: "tool-input-available", toolCallId: "g1", toolName: "generate_images", input: {} });
      stream.push({ type: "tool-output-available", toolCallId: "g1", output: {} });
      stream.push({ type: "text-start", id: "t" });
      stream.push({ type: "text-delta", id: "t", delta: "Смотрю" });
    });
    await screen.findByText("Смотрю");
    expect(place()).toBe("failed");
    expect(screen.queryByRole("button", { name: "заново" })).toBeNull();
    act(() => stream.finish());
    expect(await screen.findByRole("button", { name: "заново" })).toBeTruthy();
  });

  it("старый сервер, нет права, чат закрыт — повтора нет", async () => {
    const cases: Array<(server: ReturnType<typeof fakeChatServer>) => void> = [
      ({ state }) => { state.imageRetry = false; },
      ({ state }) => { state.capabilities = { retry: false }; },
      ({ state }) => { state.closed = { code: "done", message: "Закрыто" }; },
    ];
    for (const change of cases) {
      const server = fakeChatServer({ history: history() });
      server.state.imageRetry = true;
      change(server);
      const { unmount } = renderAgentChat(server, { skin, images });
      await waitFor(() => expect(place()).toBe("failed"));
      expect(screen.queryByRole("button", { name: "заново" })).toBeNull();
      unmount();
    }
  });
});
