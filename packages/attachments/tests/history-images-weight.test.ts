import { droppedPastImageWeight } from "@ykurilov/agent-chat-core";
import type { AgentChatMessage, ModelProfile } from "@ykurilov/agent-chat-core";
import sharp from "sharp";
import { beforeAll, describe, expect, it } from "vitest";
import { createAttachments } from "../src/create-attachments";
import { lightenImage } from "../src/fit-image";
import { resolveImagesForBlindModels } from "../src/images-for-blind-models";
import { createLimitedQueue } from "../src/limited-queue";
import { createMemoryAttachmentStorage } from "../src/memory-attachment-storage";
import { createImagePlans, createImageWeights, lightenToolImage, pastImageNote, prepareHistory } from "../src/prepare-history";
import type { StoredAttachment } from "../src/attachment-storage";

const seeing = { id: "see", acceptsImages: true } as ModelProfile;
const base = { chatId: "chat-1", ownerId: "anna", createdAt: "2026-01-01T00:00:00.000Z", attached: true, kind: "image" as const };
const MB = 1024 * 1024;

/** Фото «с телефона»: шум не сжимается, как и настоящие снимки, — тяжёлый JPEG. Одно зерно — одни и те же байты. */
async function heavyPhoto(seed: number, width = 2000, height = 1500): Promise<Uint8Array> {
  const pixels = Buffer.alloc(width * height * 3);
  let state = seed;
  for (let index = 0; index < pixels.length; index++) {
    state = (Math.imul(state, 1103515245) + 12345) >>> 0;
    pixels[index] = state >>> 24;
  }
  return new Uint8Array(await sharp(pixels, { raw: { width, height, channels: 3 } }).jpeg({ quality: 85 }).toBuffer());
}

const photos: Uint8Array[] = [];
beforeAll(async () => {
  for (let seed = 1; seed <= 12; seed++) photos.push(await heavyPhoto(seed));
}, 60_000);

async function chat() {
  const storage = createMemoryAttachmentStorage();
  const images: StoredAttachment[] = [];
  for (const [index, bytes] of photos.entries()) {
    const item = { ...base, id: crypto.randomUUID(), name: `фото-${index + 1}.jpg`, mediaType: "image/jpeg", size: bytes.length };
    await storage.save(item, bytes);
    images.push(item);
  }
  const ref = (item: StoredAttachment) => ({ type: "file" as const, url: `attachment:${item.id}`, mediaType: item.mediaType, filename: item.name });
  /** Переписка: в каждом вопросе человека по одной картинке, на каждый — ответ агента. */
  const history = (count: number): AgentChatMessage[] =>
    images.slice(0, count).flatMap((item, index): AgentChatMessage[] => [
      { id: `u${index}`, role: "user", parts: [ref(item), { type: "text", text: `Вот фото ${index + 1}` }] },
      ...(index < count - 1 ? [{ id: `a${index}`, role: "assistant" as const, parts: [{ type: "text" as const, text: "Вижу." }] }] : []),
    ]);
  return { storage, images, ref, history };
}

type FilePart = Extract<AgentChatMessage["parts"][number], { type: "file" }> & { providerMetadata?: { agentChat?: { image?: { weight: number; note?: string } } } };
const imageParts = (messages: AgentChatMessage[]) =>
  messages.flatMap((message) => message.parts.filter((part): part is FilePart => part.type === "file"));
const imageBytes = (url: string) => Buffer.from(url.slice(url.indexOf(",") + 1), "base64");
const markOf = (part: FilePart) => part.providerMetadata!.agentChat!.image!;
const longSide = async (part: FilePart) => {
  const meta = await sharp(imageBytes(part.url)).metadata();
  return Math.max(meta.width!, meta.height!);
};

