import { describe, expect, it } from "vitest";
import { toInboundUpdates as maxUpdates } from "../src/max/max-inbound";
import { toInboundUpdates as telegramUpdates } from "../src/telegram/telegram-inbound";
import { toInboundUpdates as vkUpdates } from "../src/vk/vk-inbound";

// Время сообщения человека от канала (`InboundUpdate.sentAt`, мс): по нему шлюз отличает устаревшее сообщение от нового.

const SECONDS = 1_800_000_000;

describe("sentAt входящего сообщения", () => {
  it("Telegram: message.date в секундах → мс; без даты поля нет", async () => {
    const message = { message_id: 1, chat: { id: 100, type: "private" }, from: { id: 100, first_name: "Анна" }, text: "Привет" };
    const bot = { botId: "1", username: "bot" };
    expect(telegramUpdates({ update_id: 1, message: { ...message, date: SECONDS } } as never, bot)[0]?.sentAt).toBe(SECONDS * 1000);
    expect(telegramUpdates({ update_id: 2, message } as never, bot)[0]).not.toHaveProperty("sentAt");
  });

  it("VK: message.date в секундах → мс; без даты поля нет", async () => {
    const bot = { groupId: 1, nameOf: async () => "Анна" };
    const message = { peer_id: 100, from_id: 100, text: "Привет" };
    expect((await vkUpdates({ type: "message_new", event_id: "a", object: { message: { ...message, date: SECONDS } } }, bot as never))[0]?.sentAt).toBe(SECONDS * 1000);
    expect((await vkUpdates({ type: "message_new", event_id: "b", object: { message } }, bot as never))[0]).not.toHaveProperty("sentAt");
  });

  it("MAX: message.timestamp уже в мс; без него поля нет", () => {
    const message = { sender: { user_id: 100, name: "Анна" }, recipient: { chat_id: 5, chat_type: "dialog" }, body: { mid: "m1", text: "Привет" } };
    expect(maxUpdates({ update_type: "message_created", message: { ...message, timestamp: SECONDS * 1000 } }, { botName: "bot" })[0]?.sentAt).toBe(SECONDS * 1000);
    expect(maxUpdates({ update_type: "message_created", message }, { botName: "bot" })[0]).not.toHaveProperty("sentAt");
  });
});
