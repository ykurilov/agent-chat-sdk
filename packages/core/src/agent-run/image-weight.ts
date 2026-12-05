import type { ModelMessage } from "ai";
import type { ImageWeightSettings } from "../attachments/message-attachments";

/** Пространство служебных пометок ядра в `providerOptions`: пометка картинки снимается до отправки провайдеру. */
const NAMESPACE = "agentChat";

/** Общий вес картинок прошлых ходов в запросе по умолчанию (base64), байт. */
export const DEFAULT_PAST_IMAGES_BYTES = 4 * 1024 * 1024;

/** Пометка вместо картинки из результата инструмента, не влезшей в предел. Постоянная — кэш модели цел. */
export const PAST_TOOL_IMAGE_NOTE = "[Картинка из результата инструмента не показана: картинок в переписке слишком много.]";

const base64Length = (byteLength: number) => Math.ceil(byteLength / 3) * 4;

/**
 * Сколько веса самых старых прошлых картинок не показывать: сверх предела — с шагом в половину предела. Число зависит
 * только от общего веса, а копится он от начала чата: граница сдвигается раз на полпредела новых картинок, а не каждый
 * ход, и между сдвигами начало запроса то же (кэш модели).
 */
export function droppedPastImageWeight(total: number, maxBytes: number): number {
  if (total <= maxBytes) return 0;
  const step = Math.max(1, Math.floor(maxBytes / 2));
  return Math.ceil((total - maxBytes) / step) * step;
}

type Part = Record<string, unknown> & { type: string; providerOptions?: Record<string, Record<string, unknown>> };
interface ImageMark { weight: number; note?: string }

const isImageType = (mediaType: unknown) => typeof mediaType === "string" && (mediaType === "image" || mediaType.startsWith("image/"));

function markOf(part: Part): ImageMark | undefined {
  const mark = part.providerOptions?.[NAMESPACE]?.image as ImageMark | undefined;
  return mark && typeof mark.weight === "number" ? mark : undefined;
}

/** Часть без пометки картинки; остальные пометки ядра (запасной текст инструмента) на месте. */
function unmarked<T extends Part>(part: T): T {
  if (!part.providerOptions?.[NAMESPACE] || !("image" in part.providerOptions[NAMESPACE]!)) return part;
  const { image: _image, ...ours } = part.providerOptions[NAMESPACE]!;
  const { [NAMESPACE]: _ours, ...others } = part.providerOptions;
  const providerOptions = Object.keys(ours).length > 0 ? { ...others, [NAMESPACE]: ours } : others;
  const { providerOptions: _old, ...rest } = part;
  return (Object.keys(providerOptions).length > 0 ? { ...rest, providerOptions } : rest) as T;
}