describe("вес картинок истории: что вложения отдают ядру", () => {
  it("12 тяжёлых фото: прошлые облегчены, вместе с пределом ядра запрос не растёт с числом фото", async () => {
    expect(photos.reduce((sum, bytes) => sum + bytes.length, 0)).toBeGreaterThan(10 * MB);
    const { storage, history } = await chat();
    const prepared = await prepareHistory({ storage, chatId: "chat-1", history: history(12), model: { profile: seeing, providerId: "p" }, imagePlans: createImagePlans(256 * MB) });
    const parts = imageParts(prepared);
    const past = parts.slice(0, -1).map((part) => markOf(part).weight);
    // Вес в пометке — точный вес копии в запросе (base64).
    for (const part of parts) expect(markOf(part).weight).toBe(part.url.length - part.url.indexOf(",") - 1);
    const total = past.reduce((sum, weight) => sum + weight, 0);
    const kept = total - droppedPastImageWeight(total, 4 * MB);
    expect(kept + markOf(parts.at(-1)!).weight).toBeLessThan(9 * MB);
  }, 60_000);

  it("текущая картинка — как загружена и без текста замены; прошлая — облегчённой, с пометкой на случай предела", async () => {
    const { storage, history } = await chat();
    const prepared = await prepareHistory({ storage, chatId: "chat-1", history: history(2), model: { profile: seeing, providerId: "p" } });
    const [past, current] = imageParts(prepared);
    expect(imageBytes(current!.url)).toEqual(Buffer.from(photos[1]!));
    expect(markOf(current!).note).toBeUndefined();
    expect(await longSide(past!)).toBe(1024);
    expect(imageBytes(past!.url).length).toBeLessThan(photos[0]!.length / 2);
    expect(markOf(past!).note).toBe(pastImageNote("фото-1.jpg"));
    expect(markOf(past!).note).toBe("[Картинка «фото-1.jpg» из прошлых сообщений не показана: картинок в переписке слишком много.]");
  });

  it("с инструментом просмотра текст замены — плашка с номером вложения", async () => {
    const { storage, images, history } = await chat();
    const blind = resolveImagesForBlindModels({ toolName: "view_image" });
    const prepared = await prepareHistory({ storage, chatId: "chat-1", history: history(2), model: { profile: seeing, providerId: "p" }, imagesForBlindModels: blind });
    expect(markOf(imageParts(prepared)[0]!).note).toBe(`[Картинка «фото-1.jpg», вложение ${images[0]!.id}. Посмотреть: view_image.]`);
  });

  it("текущий ход задаёт ядро: служебное сообщение после вопроса его не сдвигает, пустой набор — текущего хода нет", async () => {
    const { storage, history } = await chat();
    const withNote: AgentChatMessage[] = [...history(2), { id: "note", role: "user", parts: [{ type: "text", text: "[служебная заметка]" }] }];
    const run = (currentMessageIds: ReadonlySet<string>) =>
      prepareHistory({ storage, chatId: "chat-1", history: withNote, model: { profile: seeing, providerId: "p" }, currentMessageIds });
    const [, current] = imageParts(await run(new Set(["u1", "note"])));
    expect(imageBytes(current!.url)).toEqual(Buffer.from(photos[1]!));
    const background = imageParts(await run(new Set()));
    for (const part of background) expect(await longSide(part)).toBe(1024);
  });

  it("картинки текущего хода тяжелее `currentImagesBytes` — облегчаются все разом", async () => {
    const { storage, images, ref } = await chat();
    const many: AgentChatMessage[] = [{ id: "u", role: "user", parts: images.slice(0, 4).map(ref) }];
    const run = (currentImagesBytes: number) =>
      prepareHistory({ storage, chatId: "chat-1", history: many, model: { profile: seeing, providerId: "p" }, imageLimits: { side: 1024, currentImagesBytes } });
    for (const part of imageParts(await run(100 * MB))) expect(await longSide(part)).toBe(2000);
    for (const part of imageParts(await run(2 * MB))) {
      expect(await longSide(part)).toBe(1024);
      expect(markOf(part).note).toBeUndefined();
    }
  });

  it("облегчение не зависит от кэша: холодный кэш даёт те же байты", async () => {
    const { storage, history } = await chat();
    const run = () => prepareHistory({ storage, chatId: "chat-1", history: history(3), model: { profile: seeing, providerId: "p" }, imagePlans: createImagePlans(256 * MB), imageWeights: createImageWeights() });
    expect(JSON.stringify(await run())).toBe(JSON.stringify(await run()));
  }, 60_000);

  it("хранилище на миг не отдало картинку — текст с прежним весом: граница предела не сдвигается", async () => {
    const { storage, history } = await chat();
    const imageWeights = createImageWeights();
    const run = () => prepareHistory({ storage, chatId: "chat-1", history: history(2), model: { profile: seeing, providerId: "p" }, imagePlans: createImagePlans(0), imageWeights });
    const before = markOf(imageParts(await run())[0]!).weight;
    const flaky = { ...storage, readBytes: async () => undefined };
    const [first] = await prepareHistory({ storage: flaky, chatId: "chat-1", history: history(2), model: { profile: seeing, providerId: "p" }, imagePlans: createImagePlans(0), imageWeights });
    expect(first!.parts[0]).toEqual({ type: "text", text: "[Файл «фото-1.jpg» недоступен.]", providerMetadata: { agentChat: { image: { weight: before } } } });
  });

  it("ужатия идут через общую очередь", async () => {
    const { storage, history } = await chat();
    let running = 0;
    let most = 0;
    const queue = createLimitedQueue(1);
    const counted: typeof queue = (action) => queue(async () => {
      most = Math.max(most, ++running);
      try {
        return await action();
      } finally {
        running--;
      }
    });
    await prepareHistory({ storage, chatId: "chat-1", history: history(4), model: { profile: seeing, providerId: "p" }, imagePlans: createImagePlans(256 * MB), imageFits: counted });
    expect(most).toBe(1);
  }, 60_000);

  it("картинка инструмента: облегчённая копия, повтор — те же байты из кэша", async () => {
    const context = { imagePlans: createImagePlans(256 * MB), queue: createLimitedQueue(1), side: 1024 };
    const first = await lightenToolImage({ bytes: photos[0]!, mediaType: "image/jpeg" }, context);
    expect(Math.max((await sharp(first!.bytes).metadata()).width!, 0)).toBe(1024);
    const cold = await lightenToolImage({ bytes: photos[0]!, mediaType: "image/jpeg" }, { ...context, imagePlans: createImagePlans(256 * MB) });
    expect(Buffer.from(cold!.bytes)).toEqual(Buffer.from(first!.bytes));
    expect(await lightenToolImage({ bytes: new Uint8Array([1, 2, 3]), mediaType: "image/png" }, context)).toBeNull();
  });

  it("прозрачная картинка остаётся прозрачной: тяжёлая — WebP с альфой", async () => {
    const pixels = Buffer.alloc(1600 * 1600 * 4);
    let state = 7;
    for (let index = 0; index < pixels.length; index++) {
      state = (Math.imul(state, 1103515245) + 12345) >>> 0;
      pixels[index] = index % 4 === 3 ? (index % 8 === 3 ? 0 : 255) : state >>> 24;
    }
    const png = new Uint8Array(await sharp(pixels, { raw: { width: 1600, height: 1600, channels: 4 } }).png().toBuffer());
    const light = await lightenImage(png, "image/png", 1024);
    expect(light!.mediaType).toBe("image/webp");
    expect((await sharp(light!.bytes).metadata()).hasAlpha).toBe(true);
  });

  it("createAttachments берёт сторону из limits и проверяет пределы", async () => {
    const { storage, history } = await chat();
    const attachments = createAttachments({ storage, limits: { pastImageSide: 640 } });
    const prepared = await attachments.prepareHistory({ chatId: "chat-1", history: history(2), model: { profile: seeing, providerId: "p" } });
    expect(await longSide(imageParts(prepared)[0]!)).toBe(640);
    expect(attachments.imageWeight?.pastImagesBytes).toBe(4 * MB);
    for (const bad of [0, -1, 1.5, Number.NaN, "1024" as unknown as number]) {
      expect(() => createAttachments({ storage, limits: { pastImageSide: bad } })).toThrow(/limits\.pastImageSide: нужно положительное целое число/);
    }
    expect(() => createAttachments({ storage, limits: { pastImagesBytes: 0 } })).toThrow(/limits\.pastImagesBytes/);
    expect(() => createAttachments({ storage, limits: { currentImagesBytes: -5 } })).toThrow(/limits\.currentImagesBytes/);
  });
});
