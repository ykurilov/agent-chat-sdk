// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { englishAttachmentsLabels, russianAttachmentsLabels } from "../../src/react/labels";
import type { DecodedImage, ImageCodec } from "../../src/react/shrink-image";
import { useAttachmentsController } from "../../src/react/use-attachments-controller";
import type { AttachmentsControllerInput } from "../../src/react/use-attachments-controller";

/*
 * Медленная загрузка. Фото с телефона ужимается в браузере до отправки; загрузка, которая не двигается дольше срока,
 * прерывается с понятной ошибкой; у сбоев, которые лечит повтор, — «Повторить»; 413 от прокси — «слишком большой».
 * Сроки — подменёнными часами.
 */

const settings = { maxFiles: 5, maxFileBytes: 20 * 1024 * 1024, maxMessageTextTokens: 100, accept: "image/png,image/jpeg,.txt" };
const deadlines = { stallMs: 30_000, replyMs: 120_000, transportMinBytesPerSecond: 50 * 1024 };

class FakeXhr {
  static sent: FakeXhr[] = [];
  body: unknown;
  status = 0;
  responseText = "";
  aborted = false;
  upload: { onprogress: ((event: { lengthComputable: boolean; loaded: number; total: number }) => void) | null; onload: (() => void) | null } = { onprogress: null, onload: null };
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onabort: (() => void) | null = null;
  ontimeout: (() => void) | null = null;
  open() {}
  send(body: unknown) {
    this.body = body;
    FakeXhr.sent.push(this);
  }
  abort() {
    this.aborted = true;
    this.onabort?.();
  }
  get file() {
    return (this.body as FormData).get("file") as File;
  }
  progress(loaded: number, total: number) {
    this.upload.onprogress?.({ lengthComputable: true, loaded, total });
  }
  respond(status: number, body: string) {
    this.status = status;
    this.responseText = body;
    this.onload?.();
  }
  done(id: string) {
    this.respond(201, JSON.stringify({ id, name: this.file.name, mediaType: this.file.type, kind: "text", size: this.file.size }));
  }
}

const pageFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input);
  if (url.endsWith("/attachments/settings")) return Response.json(settings);
  if ((init?.method ?? "GET") === "DELETE") return new Response(null, { status: 204 });
  throw new Error(`неожиданный ${init?.method ?? "GET"} ${url}`);
});

