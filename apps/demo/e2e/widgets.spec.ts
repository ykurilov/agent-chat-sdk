import { expect, test } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";
import { chatIdOf, lastAnswer, send, signIn } from "./support/chat";

/*
 * Фича 024: агент задаёт вопрос виджетом, человек отвечает нажатием, ответ идёт в тот же ход.
 * Один сценарий подряд: чат у теста свой, повторов на других экранах нет (телефон — widgets-phone.spec.ts).
 */

const tariffQuestion = "Какой тариф выберете?";
const tariffGroup = (scope: Page | Locator) => scope.getByRole("radiogroup", { name: tariffQuestion });
const option = (scope: Page | Locator, name: string) => scope.getByRole("radio", { name, exact: true });

test("виджеты: ответ нажатием, перезагрузка, ответ сообщением, форма с клавиатуры, подсказка, свой виджет", async ({ page }) => {
  await signIn(page);

  // Выбор: одно нажатие отвечает, агент продолжает в том же ответе.
  await send(page, "Спроси тариф");
  await expect(tariffGroup(page)).toBeVisible();
  await expect(lastAnswer(page)).toHaveAttribute("data-status", "awaiting_approval");
  await option(page, "Про").click();
  await expect(lastAnswer(page)).toContainText("Выбран тариф «Про».");
  await expect(lastAnswer(page)).toHaveAttribute("data-status", "complete");
  await expect(page.locator("[data-status]")).toHaveCount(1);
  await expect(option(page, "Про")).toHaveAttribute("aria-checked", "true");
  await expect(option(page, "Про")).toHaveAttribute("aria-disabled", "true");

  // Перезагрузка (SC-002): виджет отвечен и не нажимается.
  await page.reload();
  await expect(lastAnswer(page)).toContainText("Выбран тариф «Про».");
  await expect(option(page, "Про")).toHaveAttribute("aria-checked", "true");
  await expect(option(page, "Базовый")).toHaveAttribute("aria-disabled", "true");
  await option(page, "Базовый").click({ force: true });
  await expect(option(page, "Про")).toHaveAttribute("aria-checked", "true");

  // Новый вопрос, ответ сообщением вместо виджета.
  await send(page, "Спроси тариф");
  await expect(page.locator("[data-status]")).toHaveCount(2);
  await expect(option(lastAnswer(page), "Команда")).not.toHaveAttribute("aria-disabled", "true");
  await send(page, "Лучше расскажи про время в Токио и Москве");
  await expect(page.locator("[data-status]")).toHaveCount(3);
  await expect(lastAnswer(page)).toContainText("Разница между Токио и Москвой");
  const bySecondQuestion = page.locator("[data-status]").nth(1);
  await expect(bySecondQuestion.getByText("Ответ дан сообщением")).toBeVisible();
  await expect(option(bySecondQuestion, "Команда")).toHaveAttribute("aria-disabled", "true");

  // Форма: ответ с клавиатуры, без мыши (SC-007).
  await send(page, "Заполни форму");
  const form = page.getByRole("group", { name: "Контакты" });
  await expect(form).toBeVisible();
  await expect(form.getByLabel("Имя")).toBeEnabled();
  await form.getByLabel("Имя").focus();
  await page.keyboard.type("Анна");
  await page.keyboard.press("Tab");
  await expect(form.getByLabel("Почта")).toBeFocused();
  await page.keyboard.type("anna@example.com");
  await page.keyboard.press("Tab");
  await expect(form.getByLabel("Сколько мест")).toBeFocused();
  await page.keyboard.type("3");
  await page.keyboard.press("Tab");
  await expect(form.getByRole("button", { name: "Отправить" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(lastAnswer(page)).toContainText("Получил контакты: Анна.");
  await expect(form.getByLabel("Имя")).toHaveValue("Анна");
  await expect(form.getByLabel("Имя")).toBeDisabled();
  await expect(lastAnswer(page)).toHaveAttribute("data-status", "complete");

  // Подсказка: нажатие отправляет её текст сообщением.
  await send(page, "Подскажи");
  const hint = page.getByRole("button", { name: "Что там с временем в Токио?" });
  await expect(hint).toBeVisible();
  await hint.click();
  await expect(page.getByRole("log").getByText("Что там с временем в Токио?")).toBeVisible();
  await expect(lastAnswer(page)).toContainText("Разница между Токио и Москвой");
  await expect(hint).toHaveCount(0);
  await expect(lastAnswer(page)).toHaveAttribute("data-status", "complete");

  // Свой виджет приложения.
  await send(page, "Выбери время");
  const slots = page.getByRole("group", { name: "Время встречи" });
  await expect(slots).toBeVisible();
  await slots.getByRole("button", { name: "12:30" }).click();
  await expect(lastAnswer(page)).toContainText("Записал на 12:30.");
  await expect(slots.getByRole("button", { name: "12:30" })).toBeDisabled();
});

test("«Переделать» сохраняет ответ в виджете: новая версия начинается с него, вопрос не задаётся заново", async ({ page }) => {
  await signIn(page);
  await send(page, "Спроси тариф");
  await option(page, "Про").click();
  await expect(lastAnswer(page)).toContainText("Выбран тариф «Про».");

  await lastAnswer(page).getByRole("button", { name: "Переделать ответ" }).click();
  await expect(page.getByRole("group", { name: "Вариант 2 из 2" })).toBeVisible();
  await expect(lastAnswer(page)).toHaveAttribute("data-status", "complete");
  await expect(lastAnswer(page)).toContainText("Выбран тариф «Про».");
  await expect(option(lastAnswer(page), "Про")).toHaveAttribute("aria-checked", "true");
  await expect(option(lastAnswer(page), "Про")).toHaveAttribute("aria-disabled", "true");

  await page.reload();
  await expect(page.getByRole("group", { name: "Вариант 2 из 2" })).toBeVisible();
  await expect(option(lastAnswer(page), "Про")).toHaveAttribute("aria-checked", "true");
});

test("«спроси дважды»: виден один вопрос, второй не показан", async ({ page }) => {
  await signIn(page);
  await send(page, "Спроси дважды");
  await expect(tariffGroup(page)).toBeVisible();
  await expect(page.getByRole("radiogroup")).toHaveCount(1);
  await option(page, "Базовый").click();
  await expect(lastAnswer(page)).toContainText("Спросил один вопрос, выбран тариф «Базовый».");
  await expect(page.getByRole("radiogroup")).toHaveCount(1);
});

test("чат перечитывает историю, пока ответ на виджет идёт на сервер: продолжение подключается один раз, вопрос не пропадает", async ({ page }) => {
  await signIn(page);
  const chat = `/api/chat/${chatIdOf(page)}`;
  // Медленная связь: чтение истории после вопроса дойдёт до сервера только вместе с ответом на виджет.
  let answered!: () => void;
  let reread!: () => void;
  const answerAccepted = new Promise<void>((resolve) => { answered = resolve; });
  const historyDelivered = new Promise<void>((resolve) => { reread = resolve; });
  let rereads = 0;
  let subscriptions = 0;
  page.on("request", (request) => {
    if (new URL(request.url()).pathname === `${chat}/stream`) subscriptions += 1;
  });
  await page.route((url) => url.pathname === chat, async (route) => {
    if (++rereads > 1) return route.continue();
    await answerAccepted;
    await route.continue();
    await (await route.request().response())?.finished();
    reread();
  });
  await page.route((url) => url.pathname.startsWith(`${chat}/widgets/`), async (route) => {
    const response = await route.fetch();
    answered();
    await historyDelivered;
    // Лента успевает показать перечитанную историю раньше, чем узнаёт, что ответ принят.
    await page.evaluate(() => new Promise((shown) => setTimeout(shown, 100)));
    await route.fulfill({ response });
  });

  await send(page, "Спроси тариф");
  await expect(tariffGroup(page)).toBeVisible();
  await expect.poll(() => rereads).toBe(1);
  subscriptions = 0;
  const vanished = await page.evaluateHandle(() => {
    const seen = { question: false };
    new MutationObserver(() => {
      if (!document.querySelector("[role=radiogroup]")) seen.question = true;
    }).observe(document.body, { subtree: true, childList: true });
    return seen;
  });
  await option(page, "Про").click();
  await expect(lastAnswer(page)).toHaveAttribute("data-status", "complete");
  await expect(lastAnswer(page)).toContainText("Выбран тариф «Про».");
  expect.soft((await lastAnswer(page).innerText()).split("Выбран тариф «Про».")).toHaveLength(2);
  await expect.soft(tariffGroup(page)).toHaveCount(1);
  expect.soft(await vanished.jsonValue(), "вопрос пропадал с экрана, пока шёл ответ").toEqual({ question: false });
  expect(subscriptions).toBe(1);
});
