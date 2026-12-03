/** Ответ сервера на загрузку: удалась ли она, код ответа и что сервер прислал (JSON или ничего). */
export interface UploadReply {
  ok: boolean;
  status: number;
  payload: unknown;
}

/** Сроки зависшей загрузки, мс. */
export interface UploadDeadlines {
  /** Через XMLHttpRequest: столько без единого события прогресса — загрузка зависла. */
  stallMs: number;
  /** Через XMLHttpRequest: файл отправлен целиком, столько ждём ответа сервера (он ужимает картинку, читает текст). */
  replyMs: number;
  /**
   * Через транспорт приложения прогресса нет: срок на весь запрос — `replyMs` плюс время отправки файла на скорости
   * `transportMinBytesPerSecond`. Медленнее этого связь считается зависшей.
   */
  transportMinBytesPerSecond: number;
}

export const defaultUploadDeadlines: UploadDeadlines = { stallMs: 30_000, replyMs: 120_000, transportMinBytesPerSecond: 50 * 1024 };

/** Загрузка не двигалась дольше срока и прервана. */
export class UploadStalledError extends Error {
  constructor() {
    super("Upload stalled");
    this.name = "UploadStalledError";
  }
}

export interface UploadFileInput {
  url: string;
  file: File;
  signal: AbortSignal;
  /**
   * Транспорт приложения: файл уходит через него, прогресса нет. Нет — через XMLHttpRequest с прогрессом. Свой `fetch`
   * приложения или подменённый глобальный `fetch` передаёт сюда контроллер поля.
   */
  transport?: typeof globalThis.fetch;
  /** Доля отправленного, от 0 до 1. Зовётся, только если прогресс известен. */
  onProgress: (fraction: number) => void;
  deadlines?: UploadDeadlines;
}

/**
 * Отправляет файл на сервер полем `file` формы. У `fetch` нет прогресса отправки, поэтому без транспорта приложения
 * файл уходит через XMLHttpRequest. Отмена — через `signal`; обрыв и отмена — исключение, как у `fetch`. Загрузка не
 * двигается дольше срока — прерывается с `UploadStalledError`.
 */
export async function uploadFile({ url, file, signal, transport, onProgress, deadlines = defaultUploadDeadlines }: UploadFileInput): Promise<UploadReply> {
  const body = new FormData();
  body.append("file", file);
  if (transport || typeof XMLHttpRequest === "undefined") return sendWithDeadline(transport ?? globalThis.fetch, url, body, file.size, signal, deadlines);
  return sendWithProgress(url, body, signal, onProgress, deadlines);
}

/** Через `fetch`: прогресса нет, поэтому срок — на весь запрос, по размеру файла. */
async function sendWithDeadline(
  fetch: typeof globalThis.fetch,
  url: string,
  body: FormData,
  size: number,
  signal: AbortSignal,
  deadlines: UploadDeadlines,
): Promise<UploadReply> {
  // Своя отмена на оба случая: `AbortSignal.any` есть не во всех браузерах, которые мы поддерживаем.
  const request = new AbortController();
  const abort = () => request.abort(signal.reason);
  if (signal.aborted) abort();
  else signal.addEventListener("abort", abort, { once: true });
  let timer: ReturnType<typeof setTimeout> | undefined;
  let cancelled = () => {};
  // Ни срок, ни отмена человеком не ждут транспорт: `fetch` приложения мог не услышать отмену.
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      request.abort();
      reject(new UploadStalledError());
    }, deadlines.replyMs + (size / deadlines.transportMinBytesPerSecond) * 1000);
    cancelled = () => reject(new DOMException("Aborted", "AbortError"));
    if (signal.aborted) cancelled();
    else signal.addEventListener("abort", cancelled, { once: true });
  });
  try {
    return await Promise.race([
      (async () => {
        const response = await fetch(url, { method: "POST", body, signal: request.signal });
        return { ok: response.ok, status: response.status, payload: await response.json().catch(() => undefined) };
      })(),
      deadline,
    ]);
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", abort);
    signal.removeEventListener("abort", cancelled);
  }
}

/**
 * `fetch` — родной `fetch` браузера, никем не подменённый. Подменённый приложением (токен, перехватчик, мок в тестах) —
 * обычная функция с видимым исходным кодом или связанная копия («bound fetch»): загрузка должна идти через него, как раньше.
 */
export function isBrowserOwnFetch(fetch: typeof globalThis.fetch | undefined): boolean {
  if (typeof fetch !== "function" || fetch.name !== "fetch") return false;
  try {
    return /\{\s*\[native code\]\s*\}\s*$/.test(Function.prototype.toString.call(fetch));
  } catch {
    return false;
  }
}

function sendWithProgress(
  url: string,
  body: FormData,
  signal: AbortSignal,
  onProgress: (fraction: number) => void,
  deadlines: UploadDeadlines,
): Promise<UploadReply> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(new DOMException("Aborted", "AbortError"));
    const request = new XMLHttpRequest();
    let stalled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    /** Срок заново: с последнего движения загрузки. */
    const watch = (ms: number) => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        stalled = true;
        request.abort();
      }, ms);
    };
    const abort = () => request.abort();
    const settle = (finish: () => void) => {
      clearTimeout(timer);
      signal.removeEventListener("abort", abort);
      finish();
    };
    signal.addEventListener("abort", abort, { once: true });
    request.open("POST", url);
    request.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0) onProgress(Math.min(1, event.loaded / event.total));
      // Всё отправлено — дальше сервер разбирает файл: ждём его ответа дольше.
      watch(event.lengthComputable && event.total > 0 && event.loaded >= event.total ? deadlines.replyMs : deadlines.stallMs);
    };
    request.upload.onload = () => watch(deadlines.replyMs);
    request.onload = () =>
      settle(() => resolve({ ok: request.status >= 200 && request.status < 300, status: request.status, payload: parseJson(request.responseText) }));
    request.onerror = () => settle(() => reject(new TypeError("Network request failed")));
    request.ontimeout = request.onerror;
    request.onabort = () => settle(() => reject(stalled ? new UploadStalledError() : new DOMException("Aborted", "AbortError")));
    onProgress(0);
    watch(deadlines.stallMs);
    request.send(body);
  });
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}