function browserOwnFetch(handler: typeof globalThis.fetch): typeof globalThis.fetch {
  const own = handler.bind(null);
  Object.defineProperty(own, "name", { value: "fetch" });
  return own;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  FakeXhr.sent = [];
  vi.stubGlobal("XMLHttpRequest", FakeXhr);
  vi.stubGlobal("fetch", browserOwnFetch(pageFetch as unknown as typeof globalThis.fetch));
  URL.createObjectURL = vi.fn(() => "blob:preview");
  URL.revokeObjectURL = vi.fn();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** Начало фото JPEG 4000×3000: кадр со сторонами сразу за меткой начала. */
const PHOTO_HEAD = [0xff, 0xd8, 0xff, 0xc0, 0, 17, 8, 0x0b, 0xb8, 0x0f, 0xa0, 3];
const txt = (name: string) => new File(["абв"], name, { type: "text/plain" });
type Controller = ReturnType<typeof useAttachmentsController>;

function setup(input: Partial<AttachmentsControllerInput> = {}) {
  return renderHook(() =>
    useAttachmentsController({ api: "/api/chat", chatId: "c1", modelSeesImages: true, busyRetryDelayMs: 1, uploadDeadlines: deadlines, imageCodec: null, ...input }, russianAttachmentsLabels),
  ).result;
}
const flush = () => act(async () => {
  await vi.advanceTimersByTimeAsync(0);
});
const wait = (ms: number) => act(async () => {
  await vi.advanceTimersByTimeAsync(ms);
});
const add = async (result: { current: Controller }, ...files: File[]) => {
  await act(async () => result.current.composer.onAddFiles(files));
  await flush();
};
const item = (result: { current: Controller }, index = 0) => result.current.composer.items[index]!;

describe("зависшая загрузка", () => {
  it("нет прогресса дольше срока — загрузка прервана, понятная ошибка и «Повторить»; повтор доводит файл до конца", async () => {
    const result = setup();
    await add(result, txt("a.txt"));
    const first = FakeXhr.sent[0]!;
    await act(async () => first.progress(10, 100));
    await wait(29_000);
    expect(item(result).status).toBe("uploading");
    await wait(1_000);
    expect(first.aborted).toBe(true);
    expect(item(result)).toMatchObject({ status: "error", onRetry: expect.any(Function) });
    expect(result.current.composer.notice).toBe(russianAttachmentsLabels.fileProblem("a.txt", russianAttachmentsLabels.errors.stalled));
    expect(result.current.ready).toBe(false);

    await act(async () => item(result).onRetry!());
    await flush();
    expect(FakeXhr.sent).toHaveLength(2);
    expect(item(result)).toMatchObject({ status: "uploading", progress: 0 });
    expect(item(result)).not.toHaveProperty("onRetry");
    expect(result.current.composer.notice).toBeUndefined();
    await act(async () => FakeXhr.sent[1]!.done("id-1"));
    await flush();
    expect(item(result).status).toBe("ready");
    expect(result.current.ready).toBe(true);
  });

  it("медленная, но идущая загрузка не прерывается: срок считается от последнего движения", async () => {
    const result = setup();
    await add(result, txt("a.txt"));
    const xhr = FakeXhr.sent[0]!;
    for (let loaded = 1; loaded <= 5; loaded++) {
      await wait(25_000);
      await act(async () => xhr.progress(loaded, 100));
    }
    expect(xhr.aborted).toBe(false);
    expect(item(result).status).toBe("uploading");
  });

  it("файл отправлен целиком — ответ сервера ждём дольше; не пришёл и за этот срок — ошибка «зависла»", async () => {
    const result = setup();
    await add(result, txt("a.txt"));
    const xhr = FakeXhr.sent[0]!;
    await act(async () => xhr.progress(100, 100));
    await wait(119_000);
    expect(xhr.aborted).toBe(false);
    await wait(1_000);
    expect(item(result)).toMatchObject({ status: "error", onRetry: expect.any(Function) });
    expect(result.current.composer.notice).toContain(russianAttachmentsLabels.errors.stalled);
  });

  it("свой fetch приложения: прогресса нет, срок на весь запрос по размеру файла; запрос отменяется", async () => {
    let signal: AbortSignal | undefined;
    const appFetch = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).endsWith("/settings")) return Promise.resolve(Response.json(settings));
      signal = init!.signal!;
      return new Promise<Response>(() => {});
    });
    const result = setup({ fetch: appFetch as unknown as typeof globalThis.fetch });
    await add(result, txt("a.txt"));
    await wait(deadlines.replyMs - 1);
    expect(item(result).status).toBe("uploading");
    await wait(1_000);
    expect(signal?.aborted).toBe(true);
    expect(item(result)).toMatchObject({ status: "error", onRetry: expect.any(Function) });
    expect(result.current.composer.notice).toContain(russianAttachmentsLabels.errors.stalled);
  });
});

