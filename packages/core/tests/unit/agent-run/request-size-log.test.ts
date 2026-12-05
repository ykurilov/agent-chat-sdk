import { describe, expect, it } from "vitest";
import { buildModelRequest } from "../../../src/agent-run/build-model-request";
import type { MessageAttachments } from "../../../src/attachments/message-attachments";
import type { AgentChatMessage } from "../../../src/conversation/types";
import { standardCatalog } from "../../../src/models/standard-catalog";

const photo = Buffer.alloc(300_000, 7).toString("base64");

/** Вложения, которые отдают модели две картинки по ~400 КБ в base64. */
const attachments = {
  prepareHistory: async ({ history }) =>
    history.map((message) => ({
      ...message,
      parts: message.parts.map((part) => (part.type === "file" ? { type: "file" as const, url: `data:image/jpeg;base64,${photo}`, mediaType: "image/jpeg", filename: "фото.jpg" } : part)),
    })),
} as MessageAttachments;

const withPhoto = (id: string, role: "user" | "assistant", text: string): AgentChatMessage => ({
  id,
  role,
  parts: role === "user" ? [{ type: "file", url: `attachment:${crypto.randomUUID()}`, mediaType: "image/jpeg", filename: "фото.jpg" }, { type: "text", text }] : [{ type: "text", text }],
});

describe("buildModelRequest: размер запроса в журнале сервера", () => {
  it("одна строка: байты запроса, число и вес картинок — без содержимого; в logInfo, не в logError", async () => {
    const lines: string[] = [];
    const errors: string[] = [];
    await buildModelRequest({
      catalog: standardCatalog,
      modelId: "deepseek-4.1-flash",
      providerId: "deepseek",
      chatId: "c1",
      instructions: "Ты помощник.",
      history: [withPhoto("u1", "user", "секретный текст"), withPhoto("a1", "assistant", "Вижу."), withPhoto("u2", "user", "ещё")],
      attachments,
      env: { DEEPSEEK_API_KEY: "k" },
      logError: (message) => errors.push(message),
      logInfo: (message) => lines.push(message),
    });
    expect(errors.filter((line) => line.startsWith("[размер запроса]"))).toEqual([]);
    const sizeLines = lines.filter((line) => line.startsWith("[размер запроса]"));
    expect(sizeLines).toHaveLength(1);
    const line = sizeLines[0]!;
    expect(line).toContain("чат=c1");
    expect(line).toContain("картинок=2");
    expect(line).toContain(`вес_картинок=${photo.length * 2}`);
    const bytes = Number(/ байт=(\d+)/.exec(line)?.[1]);
    expect(bytes).toBeGreaterThan(photo.length * 2);
    expect(bytes).toBeLessThan(photo.length * 2 + 10_000);
    expect(line).not.toContain("секретный");
    expect(line.length).toBeLessThan(300);
  });

  it("лёгкий текстовый запрос журнал не засоряет", async () => {
    const lines: string[] = [];
    await buildModelRequest({
      catalog: standardCatalog, modelId: "deepseek-4.1-flash", providerId: "deepseek", chatId: "c1", instructions: "Ты помощник.",
      history: [{ id: "u1", role: "user", parts: [{ type: "text", text: "привет" }] }],
      env: { DEEPSEEK_API_KEY: "k" },
      logError: (message) => lines.push(message),
      logInfo: (message) => lines.push(message),
    });
    expect(lines).toEqual([]);
  });
});
