import { aspectRatios } from "./image-catalog";
import type { AspectRatio } from "./image-catalog";
import { providerFailureKind } from "./image-failure";

// Разбор вызова `generate_images` по местам: один и тот же для сервера (что можно повторить) и экрана (где кнопка).

const MAX_COUNT = 8;
export const MIN_PROMPT_LENGTH = 2;
export const MAX_PROMPT_LENGTH = 2000;

/** Место картинки в вызове. `canRetry: false` — повторять бесполезно: то же описание получит тот же отказ. */
export type ImageCallPlace =
  | { number: number; state: "ready"; id: string; width?: number; height?: number }
  | { number: number; state: "failed"; reason: string; canRetry: boolean }
  | { number: number; state: "stopped"; canRetry: boolean };

export interface ImageCallInput {
  prompt: string;
  count: number;
  aspectRatio: AspectRatio;
}

/** Вход вызова, приведённый к допустимому: пока вход дописывается, в нём может не быть ничего. */
export function imageCallInput(input: unknown): ImageCallInput {
  const fields = (typeof input === "object" && input !== null ? input : {}) as Record<string, unknown>;
  const count = typeof fields.count === "number" && Number.isFinite(fields.count) ? Math.min(MAX_COUNT, Math.max(1, Math.trunc(fields.count))) : 1;
  const aspectRatio = aspectRatios.includes(fields.aspectRatio as AspectRatio) ? (fields.aspectRatio as AspectRatio) : "1:1";
  return { prompt: typeof fields.prompt === "string" ? fields.prompt : "", count, aspectRatio };
}

const numbered = (value: unknown): value is { номер: number } =>
  typeof value === "object" && value !== null && typeof (value as { номер?: unknown }).номер === "number";

/** Отказ по содержанию узнаётся по пометке, а в записях до неё — по словам провайдера. */
const isUseless = (failure: object, reason: string) => (failure as { повтор?: unknown }).повтор === false || providerFailureKind(undefined, undefined, reason) === "content";

export interface ImageCall {
  toolCallId: string;
  state: string;
  input?: unknown;
  output?: unknown;
}

/** Предел картинок на ответ и все его вызовы картинок по порядку: предел на них общий. */
export interface ImageAnswerLimit {
  maxImages: number;
  calls: readonly ImageCall[];
}

interface ImageCallPlaces {
  ordered: number;
  places: ImageCallPlace[];
}

/**
 * Места законченного вызова по номерам; вызов идёт, отклонён или итог не про картинки — `undefined`. С `limit` места
 * сверх предела не повторяемы: предел сначала занимают готовые картинки ответа, остаток — остальные места по порядку.
 * Место, ставшее готовым, занимает свою же долю, поэтому повторами ответ предел не превысит.
 */
export function imageCallPlaces(call: ImageCall, limit?: ImageAnswerLimit): ImageCallPlaces | undefined {
  const own = placesOf(call);
  if (!own || !limit) return own;
  const answer = (limit.calls.some(({ toolCallId }) => toolCallId === call.toolCallId) ? limit.calls : [...limit.calls, call]).map((each) =>
    each.toolCallId === call.toolCallId ? own.places : (placesOf(each)?.places ?? []),
  );
  let left = limit.maxImages - answer.flat().filter(({ state }) => state === "ready").length;
  const within = new Set<ImageCallPlace>();
  for (const place of answer.flat()) if (place.state !== "ready" && left-- > 0) within.add(place);
  return { ...own, places: own.places.map((place) => (place.state === "ready" || within.has(place) ? place : { ...place, canRetry: false })) };
}

function placesOf(call: Omit<ImageCall, "toolCallId">): ImageCallPlaces | undefined {
  const { prompt, count } = imageCallInput(call.input);
  const inputIsComplete = prompt.length >= MIN_PROMPT_LENGTH && prompt.length <= MAX_PROMPT_LENGTH;
  const numbersUpTo = (last: number) => Array.from({ length: last }, (_, index) => index + 1);

  // Ядро закрывает вызов, оборванный «Стопом», ошибкой: готовые до него картинки в итог не попали.
  if (call.state === "output-error") return { ordered: count, places: numbersUpTo(count).map((number) => ({ number, state: "stopped", canRetry: inputIsComplete })) };
  if (call.state !== "output-available") return undefined;

  const output = call.output as Record<string, unknown> | null | undefined;
  if (typeof output !== "object" || output === null) return undefined;
  if (typeof output["отказ"] === "string") {
    const reason = output["отказ"];
    return { ordered: count, places: numbersUpTo(count).map((number) => ({ number, state: "failed", reason, canRetry: inputIsComplete })) };
  }
  const images = output["картинки"];
  const failures = output["ошибки"] ?? [];
  if (!Array.isArray(images) || !Array.isArray(failures)) return undefined;

  const places: ImageCallPlace[] = [];
  for (const image of images.filter(numbered)) {
    const { id, ширина: width, высота: height } = image as { id?: unknown; ширина?: unknown; высота?: unknown };
    if (typeof id !== "string") continue;
    places.push({ number: image.номер, state: "ready", id, ...(typeof width === "number" && { width }), ...(typeof height === "number" && { height }) });
  }
  for (const failure of failures.filter(numbered)) {
    const given = (failure as { причина?: unknown }).причина;
    const reason = typeof given === "string" ? given : "";
    places.push({ number: failure.номер, state: "failed", reason, canRetry: inputIsComplete && !isUseless(failure, reason) });
  }
  const ordered = typeof output["заказано"] === "number" ? output["заказано"] : count;
  if (output["остановлено"] === true) {
    const known = new Set(places.map((place) => place.number));
    for (const number of numbersUpTo(Math.min(MAX_COUNT, ordered))) if (!known.has(number)) places.push({ number, state: "stopped", canRetry: inputIsComplete });
  }
  return { ordered, places: places.sort((a, b) => a.number - b.number) };
}
