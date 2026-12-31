import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { send, signIn } from "./support/chat";
import { installFakeMicrophone, speak } from "./support/fake-microphone";

/* Скин «Рассвет»: готовые детали пакета работают вместе с настоящим сервером демо. Состояния деталей — в skins/rassvet/tests. */

const field = (page: Page) => page.getByRole("textbox", { name: "Сообщение" });
const feed = (page: Page) => page.getByRole("log");

test("Рассвет: действие ждёт решения, выполняется после «Разрешить», итог и данные остаются после перезагрузки", async ({ page }, testInfo) => {
  await signIn(page, "Анна", "/", "rassvet");
  await send(page, "Очисти заметки в старой папке");

  const request = page.getByRole("group", { name: "Очистить заметки" });
  await expect(request).toContainText("старое");
  await expect(request.getByText("Папка", { exact: true })).toBeVisible();
  await expect(request.getByText("Ждёт вашего решения")).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("rassvet-approval.png") });
  // Строка раздумья стоит на левой линии ответа, карточка просьбы отступает от неё. SDK заворачивает части ответа,
  // поэтому это видно только в настоящей ленте.
  const thought = feed(page).getByRole("button", { name: /Думал/ }).first();
  const line = (await thought.locator("svg").boundingBox())!;
  const above = (await thought.boundingBox())!;
  const card = (await request.boundingBox())!;
  const reply = (await thought.locator("xpath=ancestor::*[@data-rv-turn]").boundingBox())!;
  expect(Math.round(line.x - reply.x)).toBe(0);
  expect(Math.round(card.y - (above.y + above.height))).toBe(20);
  await expect(feed(page).getByRole("button", { name: "Скопировать ответ" })).toHaveCount(0);
  await request.getByRole("button", { name: "Разрешить", exact: true }).click();

  await expect(feed(page)).toContainText("Заметки очищены.");
  await expect(request).toHaveCount(0);
  const decided = feed(page).locator("summary", { hasText: "Очистить заметки" });
  await expect(decided).toContainText("Разрешено");
  await page.screenshot({ path: testInfo.outputPath("rassvet-approved.png") });

  await page.reload();
  await expect(decided).toContainText("Разрешено");
  await decided.click();
  await expect(feed(page).getByText("старое").first()).toBeVisible();
  await expect(feed(page).getByText("Папка", { exact: true })).toBeVisible();
});

test("Рассвет: диктовка говорит, что слушает, и отдаёт текст в поле", async ({ page }, testInfo) => {
  await installFakeMicrophone(page);
  await signIn(page, "Анна", "/", "rassvet");

  await page.getByRole("button", { name: "Диктовать" }).click();
  await expect(page.getByText("Слушаю. Чтобы закончить, нажмите на микрофон.")).toBeVisible();
  await speak(page, 4);
  await expect(field(page)).toHaveValue("ну э-э привет как бы мир");
  await page.screenshot({ path: testInfo.outputPath("rassvet-listening.png") });
  await page.getByRole("button", { name: "Остановить диктовку" }).click();
  await expect(field(page)).toHaveValue("Привет мир.");
  await expect(field(page)).toBeEditable();
  await send(page, "Привет мир.");
  await expect(feed(page).getByText("Привет мир.").first()).toBeVisible();
});