describe("«Повторить» и отказы", () => {
  it("обрыв сети — «Повторить» есть", async () => {
    const result = setup();
    await add(result, txt("a.txt"));
    await act(async () => FakeXhr.sent[0]!.onerror?.());
    await flush();
    expect(item(result)).toMatchObject({ status: "error", onRetry: expect.any(Function) });
    expect(result.current.composer.notice).toContain(russianAttachmentsLabels.errors.other);
  });

  it("отказ сервера по сути файла — повтор не поможет, кнопки нет", async () => {
    const result = setup();
    await add(result, txt("a.txt"));
    await act(async () => FakeXhr.sent[0]!.respond(400, JSON.stringify({ error: { kind: "unsupported_type" } })));
    await flush();
    expect(item(result).status).toBe("error");
    expect(item(result)).not.toHaveProperty("onRetry");
  });

  it("413 от прокси с HTML вместо JSON — «файл слишком большой», без «Повторить»", async () => {
    const result = setup();
    await add(result, txt("a.txt"));
    await act(async () => FakeXhr.sent[0]!.respond(413, "<html><body><h1>413 Request Entity Too Large</h1></body></html>"));
    await flush();
    expect(result.current.composer.notice).toBe(russianAttachmentsLabels.fileProblem("a.txt", russianAttachmentsLabels.errors.too_large));
    expect(item(result)).not.toHaveProperty("onRetry");
  });

  it("413 через свой fetch приложения — тоже «слишком большой»", async () => {
    const appFetch = vi.fn(async (input: RequestInfo | URL) =>
      String(input).endsWith("/settings") ? Response.json(settings) : new Response("<html>413</html>", { status: 413, headers: { "content-type": "text/html" } }),
    );
    const result = setup({ fetch: appFetch as unknown as typeof globalThis.fetch });
    await add(result, txt("a.txt"));
    await flush();
    expect(result.current.composer.notice).toContain(russianAttachmentsLabels.errors.too_large);
  });

  it("файл удалён с сервера после возврата в поле — «Повторить» загружает его снова", async () => {
    const result = setup();
    await add(result, txt("a.txt"));
    await act(async () => FakeXhr.sent[0]!.done("id-1"));
    await flush();
    act(() => result.current.markSent());
    act(() => result.current.restoreFiles("attachment_expired"));
    expect(item(result)).toMatchObject({ status: "error", onRetry: expect.any(Function) });
    await act(async () => item(result).onRetry!());
    await flush();
    expect(FakeXhr.sent).toHaveLength(2);
    await act(async () => FakeXhr.sent[1]!.done("id-2"));
    await flush();
    expect(result.current.readFiles()).toEqual([expect.objectContaining({ url: "attachment:id-2" })]);
  });

  it("английские надписи — свой текст для зависшей загрузки", () => {
    expect(englishAttachmentsLabels.errors.stalled).toMatch(/upload/i);
  });
});

describe("ужатие картинки до отправки", () => {
  function codec(): ImageCodec {
    const image: DecodedImage = {
      width: 4032,
      height: 3024,
      encode: async (size, type) => new Blob([new Uint8Array(size.width * size.height * 0.2)], { type }),
      transparent: () => false,
      close: () => {},
    };
    return { decode: async () => image };
  }

  it("фото с телефона уходит ужатым; повтор после сбоя не ужимает заново", async () => {
    const own = codec()!;
    const decode = vi.spyOn(own, "decode");
    const result = setup({ imageCodec: own });
    const photo = new File([new Uint8Array(PHOTO_HEAD), new Uint8Array(8 * 1024 * 1024)], "IMG_1.jpeg", { type: "image/jpeg" });
    await add(result, photo);
    const sent = FakeXhr.sent[0]!.file;
    expect(sent.type).toBe("image/jpeg");
    expect(sent.name).toBe("IMG_1.jpeg");
    expect(sent.size).toBeLessThan(1024 * 1024);
    await act(async () => FakeXhr.sent[0]!.onerror?.());
    await flush();
    await act(async () => item(result).onRetry!());
    await flush();
    expect(FakeXhr.sent[1]!.file).toBe(sent);
    expect(decode).toHaveBeenCalledTimes(1);
  });
});

