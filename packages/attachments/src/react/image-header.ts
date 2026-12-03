/** Что видно по началу файла картинки, без её разбора. */
export interface ImageHeader {
  /** Анимированный PNG (`acTL` до `IDAT`) или WebP (`ANIM`): браузер ужал бы его до первого кадра. */
  animated: boolean;
  /** Может ли в картинке быть прозрачность. `false` — точно нет (JPEG, PNG без альфы и `tRNS`, WebP без альфы). */
  mayHaveAlpha: boolean;
  /** Поворот из EXIF JPEG, 1–8; 1 — как есть. */
  orientation: number;
  /** Стороны, как они записаны в JPEG (до поворота по EXIF). Нет — не нашлись в начале файла. */
  storedSize?: { width: number; height: number };
}

/** Сколько байт начала файла читать: EXIF у фото с телефона бывает до 64 КБ, кадр JPEG идёт за ним. */
export const IMAGE_HEADER_BYTES = 256 * 1024;

export function readImageHeader(head: Uint8Array): ImageHeader {
  if (head[0] === 0x89 && ascii(head, 1, 3) === "PNG") return readPng(head);
  if (ascii(head, 0, 4) === "RIFF" && ascii(head, 8, 4) === "WEBP") return readWebp(head);
  if (head[0] === 0xff && head[1] === 0xd8) return readJpeg(head);
  return { animated: false, mayHaveAlpha: true, orientation: 1 };
}

function ascii(bytes: Uint8Array, from: number, length: number): string {
  return String.fromCharCode(...bytes.subarray(from, from + length));
}

function contains(bytes: Uint8Array, tag: string): boolean {
  outer: for (let index = 0; index <= bytes.length - tag.length; index++) {
    for (let offset = 0; offset < tag.length; offset++) if (bytes[index + offset] !== tag.charCodeAt(offset)) continue outer;
    return true;
  }
  return false;
}

function readPng(head: Uint8Array): ImageHeader {
  const view = new DataView(head.buffer, head.byteOffset, head.byteLength);
  const colorType = head[25];
  let animated = false;
  let transparencyChunk = false;
  let sawData = false;
  // Куски PNG по порядку: длина, имя, данные, CRC. Нужны только те, что до первого IDAT.
  for (let at = 8; at + 8 <= head.length; ) {
    const length = view.getUint32(at);
    const type = ascii(head, at + 4, 4);
    if (type === "IDAT") {
      sawData = true;
      break;
    }
    if (type === "acTL") animated = true;
    if (type === "tRNS") transparencyChunk = true;
    at += 12 + length;
  }
  // Начало файла не дошло до IDAT — куски могли не попасть в голову: прозрачность под сомнением.
  const alphaType = colorType === 4 || colorType === 6;
  return { animated, mayHaveAlpha: alphaType || transparencyChunk || !sawData, orientation: 1 };
}

function readWebp(head: Uint8Array): ImageHeader {
  const chunk = ascii(head, 12, 4);
  if (chunk === "VP8X") {
    const flags = head[20] ?? 0xff;
    // Флаг анимации или сам кусок `ANIM`: что-то одно у файла может быть записано небрежно.
    return { animated: (flags & 0x02) !== 0 || contains(head, "ANIM"), mayHaveAlpha: (flags & 0x10) !== 0, orientation: 1 };
  }
  // Простой WebP с потерями (`VP8 `) без альфы; без потерь (`VP8L`) может быть с ней.
  return { animated: false, mayHaveAlpha: chunk !== "VP8 ", orientation: 1 };
}

function readJpeg(head: Uint8Array): ImageHeader {
  const view = new DataView(head.buffer, head.byteOffset, head.byteLength);
  let orientation = 1;
  let storedSize: ImageHeader["storedSize"];
  for (let at = 2; at + 4 <= head.length; ) {
    if (head[at] !== 0xff) break;
    const marker = head[at + 1]!;
    if (marker === 0xff) {
      at += 1;
      continue;
    }
    if (marker === 0xd9 || marker === 0xda) break;
    const length = view.getUint16(at + 2);
    if (marker === 0xe1 && ascii(head, at + 4, 6) === "Exif\0\0") orientation = exifOrientation(head, at + 10, at + 2 + length) ?? orientation;
    // Кадр: SOF0–SOF15, кроме DHT (C4), JPG (C8) и DAC (CC).
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc && at + 9 <= head.length) {
      storedSize = { height: view.getUint16(at + 5), width: view.getUint16(at + 7) };
      break;
    }
    at += 2 + length;
  }
  return { animated: false, mayHaveAlpha: false, orientation, ...(storedSize && { storedSize }) };
}

/** Тег 0x0112 в первом каталоге TIFF внутри EXIF. */
function exifOrientation(head: Uint8Array, tiff: number, end: number): number | undefined {
  if (end > head.length || tiff + 8 > end) return undefined;
  const view = new DataView(head.buffer, head.byteOffset, head.byteLength);
  const little = ascii(head, tiff, 2) === "II";
  const directory = tiff + view.getUint32(tiff + 4, little);
  if (directory + 2 > end) return undefined;
  const entries = view.getUint16(directory, little);
  for (let index = 0; index < entries; index++) {
    const entry = directory + 2 + index * 12;
    if (entry + 12 > end) return undefined;
    if (view.getUint16(entry, little) === 0x0112) {
      const value = view.getUint16(entry + 8, little);
      return value >= 1 && value <= 8 ? value : undefined;
    }
  }
  return undefined;
}
