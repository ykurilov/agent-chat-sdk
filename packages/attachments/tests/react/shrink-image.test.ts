// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { MAX_IMAGE_SIDE } from "../../src/image-limits";
import { shrinkImageForUpload } from "../../src/react/shrink-image";
import type { DecodedImage, ImageCodec } from "../../src/react/shrink-image";

/*
 * Ужатие картинки в браузере до отправки: те же пределы и правила формата, что у сервера (`fitImageForModel`).
 * Настоящий canvas проверяет браузерный тест демо; здесь — решения: что ужимать, в каком формате, когда слать исходник.
 */

const MB = 1024 * 1024;
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const ascii = (text: string) => [...text].map((char) => char.charCodeAt(0));
const word = (value: number) => [value >>> 24, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff];
const pngIhdr = ({ width, height }: { width: number; height: number }, colorType = 6) => [0, 0, 0, 13, ...ascii("IHDR"), ...word(width), ...word(height), 8, colorType, 0, 0, 0, 0, 0, 0, 0];
const jpegFrame = ({ width, height }: { width: number; height: number }) => [0xff, 0xc0, 0, 17, 8, height >> 8, height & 0xff, width >> 8, width & 0xff, 3, ...new Array(9).fill(0)];
/** Начало обычной картинки: стороны записаны, как у настоящего файла. Сколько пикселей на деле — решает кодек-двойник. */
const PNG_HEAD = [...PNG_SIGNATURE, ...pngIhdr({ width: 4000, height: 3000 })];
const JPEG_HEAD = [0xff, 0xd8, ...jpegFrame({ width: 4000, height: 3000 })];

function fileOf(name: string, type: string, head: number[], size: number) {
  const bytes = new Uint8Array(size);
  bytes.set(head);
  return new File([bytes], name, { type });
}

interface Encoded {
  size: { width: number; height: number };
  type: string;
  quality?: number;
}

/**
 * Кодек-двойник: размер PNG и JPEG считается от пикселей и качества. `pngPerPixel`/`jpegPerPixel` — байт на пиксель
 * (JPEG при качестве 80, ниже — пропорционально).
 */
function fakeCodec({ width, height, transparent = false, pngPerPixel = 3, jpegPerPixel = 0.5 }: { width: number; height: number; transparent?: boolean; pngPerPixel?: number; jpegPerPixel?: number }) {
  const encoded: Encoded[] = [];
  const closed = vi.fn();
  const image: DecodedImage = {
    width,
    height,
    encode: async (size, type, quality) => {
      encoded.push({ size, type, ...(quality !== undefined && { quality }) });
      const pixels = size.width * size.height;
      const bytes = type === "image/png" ? pixels * pngPerPixel : pixels * jpegPerPixel * ((quality ?? 0.8) / 0.8);
      return new Blob([new Uint8Array(Math.round(bytes))], { type });
    },
    transparent: () => transparent,
    close: closed,
  };
  const decode = vi.fn(async () => image);
  return { codec: { decode } as ImageCodec, decode, encoded, closed };
}

