import { expect, test } from "@playwright/test";
import { send, signIn } from "./support/chat";

/*
 * Поправка, доставленная в идущий ход внешнего агента (`deliverCorrection`): долгий ход ждёт, человек пишет поправку,
 * демо передаёт её прямо в ход. Поправка встаёт внутрь ответа, нового хода нет, порядок держится после перезагрузки.
 */

test("поправка уходит в идущий ход: внутри ответа, без пометки, без нового хода; после перезагрузки так же", async ({ page }) => {
  const label = `t${Date.now().toString(36)}`;
  await signIn(page, "Анна", "/", "default");
  await send(page, `Внешнему агенту ${label}: Сделай лендинг`);
  const log = page.getByRole("log");
  await expect(log.getByText("Внешний агент начал работу.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Остановить" })).toBeVisible();

  await send(page, `Внешнему агенту ${label}: синим`);
  await expect(log.getByText(/Внешний агент учёл: синим/)).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole("button", { name: "Остановить" })).toHaveCount(0);

  const expectOrder = async () => {
    const text = await log.innerText();
    const positions = ["Сделай лендинг", "Внешний агент начал работу.", `Внешнему агенту ${label}: синим`, "Внешний агент учёл: синим"].map((part) => text.indexOf(part));
    expect(positions.every((position) => position >= 0)).toBe(true);
    expect(positions).toEqual([...positions].sort((a, b) => a - b));
    await expect(log.locator("[data-steering-pending]")).toHaveCount(0);
    await expect(log.getByText(`Внешнему агенту ${label}: синим`, { exact: true })).toHaveCount(1);
    // Нового хода по поправке нет: обычная заглушка ответила бы своим текстом.
    expect(text.split("Внешний агент учёл").length).toBe(2);
  };
  await expectOrder();

  // Новый ход по поправке начался бы сразу после конца этого: после перезагрузки его нет ни идущим, ни в истории.
  await page.reload();
  await expect(log.getByText(/Внешний агент учёл: синим/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Остановить" })).toHaveCount(0);
  await expectOrder();
});
