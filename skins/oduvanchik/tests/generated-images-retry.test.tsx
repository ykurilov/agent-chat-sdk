// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { GeneratedImagesView } from "@ykurilov/agent-chat-react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { OduvanchikGeneratedImages } from "../src/generated-images";

afterEach(cleanup);

const ready = (n: number, onOpen = vi.fn()) => ({
  state: "ready" as const,
  key: `img-${n}`,
  src: `/api/chat/c1/attachments/img-${n}`,
  alt: "Маяк на рассвете",
  width: 1088,
  height: 608,
  onOpen,
});
const view = (items: GeneratedImagesView["items"], fields: Partial<GeneratedImagesView> = {}): GeneratedImagesView => ({
  ordered: items.length,
  aspectRatio: "16:9",
  items,
  stopped: false,
  ...fields,
});

describe("повтор одной картинки (договор 45)", () => {
  const failed = (onRetry?: () => void) => ({ state: "failed" as const, key: "g1:2", reason: "Провайдер недоступен", ...(onRetry && { onRetry }) });

  it("кнопка «Повторить» — на плитке, где повтор есть; у бесполезного — нет", () => {
    const onRetry = vi.fn();
    const { rerender } = render(<OduvanchikGeneratedImages {...view([ready(1), failed(onRetry)])} />);
    fireEvent.click(screen.getByRole("button", { name: "Повторить" }));
    expect(onRetry).toHaveBeenCalledTimes(1);
    rerender(<OduvanchikGeneratedImages {...view([ready(1), failed()])} />);
    expect(screen.queryByRole("button", { name: "Повторить" })).toBeNull();
  });

  it("остановленные места стоят плитками с повтором; общей надписи под сеткой нет", () => {
    const onRetry = vi.fn();
    const items = [ready(1)];
    const { container } = render(<OduvanchikGeneratedImages {...view(items, { ordered: 2, stopped: true, places: [...items, { state: "stopped", key: "g1:2", onRetry }] })} />);
    expect([...container.querySelectorAll<HTMLElement>("[data-tile]")].map((tile) => tile.dataset.tile)).toEqual(["ready", "stopped"]);
    expect(screen.getAllByText("Создание остановлено")).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Повторить" }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});
