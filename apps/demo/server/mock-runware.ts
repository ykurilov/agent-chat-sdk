import { Hono } from "hono";
import { makePng } from "./mock-png";

/*
 * Подмена Runware для стенда в режиме `mock`: настоящей сети нет, ответ идёт по сценарию из описания картинки.
 * Метки в описании ставит заглушка модели (mock-model.ts):
 *   `#fail:<метка>:<n>` — запрос с номером n среди запросов с этой меткой не удаётся: провайдер перегружен;
 *   `#refuse:<метка>:<n>` — запрос с номером n отклонён по содержанию: повторять бесполезно;
 *   `#hold:<метка>:<n>` — запрос с номером n держится, пока тест не отпустит его (`POST /release/<метка>`); меток может быть несколько;
 *   `#late:<метка>:<n>` — картинка номер n отвечена сразу, а скачивается `LATE_DOWNLOAD_MS`: «Стоп» застаёт её оплаченной;
 *   `#slow:<метка>` — ответ держится до «Стопа» или до `slowMs` (настоящего долгого ожидания в тестах нет).
 * `GET /pending/<метка>` — сколько «медленных» и удержанных запросов с этой меткой сейчас держится и сколько их было всего: тест ждёт по нему, что заказ дошёл до провайдера.
 * Готовая картинка отдаётся по адресу `…/images/<id>.png`, как отдаёт склад настоящего Runware.
 */

export const defaultSlowMs = 120_000;
const PICTURE_SIDE = 96;
const LATE_DOWNLOAD_MS = 1_200;
const COST_USD = 0.0025;

interface TaskBody {
  taskUUID?: string;
  positivePrompt?: string;
}

/** Цвет картинки по её номеру: у трёх картинок одного заказа цвета разные. */
function colorOf(id: string): [number, number, number] {
  let hash = 0;
  for (const char of id) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return [60 + (hash % 160), 60 + ((hash >> 8) % 160), 60 + ((hash >> 16) % 160)];
}

/** Ждёт `ms` или обрыва запроса («Стоп» хода обрывает запрос провайдеру). */
function holdUntilAborted(signal: AbortSignal, ms: number): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener("abort", () => (clearTimeout(timer), resolve()), { once: true });
  });
}

export function createMockRunware(options: { slowMs?: number } = {}): Hono {
  const slowMs = options.slowMs ?? defaultSlowMs;
  const requestsByLabel = new Map<string, number>();
  const pendingByLabel = new Map<string, number>();
  const releaseByLabel = new Map<string, () => void>();
  const app = new Hono();

  app.post("/v1", async (c) => {
    const [task = {}] = (await c.req.json().catch(() => [])) as TaskBody[];
    const prompt = task.positivePrompt ?? "";
    const label = /#(?:fail|refuse|hold|late|slow):([\w-]+)/.exec(prompt)?.[1] ?? "";
    const number = (requestsByLabel.get(label) ?? 0) + 1;
    if (label) requestsByLabel.set(label, number);
    const chosen = (mark: string) => [...prompt.matchAll(new RegExp(`#${mark}:[\\w-]+:(\\d+)`, "g"))].some((found) => found[1] === String(number));
    if (chosen("fail")) return c.json({ errors: [{ code: "serviceOverloaded", message: "Провайдер перегружен" }] }, 503);
    if (chosen("refuse")) return c.json({ errors: [{ code: "invalidProviderContent", message: "Описание отклонено модерацией" }] }, 400);
    if (chosen("hold") || /#slow:/.test(prompt)) {
      pendingByLabel.set(label, (pendingByLabel.get(label) ?? 0) + 1);
      const released = new Promise<void>((resolve) => releaseByLabel.set(label, resolve));
      await Promise.race([holdUntilAborted(c.req.raw.signal, slowMs), ...(chosen("hold") ? [released] : [])]);
      pendingByLabel.set(label, (pendingByLabel.get(label) ?? 1) - 1);
    }
    const address = new URL(c.req.url);
    const imageURL = `${address.origin}${address.pathname.replace(/\/v1$/, "")}/images/${chosen("late") ? "late-" : ""}${crypto.randomUUID()}.png`;
    return c.json({ data: [{ taskUUID: task.taskUUID, imageURL, cost: COST_USD }] });
  });

  app.get("/pending/:label", (c) => {
    const label = c.req.param("label");
    return c.json({ pending: pendingByLabel.get(label) ?? 0, requests: requestsByLabel.get(label) ?? 0 });
  });

  app.post("/release/:label", (c) => {
    releaseByLabel.get(c.req.param("label"))?.();
    return c.body(null, 204);
  });

  app.get("/images/:name", async (c) => {
    const id = c.req.param("name").replace(/\.png$/, "");
    if (id.startsWith("late-")) await holdUntilAborted(c.req.raw.signal, LATE_DOWNLOAD_MS);
    return new Response(Buffer.from(makePng(PICTURE_SIDE, colorOf(id))), { headers: { "content-type": "image/png" } });
  });

  return app;
}