describe("ужатие картинки в браузере до отправки", () => {
  it("фото с телефона: стороны до предела сервера, JPEG лучшего качества, файл меньше исходника", async () => {
    const { codec, encoded, closed } = fakeCodec({ width: 4032, height: 3024 });
    const photo = fileOf("IMG_0001.jpeg", "image/jpeg", JPEG_HEAD, 6 * MB);
    const result = await shrinkImageForUpload(photo, { codec });
    expect(result).not.toBe(photo);
    expect(result.type).toBe("image/jpeg");
    expect(result.name).toBe("IMG_0001.jpeg");
    expect(result.size).toBeLessThan(photo.size);
    expect(encoded).toEqual([{ size: { width: MAX_IMAGE_SIDE, height: 1500 }, type: "image/jpeg", quality: 0.8 }]);
    expect(closed).toHaveBeenCalled();
  });

  it("скриншот Retina без прозрачности: меньший из PNG и JPEG", async () => {
    const { codec, encoded } = fakeCodec({ width: 3024, height: 1964, pngPerPixel: 0.6, jpegPerPixel: 0.3 });
    const shot = fileOf("Снимок экрана.png", "image/png", PNG_HEAD, 5 * MB);
    const result = await shrinkImageForUpload(shot, { codec });
    expect(encoded.map(({ type }) => type)).toEqual(["image/png", "image/jpeg"]);
    expect(encoded[0]!.size).toEqual({ width: 2000, height: 1299 });
    expect(result.type).toBe("image/jpeg");
    // Сервер сверяет расширение с содержимым: JPEG под именем .png он бы не принял.
    expect(result.name).toBe("Снимок экрана.jpg");
  });

  it("PNG с прозрачностью остаётся PNG", async () => {
    const { codec } = fakeCodec({ width: 3000, height: 3000, transparent: true, pngPerPixel: 0.5, jpegPerPixel: 0.1 });
    const result = await shrinkImageForUpload(fileOf("logo.png", "image/png", PNG_HEAD, 8 * MB), { codec });
    expect(result.type).toBe("image/png");
    expect(result.name).toBe("logo.png");
  });

  it("не влезло — качество JPEG ниже, потом стороны меньше, как у сервера", async () => {
    const { codec, encoded } = fakeCodec({ width: 4000, height: 4000, jpegPerPixel: 2 });
    const result = await shrinkImageForUpload(fileOf("huge.jpg", "image/jpeg", JPEG_HEAD, 19 * MB), { codec });
    expect(result.name).toBe("huge.jpg");
    expect(encoded.map(({ quality }) => quality)).toEqual([0.8, 0.7, 0.55, 0.4, 0.8, 0.7, 0.55]);
    expect(encoded.at(-1)!.size).toEqual({ width: 1500, height: 1500 });
    expect(result.size).toBeLessThan(4.5 * MB);
  });

  it("приложение разрешило только PNG — JPEG на выходе не появится", async () => {
    const { codec, encoded } = fakeCodec({ width: 3024, height: 1964, pngPerPixel: 0.6, jpegPerPixel: 0.3 });
    const result = await shrinkImageForUpload(fileOf("shot.png", "image/png", PNG_HEAD, 5 * MB), { codec, acceptedMediaTypes: ["image/png"] });
    expect(encoded.map(({ type }) => type)).toEqual(["image/png"]);
    expect(result.type).toBe("image/png");
  });

  it("картинка уже в пределах — уходит тот же файл, ничего не перекодируется", async () => {
    const { codec, encoded } = fakeCodec({ width: 1600, height: 1000 });
    const small = fileOf("small.jpg", "image/jpeg", JPEG_HEAD, 400 * 1024);
    expect(await shrinkImageForUpload(small, { codec })).toBe(small);
    expect(encoded).toEqual([]);
  });

  it("ужатое вышло не меньше исходника — уходит исходник", async () => {
    const { codec } = fakeCodec({ width: 2400, height: 1800, jpegPerPixel: 1 });
    const photo = fileOf("dense.jpg", "image/jpeg", JPEG_HEAD, 1 * MB);
    expect(await shrinkImageForUpload(photo, { codec })).toBe(photo);
  });

  it.each([
    ["GIF (бывает анимированным)", fileOf("cat.gif", "image/gif", ascii("GIF89a"), 6 * MB)],
    ["анимированный PNG", fileOf("cat.png", "image/png", [...PNG_SIGNATURE, ...ascii("\0\0\0\x08acTL"), ...ascii("IDAT")], 6 * MB)],
    ["анимированный WebP", fileOf("cat.webp", "image/webp", [...ascii("RIFF\0\0\0\0WEBPVP8X"), ...ascii("\0\0\0\0ANIM")], 6 * MB)],
    ["PDF", fileOf("doc.pdf", "application/pdf", ascii("%PDF-1.7"), 6 * MB)],
  ])("%s — не трогается", async (_, file) => {
    const { codec, decode } = fakeCodec({ width: 4000, height: 3000 });
    expect(await shrinkImageForUpload(file, { codec })).toBe(file);
    expect(decode).not.toHaveBeenCalled();
  });

  it("браузер не умеет или разбор упал — уходит исходник", async () => {
    const photo = fileOf("p.jpg", "image/jpeg", JPEG_HEAD, 6 * MB);
    expect(await shrinkImageForUpload(photo, { codec: null })).toBe(photo);
    const broken: ImageCodec = { decode: async () => Promise.reject(new Error("битая картинка")) };
    expect(await shrinkImageForUpload(photo, { codec: broken })).toBe(photo);
  });

  it("в jsdom нет canvas — по умолчанию исходник", async () => {
    const photo = fileOf("p.jpg", "image/jpeg", JPEG_HEAD, 6 * MB);
    expect(await shrinkImageForUpload(photo)).toBe(photo);
  });
});

