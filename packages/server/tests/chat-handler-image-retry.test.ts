import { SpendingLimitReachedError } from "@ykurilov/agent-chat-core";
import type { ImageRetry } from "@ykurilov/agent-chat-core";
import { describe, expect, it } from "vitest";
import { newStoredMessage } from "../../core/src/conversation/types";
import { createTestChat } from "./support/test-chat";

const imageRetry = (draws: number[]): ImageRetry => ({
  toolName: "generate_images",
  timeoutMs: 60_000,
  placeState: (_call, number) => (number === 1 ? "ready" : number === 2 ? "retryable" : number === 3 ? "final" : "none"),
  draw: ({ number }) => {
    draws.push(number);
    return new Promise(() => undefined);
  },
});

async function fixture(options: Parameters<typeof createTestChat>[0] = {}) {
  const draws: number[] = [];
  const chat = createTestChat({ imageRetry: imageRetry(draws), ...options });
  const chatId = await chat.createChat();
  await chat.storage.insertMessage(newStoredMessage({ id: "u1", chatId, role: "user", parts: [{ type: "text", text: "Вопрос" }] }));
  const call = { type: "tool-generate_images", toolCallId: "g1", state: "output-available", input: { prompt: "Маяк" }, output: { создано: 1 } };
  await chat.storage.insertMessage(newStoredMessage({ id: "a1", chatId, parentId: "u1", role: "assistant", parts: [call as never] }));
  const request = (path: string, init: RequestInit = {}, user = "anna") =>
    chat.handler.fetch(new Request(`http://test.local/api/chat/${chatId}${path}`, { ...init, headers: { "x-user": user, "content-type": "application/json" } }));
  const retry = (body: unknown, user?: string, messageId = "a1") => request(`/messages/${messageId}/image-retry`, { method: "POST", body: JSON.stringify(body) }, user);
  return { ...chat, chatId, draws, request, retry };
}

describe("POST {chat}/messages/{messageId}/image-retry", () => {
  it("начинает повтор (202); второе нажатие видит идущий и не рисует второй раз", async () => {
    const f = await fixture();
    const first = await f.retry({ toolCallId: "g1", number: 2 });
    expect(first.status).toBe(202);
    expect(await first.json()).toEqual({ status: "started" });
    expect(await (await f.retry({ toolCallId: "g1", number: 2 })).json()).toEqual({ status: "running" });
    expect(f.draws).toEqual([2]);
    const history = (await (await f.request("")).json()) as { imageRetry?: boolean; messages: Array<{ metadata?: { imageRetries?: unknown } }> };
    expect(history.imageRetry).toBe(true);
    expect(history.messages.at(-1)!.metadata!.imageRetries).toEqual([{ toolCallId: "g1", number: 2, state: "running", expiresAfterMs: 90_000 }]);
  });

  it("неверное тело — 400, нет места или чужой чат — 404, повтор бесполезен — 409, нет права — 403", async () => {
    const f = await fixture();
    for (const body of [null, {}, { toolCallId: "g1" }, { toolCallId: "", number: 2 }, { toolCallId: "g1", number: 0 }, { toolCallId: "g1", number: 1.5 }]) {
      expect((await f.retry(body)).status).toBe(400);
    }
    expect((await f.retry({ toolCallId: "нет", number: 2 })).status).toBe(404);
    expect((await f.retry({ toolCallId: "g1", number: 2 }, "boris")).status).toBe(404);
    const useless = await f.retry({ toolCallId: "g1", number: 3 });
    expect(useless.status).toBe(409);
    expect(await useless.json()).toEqual({ error: { kind: "image_retry", reason: "not_retryable" } });
    const denied = await fixture({ chatCapabilities: () => ({ retry: false }) });
    expect((await denied.retry({ toolCallId: "g1", number: 2 })).status).toBe(403);
    expect([...f.draws, ...denied.draws]).toEqual([]);
  });

  it("лимит расходов исчерпан — 429, как у обычного хода", async () => {
    const limits = {
      assertWithinLimit: async () => {
        throw new SpendingLimitReachedError({ scope: "user", period: "day", resetsAt: null });
      },
    };
    const f = await fixture({ limits: limits as never });
    const refused = await f.retry({ toolCallId: "g1", number: 2 });
    expect(refused.status).toBe(429);
    expect(await refused.json()).toMatchObject({ error: { kind: "spending_limit_reached" } });
    expect(f.draws).toEqual([]);
  });

  it("повтор не подключён — адреса нет и история его не заявляет", async () => {
    const f = await fixture({ imageRetry: undefined });
    expect((await f.retry({ toolCallId: "g1", number: 2 })).status).toBe(404);
    expect(await (await f.request("")).json()).not.toHaveProperty("imageRetry");
  });

  it("сжатая история везёт вызов картинок целиком: повтор не заставляет соседей догружаться", async () => {
    const f = await fixture();
    const history = (await (await f.request("?history=compact")).json()) as { messages: Array<{ parts: Array<Record<string, unknown>> }> };
    expect(history.messages.at(-1)!.parts[0]).toMatchObject({ input: { prompt: "Маяк" }, output: { создано: 1 } });
  });
});
