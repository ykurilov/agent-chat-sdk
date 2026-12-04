import { JPEG_QUALITIES, MAX_IMAGE_SIDE, MAX_INPUT_PIXELS, fitsImageBytes, shrunkSides, sidesWithinLimit } from "../image-limits";
import { readImageHeaderOf } from "./image-header";

type EncodedType = "image/png" | "image/jpeg";

/** Картинка, разобранная браузером и уже повёрнутая по EXIF. */
export interface DecodedImage {
  width: number;
  height: number;
  /** Рисует картинку в этих сторонах и кодирует. JPEG — на белом фоне, как у сервера. */
  encode: (size: { width: number; height: number }, type: EncodedType, quality?: number) => Promise<Blob>;
  /** Есть ли в картинке прозрачные места — по каждому пикселю. */
  transparent: () => boolean | Promise<boolean>;
  close: () => void;
}

/** Чем браузер разбирает и кодирует картинки. `null` — браузер не умеет: файл уходит как есть. */
export type ImageCodec = { decode: (file: Blob) => Promise<DecodedImage> } | null;

/** Форматы, которые ужимаются в браузере. GIF не трогаем: он бывает анимированным — его разберёт сервер. */
const SHRINKABLE = new Set(["image/jpeg", "image/jpg", "image/pjpeg", "image/png", "image/x-png", "image/webp"]);

/**
 * Больше этого исходник в браузере не ужимается: картинка в пределе пикселей (`MAX_INPUT_PIXELS`) даже без сжатия
 * (4 байта на пиксель) весит меньше. Файл крупнее — заведомо не по силам телефону, его проверяют как обычный файл.
 */
export const MAX_SHRINK_SOURCE_BYTES = MAX_INPUT_PIXELS * 4;

/**
 * Ужмёт ли браузер этот файл до отправки: формат подходит, кодек есть, исходник не заведомо огромный. Такую картинку
 * предел размера файла касается уже после ужатия.
 */
export function shrinksInBrowser(file: Pick<File, "type" | "size">, codec: ImageCodec): boolean {
  return codec !== null && SHRINKABLE.has(file.type.toLowerCase()) && file.size <= MAX_SHRINK_SOURCE_BYTES;
}

/** Дольше этого ужатие не ждём: уходит исходник. Зависший разбор не держит очередь загрузок. */
export const SHRINK_DEADLINE_MS = 20_000;

export interface ShrinkOptions {
  codec?: ImageCodec;
  /** Типы, которые приложение разрешило: другой тип на выходе не получится. */
  acceptedMediaTypes?: readonly string[];
  /** Отмена (файл убрали): ужатие бросается между шагами, отдаётся исходник. */
  signal?: AbortSignal;
  deadlineMs?: number;
}

/**
 * Ужимает картинку до отправки по тем же пределам и правилам формата, что сервер (`fitImageForModel`): длинная сторона
 * не больше 2000 px, ~4,5 МБ в base64. Фото — JPEG; прочее — PNG, если в картинке есть прозрачность, иначе меньший из
 * PNG и JPEG; дальше JPEG хуже качеством, потом меньше по сторонам. Картинка уже в пределах, анимированная, не того формата,
 * браузер не умеет, не повернул фото по EXIF, что-то упало, отмена или срок `deadlineMs` — уходит исходный файл, сервер
 * ужмёт его сам. Итог не больше исходника. Сменился формат — сменилось и расширение в имени файла.
 */
export async function shrinkImageForUpload(file: File, options: ShrinkOptions = {}): Promise<File> {
  return (await shrinkImage(file, options)).file;
}

/**
 * Итог ужатия. `failed` — ужатие сорвалось (разбор упал, не хватило памяти, срок, отмена) и отдан исходник: повтор может
 * получиться. Исходник по правилам (уже в пределах, анимация, поворот, пикселей больше предела) — не сбой.
 */
export interface ShrinkResult {
  file: File;
  failed: boolean;
}

