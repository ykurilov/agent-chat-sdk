import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { chatIdOf, lastAnswer, send, signIn } from "./support/chat";
import { makePng } from "./support/sample-files";

/*
 * Фича 024: агент создаёт картинки, они ложатся в чат и открываются в окне просмотра.
 * Один сценарий подряд: чат у теста свой; телефон — images-phone.spec.ts. Поддельный Runware отвечает по сценарию
 * из описания картинки (server/mock-runware.ts): никакой сети и настоящих сроков.
 */

const redSquare = { name: "квадрат.png", mimeType: "image/png", buffer: Buffer.from(makePng(8, [220, 30, 30])) };

const readyTiles = (page: Page) => page.locator('[data-tile="ready"]');
const loadingTiles = (page: Page) => page.locator('[data-tile="loading"]');
const failedTiles = (page: Page) => page.locator('[data-tile="failed"]');
const stoppedTiles = (page: Page) => page.locator('[data-tile="stopped"]');
const viewer = (page: Page) => page.getByRole("dialog");

test("картинки: человек прислал свою, три заказа с одним сбоем, окно просмотра, перезагрузка", async ({ page }) => {
  await signIn(page);

  // Своя картинка человека: в карусели чата она идёт первой.
  await page.locator('input[type="file"]').setInputFiles(redSquare);
  await expect(page.getByRole("list", { name: "Вложения" }).getByAltText("квадрат.png")).toBeVisible();
  await expect(page.getByRole("button", { name: "Отправить" })).toBeEnabled();
  await send(page, "Вот моя картинка");
  await expect(lastAnswer(page)).toContainText("Вижу картинку");
  await expect(lastAnswer(page)).toHaveAttribute("data-status", "complete");

  // Три картинки: сначала три заглушки, потом две картинки и пометка упавшей.
  await send(page, "Нарисуй три картинки");
  await expect(loadingTiles(page)).toHaveCount(3);
  await expect(readyTiles(page)).toHaveCount(2);
  await expect(failedTiles(page)).toHaveCount(1);
  await expect(failedTiles(page)).toContainText("Картинка не создалась");
  await expect(loadingTiles(page)).toHaveCount(0);
  await expect(lastAnswer(page)).toContainText("Создано 2 из 3.");
  await expect(lastAnswer(page)).toHaveAttribute("data-status", "complete");

  // Окно просмотра: «2 из 3» (своя картинка + две созданные), стрелки.
  const first = readyTiles(page).first();
  await first.click();
  await expect(viewer(page)).toBeVisible();
  await expect(viewer(page).getByText("2 из 3")).toBeVisible();
  await page.keyboard.press("ArrowRight");
  await expect(viewer(page).getByText("3 из 3")).toBeVisible();
  await page.keyboard.press("ArrowLeft");
  await expect(viewer(page).getByText("2 из 3")).toBeVisible();

  // Закрыть крестиком, фоном, Esc и жестом «назад»: каждый раз фокус возвращается на картинку.
  await viewer(page).getByRole("button", { name: "Закрыть" }).click();
  await expect(viewer(page)).toHaveCount(0);
  await expect(first).toBeFocused();

  await first.click();
  await expect(viewer(page)).toBeVisible();
  await page.locator("[data-viewer-stage]").click({ position: { x: 4, y: 4 } });
  await expect(viewer(page)).toHaveCount(0);
  await expect(first).toBeFocused();

  await first.click();
  await expect(viewer(page)).toBeVisible();
  // Клик по самой картинке не закрывает окно и не должен забирать у него клавиатуру.
  await viewer(page).getByRole("img").click();
  await expect(viewer(page)).toBeVisible();
  await page.keyboard.press("ArrowRight");
  await expect(viewer(page).getByText("3 из 3")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(viewer(page)).toHaveCount(0);
  await expect(first).toBeFocused();

  await first.click();
  await expect(viewer(page)).toBeVisible();
  await page.goBack();
  await expect(viewer(page)).toHaveCount(0);
  await expect(first).toBeFocused();

  // Перезагрузка: картинки и пометка упавшей на месте.
  await page.reload();
  await expect(readyTiles(page)).toHaveCount(2);
  await expect(failedTiles(page)).toHaveCount(1);
  await expect(readyTiles(page).first().locator("img")).toBeVisible();
  await expect.poll(() => readyTiles(page).first().locator("img").evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);
});

/** Сколько запросов с этой меткой дошло до поддельного Runware и сколько он держит. */
const runwareState = async (page: Page, label: string) =>
  (await (await page.request.get(`/api/demo/runware/pending/${label}`)).json()) as { pending: number; requests: number };
/** Удержанный повтор одной картинки: провайдер отвечает, когда скажет тест. */
const releaseRetry = async (page: Page, label: string) => expect((await page.request.post(`/api/demo/runware/release/${label}`)).status()).toBe(204);

test("повтор одной картинки: двойное нажатие в двух вкладках — один заказ, перезагрузка посреди повтора, итог на месте", async ({ page }) => {
  await signIn(page);
  const label = `retry-${crypto.randomUUID()}`;
  await send(page, `Нарисуй четыре картинки, метка ${label}`);
  await expect(lastAnswer(page)).toContainText("Создано 2 из 4.");
  await expect(readyTiles(page)).toHaveCount(2);
  await expect(failedTiles(page)).toHaveCount(2);
  // Отказ по содержанию повторять бесполезно: кнопка одна, у перегрузки провайдера.
  const retryButton = (tab: Page) => failedTiles(tab).getByRole("button", { name: "Повторить" });
  await expect(retryButton(page)).toHaveCount(1);
  await expect(failedTiles(page).filter({ hasText: "отклонено модерацией" }).getByRole("button")).toHaveCount(0);
  const order = await page.locator("[data-tile]").evaluateAll((tiles) => tiles.map((tile) => tile.querySelector("img")?.getAttribute("src") ?? null));
  const place = await page.locator("[data-tile]").evaluateAll((tiles) => tiles.findIndex((tile) => tile.querySelector("button")?.textContent?.includes("Повторить")));

  const secondTab = await page.context().newPage();
  await secondTab.goto(page.url());
  await expect(retryButton(secondTab)).toHaveCount(1);
  const pressTwice = (button: HTMLElement) => (button.click(), button.click());
  await Promise.all([retryButton(page).evaluate(pressTwice), retryButton(secondTab).evaluate(pressTwice)]);
  for (const tab of [page, secondTab]) {
    await expect(tab.locator("[data-tile]").nth(place)).toHaveAttribute("data-tile", "loading");
    await expect(readyTiles(tab)).toHaveCount(2);
  }
  await expect.poll(async () => (await runwareState(page, label)).pending).toBe(1);

  // Перезагрузка посреди повтора: место рисуется, соседи и текст прежние.
  await page.reload();
  await expect(page.locator("[data-tile]").nth(place)).toHaveAttribute("data-tile", "loading");
  await expect(readyTiles(page)).toHaveCount(2);
  await expect(lastAnswer(page)).toContainText("Создано 2 из 4.");

  await releaseRetry(page, label);
  for (const tab of [page, secondTab]) {
    await expect(tab.locator("[data-tile]").nth(place)).toHaveAttribute("data-tile", "ready");
    await expect(readyTiles(tab)).toHaveCount(3);
  }
  await page.reload();
  await expect(readyTiles(page)).toHaveCount(3);
  await expect(failedTiles(page)).toHaveCount(1);
  await expect(loadingTiles(page)).toHaveCount(0);
  const after = await page.locator("[data-tile]").evaluateAll((tiles) => tiles.map((tile) => tile.querySelector("img")?.getAttribute("src") ?? null));
  expect(after[place]).not.toBeNull();
  expect(after.filter((_, index) => index !== place)).toEqual(order.filter((_, index) => index !== place));
  // Четыре картинки ответа и один повтор: за соседей второй раз не платили.
  expect((await runwareState(page, label)).requests).toBe(5);
});

test("повтор одной картинки в «Рассвете»: значок на месте несозданной, рисуется, готова", async ({ page }, testInfo) => {
  // Высокое окно: на снимке все четыре места сразу.
  await page.setViewportSize({ width: 1000, height: 1500 });
  await signIn(page, "Анна", "/", "rassvet");
  const label = `rassvet-retry-${crypto.randomUUID()}`;
  await send(page, `Нарисуй четыре картинки, метка ${label}`);
  const pictures = page.locator("[data-generated-images]");
  const retryButton = pictures.getByRole("button", { name: "Повторить" });
  await expect(page.getByRole("log").getByText("Создано 2 из 4.")).toBeVisible();
  await expect(retryButton).toHaveCount(1);
  await expect(pictures.getByRole("button", { name: /Открыть картинку/ })).toHaveCount(2);
  await page.screenshot({ path: testInfo.outputPath("rassvet-retry-failed.png") });

  await retryButton.click();
  await expect(retryButton).toHaveCount(0);
  await expect.poll(async () => (await runwareState(page, label)).pending).toBe(1);
  await expect(pictures.getByRole("button", { name: /Открыть картинку/ })).toHaveCount(2);
  await page.screenshot({ path: testInfo.outputPath("rassvet-retry-drawing.png") });

  await releaseRetry(page, label);
  await expect(pictures.getByRole("button", { name: /Открыть картинку/ })).toHaveCount(3);
  await page.reload();
  await expect(pictures.getByRole("button", { name: /Открыть картинку/ })).toHaveCount(3);
  await page.screenshot({ path: testInfo.outputPath("rassvet-retry-ready.png") });
});

test("одна картинка: заглушка, потом картинка, ответ модели", async ({ page }) => {
  await signIn(page);
  await send(page, "Нарисуй картинку");
  await expect(readyTiles(page)).toHaveCount(1);
  await expect(lastAnswer(page)).toContainText("Создано 1 из 1.");
  await expect(failedTiles(page)).toHaveCount(0);
});

test("«Стоп» на восьми картинках: создание остановлено", async ({ page }) => {
  await signIn(page);
  const label = `stop-${crypto.randomUUID()}`;
  await send(page, `Нарисуй восемь картинок, метка ${label}`);
  await expect(loadingTiles(page)).toHaveCount(8);
  // Заказ дошёл до провайдера: все восемь запросов у поддельного Runware ждут ответа.
  await expect
    .poll(async () => ((await (await page.request.get(`/api/demo/runware/pending/${label}`)).json()) as { pending: number }).pending)
    .toBe(8);
  await page.getByRole("button", { name: "Остановить" }).click();
  await expect(lastAnswer(page)).toHaveAttribute("data-status", "stopped");
  // Заглушки сменяются пометкой на своих местах сразу; после перезагрузки (так сервер сохранил ответ) — то же самое.
  await expect(stoppedTiles(page)).toHaveCount(8);
  await expect(stoppedTiles(page).first()).toContainText("Создание остановлено");
  await expect(loadingTiles(page)).toHaveCount(0);
  await page.reload();
  await expect(stoppedTiles(page)).toHaveCount(8);
  await expect(stoppedTiles(page).first()).toContainText("Создание остановлено");
  await expect(loadingTiles(page)).toHaveCount(0);
  await expect(readyTiles(page)).toHaveCount(0);
  await expect(stoppedTiles(page).getByRole("button", { name: "Повторить" })).toHaveCount(8);
});

test("«Стоп», когда часть картинок готова: готовые на своих местах сразу и после перезагрузки, у остальных повтор", async ({ page }) => {
  await signIn(page);
  const label = `partial-stop-${crypto.randomUUID()}`;
  await send(page, `Нарисуй восемь картинок, пять держи, метка ${label}`);
  await expect(loadingTiles(page)).toHaveCount(8);
  await expect.poll(() => runwareState(page, label)).toEqual({ pending: 5, requests: 8 });
  // Три готовые уже отданы провайдером; третья ещё скачивается, и сервер досохраняет её после «Стопа».
  await page.getByRole("button", { name: "Остановить" }).click();
  await expect(lastAnswer(page)).toHaveAttribute("data-status", "stopped");
  // Остановленный ответ не оживает: кнопка «Остановить» не возвращается, пока картинка досохраняется.
  await expect(page.getByRole("button", { name: "Остановить" })).toHaveCount(0);
  await expect(readyTiles(page)).toHaveCount(3);
  await expect(stoppedTiles(page)).toHaveCount(5);
  await expect(loadingTiles(page)).toHaveCount(0);
  const sources = () => page.locator("[data-tile]").evaluateAll((tiles) => tiles.map((tile) => tile.querySelector("img")?.getAttribute("src") ?? null));
  const shown = await sources();

  await page.reload();
  await expect(readyTiles(page)).toHaveCount(3);
  await expect(stoppedTiles(page).getByRole("button", { name: "Повторить" })).toHaveCount(5);
  expect(await sources()).toEqual(shown);

  // Повтор рисует только своё место: за готовые второй раз не платим.
  await stoppedTiles(page).getByRole("button", { name: "Повторить" }).first().click();
  await expect(readyTiles(page)).toHaveCount(4);
  await expect(stoppedTiles(page)).toHaveCount(4);
  expect((await runwareState(page, label)).requests).toBe(9);
});

test("«Стоп» до того, как заказ дошёл до провайдера: вечных заглушек нет ни сразу, ни после перезагрузки", async ({ page }) => {
  await signIn(page);
  const label = `early-stop-${crypto.randomUUID()}`;
  await send(page, `Нарисуй восемь картинок, метка ${label}`);
  // Первая заглушка появляется, пока модель ещё дописывает заказ.
  await expect(loadingTiles(page)).not.toHaveCount(0);
  await page.getByRole("button", { name: "Остановить" }).click();
  await expect(lastAnswer(page)).toHaveAttribute("data-status", "stopped");
  await expect(page.getByText("Создание остановлено")).toBeVisible();
  await expect(loadingTiles(page)).toHaveCount(0);
  const { pending } = (await (await page.request.get(`/api/demo/runware/pending/${label}`)).json()) as { pending: number };
  expect(pending).toBe(0);
  // Сохранён именно недописанный вызов: окно до запуска инструмента, а не остановка самого инструмента.
  const saved = await page.request.get(`/api/chat/${chatIdOf(page)}`);
  expect(await saved.text()).toContain('"state":"input-streaming"');
  await page.reload();
  await expect(page.getByText("Создание остановлено")).toBeVisible();
  await expect(loadingTiles(page)).toHaveCount(0);
});