/** JPEG с EXIF-поворотом и кадром нужных сторон (как записаны в файле, до поворота). */
function jpegWithOrientation(orientation: number, stored: { width: number; height: number }, size: number) {
  const tiff = [...ascii("MM\0*"), 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, orientation, 0, 0, 0, 0, 0, 0];
  const exif = [...ascii("Exif\0\0"), ...tiff];
  const app1 = [0xff, 0xe1, (exif.length + 2) >> 8, (exif.length + 2) & 0xff, ...exif];
  const sof = [0xff, 0xc0, 0, 17, 8, stored.height >> 8, stored.height & 0xff, stored.width >> 8, stored.width & 0xff, 3, ...new Array(9).fill(0)];
  return fileOf("IMG.jpg", "image/jpeg", [0xff, 0xd8, ...app1, ...sof], size);
}

/** PNG: подпись, IHDR с типом цвета, потом IDAT — заголовок без прозрачности читается точно. */
function pngOfColorType(colorType: number, size: number) {
  const ihdr = [0, 0, 0, 13, ...ascii("IHDR"), 0, 0, 0x0b, 0xb8, 0, 0, 0x0b, 0xb8, 8, colorType, 0, 0, 0, 0, 0, 0, 0];
  return fileOf("pic.png", "image/png", [...PNG_SIGNATURE, ...ihdr, 0, 0, 0, 0, ...ascii("IDAT")], size);
}

