import { APICallError } from "ai";
import type { ChatErrorDetails, ChatErrorKind } from "../conversation/types";
import { MissingProviderKeyError } from "../models/model-catalog";
import type { ModelCatalog } from "../models/model-catalog";
import { isAccessRefusal } from "../provider-errors/classify-provider-error";
import { errorStatusCode, errorText, underlyingError } from "../provider-errors/error-fields";
import { checkRetryDelays } from "../provider-errors/retry-delays";
import { isProviderSilence } from "../provider-errors/transient-retry-middleware";

/**
 * Часть-пометка в ответе: ход дописала запасная модель. Пишется в ответ и идёт клиенту — экран показывает тихую строку
 * и после перезагрузки. В запрос к модели не идёт. `reason` и `details` — для админа: без права `errorDetails` клиенту
 * они не уходят, без права `modelDetails` пометка уходит пустой.
 */
export const MODEL_FALLBACK_PART_TYPE = "data-model-fallback";

/** Почему ход ушёл к запасной модели. `paused` — основная на паузе после серии сбоев, `no_reply` — молчала. */
export type ModelFallbackReason =
  | Extract<ChatErrorKind, "overloaded" | "rate_limited" | "insufficient_funds" | "invalid_key" | "no_reply">
  | "model_not_found"
  | "access_refused"
  | "paused";

/** Запасная модель в настройке службы: модель, провайдер (нет — первый провайдер модели с ключом) и уровень рассуждений. */
export interface ModelFallbackTarget {
  modelId: string;
  providerId?: string;
  reasoning?: string;
  /** Паузы — не у запасной, а у основной: `{ to: { modelId }, retryDelaysMs }`. */
  retryDelaysMs?: never;
  to?: never;
}

/**
 * Своя настройка модели: запасные (`to`) и свои паузы повторов основной перед ними — главнее общих. Паузы рядом с
 * `modelId` запасной не принимаются: в списке запасных было бы неясно, перед какой из них они.
 */
export interface ModelFallbackRule {
  to: ModelFallbackTarget | readonly ModelFallbackTarget[];
  retryDelaysMs?: readonly number[];
  modelId?: never;
}

/**
 * Запасные другие модели (`ChatServiceOptions.modelFallback`): для модели — одна запасная, список по порядку или
 * `{ to, retryDelaysMs }`. Сначала идут тихие повторы и запасные провайдеры той же модели (`providerFallback`), затем
 * запасные модели. `false` или нет модели в `byModel` — перехода к другой модели нет.
 *
 * `retryDelaysMs` — паузы (мс) тихих повторов временного сбоя (5xx, 429, перегрузка, сеть) у последнего провайдера
 * модели перед переходом к запасной: длина — число повторов, `[]` — сразу к запасной. По умолчанию
 * `MODEL_FALLBACK_RETRY_DELAYS_MS`. Своя в `byModel` главнее общей. Только пока ответ не начался.
 */
export type ModelFallbackSetting =
  | false
  | { byModel: Record<string, ModelFallbackTarget | readonly ModelFallbackTarget[] | ModelFallbackRule>; retryDelaysMs?: readonly number[] };

/**
 * Паузы повторов основной модели перед запасной по умолчанию: 1, 3 и 6 с — паузы вместе не дольше 10 с
 * (разброс до +25% съедает запас последней), время самих попыток сверху.
 * Короткий сбой провайдера (единичный 503) за это время проходит, и ход остаётся у основной с её кэшем; длинный —
 * уходит к запасной, а человек ждёт не дольше, чем без запасной модели.
 */
export const MODEL_FALLBACK_RETRY_DELAYS_MS: readonly number[] = [1_000, 3_000, 6_000];

const isRule = (value: unknown): value is ModelFallbackRule =>
  typeof value === "object" && value !== null && !Array.isArray(value) && "to" in value;

/** Паузы повторов модели перед запасной: своя настройка модели, общая, значение по умолчанию. */
export function modelFallbackRetryDelays(setting: ModelFallbackSetting | undefined, modelId: string): readonly number[] {
  if (!setting) return MODEL_FALLBACK_RETRY_DELAYS_MS;
  const own = setting.byModel[modelId];
  return (isRule(own) ? own.retryDelaysMs : undefined) ?? setting.retryDelaysMs ?? MODEL_FALLBACK_RETRY_DELAYS_MS;
}


