import { expect, test } from "./support/own-server";
import { chooseModel, lastAnswer, send, signIn } from "./support/chat";

/*
 * Срок хода (договор скина 40): модель молчит, общий срок хода закрывает ход до первого слова. Человек «Стоп» не жал —
 * экран пишет «Модель не ответила вовремя», а не «Ответ остановлен до начала», и так же после перезагрузки (причина
 * хранится в ответе). Срок 4 с задан в заглушке демо только у Claude Haiku 5.5. Обрыв посреди текста — юнит-тесты.
 * Свой сервер: выбор модели запоминается за человеком (фича 015), на общем сервере новые чаты соседних тестов
 * открылись бы на этой модели.
 */
test("срок хода вышел до первого слова: «Модель не ответила вовремя» и «Повторить», после перезагрузки так же", async ({ page }) => {
  await signIn(page);
  await chooseModel(page, "OpenRouter", "Claude Haiku 5.5");
  await send(page, "Промолчи");

  await expect(lastAnswer(page)).toHaveAttribute("data-status", "stopped", { timeout: 15_000 });
  await expect(lastAnswer(page).getByText("Модель не ответила вовремя")).toBeVisible();
  await expect(page.getByRole("log").getByText("Ответ остановлен до начала")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Повторить" })).toBeVisible();

  await page.reload();
  await expect(lastAnswer(page).getByText("Модель не ответила вовремя")).toBeVisible();
  await expect(page.getByRole("button", { name: "Повторить" })).toBeVisible();
});
