import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { AttachmentsController, AttachmentsPlugin, ComposerAttachmentItem, ServerFileDraft } from "@ykurilov/agent-chat-react";
import { russianAttachmentsLabels } from "./labels";
import type { AttachmentErrorKind, AttachmentsLabels } from "./labels";
import { browserImageCodec, shrinkImage, shrinksInBrowser } from "./shrink-image";
import type { ImageCodec, ShrinkResult } from "./shrink-image";
import { UploadStalledError, defaultUploadDeadlines, isBrowserOwnFetch, uploadFile } from "./upload-file";
import type { UploadDeadlines } from "./upload-file";

/** Пока сервер не ответил на запрос настроек, действуют его же значения по умолчанию. */
const fallbackSettings = {
  maxFiles: 10,
  maxFileBytes: 20 * 1024 * 1024,
  maxMessageTextTokens: 100_000,
  accept: "image/png,image/jpeg,image/webp,image/gif,application/pdf,text/plain,.txt,.md,.csv,.json",
};
type Settings = typeof fallbackSettings & {
  /** Приложение сузило типы файлов: файл другого типа отклоняется до загрузки. */
  acceptedMediaTypes?: string[];
  /** Модель без зрения смотрит картинки инструментом приложения: предупреждать не о чем. */
  imagesForBlindModels?: boolean;
};

/** Другие имена тех же типов, которые встречаются у браузеров. */
const MEDIA_TYPE_ALIASES: Record<string, string> = { "image/jpg": "image/jpeg", "image/pjpeg": "image/jpeg", "image/x-png": "image/png" };

/**
 * Подходит ли файл под типы, которые приложение разрешило: по типу от браузера (с его другими именами) или по расширению
 * из поля выбора. Ни типа, ни расширения — решит сервер по содержимому; он же проверяет всё остальное.
 */
function fitsAcceptedTypes(file: File, settings: Settings): boolean {
  if (!settings.acceptedMediaTypes) return true;
  const type = file.type.toLowerCase();
  if (settings.acceptedMediaTypes.includes(MEDIA_TYPE_ALIASES[type] ?? type)) return true;
  const extension = /(\.[^./\\]+)$/.exec(file.name)?.[1]?.toLowerCase();
  if (extension && settings.accept.toLowerCase().split(",").includes(extension)) return true;
  return !type && !extension;
}

interface FieldItem extends ComposerAttachmentItem {
  fileName: string;
  uploadUrl: string;
  fetchFile: typeof globalThis.fetch;
  /** Свой `fetch` приложения или подменённый им глобальный: загрузка идёт через него, без прогресса. */
  uploadTransport?: typeof globalThis.fetch;
  /** Доля отправленного (0–1, с шагом в процент), пока файл грузится; нет — неизвестно. */
  progress?: number;
  ownedPreview?: string;
  size: number;
  abort: AbortController;
  serverId?: string;
  mediaType?: string;
  textTokens?: number;
  errorKind?: AttachmentErrorKind;
  /** Браузер не пропустил файл больше этого предела: отказ показывается с пределом, как при выборе файла. */
  overLimitBytes?: number;
  /** Ужатие сорвалось (сбой, память, срок), а исходник больше предела: «Повторить» ужимает заново. */
  shrinkFailed?: boolean;
}

const errorKinds: readonly AttachmentErrorKind[] = ["unsupported_type", "too_large", "empty", "no_text", "unreadable", "too_many_unsent", "busy"];
/** Сбои, которые может исправить повтор: связь, срок, занятый сервер, файл удалён с сервера (в браузере он ещё есть). */
const retryableKinds = new Set<AttachmentErrorKind>(["other", "busy", "stalled", "expired"]);
/** Отказы сервера, после которых файла на сервере уже нет: его нужно загрузить снова. */
const goneKinds = new Set(["attachment_expired", "attachment_not_found"]);

function retryable(item: FieldItem): boolean {
  return item.shrinkFailed === true || retryableKinds.has(item.errorKind ?? "other");
}

/**
 * Сервер пускает человека не больше чем на 3 загрузки сразу: с запасом грузим по две, остальные ждут в очереди. Канал
 * отправки у человека один: третья загрузка общий срок не сократит, а две дают серверу ужимать одну картинку, пока
 * приходит другая. Запасное место нужно второй вкладке и картинкам с сервера.
 */