/** Запасная модель хода: провайдер выбран, потолок вывода — по пределам модели. */
export interface ModelFallbackRoute {
  modelId: string;
  providerId: string;
  reasoning?: string | null;
  maxOutputTokens?: number;
}

/** Данные пометки `data-model-fallback`. */
export interface ModelFallbackMark {
  modelId: string;
  providerId: string;
  reasoning?: string | null;
  fromModelId: string;
  fromProviderId: string;
  reason: ModelFallbackReason;
  details?: ChatErrorDetails;
}

/** Событие для `onModelFallback`: учёт и тревога приложения. Служба добавляет `userId`. */
export interface ModelFallbackEvent {
  chatId: string;
  messageId: string;
  userId?: string;
  from: { modelId: string; providerId: string };
  to: { modelId: string; providerId: string };
  reason: ModelFallbackReason;
  details?: ChatErrorDetails;
}

/**
 * Модели нет у провайдера: явные слова «model not found» или «model … does not exist». «Unknown parameter … for this
 * model» и подобное — плохой запрос, а не нет модели.
 */
const MODEL_NOT_FOUND_SIGNS = /\bmodel[ _-]not[ _-]found\b|\bmodel\b[^.,;:]{0,60}?\b(?:not found|does not exist)\b/i;

/** Сбои основной модели, общие для всех чатов: только они копят серию к паузе основной. */
const SHARED_FAILURE_REASONS: ReadonlySet<ModelFallbackReason> = new Set(["overloaded", "rate_limited", "insufficient_funds", "invalid_key"]);

/** Копит ли переход серию к паузе основной: молчание, нет модели, отказ по доступу — дело одного запроса или чата. */
export function countsTowardModelPause(reason: ModelFallbackReason): boolean {
  return SHARED_FAILURE_REASONS.has(reason);
}

/**
 * Ошибка самого запроса к модели, а не подготовки хода (история, вложения, хранилище): нет ключа провайдера, ответ или
 * отказ транспорта провайдера (`APICallError`), молчание модели.
 */
export function isModelRequestFailure(error: unknown): boolean {
  const cause = underlyingError(error);
  return error instanceof MissingProviderKeyError || APICallError.isInstance(cause) || isProviderSilence(error) || isProviderSilence(cause);
}

/**
 * Поможет ли другая модель: да — причина перехода, нет — `undefined`. Перегрузка, лимит, деньги, ключ, отказ по доступу,
 * модели нет, молчание — другая модель с другим провайдером может ответить. Переполнение, плохой запрос, модерация —
 * дело в самом запросе: другой модели он не легче.
 */
export function modelFallbackReason(kind: ChatErrorKind, error: unknown): ModelFallbackReason | undefined {
  // Модель молчала — до первого куска или посреди ответа.
  if (isProviderSilence(error) || isProviderSilence(underlyingError(error))) return "no_reply";
  if (error instanceof MissingProviderKeyError) return "invalid_key";
  if (kind === "overloaded" || kind === "rate_limited" || kind === "insufficient_funds" || kind === "invalid_key" || kind === "no_reply") return kind;
  if (kind !== "other") return undefined;
  if (isAccessRefusal(error)) return "access_refused";
  const cause = underlyingError(error);
  const status = errorStatusCode(cause);
  if (status === 404 || ((status === undefined || status === 400) && MODEL_NOT_FOUND_SIGNS.test(errorText(cause)))) return "model_not_found";
  return undefined;
}

/** Цели настройки для модели списком; нет — пустой. */
export function modelFallbackTargets(setting: ModelFallbackSetting | undefined, modelId: string): readonly ModelFallbackTarget[] {
  if (!setting) return [];
  const value = setting.byModel[modelId];
  const targets = isRule(value) ? value.to : value;
  if (!targets) return [];
  return Array.isArray(targets) ? targets : [targets as ModelFallbackTarget];
}

/**
 * Запасные модели хода: провайдер — заданный или первый провайдер модели с ключом на сервере. Цели без ключа, сама
 * модель хода и повторы пропускаются. `maxOutputTokensOf` — потолок вывода модели по пределам службы.
 */
