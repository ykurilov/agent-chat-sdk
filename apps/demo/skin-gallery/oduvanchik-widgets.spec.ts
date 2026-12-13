import { expect, test } from "@playwright/test";
import { expectNoHorizontalOverflow, saveScreenshot, screenshotFolder } from "../e2e/support/screen";

const folder = screenshotFolder("agent-chat-oduvanchik-widgets");

for (const [name, width] of [["phone", 360], ["desktop", 900]] as const) {
  test(`длинные варианты переносятся внутри виджета и кнопки: ${name}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 1200 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto(`/oduvanchik-widgets.html?theme=dark`);
    const frames = page.locator("[data-widget]");
    await expect(frames).toHaveCount(2);
    await saveScreenshot(page, folder, `choicewrap-${name}-dark`);
    const longOptions = [page.getByRole("radio", { name: /кошачьей вечеринки/ }), page.getByRole("radio", { name: /Невероятно/ })];
    for (const frame of [frames.nth(0), frames.nth(1)]) {
      const frameBox = (await frame.boundingBox())!;
      for (const text of await frame.locator("span.break-words").all()) {
        const box = (await text.boundingBox())!;
        expect(box.x, "текст не левее виджета").toBeGreaterThanOrEqual(frameBox.x - 0.5);
        expect(box.x + box.width, "текст не правее виджета").toBeLessThanOrEqual(frameBox.x + frameBox.width + 0.5);
      }
      const scroll = await frame.evaluate((element) => element.scrollWidth - element.clientWidth);
      expect(scroll).toBeLessThanOrEqual(0);
    }
    for (const option of longOptions) {
      const box = (await option.boundingBox())!;
      const frameBox = (await frames.nth(0).boundingBox())!;
      expect(box.x + box.width).toBeLessThanOrEqual(frameBox.x + frameBox.width + 0.5);
    }
    // Короткий вариант остаётся одной строкой.
    const short = (await page.getByRole("radio", { name: "Свой вариант" }).boundingBox())!;
    expect(short.height).toBeLessThan(60);
    // Подпись модели видна целиком и называет уровень полным словом.
    await expect(page.locator(".oduvanchik-answer-meta")).toContainText("Высокий");
    await expectNoHorizontalOverflow(page);
  });
}
