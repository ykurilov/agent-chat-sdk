import type { StoredMessage } from "../conversation/types";
import { ChatBusyError } from "../running-answers/running-answer-registry";
import type { ChatStorage } from "../storage/chat-storage";
import { ImageRetryError, imageCallOf, imageCallsOf, imageRetryRecordOf, withImageCallOutput, withImageRetryRecord } from "./image-retry";
import type { ImagePlaceRef, ImageRetry, ImageRetryCall, ImageRetryOutcome, ImageRetryRecord, ImageRetryStart } from "./image-retry";

/** Запас сверх срока повтора: успеть записать итог, прежде чем запись «рисуется» перестанет действовать. */
const RECORD_MARGIN_MS = 30_000;
/** Сколько раз перечитать ответ, если его части меняются между чтением и записью (соседние места, другая копия сервера). */
const WRITE_ATTEMPTS = 20;
const WRITE_PAUSE_MS = 50;
const TIMED_OUT = "Картинка не успела нарисоваться за отведённое время";
const FAILED = "Не удалось создать картинку";

export interface ImageRetriesOptions {
  imageRetry: ImageRetry;
  storage: ChatStorage;
  /** Чат удаляется, сервер останавливается или прямо сейчас начинается ход либо правка ответа: новых повторов нет. */
  isBusy(chatId: string): boolean;
  /** Повтор начался или кончился; `pictureAdded` — итог вызова в истории сменился. */
  changed(place: { ownerId: string; chatId: string; messageId: string; pictureAdded: boolean }): void;
  logError(message: string, error?: unknown): void;
}

interface Running {
  chatId: string;
  controller: AbortController;
  finished: Promise<void>;
}

/**
 * Повторы отдельных картинок в законченных ответах. Кто рисует место, решает условная запись в самом ответе: она одна на
 * все вкладки и копии сервера, поэтому второе нажатие видит идущий повтор и второй генерации не начинает.
 */
