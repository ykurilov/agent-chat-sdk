import type { ModelMessage } from "ai";
import { describe, expect, it } from "vitest";
import { buildModelRequest } from "../../../src/agent-run/build-model-request";
import { PAST_TOOL_IMAGE_NOTE, droppedPastImageWeight, withImageWeight } from "../../../src/agent-run/image-weight";
import type { MessageAttachments } from "../../../src/attachments/message-attachments";
import type { AgentChatMessage } from "../../../src/conversation/types";
import { standardCatalog } from "../../../src/models/standard-catalog";

type Part = AgentChatMessage["parts"][number];

/** Картинка человека так, как её отдают вложения: байты, вес и текст вместо неё. */
const markedImage = (name: string, weight: number) => ({
  type: "file" as const,
  mediaType: "image/png",
  filename: name,
  data: "AAAA",
  providerOptions: { agentChat: { image: { weight, note: `[нет ${name}]` } } },
});

const userWith = (name: string, weight: number): ModelMessage => ({ role: "user", content: [markedImage(name, weight), { type: "text", text: name }] });
const answer = (text = "Вижу."): ModelMessage => ({ role: "assistant", content: [{ type: "text", text }] });

/** Переписка из `count` вопросов с картинкой; последний — текущий ход. */
const conversation = (count: number, weight: number) => Array.from({ length: count }, (_, index) => [userWith(`фото-${index + 1}`, weight), ...(index < count - 1 ? [answer()] : [])]).flat();

const shown = (messages: ModelMessage[]) =>
  messages.flatMap((message) => (Array.isArray(message.content) ? message.content : []).filter((part) => part.type === "file").map((part) => (part as { filename: string }).filename));

describe("вес картинок в запросе: общий предел прошлых картинок", () => {
  it("граница двигается шагами в полпредела", () => {
    expect(droppedPastImageWeight(1000, 1000)).toBe(0);
    expect(droppedPastImageWeight(1001, 1000)).toBe(500);
    expect(droppedPastImageWeight(1500, 1000)).toBe(500);
    expect(droppedPastImageWeight(1501, 1000)).toBe(1000);
  });

  it("сверх предела старые картинки — текстом из пометки, текущая — на месте; пометки провайдеру не уходят", async () => {
    const messages = conversation(5, 1000);
    const result = await withImageWeight(messages, { turnStart: messages.length - 1, settings: { pastImagesBytes: 2000 } });
    // Прошлых 4000 при пределе 2000: скрыть 2000 — две самые старые.
    expect(shown(result)).toEqual(["фото-3", "фото-4", "фото-5"]);
    expect(result[0]!.content).toEqual([{ type: "text", text: "[нет фото-1]" }, { type: "text", text: "фото-1" }]);
    expect(JSON.stringify(result)).not.toContain("agentChat");
  });

  it("начало запроса стабильно: граница — редкими шагами, сообщение меняется не больше раза", async () => {
    const versions = new Map<number, Set<string>>();
    let moves = 0;
    let lastShown = -1;
    for (let count = 1; count <= 12; count++) {
      const messages = conversation(count, 600);
      const result = await withImageWeight(messages, { turnStart: messages.length - 1, settings: { pastImagesBytes: 2000 } });
      // Повтор — побайтно тот же.
      expect(JSON.stringify(await withImageWeight(messages, { turnStart: messages.length - 1, settings: { pastImagesBytes: 2000 } }))).toBe(JSON.stringify(result));
      result.forEach((message, index) => versions.set(index, (versions.get(index) ?? new Set()).add(JSON.stringify(message))));
      const hidden = count - shown(result).length;
      if (hidden !== lastShown && lastShown >= 0) moves++;
      lastShown = hidden;
    }
    for (const seen of versions.values()) expect(seen.size).toBeLessThanOrEqual(2);
    // 11 прошлых картинок по 600 при пределе 2000 (шаг 1000): сверх предела 5200 — шесть сдвигов за девять ходов, не каждый ход.
    expect(moves).toBeGreaterThan(0);
    expect(moves).toBeLessThanOrEqual(6);
  });

  it("картинка, которую хранилище не отдало, — текстом, но её вес в счёте: граница на месте", async () => {
    const messages = conversation(5, 1000);
    const unread: ModelMessage = { role: "user", content: [{ type: "text", text: "[Файл «фото-2» недоступен.]", providerOptions: { agentChat: { image: { weight: 1000 } } } }] };
    const withGap = [messages[0]!, messages[1]!, unread, ...messages.slice(3)];
    const settings = { pastImagesBytes: 2000 };
    const full = await withImageWeight(messages, { turnStart: messages.length - 1, settings });
    const gap = await withImageWeight(withGap, { turnStart: messages.length - 1, settings });
    expect(shown(gap)).toEqual(shown(full).filter((name) => name !== "фото-2"));
    expect(gap[2]!.content).toEqual([{ type: "text", text: "[Файл «фото-2» недоступен.]" }]);
  });

  it("без картинок — те же сообщения", async () => {
    const messages: ModelMessage[] = [{ role: "user", content: "привет" }, answer()];
    expect(await withImageWeight(messages, { turnStart: 2 })).toBe(messages);
  });
});