/** Байты картинки из части запроса: байты, base64, data-URL (строкой или `URL`), `{ type: "data" | "url" }`. Чужая ссылка — нет. */
function bytesOf(data: unknown): Uint8Array | undefined {
  if (data instanceof Uint8Array) return data;
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  if (data instanceof URL) return data.protocol === "data:" ? bytesOf(data.href) : undefined;
  if (typeof data === "string") {
    if (data.startsWith("data:")) return data.includes(";base64,") ? Buffer.from(data.slice(data.indexOf(",") + 1), "base64") : undefined;
    if (/^[a-z]+:\/\//i.test(data)) return undefined;
    return Buffer.from(data, "base64");
  }
  if (data && typeof data === "object") {
    const holder = data as { type?: unknown; data?: unknown; url?: unknown };
    if (holder.type === "data") return bytesOf(holder.data);
    if (holder.type === "url") return bytesOf(holder.url);
  }
  return undefined;
}

/** Место картинки в запросе: вес, можно ли заменить пометкой и как. */
interface Slot {
  message: number;
  weight: number;
  drop?: () => void;
}

/**
 * Вес картинок в запросе к модели. `turnStart` — первое сообщение текущего хода (сообщение человека); всё до него —
 * прошлые ходы, `messages.length` — текущего хода нет.
 *
 * - Картинки из результатов инструментов облегчаются (`settings.lighten`), кроме самых свежих — после последнего ответа
 *   модели: модель смотрит их сейчас. Картинки человека облегчают вложения сами (`prepareHistory`) и помечают весом.
 * - Общий вес прошлых картинок — до `pastImagesBytes`; сверх — самые старые заменяются пометкой
 *   (`droppedPastImageWeight`: граница двигается шагами в полпредела).
 * - Пометки весов снимаются: провайдер их не видит.
 *
 * Одна и та же история даёт побайтно один и тот же результат. Нет картинок — те же сообщения. `from` — разбирать только
 * сообщения с этого места (шаги хода: начало запроса уже разобрано при сборке, второй разбор пережал бы копии).
 */
export async function withImageWeight(
  messages: readonly ModelMessage[],
  input: { turnStart: number; settings?: ImageWeightSettings; from?: number },
): Promise<ModelMessage[]> {
  const from = input.from ?? 0;
  const pastImagesBytes = input.settings?.pastImagesBytes ?? DEFAULT_PAST_IMAGES_BYTES;
  const lighten = input.settings?.lighten;
  const lastAnswer = messages.findLastIndex((message) => message.role === "assistant");
  const result = messages.map((message) => (Array.isArray(message.content) ? { ...message, content: [...message.content] } : message)) as ModelMessage[];
  const slots: Slot[] = [];
  let touched = false;

  for (const [index, message] of result.entries()) {
    if (index < from || !Array.isArray(message.content)) continue;
    const content = message.content as Part[];
    if (message.role === "user") {
      for (const [at, part] of content.entries()) {
        const mark = markOf(part);
        if (part.type === "file" && isImageType(part.mediaType)) {
          const bytes = mark ? undefined : bytesOf(part.data);
          const weight = mark?.weight ?? (bytes ? base64Length(bytes.length) : 0);
          const name = typeof part.filename === "string" ? part.filename.replace(/[«»"<>[\]\u0000-\u001f]/g, " ").trim() : "";
          const note = mark?.note ?? (name ? `[Картинка «${name}» из прошлых сообщений не показана: картинок в переписке слишком много.]` : PAST_TOOL_IMAGE_NOTE.replace("из результата инструмента", "из прошлых сообщений"));
          slots.push({ message: index, weight, drop: () => (content[at] = { type: "text", text: note }) });
        } else if (mark) {
          // Картинка, которую хранилище сейчас не отдало: текстом, но её вес в счёте — граница не сдвигается.
          slots.push({ message: index, weight: mark.weight });
        }
        if (mark) {
          content[at] = unmarked(content[at] as Part);
          touched = true;
        }
      }
    }
    if (message.role === "tool") {
      for (const [at, part] of content.entries()) {
        const output = part.output as { type?: string; value?: Part[] } | undefined;
        if (part.type !== "tool-result" || output?.type !== "content" || !Array.isArray(output.value)) continue;
        const value = [...output.value];
        let changed = false;
        for (const [itemAt, item] of value.entries()) {
          if (!(item.type === "file" || item.type === "media" || item.type === "image-data" || item.type === "file-data") || !isImageType(item.mediaType)) continue;
          const raw = bytesOf(item.data);
          if (!raw) continue;
          let bytes = raw;
          if (lighten && index < lastAnswer) {
            const lightened = await lighten({ bytes: raw, mediaType: item.mediaType as string });
            if (lightened && lightened.bytes !== raw) {
              bytes = lightened.bytes;
              value[itemAt] = item.type === "file"
                ? { ...item, mediaType: lightened.mediaType, data: { type: "data", data: lightened.bytes } }
                : { ...item, mediaType: lightened.mediaType, data: Buffer.from(lightened.bytes).toString("base64") };
              changed = true;
            }
          }
          slots.push({
            message: index,
            weight: base64Length(bytes.length),
            drop: () => {
              value[itemAt] = { type: "text", text: PAST_TOOL_IMAGE_NOTE };
              commit();
            },
          });
        }
        const commit = () => {
          content[at] = { ...part, output: { ...output, value: withFallbackShown(value) } };
          touched = true;
        };
        if (changed) commit();
      }
    }
  }

  const past = slots.filter((slot) => slot.message < input.turnStart);
  const dropWeight = droppedPastImageWeight(past.reduce((sum, slot) => sum + slot.weight, 0), pastImagesBytes);
  // Не показана картинка, которая начинается раньше границы: от начала чата до неё — не меньше `dropWeight`.
  for (let index = 0, before = 0; index < past.length && before < dropWeight; index++) {
    const slot = past[index]!;
    if (slot.drop) {
      slot.drop();
      touched = true;
    }
    before += slot.weight;
  }
  return touched ? result : (messages as ModelMessage[]);
}

/**
 * Картинок в результате инструмента не осталось — запасной текст (`toolImageFallbackText`) становится обычным: иначе
 * политика картинок инструментов вырезала бы его как дубль картинки, которой нет.
 */
function withFallbackShown(value: Part[]): Part[] {
  if (value.some((item) => isImageType(item.mediaType))) return value;
  return value.map((item) => {
    const ours = item.providerOptions?.[NAMESPACE] as { toolImageFallback?: unknown } | undefined;
    return item.type === "text" && ours?.toolImageFallback === true ? { type: "text", text: item.text } : item;
  });
}
