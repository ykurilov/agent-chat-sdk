import type { DynamicToolUIPart, ToolUIPart } from "ai";
import type { ComponentType } from "react";
import type { AppEventViews } from "./app-events";
import type { AgentVideoView, CustomWidgetProps, DiagramColors, GeneratedImagesView } from "./skin-contract";
import type { StepPhrases, WorkView } from "./work-view/step-phrases";
import type { AppNotice } from "./notices/agent-notices";

/**
 * Строки служебных пометок приложения (`kind: "app"`): имя пометки → текст серой строки перед ответом агента
 * («Агент написал первым — человек молчал 1 ч 7 мин»). `null` или `undefined` — эту пометку не показывать.
 */
export type NoticeLines = Record<string, (notice: AppNotice) => string | null | undefined>;

/** Рисовальщик схем (пакет `@ykurilov/agent-chat-diagrams`, `diagramsClient`): тот же договор, что в пакете схем. */
export interface DiagramsClient {
  render(source: string, colors: DiagramColors): Promise<{ svg: string } | { error: string }>;
}

/**
 * Повтор отдельных картинок вызова: `places` — места, которые рисуются заново или снова не вышли, `start` — начать повтор
 * картинки с этим номером (с 1). Нет `start` — начать нельзя: нет права `retry` или чат закрыт.
 */
export interface ImageRetryOfCall {
  places: ReadonlyArray<{ number: number; state: "running" | "failed"; reason?: string; retryable?: boolean }>;
  start?: (number: number) => void;
  /** Предел картинок на ответ и все вызовы этого инструмента в нём по порядку: места сверх предела не повторяются. */
  limit?: { maxImages: number; calls: ReadonlyArray<ToolUIPart | DynamicToolUIPart> };
}

/**
 * Картинки агента на экране (пакет `@ykurilov/agent-chat-images`, `imagesClient`; библиотека картинок
 * `@ykurilov/agent-chat-image-library`, `imageLibraryClient`): сообщает слою поведения имя инструмента и превращает его
 * вызов в вид для скина. Нет `describe`-результата — вызов остаётся обычной строкой инструмента.
 */
export interface ImagesClient {
  /** Имя инструмента, чьи вызовы рисуются как картинки: `generate_images`. */
  toolName: string;
  describe(call: {
    part: ToolUIPart | DynamicToolUIPart;
    api: string;
    chatId: string;
    /** Открыть картинку в окне просмотра; `key` — id вложения. */
    openImage: (key: string, trigger: HTMLElement) => void;
    /** Одну картинку можно повторить (сервер подключил `imageRetry`, ответ закончен). Нет — вид как раньше. */
    retry?: ImageRetryOfCall;
  }): GeneratedImagesView | undefined;
}

/**
 * Видео агента на экране (пакет `@ykurilov/agent-chat-videos`, `videosClient`): превращает вызов `show_video` в вид
 * карточки. `loading` — вызов идёт, ничего не показывать; `undefined` — отказ или ошибка, обычная строка инструмента.
 */
export interface VideosClient {
  /** Имя инструмента, чьи вызовы рисуются как видео: `show_video`. */
  toolName: string;
  describe(part: ToolUIPart | DynamicToolUIPart): { state: "loading" } | { state: "ready"; video: AgentVideoView } | undefined;
}

/** Свои виджеты страницы: имя инструмента → компонент. Типы входа и ответа у каждого свои, поэтому `any`. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- компоненты разных виджетов лежат в одной таблице
export type CustomWidgets = Record<string, ComponentType<CustomWidgetProps<any, any>>>;

/**
 * Необязательные расширения чата, которые страница подключает свойствами `AgentChat`, `ChatWorkspace` и `AgentPanel`
 * и которые слой поведения несёт вниз до частей ответа. Без них отрисовка и запросы, как в 0.15.
 */
export interface AgentChatExtensions {
  /** Ask compatible skins to show actual response model settings. */
  answerDetails?: boolean;
  /** Свои виджеты: `{ pick_slot: PickSlotWidget }`. Базовые виджеты свойства не требуют. */
  widgets?: CustomWidgets;
  /** Схемы из блоков ```mermaid: `diagramsClient`. */
  diagrams?: DiagramsClient;
  /**
   * Живые демонстрации из блоков ```html-demo (docs/live-demos.md): `true` — блок запускается в изолированной рамке.
   * На сервере — `agent.liveDemos: true`.
   */
  liveDemos?: boolean;
  /**
   * Картинки агента: один клиент (`imagesClient`) или несколько списком (`[imagesClient, imageLibraryClient]`) — у каждого
   * своё имя инструмента. Окно просмотра листает картинки всех клиентов по порядку ленты. Список держите постоянным.
   */
  images?: ImagesClient | readonly ImagesClient[];
  /** Видео агента: `videosClient`. */
  videos?: VideosClient;
  /** Вид событий приложения в ответе: тип события → компонент (`{ lesson_passed: LessonPassedBadge }`). */
  appEvents?: AppEventViews;
  /**
   * Вид работы агента: `detailed` (по умолчанию) — мысли и строки инструментов, как раньше; `simple` — для новичков:
   * живая строка с текущим шагом, после хода «Сделано N шагов» со списком понятных фраз. Меняется на лету. Это
   * отображение, а не права: что прячется от человека, решают права чата (`toolDetails`, `reasoning`).
   */
  workView?: WorkView;
  /**
   * Понятные фразы шагов для простого вида: имя инструмента → фразы «идёт» и «готово» (готовые или функция от вызова).
   * Нет фразы — `title` инструмента, иначе общая из `labels.workView`. Таблицу держите постоянной.
   */
  stepPhrases?: StepPhrases;
  /**
   * Служебные пометки приложения на экране (с 0.65): имя пометки → текст строки. Нужны и право чата `appNotices`
   * (по умолчанию выключено: клиент в боевом чате их не видит), и `ServiceLine` у скина (версия 27). Нет — пометок
   * не видно. Готовые строки сценариев — `flowNoticeLines()` из `@ykurilov/agent-chat-flows/react`. Таблицу держите постоянной.
   */
  noticeLines?: NoticeLines;
}
