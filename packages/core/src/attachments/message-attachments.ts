import type { ServiceBlockFormat } from "../agent-run/forged-blocks";
import type { AgentChatMessage } from "../conversation/types";
import type { ModelProfile } from "../models/model-catalog";

/** Часть `file` сообщения так, как её прислал клиент: верить в ней можно только ссылке. */
export interface IncomingFilePart {
  type: "file";
  url: string;
  mediaType?: unknown;
  filename?: unknown;
}

/** Часть `file` в том виде, в каком она сохраняется в сообщении. */
export type StoredFilePart = Extract<AgentChatMessage["parts"][number], { type: "file" }>;

/**
 * Вложения к сообщению: что ядру нужно от расширения. Ядро о файлах, хранилищах и типах ничего не знает —
 * это делает пакет `@ykurilov/agent-chat-attachments`.
 */
export interface MessageAttachments {
  /** Нумеровать новые принятые картинки человека серверными метками на весь чат. Нет — прежний запрос. */
  imageNumbers?: boolean;
  /**
   * Постоянная часть инструкции агенту: как относиться к содержимому файлов. Ядро дописывает её к инструкции
   * агента само (если приложение не добавило её раньше), чтобы вложения не приходилось подключать в двух местах.
   */
  instructions?: string;
  /** Служебные форматы вложений (`<attachment>`): поддельный блок в ответе модели вырезается (`ServiceBlockFormat`). */
  serviceBlocks?: readonly ServiceBlockFormat[];
  /**
   * Проверяет вложения нового сообщения (они принадлежат этому чату и этому человеку, лимиты соблюдены, срок
   * не вышел) и возвращает части для сохранения. Файлы ещё не прикреплены: сообщение может не записаться.
   * @throws AttachmentRejectedError вложения не подходят: сообщение не сохраняется.
   */
  acceptUserParts(input: { userId: string; chatId: string; parts: readonly IncomingFilePart[] }): Promise<StoredFilePart[]>;
  /** Отмечает файлы прикреплёнными; вызывается перед записью сообщения: файл, отмеченный зря, безвреден, а неотмеченный файл записанного сообщения удалила бы чистка. */
  confirmUserParts(parts: readonly StoredFilePart[]): Promise<void>;
  /** Background notification after insertion of a new user message. Not called for edits/imports/retries. Errors go to the service logError. */
  userMessageStored?(input: { userId: string; chatId: string; messageId: string; parts: readonly StoredFilePart[] }): void | Promise<void>;
  /**
   * Чат удаляется: убирает все его файлы, в том числе прикреплённые к сообщениям. Ошибка останавливает удаление
   * чата целиком: его можно повторить. Не задан — файлы остаются на совести приложения.
   */
  removeChatFiles?(chatId: string): Promise<void>;
  /**
   * Импорт переписки (`ChatService.importChat`): сохраняет картинку чата и возвращает часть `file`, уже прикреплённую
   * (чистка неотправленных её не тронет). Лимит неотправленных файлов не действует. Чата в хранилище ещё нет.
   * Не задан — импорт с картинками отказывает до записи.
   * @throws AttachmentRejectedError файл не картинка или не подходит по размеру.
   */
  importFile?(input: { ownerId: string; chatId: string; bytes: Uint8Array; mediaType: string; filename?: string }): Promise<StoredFilePart>;
  /** Импорт не записался: убирает файлы, сохранённые `importFile` для него. */
  discardImportedFiles?(parts: readonly StoredFilePart[]): Promise<void>;
  /**
   * Заменяет части `file` в истории тем, что увидит модель: байтами картинки, текстом файла или пометкой.
   * Вызывается на единственной точке сборки запроса. Результат зависит только от истории и модели.
   */
  prepareHistory(input: {
    chatId: string;
    history: readonly AgentChatMessage[];
    model: { profile: ModelProfile; providerId: string };
    /**
     * Сообщения человека текущего хода: их картинки уходят как загружены, остальные — облегчёнными. Пустой набор —
     * текущего хода нет (фоновый ход). Нет — последнее сообщение `user`.
     */
    currentMessageIds?: ReadonlySet<string>;
  }): Promise<AgentChatMessage[]>;
  /**
   * Вес картинок в запросе (`withImageWeight`): предел картинок прошлых ходов и облегчение картинок из результатов
   * инструментов. Нет — предел по умолчанию, картинки инструментов не облегчаются (только заменяются пометкой сверх предела).
   */
  imageWeight?: ImageWeightSettings;
}

/** Настройки веса картинок в запросе к модели. */
export interface ImageWeightSettings {
  /** Общий вес картинок прошлых ходов (base64), байт; сверх — самые старые заменяются пометкой. */
  pastImagesBytes: number;
  /**
   * Облегчённая копия картинки из результата инструмента; одни и те же байты — один и тот же результат (кэш модели).
   * Не картинка — `null`: картинка остаётся как есть.
   */
  lighten?: (image: { bytes: Uint8Array; mediaType: string }) => Promise<{ bytes: Uint8Array; mediaType: string } | null>;
}

/** Вложения отклонены: текст безопасно показать собеседнику; `kind` — для клиента. */
export class AttachmentRejectedError extends Error {
  constructor(
    readonly kind: string,
    message: string,
  ) {
    super(message);
    this.name = "AttachmentRejectedError";
  }
}

const UNAVAILABLE_ATTACHMENT_NOTE = "[Вложение недоступно.]";

/**
 * Приложение без расширения вложений: ссылки на чужие файлы модель понять не может, поэтому части `file`
 * убираются из запроса. Сообщение, в котором больше ничего нет, получает короткую пометку.
 */
export function withoutFileParts(history: readonly AgentChatMessage[]): AgentChatMessage[] {
  return history.map((message) => {
    if (!message.parts.some((part) => part.type === "file")) return message;
    const parts = message.parts.filter((part) => part.type !== "file");
    return { ...message, parts: parts.length > 0 ? parts : [{ type: "text", text: UNAVAILABLE_ATTACHMENT_NOTE }] };
  });
}
