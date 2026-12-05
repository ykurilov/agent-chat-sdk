import type { ModelMessage } from "ai";

/** Размер запроса к модели для журнала: без содержимого. */
export interface ModelRequestSize {
  /** Байты инструкции и сообщений (бинарные данные — в base64, как уходят провайдеру). */
  bytes: number;
  images: number;
  /** Вес картинок в base64, байт. */
  imageBytes: number;
}

const base64Length = (byteLength: number) => Math.ceil(byteLength / 3) * 4;

/** Служебные поля части: не данные картинки. */
const PART_LABELS = new Set(["type", "mediaType", "filename", "providerOptions"]);

/**
 * Вес данных картинки, где бы они ни лежали в части (`data`, `image`, вложенный объект): base64 data-URL — без
 * заголовка, бинарные — в base64, ссылка — её длина.
 */
function dataWeight(data: unknown): number {
  if (typeof data === "string") return data.startsWith("data:") ? data.length - data.indexOf(",") - 1 : data.length;
  if (data instanceof URL) return dataWeight(data.href);
  if (data instanceof Uint8Array) return base64Length(data.byteLength);
  if (data instanceof ArrayBuffer) return base64Length(data.byteLength);
  if (data && typeof data === "object") {
    return Object.entries(data).reduce((sum, [key, value]) => sum + (PART_LABELS.has(key) ? 0 : dataWeight(value)), 0);
  }
  return 0;
}

/**
 * Сколько весит запрос: инструкция и сообщения целиком (бинарные данные — в base64), сколько в нём картинок (части
 * с типом `image/*` — в сообщениях и в результатах инструментов) и сколько они весят.
 */
export function modelRequestSize(instructions: unknown, messages: readonly ModelMessage[]): ModelRequestSize {
  let images = 0;
  let imageBytes = 0;
  let binary = 0;
  const serialized = JSON.stringify([instructions, messages], function (this: Record<string, unknown>, key, value: unknown) {
    const original = key === "" ? value : this[key];
    if (original instanceof Uint8Array || original instanceof ArrayBuffer) {
      binary += dataWeight(original);
      return "";
    }
    if (original && typeof original === "object" && !Array.isArray(original)) {
      const part = original as { mediaType?: unknown };
      if (typeof part.mediaType === "string" && part.mediaType.startsWith("image/")) {
        images++;
        imageBytes += dataWeight(part);
      }
    }
    return value;
  });
  return { bytes: Buffer.byteLength(serialized) + binary, images, imageBytes };
}