describe("ужатие: поворот по EXIF, прозрачность, срок и отмена", () => {
  it("фото с поворотом 90°: браузер повернул (стороны поменялись) — ужимается; не повернул — исходник", async () => {
    const turned = fakeCodec({ width: 3024, height: 4032 });
    const photo = jpegWithOrientation(6, { width: 4032, height: 3024 }, 6 * MB);
    expect(await shrinkImageForUpload(photo, { codec: turned.codec })).not.toBe(photo);
    const ignored = fakeCodec({ width: 4032, height: 3024 });
    expect(await shrinkImageForUpload(photo, { codec: ignored.codec })).toBe(photo);
    expect(ignored.encoded).toEqual([]);
  });

  it("поворот на 180° не проверить — исходник, картинка даже не разбирается", async () => {
    const { codec, decode } = fakeCodec({ width: 4032, height: 3024 });
    const photo = jpegWithOrientation(3, { width: 4032, height: 3024 }, 6 * MB);
    expect(await shrinkImageForUpload(photo, { codec })).toBe(photo);
    expect(decode).not.toHaveBeenCalled();
  });

  it("пикселей по заголовку больше предела — картинка не разбирается: память телефона не тратится", async () => {
    const { codec, decode } = fakeCodec({ width: 16000, height: 16000 });
    const sides = [0, 0, 0x3e, 0x80];
    const ihdr = [0, 0, 0, 13, ...ascii("IHDR"), ...sides, ...sides, 8, 2, 0, 0, 0, 0, 0, 0, 0];
    const huge = fileOf("huge.png", "image/png", [...PNG_SIGNATURE, ...ihdr, 0, 0, 0, 0, ...ascii("IDAT")], 8 * MB);
    expect(await shrinkImageForUpload(huge, { codec })).toBe(huge);
    expect(decode).not.toHaveBeenCalled();
    const jpeg = jpegWithOrientation(1, { width: 16000, height: 16000 }, 8 * MB);
    expect(await shrinkImageForUpload(jpeg, { codec })).toBe(jpeg);
    expect(decode).not.toHaveBeenCalled();
  });

  it("простой WebP: стороны VP8 и VP8L читаются — огромный не разбирается, обычный ужимается", async () => {
    const riff = (chunk: string, data: number[]) => [...ascii("RIFF\0\0\0\0WEBP"), ...ascii(chunk), 0, 0, 0, 0, ...data];
    const le14 = (value: number) => [value & 0xff, value >> 8];
    const lossy = ({ width, height }: { width: number; height: number }) => riff("VP8 ", [0, 0, 0, 0x9d, 0x01, 0x2a, ...le14(width), ...le14(height)]);
    const lossless = ({ width, height }: { width: number; height: number }) => {
      const bits = (width - 1) | ((height - 1) << 14);
      return riff("VP8L", [0x2f, bits & 0xff, (bits >>> 8) & 0xff, (bits >>> 16) & 0xff, (bits >>> 24) & 0xff]);
    };
    for (const head of [lossy({ width: 16000, height: 16000 }), lossless({ width: 16000, height: 16000 })]) {
      const { codec, decode } = fakeCodec({ width: 16000, height: 16000 });
      const huge = fileOf("huge.webp", "image/webp", head, 30 * MB);
      expect(await shrinkImageForUpload(huge, { codec })).toBe(huge);
      expect(decode).not.toHaveBeenCalled();
    }
    for (const head of [lossy({ width: 4000, height: 3000 }), lossless({ width: 4000, height: 3000 })]) {
      const { codec, decode } = fakeCodec({ width: 4000, height: 3000 });
      const photo = fileOf("photo.webp", "image/webp", head, 8 * MB);
      expect(await shrinkImageForUpload(photo, { codec })).not.toBe(photo);
      expect(decode).toHaveBeenCalledTimes(1);
    }
  });

  it("кадр JPEG дальше начала файла (длинные метаданные) находится — граница по пикселям работает до разбора", async () => {
    // Куски метаданных по 64 КБ: кадр оказывается за первыми 256 КБ файла.
    const filler = new Array(65_533).fill(0);
    const app2 = [0xff, 0xe2, 0xff, 0xff, ...filler];
    const metadata = [...app2, ...app2, ...app2, ...app2, ...app2];
    expect(metadata.length + 2).toBeGreaterThan(256 * 1024);
    const huge = fileOf("huge.jpg", "image/jpeg", [0xff, 0xd8, ...metadata, ...jpegFrame({ width: 16000, height: 16000 })], 30 * MB);
    const big = fakeCodec({ width: 16000, height: 16000 });
    expect(await shrinkImageForUpload(huge, { codec: big.codec })).toBe(huge);
    expect(big.decode).not.toHaveBeenCalled();

    const photo = fileOf("photo.jpg", "image/jpeg", [0xff, 0xd8, ...metadata, ...jpegFrame({ width: 4000, height: 3000 })], 8 * MB);
    const usual = fakeCodec({ width: 4000, height: 3000 });
    expect(await shrinkImageForUpload(photo, { codec: usual.codec })).not.toBe(photo);
  });

  it("сторон в заголовке нет (файл испорчен) — не разбирается: сколько памяти займёт, не узнать", async () => {
    const { codec, decode } = fakeCodec({ width: 4000, height: 3000 });
    const broken = fileOf("broken.jpg", "image/jpeg", [0xff, 0xd8, 0xff, 0xe0], 8 * MB);
    expect(await shrinkImageForUpload(broken, { codec })).toBe(broken);
    expect(decode).not.toHaveBeenCalled();
  });

  it("PNG без альфы по заголовку — прозрачность не ищется; с альфой — ищется; поиск упал — остаётся PNG", async () => {
    const rgb = fakeCodec({ width: 3000, height: 3000, pngPerPixel: 0.4, jpegPerPixel: 0.1 });
    const look = vi.spyOn((await rgb.codec!.decode(new Blob())), "transparent");
    expect((await shrinkImageForUpload(pngOfColorType(2, 8 * MB), { codec: rgb.codec })).type).toBe("image/jpeg");
    expect(look).not.toHaveBeenCalled();

    const broken = fakeCodec({ width: 3000, height: 3000, pngPerPixel: 0.4, jpegPerPixel: 0.1 });
    (await broken.codec!.decode(new Blob())).transparent = () => {
      throw new Error("нет getImageData");
    };
    expect((await shrinkImageForUpload(pngOfColorType(6, 8 * MB), { codec: broken.codec })).type).toBe("image/png");
  });

  it("разбор завис — по сроку уходит исходник", async () => {
    vi.useFakeTimers();
    try {
      const photo = fileOf("p.jpg", "image/jpeg", JPEG_HEAD, 6 * MB);
      const hung: ImageCodec = { decode: () => new Promise(() => {}) };
      let result: File | undefined;
      void shrinkImageForUpload(photo, { codec: hung, deadlineMs: 5_000 }).then((file) => (result = file));
      await vi.advanceTimersByTimeAsync(4_999);
      expect(result).toBeUndefined();
      await vi.advanceTimersByTimeAsync(1);
      expect(result).toBe(photo);
    } finally {
      vi.useRealTimers();
    }
  });

  it("отмена между шагами: ответ — исходник сразу, дальше не кодирует, картинка закрыта", async () => {
    const { codec, encoded, closed } = fakeCodec({ width: 4000, height: 4000, jpegPerPixel: 2 });
    const stop = new AbortController();
    const image = await codec!.decode(new Blob());
    const encode = image.encode;
    image.encode = async (...args) => {
      const blob = await encode(...args);
      stop.abort();
      return blob;
    };
    const photo = fileOf("huge.jpg", "image/jpeg", JPEG_HEAD, 19 * MB);
    expect(await shrinkImageForUpload(photo, { codec, signal: stop.signal })).toBe(photo);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(encoded).toHaveLength(1);
    expect(closed).toHaveBeenCalled();
  });
});

