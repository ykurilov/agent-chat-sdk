import { expect, test } from "@playwright/test";
import { lastAnswer, send, signIn } from "./support/chat";

/*
 * «Стоп» посреди рассуждения: модель начала думать и замолчала («подумай подольше» — 70 с тишины). После остановки
 * строка рассуждения не живая и время в ней не растёт — ни сразу, ни после обновления страницы. Пути конца хода
 * (сбой, срок, обрыв) и старые записи — юнит-тесты.
 */
test("«Стоп» во время рассуждения: строка рассуждения закрыта и не тикает, после обновления — тоже", async ({ page }) => {
  await signIn(page);
  await send(page, "Подумай подольше");
  const answer = lastAnswer(page);
  await expect(answer).toHaveAttribute("data-status", "streaming");
  // Рассуждение пришло: у ответа появилась его строка (живая, с часами).
  const reasoningRow = answer.locator("button[aria-expanded]").first();
  await expect(reasoningRow).toBeVisible();
  await expect(reasoningRow).not.toHaveText(/^Думал \d+ сек$/);

  await page.getByRole("button", { name: "Остановить" }).click();
  await expect(answer).toHaveAttribute("data-status", "stopped");
  // Строка закрыта: вместо живой надписи с часами — итог «Думал N сек», время до остановки.
  await expect(reasoningRow).toHaveText(/^Думал \d+ сек$/);

  await page.reload();
  const reloaded = lastAnswer(page);
  await expect(reloaded).toHaveAttribute("data-status", "stopped");
  await expect(reloaded.locator("button[aria-expanded]").first()).toHaveText(/^Думал \d+ сек$/);
});
