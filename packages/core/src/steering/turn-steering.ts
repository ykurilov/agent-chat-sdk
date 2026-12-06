import type { AgentChatMessage, StoredMessage } from "../conversation/types";

/** Отметка поправки в частях сообщения человека: написано, пока шёл ответ. Модели не уходит. */
export const STEER_PART_TYPE = "data-agent-steer";

export function steerPart(): AgentChatMessage["parts"][number] {
  return { type: STEER_PART_TYPE, data: true } as AgentChatMessage["parts"][number];
}

export function isCorrection(message: Pick<AgentChatMessage, "role" | "parts">): boolean {
  return message.role === "user" && message.parts.some((part) => part.type === STEER_PART_TYPE);
}

/**
 * Отметка в ответе: здесь приложение доставило поправку человека прямо в идущий ход (`deliverCorrection`). Несёт id
 * поправки и её текст и файлы — экран рисует её на этом месте, даже если самой поправки у него ещё нет.
 */
export const DELIVERED_CORRECTION_PART_TYPE = "data-agent-steer-delivered";

export interface DeliveredCorrectionData {
  messageId: string;
  /** Текст и файлы поправки, как у её сообщения. */
  parts: AgentChatMessage["parts"];
}

export function deliveredCorrectionPart(correction: Pick<AgentChatMessage, "id" | "parts">): AgentChatMessage["parts"][number] {
  const parts = correction.parts.filter((part) => part.type === "text" || part.type === "file");
  return { type: DELIVERED_CORRECTION_PART_TYPE, data: { messageId: correction.id, parts } satisfies DeliveredCorrectionData } as AgentChatMessage["parts"][number];
}

function deliveredIdOfPart(part: { type: string; data?: unknown }): string | undefined {
  if (part.type !== DELIVERED_CORRECTION_PART_TYPE) return undefined;
  const id = (part.data as Partial<DeliveredCorrectionData> | undefined)?.messageId;
  return typeof id === "string" ? id : undefined;
}

/** Поправки, доставленные в идущий ход: по отметкам в ответах. */
export function deliveredCorrectionIdsOf(messages: readonly Pick<AgentChatMessage, "role" | "parts">[]): Set<string> {
  const ids = new Set<string>();
  for (const message of messages) {
    if (message.role !== "assistant") continue;
    for (const part of message.parts) {
      const id = deliveredIdOfPart(part);
      if (id !== undefined) ids.add(id);
    }
  }
  return ids;
}

/**
 * История модели: доставленная поправка стоит там, где её получил агент, — ответ делится отметкой на части, поправка
 * между ними. Так внешний агент не получит её второй раз (после последнего ответа её нет), а другая модель видит
 * разговор по порядку. Зависит только от истории: на каждом ходе те же байты. Ответ без продолжения после отметки —
 * поправка сразу после него. Нечего менять — тот же массив.
 */
export function withDeliveredCorrectionsPlaced<M extends AgentChatMessage>(history: readonly M[]): readonly M[] {
  const delivered = deliveredCorrectionIdsOf(history);
  if (delivered.size === 0) return history;
  const byId = new Map(history.filter((message) => delivered.has(message.id) && message.role === "user").map((message) => [message.id, message]));
  const placed = new Set<string>();
  const result: M[] = [];
  for (const message of history) {
    if (byId.has(message.id)) {
      if (!placed.has(message.id)) result.push(message);
      continue;
    }
    if (message.role !== "assistant" || !message.parts.some((part) => deliveredIdOfPart(part) !== undefined)) {
      result.push(message);
      continue;
    }
    let segment: M["parts"] = [];
    let segmentIndex = 0;
    const flush = () => {
      if (segment.length === 0) return;
      result.push({ ...message, ...(segmentIndex > 0 && { id: `${message.id}~${segmentIndex}` }), parts: segment });
      segmentIndex++;
      segment = [];
    };
    for (const part of message.parts) {
      const id = deliveredIdOfPart(part);
      const correction = id === undefined ? undefined : byId.get(id);
      if (!correction) {
        if (id === undefined) segment.push(part);
        continue;
      }
      flush();
      result.push(correction);
      placed.add(correction.id);
    }
    flush();
  }
  return result;
}

