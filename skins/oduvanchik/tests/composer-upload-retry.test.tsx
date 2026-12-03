import { TooltipProvider } from "@tandem/ui";
import type { ReactNode } from "react";
// @vitest-environment jsdom
import { cleanup, fireEvent, render as renderBase, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ChatLabelsProvider, englishLabels, russianLabels, type ComposerAttachmentItem, type ComposerAttachments } from "@ykurilov/agent-chat-react";
import { OduvanchikComposer } from "../src/composer";

/* Договор скина 39: у файла, загрузку которого может исправить повтор, — кнопка «Повторить». */

afterEach(cleanup);
const render = (node: ReactNode) => renderBase(node, { wrapper: ({ children }) => <TooltipProvider>{children}</TooltipProvider> });
const files = (...items: ComposerAttachmentItem[]): ComposerAttachments => ({ items, onAddFiles: vi.fn(), onRemove: vi.fn(), accept: "image/*" });
const base = (attachments: ComposerAttachments) => ({ value: "", onValueChange: vi.fn(), onSubmit: vi.fn(), canSubmit: true, busy: false, onStop: vi.fn(), attachments });
const retry = russianLabels.uploadRetry!;

describe("Одуванчик: «Повторить» у сорвавшейся загрузки", () => {
  it("кнопка с видимой подписью и именем файла для диктора; нажатие повторяет загрузку", () => {
    const onRetry = vi.fn();
    render(<OduvanchikComposer {...base(files({ id: "1", name: "кот.png", kind: "image", previewUrl: "blob:1", status: "error", onRetry }))} />);
    const button = screen.getByRole("button", { name: retry.label("кот.png") });
    expect(button.textContent).toBe(retry.text);
    fireEvent.click(button);
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("повтор не поможет (нет onRetry) или файл не с ошибкой — кнопки нет", () => {
    render(<OduvanchikComposer {...base(files(
      { id: "1", name: "a.exe", kind: "file", status: "error" },
      { id: "2", name: "b.png", kind: "image", status: "uploading" },
    ))} />);
    expect(screen.queryByRole("button", { name: /Повторить/ })).toBeNull();
  });

  it("английский словарь — английская кнопка", () => {
    render(
      <ChatLabelsProvider labels={englishLabels}>
        <OduvanchikComposer {...base(files({ id: "1", name: "cat.png", kind: "file", status: "error", onRetry: vi.fn() }))} />
      </ChatLabelsProvider>,
    );
    expect(screen.getByRole("button", { name: "Retry uploading cat.png" }).textContent).toBe("Retry");
  });
});
