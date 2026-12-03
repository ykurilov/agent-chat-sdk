/*
 * Пределы картинки для модели — общие у сервера (`fit-image.ts`, sharp) и браузера (`react/shrink-image.ts`, canvas).
 * Порядок ужатия перенесён из pi-mono (packages/coding-agent/src/utils/image-resize-core.ts), лицензия MIT.
 * Copyright (c) 2025 Mario Zechner
 */

/** Длинная сторона картинки для модели, пикселей: больше модели не нужно, а токены за картинку растут с пикселями. */
export const MAX_IMAGE_SIDE = 2000;
/** Предел картинки в base64: запас ниже 5 МБ, которые принимает самый строгий провайдер (Anthropic). */
export const MAX_IMAGE_BASE64_BYTES = 4.5 * 1024 * 1024;

/**
 * Больше пикселей не разбирается: файл в 20 МБ может быть однотонной картинкой 16000×16000, которая в памяти
 * занимает гигабайт. 60 млн хватает фото с телефона на 50 Мп.
 */
export const MAX_INPUT_PIXELS = 60_000_000;

/** Качество JPEG по шагам, от лучшего к худшему (шкала 1–100). */
export const JPEG_QUALITIES = [80, 70, 55, 40] as const;
/** Во сколько раз уменьшать стороны, если и худшее качество не влезло в предел. */
export const SHRINK_STEP = 0.75;

export const base64Length = (byteLength: number) => Math.ceil(byteLength / 3) * 4;

/** Влезают ли байты в предел картинки для модели. */
export const fitsImageBytes = (byteLength: number) => base64Length(byteLength) < MAX_IMAGE_BASE64_BYTES;

/** Стороны картинки после уменьшения до `MAX_IMAGE_SIDE` по длинной стороне. */
export function sidesWithinLimit(width: number, height: number): { width: number; height: number } {
  const scale = Math.min(1, MAX_IMAGE_SIDE / width, MAX_IMAGE_SIDE / height);
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

/** Следующий, меньший шаг сторон. */
export function shrunkSides(size: { width: number; height: number }): { width: number; height: number } {
  return { width: Math.max(1, Math.floor(size.width * SHRINK_STEP)), height: Math.max(1, Math.floor(size.height * SHRINK_STEP)) };
}