describe("кодек браузера", () => {
  /** Холсты-двойники: сколько создано, какой размер сейчас, какие полосы прочитаны. */
  function stubCanvas({ width, height, transparentRow }: { width: number; height: number; transparentRow?: number }) {
    const canvases: { width: number; height: number }[] = [];
    vi.stubGlobal("createImageBitmap", async () => ({ width, height, close: vi.fn() }));
    vi.stubGlobal(
      "OffscreenCanvas",
      class {
        width: number;
        height: number;
        private top = 0;
        constructor(w: number, h: number) {
          this.width = w;
          this.height = h;
          canvases.push(this);
        }
        getContext() {
          return {
            fillRect() {},
            drawImage: (_: unknown, ...args: number[]) => {
              if (args.length === 8) this.top = args[1]!;
            },
            getImageData: (_x: number, _y: number, w: number, h: number) => {
              const data = new Uint8ClampedArray(w * h * 4).fill(255);
              if (transparentRow !== undefined && transparentRow >= this.top && transparentRow < this.top + h) data[(transparentRow - this.top) * w * 4 + 3] = 0;
              return { data };
            },
          };
        }
        convertToBlob = async ({ type }: { type: string }) => new Blob([new Uint8Array(this.width * this.height * 0.1)], { type });
      },
    );
    return canvases;
  }

  it("один холст на все попытки, после работы он обнулён", async () => {
    const canvases = stubCanvas({ width: 4000, height: 3000 });
    try {
      const { browserImageCodec } = await import("../../src/react/shrink-image");
      const result = await shrinkImageForUpload(fileOf("p.jpg", "image/jpeg", JPEG_HEAD, 9 * MB), { codec: browserImageCodec() });
      expect(result.type).toBe("image/jpeg");
      expect(canvases).toHaveLength(1);
      expect(canvases[0]).toMatchObject({ width: 0, height: 0 });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("прозрачность ищется по каждому пикселю: один прозрачный пиксель внизу большой картинки найден", async () => {
    stubCanvas({ width: 4000, height: 3000, transparentRow: 2999 });
    try {
      const { browserImageCodec } = await import("../../src/react/shrink-image");
      const image = await browserImageCodec()!.decode(new Blob());
      expect(await image.transparent()).toBe(true);
      stubCanvas({ width: 4000, height: 3000 });
      expect(await (await browserImageCodec()!.decode(new Blob())).transparent()).toBe(false);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
