/*
 * Порядок ужатия картинки перенесён из pi-mono (packages/coding-agent/src/utils/image-resize-core.ts), лицензия MIT.
 * Copyright (c) 2025 Mario Zechner
 */
import sharp from "sharp";
import type { Sharp } from "sharp";
import { JPEG_QUALITIES, MAX_IMAGE_SIDE, MAX_INPUT_PIXELS, fitsImageBytes, shrunkSides, sidesWithinLimit } from "./image-limits";

export { MAX_IMAGE_BASE64_BYTES, MAX_IMAGE_SIDE, MAX_INPUT_PIXELS } from "./image-limits";

const SHARP_OPTIONS = { failOn: "error", limitInputPixels: MAX_INPUT_PIXELS } as const;

export interface FittedImage {
  bytes: Uint8Array;
  mediaType: string;
  width: number;
  height: number;
  /** `false` — картинка уже была в пределах и стоит прямо: байты те же. */
  changed: boolean;
}

/**
 * Картинка, которую можно отправить модели: повёрнута по EXIF, не больше 2000×2000 и ~4,5 МБ в base64.
 * Сначала уменьшает стороны и берёт меньший из PNG и JPEG, потом снижает качество JPEG, потом уменьшает дальше.
 * Не картинка, битые байты, больше `MAX_INPUT_PIXELS` или ужать не вышло — `null`. Одни и те же байты дают один и тот же результат.
 */
export async function fitImageForModel(bytes: Uint8Array, mediaType: string): Promise<FittedImage | null> {
  try {
    const meta = await sharp(bytes, SHARP_OPTIONS).metadata();
    if (!meta.width || !meta.height || meta.width * meta.height > MAX_INPUT_PIXELS) return null;
    const turned = (meta.orientation ?? 1) >= 5;
    const width = turned ? meta.height : meta.width;
    const height = turned ? meta.width : meta.height;
    const upright = (meta.orientation ?? 1) === 1;
    if (upright && width <= MAX_IMAGE_SIDE && height <= MAX_IMAGE_SIDE && fitsImageBytes(bytes.length)) {
      return { bytes, mediaType, width, height, changed: false };
    }

    let target = sidesWithinLimit(width, height);
    for (;;) {
      const found = await encodeWithinLimit(bytes, target, { photo: meta.format === "jpeg", transparent: meta.hasAlpha === true });
      if (found) return { ...found, ...target, changed: true };
      if (target.width === 1 && target.height === 1) return null;
      target = shrunkSides(target);
    }
  } catch {
    return null;
  }
}

/**
 * Первый вариант в пределах. Фото сразу идёт в JPEG. Прочее пробует PNG: прозрачное остаётся PNG, непрозрачное берёт
 * меньший из PNG и JPEG. Дальше — JPEG от лучшего качества к худшему. Анимация не сохраняется: берётся первый кадр.
 */
async function encodeWithinLimit(
  bytes: Uint8Array,
  size: { width: number; height: number },
  source: { photo: boolean; transparent: boolean },
): Promise<{ bytes: Uint8Array; mediaType: string } | null> {
  const resized = (): Sharp => sharp(bytes, SHARP_OPTIONS).rotate().resize(size.width, size.height, { fit: "fill" });
  const jpeg = async (quality: number) => new Uint8Array(await resized().flatten({ background: "#ffffff" }).jpeg({ quality }).toBuffer());
  const fits = (encoded: Uint8Array) => fitsImageBytes(encoded.length);
  if (!source.photo) {
    const png = new Uint8Array(await resized().png().toBuffer());
    if (fits(png)) {
      if (source.transparent) return { bytes: png, mediaType: "image/png" };
      const smaller = await jpeg(JPEG_QUALITIES[0]!);
      return smaller.length < png.length ? { bytes: smaller, mediaType: "image/jpeg" } : { bytes: png, mediaType: "image/png" };
    }
  }
  for (const quality of JPEG_QUALITIES) {
    const encoded = await jpeg(quality);
    if (fits(encoded)) return { bytes: encoded, mediaType: "image/jpeg" };
  }
  return null;
}

/** Качество облегчённой копии (шкала 1–100): для картинки прошлого хода модели хватает. */
const LIGHT_JPEG_QUALITY = 70;
/** Прозрачная картинка остаётся PNG, пока копия не тяжелее этого; иначе — WebP с прозрачностью. */
const LIGHT_PNG_MAX_BYTES = 512 * 1024;

/**
 * Облегчённая копия картинки прошлого хода: повёрнута по EXIF, длинная сторона не больше `maxSide`, JPEG; прозрачная —
 * PNG, а тяжелее 512 КБ — WebP (прозрачность не теряется). Картинка уже в пределах и копия не легче — байты те же (`changed: false`). Не картинка или битые
 * байты — `null`. Одни и те же байты и `maxSide` дают один и тот же результат: начало запроса между ходами не меняется.
 */
export async function lightenImage(bytes: Uint8Array, mediaType: string, maxSide: number): Promise<FittedImage | null> {
  try {
    const meta = await sharp(bytes, SHARP_OPTIONS).metadata();
    if (!meta.width || !meta.height || meta.width * meta.height > MAX_INPUT_PIXELS) return null;
    const turned = (meta.orientation ?? 1) >= 5;
    const width = turned ? meta.height : meta.width;
    const height = turned ? meta.width : meta.height;
    const scale = Math.min(1, maxSide / width, maxSide / height);
    const size = { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
    const resized = (): Sharp => sharp(bytes, SHARP_OPTIONS).rotate().resize(size.width, size.height, { fit: "fill" });
    let light: { bytes: Uint8Array; mediaType: string } | undefined;
    if (meta.hasAlpha) {
      const png = new Uint8Array(await resized().png().toBuffer());
      light = png.length <= LIGHT_PNG_MAX_BYTES
        ? { bytes: png, mediaType: "image/png" }
        : { bytes: new Uint8Array(await resized().webp({ quality: LIGHT_JPEG_QUALITY, alphaQuality: 100 }).toBuffer()), mediaType: "image/webp" };
    }
    light ??= { bytes: new Uint8Array(await resized().flatten({ background: "#ffffff" }).jpeg({ quality: LIGHT_JPEG_QUALITY }).toBuffer()), mediaType: "image/jpeg" };
    const upright = (meta.orientation ?? 1) === 1;
    if (upright && scale === 1 && light.bytes.length >= bytes.length && fitsImageBytes(bytes.length)) {
      return { bytes, mediaType, width, height, changed: false };
    }
    return { ...light, ...size, changed: true };
  } catch {
    return null;
  }
}
