/** Что видно по началу файла картинки, без её разбора. */
export interface ImageHeader {
  /** Анимированный PNG (`acTL` до `IDAT`) или WebP (`ANIM`): браузер ужал бы его до первого кадра. */
  animated: boolean;
  /** Может ли в картинке быть прозрачность. `false` — точно нет (JPEG, PNG без альфы и `tRNS`, WebP без альфы). */
  mayHaveAlpha: boolean;
  /** Поворот из EXIF JPEG, 1–8; 1 — как есть. */
  orientation: number;
  /** Стороны, как они записаны в файле (у JPEG — до поворота по EXIF). Нет — файл повреждён или это не PNG, JPEG, WebP. */
  storedSize?: { width: number; height: number };
}

/** Заголовок, разобранный по началу файла, и где в JPEG искать кадр дальше, если он за пределами начала. */
interface HeadReading {
  header: ImageHeader;
  jpegSegmentAt?: number;
}

/** Сколько байт начала файла читать: EXIF у фото с телефона бывает до 64 КБ, кадр JPEG идёт за ним. */
export const IMAGE_HEADER_BYTES = 256 * 1024;

/** Заголовок по началу файла (`IMAGE_HEADER_BYTES`). Кадр JPEG дальше начала здесь не ищется — это делает `readImageHeaderOf`. */
export function readImageHeader(head: Uint8Array): ImageHeader {
  return readHead(head).header;
}

/** Сколько кусков JPEG пройти за началом файла в поисках кадра: больше бывает только у испорченного файла. */
const JPEG_SEGMENTS_BEYOND_HEAD = 4096;

/**
 * Заголовок картинки из файла. Кадр JPEG (а с ним стороны) бывает дальше начала — за длинными EXIF, XMP и цветовым
 * профилем: тогда куски проходятся дальше по их длинам, читая по несколько байт.
 */
export async function readImageHeaderOf(file: Blob): Promise<ImageHeader> {
  const { header, jpegSegmentAt } = readHead(new Uint8Array(await file.slice(0, IMAGE_HEADER_BYTES).arrayBuffer()));
  if (jpegSegmentAt === undefined) return header;
  let at = jpegSegmentAt;
  for (let segments = 0; segments < JPEG_SEGMENTS_BEYOND_HEAD && at + 9 <= file.size; segments++) {
    const bytes = new Uint8Array(await file.slice(at, at + 9).arrayBuffer());
    const step = jpegSegment(bytes, 0);
    if (step.size) return { ...header, storedSize: step.size };
    if (step.next === undefined) break;
    at += step.next;
  }
  return header;
}

function readHead(head: Uint8Array): HeadReading {
  if (head[0] === 0x89 && ascii(head, 1, 3) === "PNG") return { header: readPng(head) };
  if (ascii(head, 0, 4) === "RIFF" && ascii(head, 8, 4) === "WEBP") return { header: readWebp(head) };
  if (head[0] === 0xff && head[1] === 0xd8) return readJpeg(head);
  return { header: { animated: false, mayHaveAlpha: true, orientation: 1 } };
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
  // IHDR всегда первый кусок: ширина и высота сразу за его именем.
  const storedSize = head.length >= 24 && ascii(head, 12, 4) === "IHDR" ? { width: view.getUint32(16), height: view.getUint32(20) } : undefined;
  return { animated, mayHaveAlpha: alphaType || transparencyChunk || !sawData, orientation: 1, ...(storedSize && { storedSize }) };
}

function readWebp(head: Uint8Array): ImageHeader {
  const chunk = ascii(head, 12, 4);
  if (chunk === "VP8X") {
    const flags = head[20] ?? 0xff;
    // Холст VP8X: ширина и высота минус один, по 3 байта от младшего.
    const side = (at: number) => (head[at]! | (head[at + 1]! << 8) | (head[at + 2]! << 16)) + 1;
    const storedSize = head.length >= 30 ? { width: side(24), height: side(27) } : undefined;
    // Флаг анимации или сам кусок `ANIM`: что-то одно у файла может быть записано небрежно.
    return { animated: (flags & 0x02) !== 0 || contains(head, "ANIM"), mayHaveAlpha: (flags & 0x10) !== 0, orientation: 1, ...(storedSize && { storedSize }) };
  }
  // Простой WebP с потерями (`VP8 `) без альфы; без потерь (`VP8L`) может быть с ней.
  const storedSize = chunk === "VP8 " ? lossySize(head) : chunk === "VP8L" ? losslessSize(head) : undefined;
  return { animated: false, mayHaveAlpha: chunk !== "VP8 ", orientation: 1, ...(storedSize && { storedSize }) };
}

/** Ключевой кадр VP8: 3 байта метки, код 9D 01 2A, затем ширина и высота по 14 бит от младшего. */
function lossySize(head: Uint8Array): ImageHeader["storedSize"] {
  if (head.length < 30 || head[23] !== 0x9d || head[24] !== 0x01 || head[25] !== 0x2a) return undefined;
  return { width: (head[26]! | (head[27]! << 8)) & 0x3fff, height: (head[28]! | (head[29]! << 8)) & 0x3fff };
}

/** VP8L: байт 0x2F, затем ширина и высота минус один, по 14 бит подряд от младшего. */
function losslessSize(head: Uint8Array): ImageHeader["storedSize"] {
  if (head.length < 25 || head[20] !== 0x2f) return undefined;
  const bits = head[21]! | (head[22]! << 8) | (head[23]! << 16) | (head[24]! << 24);
  return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
}

function readJpeg(head: Uint8Array): HeadReading {
  let orientation = 1;
  let at = 2;
  for (;;) {
    // Кусок не уместился в начало целиком — кадр искать дальше, по файлу.
    if (at + 9 > head.length) return { header: jpegHeader(orientation), jpegSegmentAt: at };
    const step = jpegSegment(head, at);
    if (step.size) return { header: { ...jpegHeader(orientation), storedSize: step.size } };
    if (step.next === undefined) return { header: jpegHeader(orientation) };
    if (head[at + 1] === 0xe1 && ascii(head, at + 4, 6) === "Exif\0\0") {
      const end = at + 2 + new DataView(head.buffer, head.byteOffset, head.byteLength).getUint16(at + 2);
      orientation = exifOrientation(head, at + 10, end) ?? orientation;
    }
    at += step.next;
  }
}

function jpegHeader(orientation: number): ImageHeader {
  return { animated: false, mayHaveAlpha: false, orientation };
}

/**
 * Кусок JPEG с `at` (нужно 9 байт): стороны, если это кадр, иначе на сколько шагнуть к следующему. Шага нет — данные
 * картинки начались, файл кончился или испорчен.
 */
function jpegSegment(bytes: Uint8Array, at: number): { size?: { width: number; height: number }; next?: number } {
  if (bytes[at] !== 0xff) return {};
  const marker = bytes[at + 1]!;
  if (marker === 0xff) return { next: 1 };
  if (marker === 0xd9 || marker === 0xda) return {};
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  // Кадр: SOF0–SOF15, кроме DHT (C4), JPG (C8) и DAC (CC).
  if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
    return { size: { height: view.getUint16(at + 5), width: view.getUint16(at + 7) } };
  }
  const length = view.getUint16(at + 2);
  return length >= 2 ? { next: 2 + length } : {};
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
