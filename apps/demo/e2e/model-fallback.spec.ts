import { expect, test } from "./support/own-server";
import { chooseModel, lastAnswer, send, signIn } from "./support/chat";

/*
 * Запасная другая модель (договор скина 41): у Gemini 3.8 Flash один провайдер, заглушка отвечает ему перегрузкой.
 * Ход доводит до конца DeepSeek 4.1 Flash, под ответом тихая строка — и так же после перезагрузки (пометка в ответе).
 * Причины перехода, пауза основной, расход — юнит-тесты ядра.
 * Свой сервер: выбор модели запоминается за человеком (фича 015), на общем сервере новые чаты соседних тестов
 * открылись бы на этой модели.
 */
test("основная модель упала: ответ от запасной и строка «Ответила запасная модель», после перезагрузки так же", async ({ page }) => {
  await signIn(page);
  await chooseModel(page, "OpenRouter", "Gemini 3.8 Flash");
  await send(page, "Основная модель упала");

  await expect(lastAnswer(page)).toHaveAttribute("data-status", "complete", { timeout: 15_000 });
  await expect(lastAnswer(page).getByText("Ответила запасная модель: DeepSeek 4.1 Flash")).toBeVisible();

  await page.reload();
  await expect(lastAnswer(page).getByText("Ответила запасная модель: DeepSeek 4.1 Flash")).toBeVisible();
});