describe("вес картинок в запросе: картинки из результатов инструментов", () => {
  const screenshot = (id: string, bytes: Uint8Array): ModelMessage[] => [
    { role: "assistant", content: [{ type: "tool-call", toolCallId: id, toolName: "page_screenshot", input: {} }] },
    {
      role: "tool",
      content: [{
        type: "tool-result", toolCallId: id, toolName: "page_screenshot",
        output: { type: "content", value: [
          { type: "file", data: { type: "data", data: bytes }, mediaType: "image/png" },
          { type: "text", text: "[снимок страницы]", providerOptions: { agentChat: { toolImageFallback: true } } },
        ] },
      }],
    } as ModelMessage,
  ];
  const lightenCalls: number[] = [];
  const settings = {
    pastImagesBytes: 3000,
    lighten: async (image: { bytes: Uint8Array; mediaType: string }) => {
      lightenCalls.push(image.bytes.length);
      return { bytes: image.bytes.slice(0, image.bytes.length / 4), mediaType: "image/jpeg" };
    },
  };
  const items = (message: ModelMessage) => ((message.content as Array<{ output: { value: Array<Record<string, unknown>> } }>)[0]!).output.value;

  it("прошлые снимки облегчаются и входят в предел; свежий, на который модель ещё не ответила, — целиком", async () => {
    const history: ModelMessage[] = [
      { role: "user", content: "сравни страницы" },
      ...screenshot("c1", new Uint8Array(4000)),
      ...screenshot("c2", new Uint8Array(4000)),
      ...screenshot("c3", new Uint8Array(4000)),
      answer("Готово."),
      { role: "user", content: "ещё раз" },
      ...screenshot("c4", new Uint8Array(4000)),
    ];
    lightenCalls.length = 0;
    const result = await withImageWeight(history, { turnStart: 8, settings });
    // Три прошлых снимка облегчены до 1000 байт (base64 1336): вместе 4008 при пределе 3000 — скрыть шаг 1500, два старых.
    expect(items(result[2]!)[0]).toEqual({ type: "text", text: PAST_TOOL_IMAGE_NOTE });
    expect(items(result[4]!)[0]).toEqual({ type: "text", text: PAST_TOOL_IMAGE_NOTE });
    // Картинок в результате не осталось — запасной текст инструмента остаётся обычным текстом.
    expect(items(result[2]!)[1]).toEqual({ type: "text", text: "[снимок страницы]" });
    expect(items(result[6]!)[0]).toMatchObject({ type: "file", mediaType: "image/jpeg" });
    expect((items(result[6]!)[0]!.data as { data: Uint8Array }).data).toHaveLength(1000);
    // Последний снимок после последнего ответа модели — целиком.
    expect(items(result.at(-1)!)[0]).toMatchObject({ type: "file", mediaType: "image/png" });
    expect((items(result.at(-1)!)[0]!.data as { data: Uint8Array }).data).toHaveLength(4000);
    expect(lightenCalls).toHaveLength(3);
    expect(JSON.stringify(await withImageWeight(history, { turnStart: 8, settings }))).toBe(JSON.stringify(result));
  });

  it("шаги хода: разобранное начало запроса не трогается повторно (`from`)", async () => {
    const start: ModelMessage[] = [{ role: "user", content: "смотри" }, ...screenshot("c1", new Uint8Array(4000))];
    const step = [...start, ...screenshot("c2", new Uint8Array(4000))];
    lightenCalls.length = 0;
    const result = await withImageWeight(step, { turnStart: 0, from: start.length, settings });
    expect(result.slice(0, start.length)).toEqual(start);
    expect(lightenCalls).toEqual([]);
  });
});

