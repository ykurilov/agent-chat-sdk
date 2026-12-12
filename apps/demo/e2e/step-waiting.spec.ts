import { expect, test } from "@playwright/test";
import { lastAnswer, send, signIn } from "./support/chat";

/*
 * Шаг ответа молчит (договор скина 42). Заглушка: первый шаг ждёт 4 с и зовёт `current_time`, второй молчит 60 с.
 * Под показанными частями — живая строка «думает», время от начала второго шага, а не всего ответа. Ждать конца
 * тишины незачем: исчезновение строки с первой частью шага проверяют юнит-тесты скинов и AgentChat.
 */

const seconds = (text: string | null) => Number(/(\d+)\s*с/.exec(text ?? "")?.[1] ?? Number.NaN);

for (const skin of ["default", "tandem"] as const) {
  test(`${skin}: после показанных частей молчащий шаг — живая строка, время идёт с начала шага`, async ({ page }) => {
    await signIn(page, "Анна", "/", skin);
    await send(page, "Покажи молчаливый шаг");
    const answer = lastAnswer(page);
    const line = answer.locator("[data-step-waiting]");

    await expect(line).toBeVisible({ timeout: 20_000 });
    // Ответ идёт дольше 4 с (первый шаг не торопился), а строка считает с начала второго шага.
    expect(seconds(await line.textContent())).toBeLessThanOrEqual(2);
    await expect(answer).toHaveAttribute("data-status", "streaming");
    await expect.poll(async () => seconds(await line.textContent()), { timeout: 15_000 }).toBeGreaterThanOrEqual(5);
    await expect(line).toBeVisible();

    await page.getByRole("button", { name: "Остановить" }).click();
    await expect(line).toHaveCount(0);
  });
}
