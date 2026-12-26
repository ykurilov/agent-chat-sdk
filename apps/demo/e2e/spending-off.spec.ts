import { expect, test } from "./support/own-server";
import { lastAnswer, send, signIn } from "./support/chat";

/** Сервер запущен без лимитов: адреса расходов у него нет, и страница не должна о нём спрашивать. Он свой: панель открывает последний чат человека. */
test("лимиты выключены: демо не спрашивает расход, ненайденных адресов нет", async ({ page }) => {
  const missing: string[] = [];
  page.on("response", (response) => {
    if (response.status() === 404) missing.push(new URL(response.url()).pathname);
  });
  await signIn(page, "Анна");
  await send(page, "Привет");
  await expect(lastAnswer(page)).toHaveAttribute("data-status", "complete");
  await page.goto("/panel-app");
  await page.getByRole("button", { name: "Открыть агента" }).click();
  await send(page, "Где я сейчас?");
  await expect(lastAnswer(page)).toHaveAttribute("data-status", "complete");
  expect(missing).toEqual([]);
});
