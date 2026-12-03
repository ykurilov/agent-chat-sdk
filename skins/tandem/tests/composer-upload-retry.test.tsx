// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { TooltipProvider } from "@tandem/ui";
import { russianLabels, type ComposerAttachmentItem } from "@ykurilov/agent-chat-react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TandemComposer } from "../src/composer";

/*
 * Договор скина 39: «Повторить» у сорвавшейся загрузки. Плашки рисует `Composer` из `@tandem/ui`, кнопки повтора у него
 * нет — скин ставит её в плашку сам. Тест и страж вёрстки: изменится плашка `@tandem/ui` — он упадёт.
 */

afterEach(cleanup);
const retry = russianLabels.uploadRetry!;

function renderComposer(items: ComposerAttachmentItem[], { busy = false } = {}) {
  const props = { value: "", onValueChange: vi.fn(), onSubmit: vi.fn(), canSubmit: true, busy, onStop: vi.fn() };
  const attachments = (list: ComposerAttachmentItem[]) => ({ items: list, onAddFiles: vi.fn(), onRemove: vi.fn(), accept: "image/*" });
  const view = render(<TooltipProvider><TandemComposer {...props} attachments={attachments(items)} /></TooltipProvider>);
  return (next: ComposerAttachmentItem[]) => view.rerender(<TooltipProvider><TandemComposer {...props} attachments={attachments(next)} /></TooltipProvider>);
}
const chip = (name: string) => screen.getByRole("button", { name: `Убрать ${name}` }).closest("li")!;

describe("Тандем: «Повторить» у сорвавшейся загрузки", () => {
  it("у файла и у картинки — кнопка в плашке; нажатие зовёт свежий onRetry; файл пошёл грузиться — кнопка уходит", () => {
    const first = vi.fn();
    const later = vi.fn();
    const rerender = renderComposer([
      { id: "1", name: "заметки.txt", kind: "file", status: "error", onRetry: first },
      { id: "2", name: "кот.png", kind: "image", previewUrl: "blob:2", status: "error", onRetry: vi.fn() },
    ]);
    const fileButton = screen.getByRole("button", { name: retry.label("заметки.txt") });
    expect(chip("заметки.txt").contains(fileButton)).toBe(true);
    expect(fileButton.textContent).toBe(retry.text);
    expect(chip("кот.png").contains(screen.getByRole("button", { name: retry.label("кот.png") }))).toBe(true);

    rerender([
      { id: "1", name: "заметки.txt", kind: "file", status: "error", onRetry: later },
      { id: "2", name: "кот.png", kind: "image", previewUrl: "blob:2", status: "error", onRetry: vi.fn() },
    ]);
    fireEvent.click(screen.getByRole("button", { name: retry.label("заметки.txt") }));
    expect(later).toHaveBeenCalledTimes(1);
    expect(first).not.toHaveBeenCalled();

    rerender([
      { id: "1", name: "заметки.txt", kind: "file", status: "uploading" },
      { id: "2", name: "кот.png", kind: "image", previewUrl: "blob:2", status: "error" },
    ]);
    expect(screen.queryByRole("button", { name: /Повторить/ })).toBeNull();
  });

  it("поле занято (идёт ответ) — кнопка видна, но недоступна", () => {
    const onRetry = vi.fn();
    renderComposer([{ id: "1", name: "заметки.txt", kind: "file", status: "error", onRetry }], { busy: true });
    const button = screen.getByRole("button", { name: retry.label("заметки.txt") }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    fireEvent.click(button);
    expect(onRetry).not.toHaveBeenCalled();
  });
});