export function modelFallbackRoutes(input: {
  setting: ModelFallbackSetting | undefined;
  catalog: ModelCatalog;
  modelId: string;
  env: Record<string, string | undefined>;
  maxOutputTokensOf?: (modelId: string) => number | undefined;
}): ModelFallbackRoute[] {
  const routes: ModelFallbackRoute[] = [];
  for (const target of modelFallbackTargets(input.setting, input.modelId)) {
    if (target.modelId === input.modelId) continue;
    const profile = input.catalog.models.find((model) => model.id === target.modelId);
    if (!profile) continue;
    const hasKey = (providerId: string) => {
      const provider = input.catalog.providers.find((candidate) => candidate.id === providerId);
      return provider !== undefined && Boolean(input.env[provider.apiKeyEnv]);
    };
    const providerId = target.providerId ?? Object.keys(profile.providerModelIds).find(hasKey);
    if (providerId === undefined || !profile.providerModelIds[providerId] || !hasKey(providerId)) continue;
    if (routes.some((route) => route.modelId === target.modelId && route.providerId === providerId)) continue;
    const maxOutputTokens = input.maxOutputTokensOf?.(target.modelId);
    routes.push({
      modelId: target.modelId,
      providerId,
      ...(target.reasoning !== undefined && { reasoning: target.reasoning }),
      ...(maxOutputTokens !== undefined && { maxOutputTokens }),
    });
  }
  return routes;
}

/** Проверка настройки при создании службы: неверная форма, модели или провайдера нет в каталоге, чужой уровень — `TypeError`. */
export function checkModelFallback(setting: ModelFallbackSetting | undefined, catalog: ModelCatalog): void {
  if (setting === undefined || setting === false) return;
  if (typeof setting !== "object" || setting === null || Array.isArray(setting)) {
    throw new TypeError("modelFallback: ждём false или объект { byModel, retryDelaysMs? }");
  }
  const { byModel } = setting;
  checkRetryDelays(setting.retryDelaysMs, "modelFallback.retryDelaysMs");
  if (typeof byModel !== "object" || byModel === null || Array.isArray(byModel)) {
    throw new TypeError("modelFallback.byModel: ждём объект «модель → запасная модель, список или { to, retryDelaysMs? }»");
  }
  for (const [modelId, value] of Object.entries(byModel)) {
    if (!catalog.models.some((model) => model.id === modelId)) throw new TypeError(`modelFallback.byModel: модели «${modelId}» нет в каталоге`);
    if (isRule(value)) {
      if ("modelId" in value) throw new TypeError(`modelFallback.byModel["${modelId}"]: modelId запасной — внутри to: { to: { modelId }, retryDelaysMs }`);
      checkRetryDelays(value.retryDelaysMs, `modelFallback.byModel["${modelId}"].retryDelaysMs`);
    }
    const to: unknown = isRule(value) ? value.to : value;
    const targets = Array.isArray(to) ? to : [to];
    for (const target of targets as unknown[]) {
      if (typeof target !== "object" || target === null || typeof (target as ModelFallbackTarget).modelId !== "string") {
        throw new TypeError(`modelFallback.byModel["${modelId}"]: ждём { modelId, providerId?, reasoning? }, список таких или { to, retryDelaysMs? }`);
      }
      if ("retryDelaysMs" in target) {
        throw new TypeError(`modelFallback.byModel["${modelId}"]: retryDelaysMs рядом с modelId запасной не действует — пишите { to: { modelId }, retryDelaysMs }`);
      }
      const { modelId: spareId, providerId, reasoning } = target as ModelFallbackTarget;
      if (spareId === modelId) throw new TypeError(`modelFallback.byModel["${modelId}"]: запасная модель совпадает с основной`);
      const profile = catalog.models.find((model) => model.id === spareId);
      if (!profile) throw new TypeError(`modelFallback.byModel["${modelId}"]: запасной модели «${spareId}» нет в каталоге`);
      if (providerId !== undefined) {
        if (!catalog.providers.some((provider) => provider.id === providerId)) {
          throw new TypeError(`modelFallback.byModel["${modelId}"]: провайдера «${providerId}» нет в каталоге`);
        }
        if (!profile.providerModelIds[providerId]) {
          throw new TypeError(`modelFallback.byModel["${modelId}"]: провайдер «${providerId}» не обслуживает модель ${spareId}`);
        }
      }
      if (reasoning !== undefined) {
        const levels: readonly string[] = profile.reasoning.levels ?? [];
        if (!levels.includes(reasoning)) {
          throw new TypeError(`modelFallback.byModel["${modelId}"]: у модели ${spareId} нет уровня рассуждений «${reasoning}»${levels.length > 0 ? ` (есть: ${levels.join(", ")})` : ""}`);
        }
      }
    }
  }
}
