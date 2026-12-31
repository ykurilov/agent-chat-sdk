import type { GeneratedImagesView, ImagesClient } from "@ykurilov/agent-chat-react";
import { imageCallInput, imageCallPlaces } from "../image-call-places";
import type { ImageCallPlace } from "../image-call-places";

const TOOL_NAME = "generate_images";

type Item = GeneratedImagesView["items"][number];
type Place = NonNullable<GeneratedImagesView["places"]>[number];

/**
 * Картинки агента на экране: вызов `generate_images` → вид для скина `GeneratedImages`. Пока идёт — заглушки на
 * `count` нужной пропорции; готово — картинки адресом вложений по номеру, упавшие — с причиной; «Стоп» — пометка.
 * Сервер умеет повторять одну картинку (`retry`) — у несозданных мест `onRetry`, а в `places` все места по порядку.
 */
export const imagesClient: ImagesClient = {
  toolName: TOOL_NAME,
  describe({ part, api, chatId, openImage, retry }) {
    const { prompt, count, aspectRatio } = imageCallInput(part.input);
    const keyOf = (number: number) => `${part.toolCallId}:${number}`;
    const loading = (number: number): Item => ({ state: "loading", key: keyOf(number) });
    if (part.state === "output-denied") return undefined;
    if (part.state !== "output-available" && part.state !== "output-error") {
      return { ordered: count, aspectRatio, items: Array.from({ length: count }, (_, index) => loading(index + 1)), stopped: false };
    }
    const call = imageCallPlaces(part, retry?.limit);
    if (!call) return undefined;

    /** Кнопка повтора — где запустить можно и не бесполезно. */
    const retryOf = (number: number, canRetry: boolean) => {
      const start = canRetry ? retry?.start : undefined;
      return start ? { onRetry: () => start(number) } : {};
    };
    const placeView = (place: ImageCallPlace): Place => {
      const { number } = place;
      if (place.state === "ready") {
        const { id, width, height } = place;
        return {
          state: "ready",
          key: id,
          src: `${api}/${encodeURIComponent(chatId)}/attachments/${encodeURIComponent(id)}`,
          alt: prompt,
          ...(width !== undefined && { width }),
          ...(height !== undefined && { height }),
          onOpen: (trigger) => openImage(id, trigger),
        };
      }
      const again = retry?.places.find((candidate) => candidate.number === number);
      if (again?.state === "running") return loading(number);
      if (again) return { state: "failed", key: keyOf(number), reason: again.reason ?? "", ...retryOf(number, place.canRetry && again.retryable !== false) };
      if (place.state === "stopped") return { state: "stopped", key: keyOf(number), ...retryOf(number, place.canRetry) };
      return { state: "failed", key: keyOf(number), reason: place.reason, ...retryOf(number, place.canRetry) };
    };

    const places = call.places.map(placeView);
    const items = places.filter((place): place is Item => place.state !== "stopped");
    const wasStopped = part.state === "output-error" || (part.output as Record<string, unknown>)["остановлено"] === true;
    return {
      ordered: call.ordered,
      aspectRatio,
      items,
      stopped: retry ? places.length > items.length : wasStopped,
      ...(retry && { places }),
    };
  },
};
