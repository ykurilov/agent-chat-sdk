import { availableParallelism } from "node:os";

/** Лимиты вложений. Все настраиваются в `createAttachments({ limits })`. */
export interface AttachmentLimits {
  /** Файлов в одном сообщении. */
  maxFiles: number;
  /** Размер одного файла в байтах. */
  maxFileBytes: number;
  /** Токенов извлечённого текста одного файла; лишнее обрезается с пометкой. */
  maxFileTextTokens: number;
  /** Токенов извлечённого текста во всех файлах одного сообщения; больше — сообщение не принимается. */
  maxMessageTextTokens: number;
  /** Неотправленных файлов на человека (во всех его чатах). Больше — новая загрузка отклоняется. */
  maxUnsentFiles: number;
  /** Общий размер неотправленных файлов на человека, байт. */
  maxUnsentBytes: number;
  /** Одновременных загрузок на весь сервер: их разбор занимает память и время. */
  maxParallelUploads: number;
  /** Одновременных загрузок одного человека. */
  maxParallelUploadsPerUser: number;
  /**
   * Память сервера под уменьшенные копии старых картинок (загруженных до уменьшения при загрузке), байт: копия
   * готовится один раз, а не на каждом шаге хода. Сверх предела уходят давно не нужные. `0` — копии не хранятся.
   */
  imageCacheBytes: number;
  /** Одновременных ужатий картинок при загрузке; остальные ждут очереди. По умолчанию — половина ядер, не меньше одного. */
  maxParallelImageFits: number;
  /**
   * Длинная сторона облегчённой копии картинки в запросе к модели, пикселей. Копией уходят картинки прошлых ходов (и
   * человека, и из результатов инструментов) и картинки текущего хода сверх `currentImagesBytes`. Копия — JPEG; картинка
   * с прозрачностью — PNG, а если PNG тяжелее 512 КБ — WebP (прозрачность сохраняется). По умолчанию 1024.
   */
  pastImageSide: number;
  /**
   * Общий вес картинок прошлых ходов (человека и из результатов инструментов) в одном запросе (base64), байт. Сверх него самые старые заменяются пометкой (или
   * плашкой `imagesForBlindModels` — модель посмотрит картинку инструментом). Граница двигается шагами в половину
   * предела, а не каждый ход: начало запроса стабильно, кэш модели цел. По умолчанию 4 МБ.
   */
  pastImagesBytes: number;
  /**
   * Вес картинок человека в текущем ходе (base64), байт. Не больше — уходят как загружены; больше — все картинки этого
   * хода уходят облегчённой копией. По умолчанию 6 МБ: с прошлыми картинками запрос остаётся около 10 МБ.
   */
  currentImagesBytes: number;
}

export const defaultAttachmentLimits: AttachmentLimits = {
  maxFiles: 10,
  maxFileBytes: 20 * 1024 * 1024,
  maxFileTextTokens: 25_000,
  maxMessageTextTokens: 100_000,
  maxUnsentFiles: 30,
  maxUnsentBytes: 200 * 1024 * 1024,
  maxParallelUploads: 8,
  maxParallelUploadsPerUser: 3,
  imageCacheBytes: 128 * 1024 * 1024,
  maxParallelImageFits: Math.max(1, Math.floor(availableParallelism() / 2)),
  pastImageSide: 1024,
  pastImagesBytes: 4 * 1024 * 1024,
  currentImagesBytes: 6 * 1024 * 1024,
};

/** Лимиты картинок в запросе: положительные целые. */
const IMAGE_WEIGHT_LIMITS = ["pastImageSide", "pastImagesBytes", "currentImagesBytes"] as const;

export function resolveAttachmentLimits(limits: Partial<AttachmentLimits> | undefined): AttachmentLimits {
  const resolved = { ...defaultAttachmentLimits, ...definedOnly(limits ?? {}) };
  for (const key of IMAGE_WEIGHT_LIMITS) {
    const value = resolved[key];
    if (!Number.isSafeInteger(value) || value <= 0) {
      throw new TypeError(`limits.${key}: нужно положительное целое число, получено ${String(value)}`);
    }
  }
  return resolved;
}

function definedOnly<T extends object>(values: T): Partial<T> {
  return Object.fromEntries(Object.entries(values).filter(([, value]) => value !== undefined)) as Partial<T>;
}