/** То же, что `shrinkImageForUpload`, но с отметкой, сорвалось ли ужатие. */
export async function shrinkImage(
  file: File,
  { codec = browserImageCodec(), acceptedMediaTypes, signal, deadlineMs = SHRINK_DEADLINE_MS }: ShrinkOptions = {},
): Promise<ShrinkResult> {
  if (!codec || !SHRINKABLE.has(file.type.toLowerCase())) return { file, failed: false };
  if (signal?.aborted) return { file, failed: true };
  // Своя остановка на отмену и на срок: работа бросается на следующем шаге, ответ — сразу исходник.
  const stop = new AbortController();
  const abort = () => stop.abort();
  signal?.addEventListener("abort", abort, { once: true });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const gaveUp = new Promise<ShrinkResult>((resolve) => {
    timer = setTimeout(abort, deadlineMs);
    stop.signal.addEventListener("abort", () => resolve({ file, failed: true }), { once: true });
  });
  try {
    return await Promise.race([
      shrink(file, codec, acceptedMediaTypes, stop.signal).then(
        (shrunk) => ({ file: shrunk, failed: false }),
        () => ({ file, failed: true }),
      ),
      gaveUp,
    ]);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", abort);
    stop.abort();
  }
}

async function shrink(file: File, codec: NonNullable<ImageCodec>, acceptedMediaTypes: readonly string[] | undefined, stop: AbortSignal): Promise<File> {
  const alive = () => {
    if (stop.aborted) throw new Error("ужатие остановлено");
  };
  let decoded: DecodedImage | undefined;
  try {
    const header = await readImageHeaderOf(file);
    alive();
    if (header.animated) return file;
    // Фото, повёрнутое по EXIF: в новом JPEG поворота нет, поэтому пиксели должны быть уже повёрнуты браузером.
    // Поворот на 180° и отражения по сторонам не проверить — такое фото уходит как есть.
    if (header.orientation >= 2 && header.orientation <= 4) return file;
    // Пикселей больше предела видно уже по заголовку: такая картинка не разбирается, память не тратится. Сторон в
    // заголовке нет — файл испорчен, и сколько памяти займёт разбор, не узнать: его разберёт сервер.
    if (!header.storedSize || header.storedSize.width * header.storedSize.height > MAX_INPUT_PIXELS) return file;
    decoded = await codec.decode(file);
    alive();
    const { width, height } = decoded;
    if (!width || !height || width * height > MAX_INPUT_PIXELS) return file;
    if (header.orientation >= 5) {
      const turned = header.storedSize && header.storedSize.width === height && header.storedSize.height === width;
      if (!turned) return file;
    }
    if (width <= MAX_IMAGE_SIDE && height <= MAX_IMAGE_SIDE && fitsImageBytes(file.size)) return file;
    const allowed = (type: EncodedType) => !acceptedMediaTypes || acceptedMediaTypes.includes(type);
    const photo = /jpe?g/.test(file.type.toLowerCase());
    const transparent = !photo && header.mayHaveAlpha && (await hasTransparency(decoded));
    alive();
    for (let size = sidesWithinLimit(width, height); ; size = shrunkSides(size)) {
      const found = await encodeWithinLimit(decoded, size, { photo, transparent, allowed, alive });
      if (found) return found.size < file.size ? new File([found], nameFor(file.name, found.type), { type: found.type, lastModified: file.lastModified }) : file;
      if (size.width === 1 && size.height === 1) return file;
    }
  } finally {
    decoded?.close();
  }
}

/** Проверка не удалась — считаем, что прозрачность есть: PNG её сохранит, JPEG залил бы белым. */
async function hasTransparency(image: DecodedImage): Promise<boolean> {
  try {
    return await image.transparent();
  } catch {
    return true;
  }
}

const EXTENSIONS: Record<string, readonly string[]> = { "image/jpeg": ["jpg", "jpeg", "jpe"], "image/png": ["png"] };

/**
 * Имя под новый формат: сервер сверяет расширение с содержимым и не примет JPEG под именем `.png`. Расширение уже
 * подходит — имя прежнее; иначе `.jpg` или `.png` вместо старого.
 */
