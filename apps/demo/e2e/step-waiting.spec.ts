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

/*
 * Ответ затих после текста: заглушка пишет «Сейчас узнаю время.», молчит 20 с и зовёт `current_time`. Через 5 с тишины
 * под текстом — та же живая строка, время от последнего изменения ответа (сразу около 5 с) и идёт дальше; пришёл вызов —
 * строки нет.
 */
for (const skin of ["default", "tandem"] as const) {
  test(`${skin}: текст и тишина перед вызовом — живая строка по тишине, вызов её убирает`, async ({ page }) => {
    await signIn(page, "Анна", "/", skin);
    await send(page, "Покажи паузу перед вызовом");
    const answer = lastAnswer(page);
    const line = answer.locator("[data-step-waiting]");

    await expect(answer.getByText("Сейчас узнаю время.")).toBeVisible({ timeout: 15_000 });
    await expect(line).toBeVisible({ timeout: 10_000 });
    expect(seconds(await line.textContent())).toBeGreaterThanOrEqual(5);
    await expect.poll(async () => seconds(await line.textContent()), { timeout: 10_000 }).toBeGreaterThanOrEqual(8);

    await expect(answer.getByText("Время узнал, готово.")).toBeVisible({ timeout: 30_000 });
    await expect(line).toHaveCount(0);
  });
}

/*
 * Пауза после ответа на виджет: заглушка спрашивает виджетом, после ответа молчит 20 с и отвечает. Пока виджет ждёт
 * человека — строки нет; ответ дан — под виджетом живая строка, время идёт; пришёл ответ — строки нет.
 */
for (const skin of ["default", "tandem"] as const) {
  test(`${skin}: ответ на виджет и молчащий шаг — живая строка под виджетом`, async ({ page }) => {
    await signIn(page, "Анна", "/", skin);
    await send(page, "Спроси и помолчи");
    const answer = lastAnswer(page);
    const line = answer.locator("[data-step-waiting]");
    const build = answer.getByRole("radio", { name: "Строим!", exact: true });

    await expect(build).toBeVisible({ timeout: 15_000 });
    await expect(answer).toHaveAttribute("data-status", "awaiting_approval");
    await expect(line).toHaveCount(0);

    await build.click();
    await expect(line).toBeVisible({ timeout: 5_000 });
    await expect(answer).toHaveAttribute("data-status", "streaming");
    await expect.poll(async () => seconds(await line.textContent()), { timeout: 10_000 }).toBeGreaterThanOrEqual(3);

    await expect(answer.getByText("Ответ получен, готово.")).toBeVisible({ timeout: 30_000 });
    await expect(line).toHaveCount(0);
  });
}