describe("ужатие не держит очередь", () => {
  const photo = () => new File([new Uint8Array(PHOTO_HEAD), new Uint8Array(8 * 1024 * 1024)], "IMG_2.jpeg", { type: "image/jpeg" });

  it("разбор картинки завис — по сроку уходит исходник, загрузка идёт", async () => {
    const hung: ImageCodec = { decode: () => new Promise(() => {}) };
    const result = setup({ imageCodec: hung, shrinkDeadlineMs: 20_000 });
    const original = photo();
    await add(result, original);
    expect(FakeXhr.sent).toHaveLength(0);
    await wait(20_000);
    expect(FakeXhr.sent).toHaveLength(1);
    expect(FakeXhr.sent[0]!.file).toBe(original);
  });

  it("файл убрали, пока он ужимается: ужатие брошено, загрузки нет, место в очереди свободно", async () => {
    let decoded: (image: DecodedImage) => void = () => {};
    const close = vi.fn();
    const slow: ImageCodec = { decode: () => new Promise((resolve) => (decoded = resolve)) };
    const result = setup({ imageCodec: slow });
    await add(result, photo(), txt("a.txt"), txt("b.txt"));
    // Картинка ужимается; a.txt по порядку выбора ждёт её, b.txt — свободного места.
    expect(FakeXhr.sent).toHaveLength(0);
    await act(async () => result.current.composer.onRemove(item(result, 0).id));
    await flush();
    expect(FakeXhr.sent.map((xhr) => xhr.file.name)).toEqual(["a.txt", "b.txt"]);
    decoded({ width: 4032, height: 3024, encode: vi.fn(), transparent: () => false, close });
    await flush();
    expect(close).toHaveBeenCalled();
    expect(FakeXhr.sent).toHaveLength(2);
  });

  it("свой fetch приложения не слышит отмену: убранный файл не ждёт ни ответа, ни срока", async () => {
    const appFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).endsWith("/attachments/settings")) return Response.json(settings);
      if ((init?.method ?? "GET") === "DELETE") return new Response(null, { status: 204 });
      return new Promise<Response>(() => {});
    });
    const { uploadFile } = await import("../../src/react/upload-file");
    const stop = new AbortController();
    let outcome: unknown;
    void uploadFile({ url: "/u", file: txt("a.txt"), signal: stop.signal, transport: appFetch as unknown as typeof globalThis.fetch, onProgress: () => {}, deadlines }).catch((error) => (outcome = error));
    await flush();
    stop.abort();
    await flush();
    expect(outcome).toMatchObject({ name: "AbortError" });
  });
});

describe("порядок загрузок", () => {
  it("загрузки стартуют в порядке выбора: картинка, ужатая быстрее, не обгоняет предыдущую", async () => {
    // Первая картинка разбирается дольше второй.
    const delays = [300, 10];
    const slowThenFast: ImageCodec = {
      decode: () =>
        new Promise((resolve) =>
          setTimeout(() => resolve({ width: 4032, height: 3024, encode: async (size, type) => new Blob([new Uint8Array(1000)], { type }), transparent: () => false, close: () => {} }), delays.shift()),
        ),
    };
    const result = setup({ imageCodec: slowThenFast });
    const jpeg = (name: string) => new File([new Uint8Array(PHOTO_HEAD), new Uint8Array(8 * 1024 * 1024)], name, { type: "image/jpeg" });
    await add(result, jpeg("photo-1.jpeg"), jpeg("photo-2.jpeg"));
    await wait(50);
    expect(FakeXhr.sent).toHaveLength(0);
    await wait(300);
    expect(FakeXhr.sent.map((xhr) => xhr.file.name)).toEqual(["photo-1.jpeg", "photo-2.jpeg"]);
  });
});