function nameFor(name: string, type: string): string {
  const extensions = EXTENSIONS[type] ?? [];
  const dot = name.lastIndexOf(".");
  const extension = dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
  if (extensions.includes(extension)) return name;
  return `${dot > 0 ? name.slice(0, dot) : name}.${extensions[0] ?? extension}`;
}

/** Первый вариант в пределах: тот же порядок, что `encodeWithinLimit` сервера. */
async function encodeWithinLimit(
  image: DecodedImage,
  size: { width: number; height: number },
  { photo, transparent, allowed, alive }: { photo: boolean; transparent: boolean; allowed: (type: EncodedType) => boolean; alive: () => void },
): Promise<Blob | null> {
  const jpeg = async (quality: number) => {
    alive();
    return image.encode(size, "image/jpeg", quality / 100);
  };
  const fits = (blob: Blob) => fitsImageBytes(blob.size);
  if (!photo && allowed("image/png")) {
    alive();
    const png = await image.encode(size, "image/png");
    if (fits(png)) {
      if (transparent || !allowed("image/jpeg")) return png;
      const smaller = await jpeg(JPEG_QUALITIES[0]);
      return smaller.size < png.size ? smaller : png;
    }
  }
  // Прозрачное в JPEG теряет прозрачность — сервер делает так же, на белом фоне.
  if (!allowed("image/jpeg")) return null;
  for (const quality of JPEG_QUALITIES) {
    const encoded = await jpeg(quality);
    if (fits(encoded)) return encoded;
  }
  return null;
}

/** Сколько пикселей проверять на прозрачность за раз: полоса во всю ширину, ~16 МБ памяти. */
const TRANSPARENCY_STRIP_PIXELS = 4_000_000;

/**
 * Кодек на `createImageBitmap` и `OffscreenCanvas`. Чего-то из них нет — `null`. Холст у картинки один на все попытки и
 * после работы обнуляется: на телефоне большое фото не держит в памяти несколько холстов сразу.
 */
export function browserImageCodec(): ImageCodec {
  if (typeof createImageBitmap !== "function" || typeof OffscreenCanvas !== "function") return null;
  return {
    async decode(file) {
      const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
      let canvas: OffscreenCanvas | undefined;
      /** Холст нужного размера, чистый: смена размера стирает его и сбрасывает настройки. */
      const surface = (size: { width: number; height: number }) => {
        canvas ??= new OffscreenCanvas(1, 1);
        canvas.width = size.width;
        canvas.height = size.height;
        const context = canvas.getContext("2d");
        if (!context) throw new Error("canvas 2d недоступен");
        return { canvas, context };
      };
      return {
        width: bitmap.width,
        height: bitmap.height,
        encode(size, type, quality) {
          const { canvas, context } = surface(size);
          if (type === "image/jpeg") {
            context.fillStyle = "#ffffff";
            context.fillRect(0, 0, size.width, size.height);
          }
          context.imageSmoothingEnabled = true;
          context.imageSmoothingQuality = "high";
          context.drawImage(bitmap, 0, 0, size.width, size.height);
          return canvas.convertToBlob({ type, ...(quality !== undefined && { quality }) });
        },
        async transparent() {
          // Каждый пиксель в исходном размере, полосами: уменьшенная копия потеряла бы крошечную прозрачную область.
          const { width, height } = bitmap;
          const rows = Math.max(1, Math.floor(TRANSPARENCY_STRIP_PIXELS / width));
          for (let top = 0; top < height; top += rows) {
            const strip = { width, height: Math.min(rows, height - top) };
            const { context } = surface(strip);
            context.drawImage(bitmap, 0, top, strip.width, strip.height, 0, 0, strip.width, strip.height);
            const { data } = context.getImageData(0, 0, strip.width, strip.height);
            for (let index = 3; index < data.length; index += 4) if (data[index]! < 255) return true;
            // Между полосами — отдать ход: отмена и срок срабатывают вовремя.
            await new Promise((resolve) => setTimeout(resolve, 0));
          }
          return false;
        },
        close() {
          bitmap.close();
          if (canvas) canvas.width = canvas.height = 0;
        },
      };
    },
  };
}
