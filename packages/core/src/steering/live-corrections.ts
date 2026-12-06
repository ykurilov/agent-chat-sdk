import { convertToModelMessages } from "ai";
import type { UserModelMessage } from "ai";
import type { MessageAttachments } from "../attachments/message-attachments";
import type { AgentChatMessage } from "../conversation/types";
import type { ModelProfile } from "../models/model-catalog";
import { deliveredCorrectionPart } from "./turn-steering";

/** Срок функции доставки приложения: дольше — поправка ждёт по-старому, функция получает отмену. */
export const DELIVER_CORRECTION_TIMEOUT_MS = 15_000;

/** Отметки доставленных поправок в идущем ответе — сторона хода (`runAgentTurn`). */
export interface LiveCorrectionMarks {
  /** Ответ открыт: отметки идут в его части и клиенту. Отметки, доставленные раньше, уходят сразу. */
  open(emit: (part: AgentChatMessage["parts"][number]) => void): void;
  /** Модель ответила: ход дожидается идущих доставок, после этого отметок больше нет. */
  settle(): Promise<void>;
}

/** Доставка поправок одного хода: сторона приёма (`chat-service`) и сторона хода (`marks`). */
export interface LiveCorrections {
  marks: LiveCorrectionMarks;
  /**
   * Спросить приложение (`call`) и, если доставлено, поставить отметку в ответ (ответ уже дописан — через `markLate`).
   * Функция упала, не уложилась в срок, сказала «нет» — `false`: поправка ждёт по-старому.
   */
  deliver(correction: Pick<AgentChatMessage, "id" | "parts">, call: (abortSignal: AbortSignal) => boolean | Promise<boolean>): Promise<boolean>;
  /** Ход кончился: новых доставок нет. */
  close(): void;
}

export function createLiveCorrections(options: {
  turnSignal: () => AbortSignal | undefined;
  logError: (message: string, error?: unknown) => void;
  chatId: string;
  timeoutMs?: number;
  /**
   * Приложение сказало «доставлено», когда ответ уже дописан («Стоп», сбой): поправка у агента, второй раз её слать нельзя.
   * Отметку ставит сторона приёма отдельно, в сохранённый ответ. Нет функции — поправка ждёт по-старому.
   */
  markLate?: (part: AgentChatMessage["parts"][number]) => void;
}): LiveCorrections {
  const timeoutMs = options.timeoutMs ?? DELIVER_CORRECTION_TIMEOUT_MS;
  let emit: ((part: AgentChatMessage["parts"][number]) => void) | undefined;
  const early: AgentChatMessage["parts"] = [];
  let closed = false;
  const inFlight = new Set<Promise<unknown>>();
  const mark = (part: AgentChatMessage["parts"][number]) => (emit ? emit(part) : early.push(part));
  return {
    marks: {
      open(next) {
        emit = next;
        for (const part of early.splice(0)) next(part);
      },
      async settle() {
        while (inFlight.size > 0) await Promise.allSettled([...inFlight]);
        closed = true;
      },
    },
    async deliver(correction, call) {
      if (closed) return false;
      const timeout = AbortSignal.timeout(timeoutMs);
      const turnSignal = options.turnSignal();
      const signal = turnSignal ? AbortSignal.any([turnSignal, timeout]) : timeout;
      const delivering = (async () => {
        let answer: boolean;
        try {
          answer = await Promise.race([
            Promise.resolve().then(() => call(signal)),
            new Promise<never>((_, reject) => timeout.addEventListener("abort", () => reject(new Error(`срок ${timeoutMs} мс вышел`)), { once: true })),
          ]) === true;
        } catch (error) {
          options.logError(`Поправка ${correction.id} чата ${options.chatId} не доставлена в идущий ход: ${error instanceof Error ? error.message : String(error)}`, error);
          return false;
        }
        if (!answer) return false;
        const part = deliveredCorrectionPart(correction);
        if (!closed) {
          mark(part);
          return true;
        }
        // Ответ уже дописан (ход оборвался мимо `settle`): в поток отметку не поставить — только в сохранённый ответ.
        if (!options.markLate) return false;
        options.markLate(part);
        return true;
      })();
      inFlight.add(delivering);
      try {
        return await delivering;
      } finally {
        inFlight.delete(delivering);
      }
    },
    close() {
      closed = true;
    },
  };
}

/**
 * Поправка так, как её увидела бы модель хода: текст и файлы через вложения приложения (картинки — байтами, документы —
 * текстом или пометкой). Вложений нет — только текст.
 */
export async function correctionContent(input: {
  message: AgentChatMessage;
  chatId: string;
  attachments: MessageAttachments | undefined;
  model: { profile: ModelProfile; providerId: string } | undefined;
}): Promise<Exclude<UserModelMessage["content"], string>> {
  const own = { ...input.message, parts: input.message.parts.filter((part) => part.type === "text" || part.type === "file") };
  const prepared =
    input.attachments && input.model
      ? await input.attachments.prepareHistory({ chatId: input.chatId, history: [own], model: input.model, currentMessageIds: new Set([own.id]) })
      : [{ ...own, parts: own.parts.filter((part) => part.type === "text") }];
  const [converted] = await convertToModelMessages(prepared.map((message) => ({ ...message, parts: message.parts.filter((part) => part.type === "text" || part.type === "file") })));
  if (!converted || converted.role !== "user") return [];
  return typeof converted.content === "string" ? [{ type: "text", text: converted.content }] : converted.content;
}