export function createImageRetries({ imageRetry, storage, isBusy, changed, logError }: ImageRetriesOptions) {
  if (!storage.replaceFinishedMessageParts) throw new Error("imageRetry требует хранилища с replaceFinishedMessageParts: хранилище приложения его не умеет.");
  const running = new Set<Running>();
  const lastsMs = imageRetry.timeoutMs + RECORD_MARGIN_MS;

  /** Ответ и вызов сейчас; место готово или уже рисуется — сразу итог нажатия. */
  async function look(chatId: string, place: ImagePlaceRef): Promise<ImageRetryStart | { message: StoredMessage; call: ImageRetryCall }> {
    const message = await storage.getMessage(place.messageId);
    if (!message || message.chatId !== chatId || message.role !== "assistant") throw new ImageRetryError("not_found");
    if (message.status === "streaming" || message.status === "awaiting_approval") throw new ImageRetryError("answer_busy");
    const calls = imageCallsOf(message.parts, imageRetry.toolName);
    const call = calls.find(({ toolCallId }) => toolCallId === place.toolCallId);
    const state = call ? imageRetry.placeState(call, place.number, calls) : "none";
    if (!call || state === "none") throw new ImageRetryError("not_found");
    if (state === "ready") return { status: "ready" };
    const record = imageRetryRecordOf(message.parts, place);
    if (record?.state === "running") return { status: "running" };
    if (state === "final" || record?.retryable === false) throw new ImageRetryError("not_retryable");
    return { message, call };
  }

  /** Меняет части ответа по свежему чтению; `undefined` из `change` — менять нечего. @returns записано ли. */
  async function rewrite(messageId: string, change: (message: StoredMessage) => StoredMessage["parts"] | undefined): Promise<boolean> {
    for (let attempt = 0; attempt < WRITE_ATTEMPTS; attempt++) {
      if (attempt > 0) await new Promise((resolve) => setTimeout(resolve, WRITE_PAUSE_MS * Math.random()));
      const message = await storage.getMessage(messageId);
      const parts = message && change(message);
      if (!parts) return false;
      if (await storage.replaceFinishedMessageParts!(messageId, { expectedParts: message.parts, parts })) return true;
    }
    throw new Error("части ответа меняются");
  }

  /** Итог повтора; `undefined` — повтор оборван остановкой или удалением, место снова как до него. */
  function writeOutcome(place: ImagePlaceRef, record: ImageRetryRecord, outcome: ImageRetryOutcome | undefined): Promise<boolean> {
    return rewrite(place.messageId, ({ parts }) => {
      if (outcome?.status === "ready") {
        const call = imageCallOf(parts, imageRetry.toolName, place.toolCallId);
        if (!call || imageRetry.placeState(call, place.number) === "ready") return undefined;
        return withImageRetryRecord(withImageCallOutput(parts, imageRetry.toolName, place.toolCallId, outcome.place(call)), place);
      }
      if (imageRetryRecordOf(parts, place)?.attempt !== record.attempt) return undefined;
      return withImageRetryRecord(parts, place, outcome && { ...record, state: "failed", reason: outcome.reason, retryable: outcome.retryable });
    });
  }

  async function run(owner: { ownerId: string; chatId: string }, place: ImagePlaceRef, call: ImageRetryCall, record: ImageRetryRecord, signal: AbortSignal): Promise<void> {
    let outcome: ImageRetryOutcome | undefined;
    try {
      outcome = await imageRetry.draw({ ...owner, call, number: place.number, abortSignal: signal });
    } catch (error) {
      const timedOut = signal.aborted && signal.reason instanceof DOMException && signal.reason.name === "TimeoutError";
      if (timedOut) outcome = { status: "failed", reason: TIMED_OUT, retryable: true };
      else if (!signal.aborted) outcome = { status: "failed", reason: FAILED, retryable: true };
      if (!signal.aborted) logError(`Повтор картинки ${place.number} (чат ${owner.chatId}) не удался: ${error instanceof Error ? error.message : String(error)}`, error);
    }
    try {
      const written = await writeOutcome(place, record, outcome);
      if (written) changed({ ...owner, messageId: place.messageId, pictureAdded: outcome?.status === "ready" });
    } catch (error) {
      logError(`Итог повтора картинки ${place.number} (чат ${owner.chatId}) не записан: ${error instanceof Error ? error.message : String(error)}`, error);
    }
  }

  /** Занимает место условной записью и рисует. */
  async function begin(owner: { ownerId: string; chatId: string }, place: ImagePlaceRef): Promise<ImageRetryStart> {
    if (isBusy(owner.chatId)) throw new ChatBusyError(owner.chatId);
    for (let attempt = 0; attempt < WRITE_ATTEMPTS; attempt++) {
      const seen = await look(owner.chatId, place);
      if ("status" in seen) return seen;
      const { message, call } = seen;
      const record: ImageRetryRecord = {
        toolCallId: place.toolCallId,
        number: place.number,
        state: "running",
        expiresAfterMs: lastsMs,
        attempt: crypto.randomUUID(),
        until: Date.now() + lastsMs,
      };
      if (!(await storage.replaceFinishedMessageParts!(place.messageId, { expectedParts: message.parts, parts: withImageRetryRecord(message.parts, place, record) }))) continue;
      // Удаление, остановка, ход или правка начались, пока запись ложилась: они этот повтор могли не увидеть.
      if (isBusy(owner.chatId)) {
        await writeOutcome(place, record, undefined);
        throw new ChatBusyError(owner.chatId);
      }
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(new DOMException("timeout", "TimeoutError")), imageRetry.timeoutMs);
      const entry: Running = {
        chatId: owner.chatId,
        controller,
        finished: run(owner, place, call, record, controller.signal).finally(() => {
          clearTimeout(timer);
          running.delete(entry);
        }),
      };
      running.add(entry);
      changed({ ...owner, messageId: place.messageId, pictureAdded: false });
      return { status: "started" };
    }
    throw new ImageRetryError("answer_busy");
  }

  return {
    /**
     * Начать повтор места. `allow` — проверки приложения вокруг начала: зовётся, только если рисовать есть что, и сама
     * зовёт `begin`.
     * @throws ImageRetryError
     */
    async start(owner: { ownerId: string; chatId: string }, place: ImagePlaceRef, allow: (begin: () => Promise<ImageRetryStart>) => Promise<ImageRetryStart>): Promise<ImageRetryStart> {
      const seen = await look(owner.chatId, place);
      return "status" in seen ? seen : allow(() => begin(owner, place));
    },

    /** Оборвать повторы чата (удаление) и дождаться их конца. */
    async cancelChat(chatId: string): Promise<void> {
      const own = [...running].filter((entry) => entry.chatId === chatId);
      for (const entry of own) entry.controller.abort(new DOMException("chat deleted", "AbortError"));
      await Promise.all(own.map((entry) => entry.finished));
    },

    /** Остановка сервера: дождаться повторов до `waitMs`, остальные оборвать — место снова как до повтора. */
    async drain(waitMs: number): Promise<void> {
      if (running.size === 0) return;
      const finished = () => Promise.all([...running].map((entry) => entry.finished));
      if (waitMs > 0) {
        let timer: ReturnType<typeof setTimeout> | undefined;
        await Promise.race([finished(), new Promise<void>((resolve) => (timer = setTimeout(resolve, waitMs)))]);
        clearTimeout(timer);
      }
      for (const entry of running) entry.controller.abort(new DOMException("shutdown", "AbortError"));
      await finished();
    },
  };
}