/**
 * Ответы, которые продолжает ход на конце ветки: ветка кончается поправками — ход отвечает на них вместо ответа перед
 * ними, закрытого ради поправки. Тот ответ сам мог продолжать закрытый — цепочка от ближнего к дальнему. Ветка не на
 * поправках — пусто. Зависит только от ветки хранилища: годится и для «Повторить»/«Переделать», и после перезапуска.
 */
export function continuedAnswerIdsOf(branch: readonly Pick<StoredMessage, "id" | "role" | "parts">[]): string[] {
  const answerIds: string[] = [];
  // Доставленная в идущий ход поправка уже отвечена этим ходом: продолжения по ней нет.
  const delivered = deliveredCorrectionIdsOf(branch);
  const waiting = (message: Pick<StoredMessage, "id" | "role" | "parts">) => isCorrection(message) && !delivered.has(message.id);
  let index = branch.length - 1;
  while (index >= 0 && waiting(branch[index]!)) {
    while (index >= 0 && isCorrection(branch[index]!)) index--;
    const answer = branch[index];
    if (answer?.role !== "assistant") break;
    answerIds.push(answer.id);
    index--;
  }
  return answerIds;
}

/**
 * Поправки подряд — одним сообщением человека: строгие провайдеры не принимают двух сообщений человека подряд, а пометка
 * «ответа нет» между ними была бы неправдой. Части следующей поправки — после частей предыдущей, её первый текст — через
 * пустую строку. Зависит только от истории: на каждом ходе те же байты.
 */
export function withCorrectionsJoined(history: readonly AgentChatMessage[]): AgentChatMessage[] {
  const joined: AgentChatMessage[] = [];
  for (const message of history) {
    const previous = joined.at(-1);
    if (previous && isCorrection(previous) && isCorrection(message)) joined[joined.length - 1] = { ...previous, parts: [...previous.parts, ...joinedParts(message.parts)] };
    else joined.push(message);
  }
  return joined;
}

/** Текст и файлы поправки (или сообщения пачки); первый текст — через пустую строку. Служебные части остаются у первого сообщения. */
export function joinedParts(parts: AgentChatMessage["parts"]): AgentChatMessage["parts"] {
  let separated = false;
  return parts.flatMap((part): AgentChatMessage["parts"] => {
    if (part.type === "file") return [part];
    if (part.type !== "text") return [];
    if (separated) return [part];
    separated = true;
    return [{ ...part, text: `\n\n${part.text}` }];
  });
}

/** Приём поправок одного ответа; `Page` — запрос страницы, с которым пришла поправка. */
export interface SteeringTurn<Page = unknown> {
  /**
   * Есть записанные поправки, ждущие этот ответ: ход останавливается на границе шага. Поправка, которая ещё пишется, ход не
   * останавливает: запись может сорваться, и ответ остался бы оборванным без продолжения. Доставленные в ход — не ждут.
   */
  waiting(): boolean;
  /** Ответ кончается: приём закрыт. Сколько поправок ждут нового хода, вместе с теми, что ещё пишутся или доставляются. */
  close(): number;
  /** Записанные и не доставленные в ход поправки ответа по порядку; ждёт идущие записи и доставки. */
  settled(): Promise<StoredMessage[]>;
  /** Запросы страницы записанных поправок по порядку (поправки без запроса пропущены): продолжение идёт со свежим местом и заметками. */
  correctionPages(): readonly Page[];
}

/**
 * Доставка записанной поправки прямо в идущий ход: `true` — доставлена, нового хода по ней не будет. `author` — кто
 * написал (как передан в `accept`). Ошибка — как `false`.
 */
