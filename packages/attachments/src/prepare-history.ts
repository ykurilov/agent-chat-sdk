import { CHAT_IMAGE_NUMBER_PART, chatImageReferences, modelAcceptsImages } from "@ykurilov/agent-chat-core";
import type { AgentChatMessage, ModelProfile } from "@ykurilov/agent-chat-core";
import { isAttachmentId } from "./attachment-storage";
import { createHash } from "node:crypto";
import { fitImageForModel, lightenImage } from "./fit-image";
import type { LimitedQueue } from "./limited-queue";
import { base64Length } from "./image-limits";
import { createImagePlanCache } from "./image-plan-cache";
import type { ResolvedImagesForBlindModels } from "./images-for-blind-models";
import type { ImagePlan, ImagePlanCache } from "./image-plan-cache";
import { defaultAttachmentLimits } from "./limits";
import type { AttachmentStorage, StoredAttachment } from "./attachment-storage";

type Part = AgentChatMessage["parts"][number];

const PREFIX = "attachment:";

/** Имя для текста запроса: без кавычек, скобок и управляющих символов, чтобы оно не ломало разметку блока. */
export function safeName(name: string): string {
  return name.replace(/[\u0000-\u001f\u007f\u200e\u200f\u202a-\u202e\u2066-\u2069"<>]/g, " ").slice(0, 200).trim();
}

/** Имя для плашки: ещё и без «ёлочек» и квадратных скобок, которыми плашка размечена. */
function markerName(name: string): string {
  return safeName(name.replace(/[«»[\]]/g, " "));
}

function unavailable(name: unknown): Part {
  const shown = typeof name === "string" ? safeName(name) : "";
  return { type: "text", text: shown ? `[Файл «${shown}» недоступен.]` : "[Файл недоступен.]" };
}

function textBlock(record: StoredAttachment): Part {
  // Закрывающий тег внутри файла (в любом регистре) обезврежен: содержимое файла — данные, а не разметка запроса.
  const body = (record.extractedText ?? "").replace(/<\/(attachment)/gi, "<\\/$1");
  const note = record.textTruncated ? "\n[Текст файла обрезан: показано начало.]" : "";
  return { type: "text", text: `<attachment name="${safeName(record.name)}" type="${record.mediaType}">\n${body}${note}\n</attachment>` };
}

/** Решений по картинкам (без копий они крошечные). */
const MAX_IMAGE_PLANS = 10_000;

/**
 * Решения по картинкам: старая картинка (загружена до уменьшения) иначе перекодировалась бы в каждом шаге каждого
 * хода. Ключ — id и размер записи: байты вложения не меняются. Копия хранится только у уменьшенных; предел — по памяти
 * копий (`limits.imageCacheBytes`), а не по числу: чат с десятками старых картинок не вытесняет их по кругу.
 */
export function createImagePlans(maxCopyBytes: number): ImagePlanCache {
  return createImagePlanCache({ maxPlans: MAX_IMAGE_PLANS, maxCopyBytes });
}

/** Кэш для `prepareHistory` без своего: по умолчанию из лимитов. */
const sharedImagePlans = createImagePlans(defaultAttachmentLimits.imageCacheBytes);

/** Как картинка уходит модели: целиком или облегчённой копией с длинной стороной `side`. */
type ImageVariant = { kind: "full" } | { kind: "light"; side: number };

/** Пространство служебных пометок ядра в `providerMetadata`: ядро снимает его до отправки провайдеру. */
const CORE_NAMESPACE = "agentChat";

/** Пометка картинки для ядра: вес в запросе (base64) и текст вместо неё, если она не влезет в предел прошлых картинок. */
export interface ImageWeightMark {
  weight: number;
  note?: string;
}

const markOf = (mark: ImageWeightMark) => ({ [CORE_NAMESPACE]: { image: { ...mark } } });

/** Сколько весов картинок помнить (крошечные числа): картинка, которую хранилище на миг не отдало, весит как раньше. */
const MAX_REMEMBERED_WEIGHTS = 10_000;

/** Последний известный вес картинки по ключу решения: граница предела не прыгает от сбоя чтения. */
export function createImageWeights() {
  const weights = new Map<string, number>();
  return {
    get: (key: string) => weights.get(key),
    set(key: string, weight: number) {
      weights.delete(key);
      weights.set(key, weight);
      if (weights.size > MAX_REMEMBERED_WEIGHTS) weights.delete(weights.keys().next().value!);
    },
  };
}
export type ImageWeights = ReturnType<typeof createImageWeights>;

const sharedImageWeights = createImageWeights();

const planKey = (record: Pick<StoredAttachment, "id" | "size">, variant: ImageVariant) =>
  variant.kind === "full" ? `${record.id}:${record.size}` : `${record.id}:${record.size}:light:${variant.side}`;

/** Без очереди — сразу (тесты и прямые вызовы). */
const unlimited: LimitedQueue = (action) => action();

/** Решение по картинке; `bytes` — уже прочитанные байты, если решение принималось сейчас. */
function planImage(context: ImageContext, record: StoredAttachment, variant: ImageVariant): Promise<{ plan: ImagePlan | undefined; bytes?: Uint8Array }> {
  // В пределах одного запроса решение одно, даже если кэш копий выключен: вес и сама картинка — от одного ужатия.
  const key = planKey(record, variant);
  let planned = context.planned.get(key);
  if (!planned) {
    planned = planImageOnce(context.imagePlans, context.storage, record, variant, context.queue);
    context.planned.set(key, planned);
  }
  return planned;
}

async function planImageOnce(
  imagePlans: ImagePlanCache, storage: AttachmentStorage, record: StoredAttachment, variant: ImageVariant, queue: LimitedQueue,
): Promise<{ plan: ImagePlan | undefined; bytes?: Uint8Array }> {
  const key = planKey(record, variant);
  const cached = imagePlans.get(key);
  if (cached) return { plan: await cached };
  const decided = (async () => {
    const bytes = await storage.readBytes(record.id);
    if (!bytes) return { plan: undefined };
    // Новые картинки уменьшены при загрузке и проходят как есть; загруженные раньше ужимаются здесь.
    const fitted = await queue(() => (variant.kind === "full" ? fitImageForModel(bytes, record.mediaType) : lightenImage(bytes, record.mediaType, variant.side)));
    if (!fitted) return { plan: { kind: "unreadable" } as const };
    const plan: ImagePlan = fitted.changed ? { kind: "fitted", mediaType: fitted.mediaType, bytes: fitted.bytes } : { kind: "original", mediaType: fitted.mediaType };
    return { plan, bytes };
  })();
  // Файла нет или хранилище сбоило — не запоминается: в следующий раз прочитается заново.
  imagePlans.set(key, decided.then((result) => result.plan));
  return decided;
}

/** Вес картинки в запросе (base64), байт; не прочитать — 0; файла сейчас нет — последний известный вес или 0. */
async function imageWeight(
  context: ImageContext, record: StoredAttachment, variant: ImageVariant,
): Promise<number> {
  const { plan } = await planImage(context, record, variant);
  if (!plan) return context.weights.get(planKey(record, variant)) ?? 0;
  const weight = plan.kind === "unreadable" ? 0 : base64Length(plan.kind === "fitted" ? plan.bytes.length : record.size);
  context.weights.set(planKey(record, variant), weight);
  return weight;
}

interface ImageContext {
  imagePlans: ImagePlanCache;
  storage: AttachmentStorage;
  queue: LimitedQueue;
  weights: ImageWeights;
  /** Решения этого запроса. */
  planned: Map<string, Promise<{ plan: ImagePlan | undefined; bytes?: Uint8Array }>>;
}

async function imagePart(context: ImageContext, record: StoredAttachment, variant: ImageVariant, note: string | undefined): Promise<Part> {
  const { plan, bytes: alreadyRead } = await planImage(context, record, variant);
  if (plan?.kind === "unreadable") return { type: "text", text: `[Картинка «${safeName(record.name)}» пропущена: её не удалось прочитать.]` };
  const bytes = !plan ? undefined : plan.kind === "fitted" ? plan.bytes : (alreadyRead ?? (await context.storage.readBytes(record.id)));
  if (!plan || !bytes) {
    // Сбой чтения: картинка пока текстом, но её прежний вес остаётся в счёте предела — граница не сдвигается.
    const known = context.weights.get(planKey(record, variant));
    return known === undefined ? unavailable(record.name) : { ...unavailable(record.name), providerMetadata: markOf({ weight: known }) } as Part;
  }
  const weight = base64Length(bytes.length);
  context.weights.set(planKey(record, variant), weight);
  return {
    type: "file",
    url: `data:${plan.mediaType};base64,${Buffer.from(bytes).toString("base64")}`,
    mediaType: plan.mediaType,
    filename: record.name,
    providerMetadata: markOf({ weight, ...(note !== undefined && { note }) }),
  } as Part;
}

/** Картинки в запросе: облегчение и пределы. */
export interface HistoryImageLimits {
  /** Длинная сторона облегчённой копии, пикселей. */
  side: number;
  /** Вес картинок человека текущего хода (base64), сверх — все они облегчаются. */
  currentImagesBytes: number;
}

const defaultImageLimits: HistoryImageLimits = { side: defaultAttachmentLimits.pastImageSide, currentImagesBytes: defaultAttachmentLimits.currentImagesBytes };

/** Пометка вместо картинки прошлого хода, не влезшей в предел. Постоянная — кэш модели цел. */
export function pastImageNote(name: string): string {
  return `[Картинка «${safeName(name)}» из прошлых сообщений не показана: картинок в переписке слишком много.]`;
}

/**
 * Облегчённая копия картинки из результата инструмента (ядро зовёт для прошлых шагов и ходов): решение запоминается
 * по отпечатку байтов, ужатие идёт через общую очередь. Не картинка или битые байты — `null`.
 */
export async function lightenToolImage(
  input: { bytes: Uint8Array; mediaType: string },
  context: { imagePlans: ImagePlanCache; queue: LimitedQueue; side: number },
): Promise<{ bytes: Uint8Array; mediaType: string } | null> {
  const key = `sha256:${createHash("sha256").update(input.bytes).digest("hex")}:${input.mediaType}:light:${context.side}`;
  let plan = context.imagePlans.get(key);
  if (!plan) {
    plan = context.queue(() => lightenImage(input.bytes, input.mediaType, context.side)).then((fitted): ImagePlan =>
      !fitted ? { kind: "unreadable" } : fitted.changed ? { kind: "fitted", mediaType: fitted.mediaType, bytes: fitted.bytes } : { kind: "original", mediaType: fitted.mediaType },
    );
    context.imagePlans.set(key, plan);
  }
  const decided = await plan;
  if (!decided || decided.kind === "unreadable") return null;
  return decided.kind === "fitted" ? { bytes: decided.bytes, mediaType: decided.mediaType } : input;
}

/**
 * Заменяет части `file` на то, что увидит модель: картинку — байтами (если модель видит картинки у этого провайдера),
 * плашкой с номером вложения (`imagesForBlindModels`) или пометкой, PDF и текстовый файл — блоком с извлечённым
 * текстом. Картинки текущего хода (сообщения `currentMessageIds`) — как загружены, а вместе тяжелее
 * `currentImagesBytes` — облегчённой копией; прошлых — облегчённой копией. У каждой картинки — пометка для ядра (вес и
 * текст вместо неё): общий предел прошлых картинок, вместе с картинками инструментов, считает ядро и пометки снимает.
 * Результат зависит только от истории, записей, пределов и пары «модель + провайдер»: повтор запроса даёт те же байты.
 */
export async function prepareHistory(input: {
  storage: AttachmentStorage;
  chatId: string;
  history: readonly AgentChatMessage[];
  model: { profile: ModelProfile; providerId: string };
  /** Сообщения человека текущего хода; нет — последнее сообщение `user`. Пустой набор — текущего хода нет (фоновый ход). */
  currentMessageIds?: ReadonlySet<string>;
  /** Решения по картинкам; нет — общий кэш по умолчанию. */
  imagePlans?: ImagePlanCache;
  /** Последние известные веса картинок; нет — общие по умолчанию. */
  imageWeights?: ImageWeights;
  /** Очередь ужатий; нет — без очереди. */
  imageFits?: LimitedQueue;
  /** Плашка вместо картинки для модели без зрения; нет — пометка «не показана». */
  imagesForBlindModels?: ResolvedImagesForBlindModels;
  imageNumbers?: boolean;
  /** Облегчение и предел текущего хода; нет — по умолчанию из `defaultAttachmentLimits`. */
  imageLimits?: HistoryImageLimits;
}): Promise<AgentChatMessage[]> {
  const { storage, chatId, model, imagesForBlindModels: blind } = input;
  const seesImages = modelAcceptsImages(model.profile, model.providerId);
  const context: ImageContext = {
    imagePlans: input.imagePlans ?? sharedImagePlans,
    storage,
    queue: input.imageFits ?? unlimited,
    weights: input.imageWeights ?? sharedImageWeights,
    planned: new Map(),
  };
  const limits = input.imageLimits ?? defaultImageLimits;
  const light: ImageVariant = { kind: "light", side: limits.side };
  const records = new Map<string, Promise<StoredAttachment | undefined>>();
  const recordOf = (id: string) => {
    let record = records.get(id);
    if (!record) {
      record = storage.get(id).then((found) => (found?.chatId === chatId ? found : undefined));
      records.set(id, record);
    }
    return record;
  };
  const imageRecordOf = async (part: Part) => {
    if (part.type !== "file" || !part.url.startsWith(PREFIX)) return undefined;
    const id = part.url.slice(PREFIX.length);
    const record = isAttachmentId(id) ? await recordOf(id) : undefined;
    return record?.kind === "image" ? record : undefined;
  };

  const lastUser = input.history.findLast((message) => message.role === "user");
  const isCurrent = (message: AgentChatMessage) => (input.currentMessageIds ? input.currentMessageIds.has(message.id) : message === lastUser);
  const sendsImages = seesImages && !blind?.always;
  // Картинки человека текущего хода тяжелее предела — облегчаются все разом: решение одно на весь ход.
  const currentParts = sendsImages ? input.history.filter(isCurrent).flatMap((message) => message.parts) : [];
  const currentRecords = (await Promise.all(currentParts.map(imageRecordOf))).filter((record) => record !== undefined);
  const currentWeight = (await Promise.all(currentRecords.map((record) => imageWeight(context, record, { kind: "full" })))).reduce((sum, weight) => sum + weight, 0);
  const currentVariant: ImageVariant = currentWeight > limits.currentImagesBytes ? light : { kind: "full" };

  async function convert(part: Part, current: boolean): Promise<Part> {
    if (part.type !== "file") return part;
    const id = part.url.startsWith(PREFIX) ? part.url.slice(PREFIX.length) : "";
    const record = isAttachmentId(id) ? await recordOf(id) : undefined;
    if (!record) return unavailable(part.filename);
    if (record.kind !== "image") return textBlock(record);
    const marker = () => blind!.marker({ id: record.id, name: markerName(record.name), mediaType: record.mediaType, authorId: record.ownerId });
    if (blind && (blind.always || !seesImages)) return { type: "text", text: marker() };
    if (!seesImages) {
      return { type: "text", text: `[Картинка «${safeName(record.name)}» не показана: выбранная модель не видит картинки.]` };
    }
    return imagePart(context, record, current ? currentVariant : light, current ? undefined : blind ? marker() : pastImageNote(record.name));
  }

  return Promise.all(
    input.history.map(async (message) => {
      const numbers = input.imageNumbers ? new Map(chatImageReferences([message]).map(ref => [ref.attachmentId, ref.number])) : undefined;
      if (!message.parts.some(part => part.type === "file" || part.type === CHAT_IMAGE_NUMBER_PART)) return message;
      const current = isCurrent(message);
      const converted = await Promise.all(message.parts.filter(part => part.type !== CHAT_IMAGE_NUMBER_PART).map(async part => {
        const number = part.type === "file" && part.url.startsWith(PREFIX) ? numbers?.get(part.url.slice(PREFIX.length)) : undefined;
        const value = await convert(part, current);
        return number === undefined ? [value] : [{ type: "text" as const, text: `[Фото №${number}]` }, value];
      }));
      return { ...message, parts: converted.flat() };
    }),
  );
}