describe("buildModelRequest: где начинается текущий ход", () => {
  const seenIds: Array<string[]> = [];
  const attachments = {
    prepareHistory: async ({ history, currentMessageIds }) => {
      seenIds.push([...(currentMessageIds ?? [])]);
      return history.map((message) => ({
        ...message,
        parts: message.parts.map((part): Part => (part.type === "file"
          ? { type: "file", url: "data:image/png;base64,AAAA", mediaType: "image/png", filename: part.filename!, providerMetadata: { agentChat: { image: { weight: 1000, note: `[нет ${part.filename}]` } } } }
          : part)),
      }));
    },
    imageWeight: { pastImagesBytes: 500 },
  } as MessageAttachments;
  const photo = (id: string, name: string): AgentChatMessage => ({ id, role: "user", parts: [{ type: "file", url: `attachment:${crypto.randomUUID()}`, mediaType: "image/png", filename: name }, { type: "text", text: name }] });
  const reply = (id: string): AgentChatMessage => ({ id, role: "assistant", parts: [{ type: "text", text: "Вижу." }] });
  const staff = (id: string): AgentChatMessage => ({ id, role: "user", parts: [{ type: "data-agent-notice", data: { notices: [{ kind: "staff", title: "Сейчас подскажу", staffName: "Ольга" }], deliveryKey: id, wakeAgent: false } } as Part] });
  const build = async (history: AgentChatMessage[], answerId?: string) => {
    seenIds.length = 0;
    const request = await buildModelRequest({
      catalog: standardCatalog, modelId: "deepseek-4.1-flash", providerId: "deepseek", chatId: "c1", instructions: "Ты помощник.",
      history, attachments, env: { DEEPSEEK_API_KEY: "k" }, ...(answerId && { answerId }),
    });
    return { ids: seenIds[0]!, shown: shown(request.messages), text: JSON.stringify(request.messages) };
  };

  it("картинка текущего вопроса не скрывается, прошлая сверх предела — пометкой", async () => {
    const { ids, shown: names, text } = await build([photo("u1", "старое"), reply("a1"), photo("u2", "новое")]);
    expect(ids).toEqual(["u2"]);
    expect(names).toEqual(["новое"]);
    expect(text).toContain("[нет старое]");
    expect(text).not.toContain("agentChat");
  });

  it("служебное сообщение после вопроса (реплика сотрудника) границу не сдвигает", async () => {
    const { ids, shown: names } = await build([photo("u1", "старое"), reply("a1"), photo("u2", "новое"), staff("s1")]);
    expect(new Set(ids)).toEqual(new Set(["u2", "s1"]));
    expect(names).toEqual(["новое"]);
  });

  it("фоновый ход без нового вопроса: старая картинка не «текущая»", async () => {
    const { ids, shown: names } = await build([photo("u1", "старое"), reply("a1")], "a-background");
    expect(ids).toEqual([]);
    expect(names).toEqual([]);
  });

  it("продолжение ответа (`answerId`) — тот же ход: картинка вопроса текущая", async () => {
    const { ids, shown: names } = await build([photo("u1", "старое"), reply("a1")], "a1");
    expect(ids).toEqual(["u1"]);
    expect(names).toEqual(["старое"]);
  });
});