describe("предел размера картинки — после ужатия", () => {
  const MB = 1024 * 1024;
  /** Снимок экрана Retina: PNG 3456×2234 больше 20 МБ. */
  function retinaPng(size = 21 * MB, { width = 3456, height = 2234 } = {}) {
    const word = (value: number) => [value >>> 24, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff];
    const ascii = (text: string) => [...text].map((char) => char.charCodeAt(0));
    const ihdr = [0, 0, 0, 13, ...ascii("IHDR"), ...word(width), ...word(height), 8, 2, 0, 0, 0, 0, 0, 0, 0];
    const bytes = new Uint8Array(size);
    bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...ihdr, 0, 0, 0, 0, ...ascii("IDAT")]);
    return new File([bytes], "Снимок экрана.png", { type: "image/png" });
  }
  const codec = (encodedBytes: number): ImageCodec => ({
    decode: async () => ({ width: 3456, height: 2234, encode: async (_size, type) => new Blob([new Uint8Array(encodedBytes)], { type }), transparent: () => false, close: () => {} }),
  });
  const settingsLoaded = () => act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });

  it("PNG больше 20 МБ, который браузер ужмёт, принимается и уходит ужатым", async () => {
    const result = setup({ imageCodec: codec(800 * 1024) });
    await settingsLoaded();
    await add(result, retinaPng());
    expect(result.current.composer.notice).toBeUndefined();
    expect(FakeXhr.sent).toHaveLength(1);
    expect(FakeXhr.sent[0]!.file.size).toBe(800 * 1024);
  });

  it("браузер не умеет ужимать — прежняя проверка: отказ сразу", async () => {
    const result = setup({ imageCodec: null });
    await settingsLoaded();
    await add(result, retinaPng());
    expect(result.current.composer.items).toEqual([]);
    expect(result.current.composer.notice).toBe(russianAttachmentsLabels.fileTooLarge("Снимок экрана.png", 20 * MB));
    expect(FakeXhr.sent).toHaveLength(0);
  });

  it("ужатие сорвалось — отказ с пределом и «Повторить», который ужимает заново и доводит файл", async () => {
    let calls = 0;
    const flaky: ImageCodec = {
      decode: async (file) => {
        calls++;
        if (calls === 1) throw new Error("не хватило памяти");
        return codec(800 * 1024)!.decode(file);
      },
    };
    const result = setup({ imageCodec: flaky });
    await settingsLoaded();
    await add(result, retinaPng());
    expect(FakeXhr.sent).toHaveLength(0);
    expect(item(result)).toMatchObject({ status: "error", onRetry: expect.any(Function) });
    expect(item(result).previewUrl).toBeUndefined();
    expect(result.current.composer.notice).toBe(russianAttachmentsLabels.fileTooLarge("Снимок экрана.png", 20 * MB));

    await act(async () => item(result).onRetry!());
    await flush();
    expect(calls).toBe(2);
    expect(FakeXhr.sent).toHaveLength(1);
    expect(FakeXhr.sent[0]!.file.size).toBe(800 * 1024);
    expect(item(result).previewUrl).toEqual(expect.any(String));
    expect(result.current.composer.notice).toBeUndefined();
  });

  it("ужатие сорвалось по сроку — тоже «Повторить»", async () => {
    const hung: ImageCodec = { decode: () => new Promise(() => {}) };
    const result = setup({ imageCodec: hung, shrinkDeadlineMs: 1_000 });
    await settingsLoaded();
    await add(result, retinaPng());
    await wait(1_000);
    expect(item(result)).toMatchObject({ status: "error", onRetry: expect.any(Function) });
    expect(result.current.composer.notice).toBe(russianAttachmentsLabels.fileTooLarge("Снимок экрана.png", 20 * MB));
  });

  it("ужатие отработало, а файл всё равно больше предела — отказ с пределом, без «Повторить»", async () => {
    // Пикселей больше предела браузера: ужимать такое он не берётся, это его окончательное решение.
    const result = setup({ imageCodec: codec(800 * 1024) });
    await settingsLoaded();
    await add(result, retinaPng(22 * MB, { width: 16000, height: 16000 }));
    expect(FakeXhr.sent).toHaveLength(0);
    expect(item(result)).toMatchObject({ status: "error" });
    expect(item(result).onRetry).toBeUndefined();
    expect(item(result).previewUrl).toBeUndefined();
    expect(result.current.composer.notice).toBe(russianAttachmentsLabels.fileTooLarge("Снимок экрана.png", 20 * MB));
  });

  it("исходник заведомо огромный — отказ сразу, картинка не разбирается", async () => {
    const own = codec(800 * 1024)!;
    const decode = vi.spyOn(own, "decode");
    const result = setup({ imageCodec: own });
    await settingsLoaded();
    const huge = retinaPng(1024);
    Object.defineProperty(huge, "size", { value: 2 * 1024 * MB });
    await add(result, huge);
    expect(result.current.composer.items).toEqual([]);
    expect(result.current.composer.notice).toBe(russianAttachmentsLabels.fileTooLarge("Снимок экрана.png", 20 * MB));
    expect(decode).not.toHaveBeenCalled();
  });

  it("не картинка больше предела — отказ сразу, как раньше", async () => {
    const result = setup({ imageCodec: codec(1000) });
    await settingsLoaded();
    await add(result, new File([new Uint8Array(21 * MB)], "big.txt", { type: "text/plain" }));
    expect(result.current.composer.items).toEqual([]);
    expect(FakeXhr.sent).toHaveLength(0);
  });
});