export type DeliverCorrection<Author = string> = (correction: StoredMessage, author: Author | undefined) => Promise<boolean>;

/** Поправки ходов этой копии сервера, по чату. */
export interface TurnSteering<Page = unknown, Author = string> {
  /** Ход чата начат: поправки идут к ответу `answerId`. С `deliver` каждая записанная поправка сперва предлагается ходу. */
  begin(chatId: string, answerId: string, deliver?: DeliverCorrection<Author>): SteeringTurn<Page>;
  /**
   * Поправка к идущему ходу, по очереди на чат: `write(parentId)` пишет сообщение, родитель — последняя поправка ответа
   * или сам ответ. Хода нет или приём закрыт — `null`, ничего не записано. `page` — запрос страницы поправки.
   * Поправка после недоставленной уже не предлагается ходу: агент получил бы их не по порядку.
   */
  accept(chatId: string, write: (parentId: string) => Promise<StoredMessage>, page?: Page, author?: Author): Promise<StoredMessage | null>;
  /** Принимает ли чат поправки сейчас. */
  isOpen(chatId: string): boolean;
  /** Поправка доставлена в последний ход чата на этой копии (открытый или уже закрытый). */
  deliveredIn(chatId: string, messageId: string): boolean;
}

interface OpenTurn<Page, Author> {
  answerId: string;
  deliver: DeliverCorrection<Author> | undefined;
  /** Записанные поправки по порядку: доставленные и ждущие. */
  written: StoredMessage[];
  corrections: StoredMessage[];
  delivered: Set<string>;
  pages: Page[];
  /** Поправки, которые записаны или пишутся. */
  reserved: number;
  closed: boolean;
  queue: Promise<unknown>;
}

export function createTurnSteering<Page = unknown, Author = string>(): TurnSteering<Page, Author> {
  const open = new Map<string, OpenTurn<Page, Author>>();
  // Доставленные последнего хода чата: итог поправки нужен и после того, как ход закрылся.
  const lastDelivered = new Map<string, Set<string>>();
  return {
    begin(chatId, answerId, deliver) {
      const turn: OpenTurn<Page, Author> = { answerId, deliver, written: [], corrections: [], delivered: new Set(), pages: [], reserved: 0, closed: false, queue: Promise.resolve() };
      open.set(chatId, turn);
      if (deliver) lastDelivered.set(chatId, turn.delivered);
      else lastDelivered.delete(chatId);
      return {
        waiting: () => turn.corrections.length > 0,
        close() {
          turn.closed = true;
          if (open.get(chatId) === turn) open.delete(chatId);
          return turn.reserved - turn.delivered.size;
        },
        async settled() {
          await turn.queue;
          return [...turn.corrections];
        },
        correctionPages: () => [...turn.pages],
      };
    },
    accept(chatId, write, page, author) {
      const turn = open.get(chatId);
      if (!turn) return Promise.resolve(null);
      const job = turn.queue.then(async () => {
        if (turn.closed) return null;
        const parentId = turn.written.at(-1)?.id ?? turn.answerId;
        turn.reserved += 1;
        let written: StoredMessage;
        try {
          written = await write(parentId);
        } catch (error) {
          turn.reserved -= 1;
          throw error;
        }
        turn.written.push(written);
        // Доставка — только пока ни одна поправка хода не ждёт: иначе агент получил бы их не по порядку.
        const delivered = turn.deliver !== undefined && turn.corrections.length === 0 && (await turn.deliver(written, author).catch(() => false)) === true;
        if (delivered) {
          turn.delivered.add(written.id);
          return written;
        }
        turn.corrections.push(written);
        if (page !== undefined) turn.pages.push(page);
        return written;
      });
      turn.queue = job.catch(() => {});
      return job;
    },
    isOpen: (chatId) => open.has(chatId),
    deliveredIn: (chatId, messageId) => lastDelivered.get(chatId)?.has(messageId) === true,
  };
}
