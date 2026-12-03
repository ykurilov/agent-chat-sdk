import { expect, test } from "@playwright/test";
import { makeNoisyPng } from "./support/sample-files";
import { signIn } from "./support/chat";

/*
 * Большая картинка ужимается в браузере до отправки: по сети уходит маленький JPEG, а не исходные мегабайты.
 * Плашка — под прежним именем, сервер файл принял.
 */

test("большая картинка уходит маленькой: JPEG, стороны и вес в пределах сервера", async ({ page }) => {
  await signIn(page, "Анна", "/", "default");
  const sent: { bytes: number; type: string; name: string }[] = [];
  await page.route("**/api/chat/*/attachments", (route) => {
    const body = route.request().postDataBuffer();
    if (route.request().method() === "POST" && body) {
      const head = body.subarray(0, 600).toString("utf8");
      sent.push({ bytes: body.length, type: /Content-Type:\s*(\S+)/i.exec(head)?.[1] ?? "", name: /filename="([^"]+)"/.exec(head)?.[1] ?? "" });
    }
    return route.continue();
  });
  const original = Buffer.from(makeNoisyPng(2400));
  await page.locator('input[type="file"]').setInputFiles([{ name: "огромный.png", mimeType: "image/png", buffer: original }]);

  const chip = page.getByRole("list", { name: "Вложения" }).locator("li").filter({ has: page.getByRole("button", { name: "Убрать огромный.png" }) });
  await expect(chip).toBeVisible();
  await expect(page.getByText("Загружается")).toHaveCount(0, { timeout: 30_000 });
  // Готовый файл — одно имя, без «· ошибка».
  await expect(chip).not.toContainText("·");

  expect(sent).toHaveLength(1);
  expect(sent[0]!.type).toBe("image/jpeg");
  // Сервер сверяет расширение с содержимым: JPEG уходит под именем .jpg.
  expect(sent[0]!.name).toBe("огромный.jpg");
  // Шум почти не сжимается: 17 МБ исходника против ~4,5 МБ в base64 у предела сервера.
  expect(sent[0]!.bytes).toBeLessThan(3.5 * 1024 * 1024);
  expect(sent[0]!.bytes).toBeLessThan(original.length / 4);
});