const parallelUploads = 2;
const busyRetries = 4;

export interface AttachmentsControllerInput {
  api: string;
  chatId: string;
  modelSeesImages: boolean | undefined;
  fetch?: typeof globalThis.fetch;
  /** Пауза перед повтором, если сервер занят загрузками (растёт с каждой попыткой). */
  busyRetryDelayMs?: number;
  /** Сроки зависшей загрузки. */
  uploadDeadlines?: UploadDeadlines;
  /** Чем ужимать картинки до отправки; `null` — не ужимать. По умолчанию — canvas браузера. */
  imageCodec?: ImageCodec;
  /** Срок ужатия картинки в браузере, мс; по умолчанию `SHRINK_DEADLINE_MS`. */
  shrinkDeadlineMs?: number;
}

/** Превью картинки: адрес файла в памяти браузера, который поле освобождает само. */
function previewOf(file: Blob): { previewUrl: string; ownedPreview: string } {
  const previewUrl = URL.createObjectURL(file);
  return { previewUrl, ownedPreview: previewUrl };
}

/** Capture the transport without making Window.fetch a method of FieldItem (illegal browser receiver). */
function captureFetch(transport: typeof globalThis.fetch): typeof globalThis.fetch {
  return (input, init) => transport(input, init);
}

/** Файлы в поле ввода: загрузка на сервер, превью, отказы, потолки и вложения сообщений в ленте. */
export function useAttachmentsController(
  { api, chatId, modelSeesImages, fetch: fetchImpl, busyRetryDelayMs = 500, uploadDeadlines = defaultUploadDeadlines, imageCodec, shrinkDeadlineMs }: AttachmentsControllerInput,
  labels: AttachmentsLabels,
): AttachmentsController {
  const [items, setItems] = useState<FieldItem[]>([]);
  const [settings, setSettings] = useState<Settings>(fallbackSettings);
  const [problem, setProblem] = useState<string | undefined>();
  const itemsRef = useRef<FieldItem[]>([]);
  /** Файлы последней отправки: их можно вернуть в поле, если сервер не примет сообщение. */
  const sentRef = useRef<FieldItem[]>([]);
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const latest = useRef({ api, chatId, fetchImpl, labels, busyRetryDelayMs, uploadDeadlines, imageCodec, shrinkDeadlineMs });
  latest.current = { api, chatId, fetchImpl, labels, busyRetryDelayMs, uploadDeadlines, imageCodec, shrinkDeadlineMs };
  /** Как заново начать загрузку файла: по «Повторить» после сбоя. Живёт, пока файл в поле или его можно вернуть. */
  /** Очередь старта загрузок по порядку выбора: следующий файл ждёт, пока пошёл предыдущий. */
  const sendTurn = useRef<Promise<void>>(Promise.resolve());
  const restarts = useRef(new Map<string, (item: FieldItem) => Promise<void>>());
  /** Очередь загрузок: одновременно идут не больше `parallelUploads`. */
  const uploadQueue = useMemo<{ waiting: Array<() => Promise<void>>; running: number }>(() => ({ waiting: [], running: 0 }), [api, chatId]);
  const scope = useMemo(() => ({}), [api, chatId]);
  const currentScope = useRef<object | null>(scope);
  currentScope.current = scope;

  const commit = useCallback((next: FieldItem[]) => {
    itemsRef.current = next;
    setItems(next);
  }, []);
  const send = useCallback((url: string, init?: RequestInit) => (latest.current.fetchImpl ?? globalThis.fetch)(url, init), []);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const response = await send(`${api}/attachments/settings`);
        if (!response.ok) return;
        const loaded = (await response.json()) as Partial<Settings>;
        if (!cancelled) setSettings({ ...fallbackSettings, ...loaded });
      } catch {
        // Без настроек работаем на значениях по умолчанию: сервер всё равно проверит каждый файл.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [api, send]);

  // Файлы принадлежат чату: при смене чата и уходе со страницы недозагруженное отменяется, превью освобождаются.
  useEffect(
    () => {
      currentScope.current = scope;
      return () => {
        if (currentScope.current === scope) currentScope.current = null;
        for (const item of [...itemsRef.current, ...sentRef.current]) {
          item.abort.abort();
          if (item.ownedPreview) URL.revokeObjectURL(item.ownedPreview);
        }
        itemsRef.current = [];
        sentRef.current = [];
        restarts.current.clear();
        setItems([]);
        setProblem(undefined);
      };
    },
    [api, chatId, scope],
  );

  const update = useCallback(
    (id: string, changes: Partial<FieldItem>) => {
      if (!itemsRef.current.some((item) => item.id === id)) return;
      commit(itemsRef.current.map((item) => (item.id === id ? { ...item, ...changes } : item)));
    },
    [commit],
  );

  /** Одна попытка загрузки; `busy` — сервер просит подождать. */
  const uploadOnce = useCallback(
    async (item: FieldItem, file: File): Promise<"busy" | "done"> => {
      // Поле перерисовывается, только когда меняется целый процент: событий прогресса бывают сотни в секунду.
      const showProgress = (fraction: number) => {
        const progress = Math.floor(fraction * 100) / 100;
        if (itemsRef.current.find((candidate) => candidate.id === item.id)?.progress !== progress) update(item.id, { progress });
      };
      try {
        const reply = await uploadFile({
          url: item.uploadUrl,
          file,
          signal: item.abort.signal,
          ...(item.uploadTransport && { transport: item.uploadTransport }),
          onProgress: showProgress,
          deadlines: latest.current.uploadDeadlines,
        });
        const payload = reply.payload as
          | { id?: string; mediaType?: string; kind?: string; textTokens?: number; error?: { kind?: string } }
          | undefined;
        if (reply.ok && payload?.id) {
          if (item.abort.signal.aborted || !itemsRef.current.some((candidate) => candidate.id === item.id)) {
            void item.fetchFile(`${item.uploadUrl}/${encodeURIComponent(payload.id)}`, { method: "DELETE" }).catch(() => undefined);
            return "done";
          }
          update(item.id, {
            status: "ready",
            serverId: payload.id,
            ...(payload.mediaType && { mediaType: payload.mediaType }),
            ...(payload.textTokens !== undefined && { textTokens: payload.textTokens }),
          });
          return "done";
        }
        if (payload?.error?.kind === "busy") return "busy";
        // 413 без JSON: прокси перед сервером (nginx `client_max_body_size`) не пропустил файл.
        const kind = errorKinds.find((known) => known === payload?.error?.kind) ?? (reply.status === 413 ? "too_large" : "other");
        update(item.id, { status: "error", errorKind: kind });
      } catch (error) {
        if (!item.abort.signal.aborted) update(item.id, { status: "error", errorKind: error instanceof UploadStalledError ? "stalled" : "other" });
      }
      return "done";
    },
    [send, update],
  );

  const uploadWithRetries = useCallback(
    async (item: FieldItem, file: File) => {
      for (let attempt = 1; !item.abort.signal.aborted; attempt++) {
        if ((await uploadOnce(item, file)) === "done") return;
        // Сервер занят: пока ждём повтора, отправленного нет — прогресс начнётся заново.
        update(item.id, { progress: undefined });
        if (attempt > busyRetries) {
          update(item.id, { status: "error", errorKind: "busy" });
          return;
        }
        await new Promise((resolve) => setTimeout(resolve, latest.current.busyRetryDelayMs * attempt));
      }
    },
    [update, uploadOnce],
  );

  const upload = useCallback(
    (job: () => Promise<void>) => {
      const queue = uploadQueue;
      const next = () => {
        while (queue.running < parallelUploads && queue.waiting.length > 0) {
          const job = queue.waiting.shift()!;
          queue.running++;
          void job().finally(() => {
            queue.running--;
            next();
          });
        }
      };
      queue.waiting.push(job);
      next();
    },
    [uploadQueue],
  );

  const onAddFiles = useCallback(
    (files: File[]) => {
      if (currentScope.current !== scope) return;
      const { labels: text } = latest.current;
      const { maxFiles, maxFileBytes } = settingsRef.current;
      let notice: string | undefined;
      const added: Array<{ item: FieldItem; file: File }> = [];
      const codec = latest.current.imageCodec === undefined ? browserImageCodec() : latest.current.imageCodec;
      for (const file of files) {
        // Файлы с ошибкой не занимают места: на сервере их нет, а убрать их человек может и потом.
        if (itemsRef.current.filter((item) => item.status !== "error").length + added.length >= maxFiles) {
          notice = text.tooManyFiles(maxFiles);
          break;
        }
        // Картинку, которую ужмёт браузер, предел касается после ужатия: снимок Retina в 21 МБ уходит файлом в сотни КБ.
        if (file.size > maxFileBytes && !shrinksInBrowser(file, codec)) {
          notice = text.fileTooLarge(file.name, maxFileBytes);
          continue;
        }
        const isImage = file.type.startsWith("image/");
        const refused = !fitsAcceptedTypes(file, settingsRef.current);
        added.push({
          file,
          item: {
            id: crypto.randomUUID(),
            name: file.name,
            fileName: file.name,
            uploadUrl: `${api}/${encodeURIComponent(chatId)}/attachments`,
            fetchFile: captureFetch(latest.current.fetchImpl ?? globalThis.fetch),
            // Прогресс — только через XMLHttpRequest, мимо `fetch`. Свой или подменённый `fetch` приложения обходить нельзя:
            // в нём токен и перехватчики. Тогда загрузка идёт через него, как раньше, без прогресса.
            ...((latest.current.fetchImpl || !isBrowserOwnFetch(globalThis.fetch)) && {
              uploadTransport: captureFetch(latest.current.fetchImpl ?? globalThis.fetch),
            }),
            size: file.size,
            kind: isImage ? "image" : "file",
            status: refused ? "error" : "uploading",
            ...(refused && { errorKind: "unsupported_type" as const }),
            abort: new AbortController(),
            // Превью большого исходника заняло бы память так же, как разбор: у него превью появится из ужатой копии.
            ...(isImage && file.size <= maxFileBytes && previewOf(file)),
          },
        });
      }
      setProblem(notice);
      if (added.length === 0) return;
      commit([...itemsRef.current, ...added.map(({ item }) => item)]);
      for (const { item, file } of added) {
        if (item.status !== "uploading") continue;
        // Картинка ужимается в браузере в свою очередь загрузки: до неё память не занята. Ужатая помнится для повтора,
        // сорвавшееся ужатие — нет: повтор попробует снова.
        let prepared: Promise<ShrinkResult> | undefined;
        // Загрузки уходят в порядке выбора файлов: картинка, которая ужалась быстрее, не обгоняет предыдущий файл.
        const turn = sendTurn.current;
        let myTurnPassed!: () => void;
        sendTurn.current = new Promise<void>((resolve) => (myTurnPassed = resolve));
        const start = (current: FieldItem) => prepareAndUpload(current).finally(() => void turn.then(myTurnPassed));
        const prepareAndUpload = async (current: FieldItem) => {
          if (current.abort.signal.aborted) return;
          let ready = file;
          // Браузер не умеет ужимать — файл уходит сразу, без лишнего шага.
          if (current.kind === "image" && codec) {
            // Ужатие со сроком и отменой: зависший разбор не держит место в очереди, убранный файл не ужимается дальше.
            // Отменённое ужатие не запоминается — повтор начнёт его заново.
            const shrinking = (prepared ??= shrinkImage(file, {
              codec,
              signal: current.abort.signal,
              ...(latest.current.shrinkDeadlineMs !== undefined && { deadlineMs: latest.current.shrinkDeadlineMs }),
              ...(settingsRef.current.acceptedMediaTypes && { acceptedMediaTypes: settingsRef.current.acceptedMediaTypes }),
            }));
            const result = await shrinking;
            if (result.failed && prepared === shrinking) prepared = undefined;
            if (current.abort.signal.aborted) return;
            ready = result.file;
            // Сорвалось, а исходник больше предела: сервер его не примет — грузить незачем, но повтор может ужать.
            if (result.failed && ready.size > settingsRef.current.maxFileBytes) {
              update(current.id, { status: "error", errorKind: "too_large", overLimitBytes: settingsRef.current.maxFileBytes, shrinkFailed: true });
              return;
            }
          }
          // Ужатие отработало, а файл всё равно больше предела: отказ окончательный.
          if (ready.size > settingsRef.current.maxFileBytes) {
            update(current.id, { status: "error", errorKind: "too_large", overLimitBytes: settingsRef.current.maxFileBytes });
            return;
          }
          const shown = itemsRef.current.find((candidate) => candidate.id === current.id);
          if (current.kind === "image" && shown && !shown.ownedPreview) update(current.id, previewOf(ready));
          await turn;
          myTurnPassed();
          if (current.abort.signal.aborted) return;
          await uploadWithRetries(current, ready);
        };
        restarts.current.set(item.id, start);
        upload(() => start(item));
      }
    },
    [api, chatId, scope, commit, upload, uploadWithRetries],
  );

  const addServerFiles = useCallback((drafts: ServerFileDraft[]) => {
    if (currentScope.current !== scope) return;
    const added: Array<{ item: FieldItem; draft: ServerFileDraft }> = [];
    let notice: string | undefined;
    for (const draft of drafts) {
      if (itemsRef.current.filter((item) => item.status !== "error").length + added.length >= settingsRef.current.maxFiles) {
        notice = latest.current.labels.tooManyFiles(settingsRef.current.maxFiles);
        break;
      }
      const item: FieldItem = {
        id: crypto.randomUUID(), name: draft.name, fileName: draft.name, size: 0,
        kind: "image", status: "uploading", abort: new AbortController(),
        uploadUrl: `${api}/${encodeURIComponent(chatId)}/attachments`,
        fetchFile: captureFetch(latest.current.fetchImpl ?? globalThis.fetch),
        ...(draft.previewUrl && { previewUrl: draft.previewUrl }),
      };
      added.push({ item, draft });
    }
    setProblem(notice);
    if (!added.length) return;
    commit([...itemsRef.current, ...added.map(({ item }) => item)]);
    for (const { item: first, draft } of added) {
      const start = async (item: FieldItem) => {
        if (item.abort.signal.aborted) return;
        try {
          const result = await draft.ingest(item.abort.signal);
          const retired = item.abort.signal.aborted || currentScope.current !== scope || !itemsRef.current.some((candidate) => candidate.id === item.id);
          if (retired) {
            if (result.ok) void item.fetchFile(`${item.uploadUrl}/${encodeURIComponent(result.attachment.id)}`, { method: "DELETE" }).catch(() => undefined);
            return;
          }
          if (!result.ok) {
            update(item.id, { status: "error", errorKind: errorKinds.find((kind) => kind === result.reason) ?? "other" });
            return;
          }
          const file = result.attachment;
          // The ingest endpoint is authoritative; keep client-side limits and notices consistent with ordinary uploads.
          if (file.size > settingsRef.current.maxFileBytes) {
            update(item.id, { status: "error", errorKind: "too_large", serverId: file.id });
            return;
          }
          const refused = !fitsAcceptedTypes({ name: file.name, type: file.mediaType } as File, settingsRef.current);
          update(item.id, {
            status: refused ? "error" : "ready", ...(refused && { errorKind: "unsupported_type" }),
            serverId: file.id, name: file.name, fileName: file.name, size: file.size,
            mediaType: file.mediaType, textTokens: file.textTokens,
            kind: file.kind === "image" ? "image" : "file",
          });
        } catch {
          if (!item.abort.signal.aborted && currentScope.current === scope) update(item.id, { status: "error", errorKind: "other" });
        }
      };
      restarts.current.set(first.id, start);
      upload(() => start(first));
    }
  }, [api, chatId, scope, commit, update, upload]);

  const onRetry = useCallback(
    (id: string) => {
      const item = itemsRef.current.find((candidate) => candidate.id === id);
      const restart = restarts.current.get(id);
      if (!item || item.status !== "error" || !restart || !retryable(item)) return;
      // Файл на сервере (если был) уже не годится: загрузка начинается с начала.
      const { errorKind: _error, progress: _progress, serverId: _server, overLimitBytes: _limit, shrinkFailed: _shrink, ...rest } = item;
      const fresh: FieldItem = { ...rest, status: "uploading", abort: new AbortController() };
      commit(itemsRef.current.map((candidate) => (candidate.id === id ? fresh : candidate)));
      setProblem(undefined);
      upload(() => restart(fresh));
    },
    [commit, upload],
  );

  const onRemove = useCallback(
    (id: string) => {
      const item = itemsRef.current.find((candidate) => candidate.id === id);
      if (!item) return;
      item.abort.abort();
      if (item.ownedPreview) URL.revokeObjectURL(item.ownedPreview);
      restarts.current.delete(id);
      commit(itemsRef.current.filter((candidate) => candidate.id !== id));
      setProblem(undefined);
      // Уже загруженный файл, который не отправили, сервер убирает сразу; сбой не страшен — брошенное он чистит сам.
      if (item.serverId) {
        void item.fetchFile(`${item.uploadUrl}/${encodeURIComponent(item.serverId)}`, { method: "DELETE" }).catch(() => undefined);
      }
    },
    [commit, send],
  );

  const readFiles = useCallback(
    () =>
      itemsRef.current.flatMap((item) =>
        item.status === "ready" && item.serverId
          ? [{ type: "file" as const, url: `attachment:${item.serverId}`, mediaType: item.mediaType ?? "application/octet-stream", filename: item.fileName }]
          : [],
      ),
    [],
  );

  const markSent = useCallback(() => {
    for (const item of sentRef.current) {
      if (item.ownedPreview) URL.revokeObjectURL(item.ownedPreview);
      restarts.current.delete(item.id);
    }
    sentRef.current = itemsRef.current;
    commit([]);
    setProblem(undefined);
  }, [commit]);

  const restoreFiles = useCallback(
    (kind: string | undefined) => {
      const restored = sentRef.current;
      if (restored.length === 0) return;
      sentRef.current = [];
      const gone = kind !== undefined && goneKinds.has(kind);
      commit([
        ...restored.map((item) => (gone ? { ...item, status: "error" as const, errorKind: "expired" as const } : item)),
        ...itemsRef.current,
      ]);
      setProblem(gone ? undefined : latest.current.labels.sendRejected);
    },
    [commit],
  );

  const describe = useMemo(
    () => (message: { parts: ReadonlyArray<{ type: string; [key: string]: unknown }> }) => {
      const files = message.parts.flatMap((part) => {
        if (part.type !== "file" || typeof part.url !== "string" || !part.url.startsWith("attachment:")) return [];
        const id = part.url.slice("attachment:".length);
        const mediaType = typeof part.mediaType === "string" ? part.mediaType : "application/octet-stream";
        return [
          {
            id,
            partUrl: part.url,
            name: typeof part.filename === "string" ? part.filename : labels.unnamedFile,
            kind: mediaType.startsWith("image/") ? ("image" as const) : ("file" as const),
            url: `${api}/${encodeURIComponent(chatId)}/attachments/${id}`,
            mediaType,
            ...(mediaType === "application/pdf" && { caption: "PDF" }),
          },
        ];
      });
      return files.length > 0 ? { label: labels.messageAttachments, items: files } : undefined;
    },
    [api, chatId, labels],
  );

  const failed = items.find((item) => item.status === "error");
  const totalTextTokens = items.reduce((sum, item) => sum + (item.textTokens ?? 0), 0);
  const tooMuchText = totalTextTokens > settings.maxMessageTextTokens;
  const modelBlind = modelSeesImages === false && !settings.imagesForBlindModels && items.some((item) => item.kind === "image");
  const notice =
    (failed &&
      (failed.overLimitBytes !== undefined
        ? labels.fileTooLarge(failed.fileName, failed.overLimitBytes)
        : labels.fileProblem(failed.fileName, labels.errors[failed.errorKind ?? "other"]))) ||
    problem ||
    (tooMuchText ? labels.tooMuchText : undefined) ||
    (modelBlind ? labels.modelBlind : undefined);

  return {
    addServerFiles,
    composer: {
      items: items.map((item) => {
        const { id, name, kind, previewUrl, status, progress } = item;
        return {
          id, name, kind, status, ...(previewUrl && { previewUrl }), ...(status === "uploading" && progress !== undefined && { progress }),
          ...(status === "error" && retryable(item) && restarts.current.has(id) && { onRetry: () => onRetry(id) }),
        };
      }),
      onAddFiles,
      onRemove,
      accept: settings.accept,
      ...(notice && { notice }),
    },
    ready: items.every((item) => item.status === "ready") && !tooMuchText,
    hasFiles: items.length > 0,
    readFiles,
    markSent,
    restoreFiles,
    describe: describe as AttachmentsController["describe"],
  };
}

/** Плагин для `AgentChat`: `attachments={attachmentsClient}`. */
export function createAttachmentsClient(labels: AttachmentsLabels = russianAttachmentsLabels): AttachmentsPlugin {
  return { useController: (input) => useAttachmentsController(input, labels) };
}

export const attachmentsClient: AttachmentsPlugin = createAttachmentsClient();
