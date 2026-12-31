import type { ToolUIPart } from "ai";
import { describe, expect, it, vi } from "vitest";
import { imagesClient } from "../../src/react/index";

const input = { prompt: "Маяк на рассвете", count: 3, aspectRatio: "16:9" };

function call(fields: Record<string, unknown>) {
  const openImage = vi.fn();
  const part = { type: "tool-generate_images", toolCallId: "g1", ...fields } as unknown as ToolUIPart;
  return { openImage, view: imagesClient.describe({ part, api: "/api/chat", chatId: "c 1", openImage }) };
}

describe("imagesClient (T046)", () => {
  it("имя инструмента — generate_images", () => {
    expect(imagesClient.toolName).toBe("generate_images");
  });

  it("вход ещё идёт или вызов выполняется — заглушки на count нужной пропорции", () => {
    expect(call({ state: "input-available", input }).view).toEqual({
      ordered: 3,
      aspectRatio: "16:9",
      items: [1, 2, 3].map((n) => ({ state: "loading", key: `g1:${n}` })),
      stopped: false,
    });
    // Пока вход недописан: count и пропорция по умолчанию.
    expect(call({ state: "input-streaming", input: { prompt: "Ма" } }).view).toMatchObject({ ordered: 1, aspectRatio: "1:1", items: [{ state: "loading" }] });
    expect(call({ state: "input-streaming", input: undefined }).view).toMatchObject({ ordered: 1, items: [{ state: "loading" }] });
  });

  it("готово: картинки по номеру с адресом вложения, alt — prompt; упавшие с причиной; клик открывает окно по id", () => {
    const output = {
      создано: 2,
      заказано: 3,
      картинки: [
        { номер: 3, id: "img-3", ширина: 1088, высота: 608 },
        { номер: 1, id: "img-1", ширина: 1088, высота: 608 },
      ],
      ошибки: [{ номер: 2, причина: "contentModeration: Blocked" }],
    };
    const { view, openImage } = call({ state: "output-available", input, output });
    expect(view).toEqual({
      ordered: 3,
      aspectRatio: "16:9",
      items: [
        { state: "ready", key: "img-1", src: "/api/chat/c%201/attachments/img-1", alt: "Маяк на рассвете", width: 1088, height: 608, onOpen: expect.any(Function) },
        { state: "failed", key: "g1:2", reason: "contentModeration: Blocked" },
        { state: "ready", key: "img-3", src: "/api/chat/c%201/attachments/img-3", alt: "Маяк на рассвете", width: 1088, height: 608, onOpen: expect.any(Function) },
      ],
      stopped: false,
    });
    const trigger = {} as HTMLElement;
    (view!.items[2] as { onOpen: (trigger: HTMLElement) => void }).onOpen(trigger);
    expect(openImage).toHaveBeenCalledWith("img-3", trigger);
  });

  it("«Стоп» в итоге: готовые остаются, недоделанных нет, пометка «остановлено»", () => {
    const output = { создано: 1, заказано: 3, картинки: [{ номер: 1, id: "img-1", ширина: 1088, высота: 608 }], остановлено: true };
    expect(call({ state: "output-available", input, output }).view).toMatchObject({ ordered: 3, items: [{ state: "ready", key: "img-1" }], stopped: true });
  });

  it("отказ (лимит) — все заказанные помечены упавшими с причиной", () => {
    expect(call({ state: "output-available", input, output: { отказ: "лимит расходов исчерпан" } }).view).toEqual({
      ordered: 3,
      aspectRatio: "16:9",
      items: [1, 2, 3].map((n) => ({ state: "failed", key: `g1:${n}`, reason: "лимит расходов исчерпан" })),
      stopped: false,
    });
  });

  it("вызов закрыт ошибкой («Стоп» во время хода) — «остановлено», без картинок", () => {
    expect(call({ state: "output-error", input, errorText: "Выполнение прервано" }).view).toEqual({ ordered: 3, aspectRatio: "16:9", items: [], stopped: true });
  });

  it("отклонённый вызов и непонятный итог — нет вида: остаётся строка инструмента", () => {
    expect(call({ state: "output-denied", input }).view).toBeUndefined();
    expect(call({ state: "output-available", input, output: "текст" }).view).toBeUndefined();
    expect(call({ state: "output-available", input, output: { картинки: "нет" } }).view).toBeUndefined();
  });

  it("неверный вход приводится к допустимому: count в 1..8, неизвестная пропорция — 1:1", () => {
    expect(call({ state: "input-available", input: { prompt: "x", count: 40, aspectRatio: "4:3" } }).view).toMatchObject({ ordered: 8, aspectRatio: "1:1" });
    expect(call({ state: "input-available", input: { prompt: "x", count: 0 } }).view).toMatchObject({ ordered: 1 });
  });
});

describe("imagesClient: повтор одной картинки (договор 45)", () => {
  const partial = {
    создано: 1,
    заказано: 3,
    картинки: [{ номер: 1, id: "img-1", ширина: 1088, высота: 608 }],
    ошибки: [{ номер: 2, причина: "Провайдер недоступен" }, { номер: 3, причина: "Отказ по содержанию", повтор: false }],
  };
  type Retry = NonNullable<Parameters<typeof imagesClient.describe>[0]["retry"]>;
  const withRetry = (fields: Record<string, unknown>, retry: Retry) =>
    imagesClient.describe({ part: { type: "tool-generate_images", toolCallId: "g1", ...fields } as unknown as ToolUIPart, api: "/api/chat", chatId: "c1", openImage: vi.fn(), retry })!;

  it("повтор есть у несозданной и запускает её номер; у бесполезной и готовой — нет", () => {
    const start = vi.fn();
    const view = withRetry({ state: "output-available", input, output: partial }, { places: [], start });
    expect(view.items.map((item) => [item.state, "onRetry" in item])).toEqual([["ready", false], ["failed", true], ["failed", false]]);
    (view.items[1] as { onRetry: () => void }).onRetry();
    expect(start).toHaveBeenCalledWith(2);
    expect(view.places!.map((place) => place.state)).toEqual(["ready", "failed", "failed"]);
  });

  it("идущий повтор — заглушка на том же месте, снова неудачный — сбой с новой причиной", () => {
    const running = withRetry({ state: "output-available", input, output: partial }, { places: [{ number: 2, state: "running" }], start: vi.fn() });
    expect(running.items[1]).toEqual({ state: "loading", key: "g1:2" });
    const failed = withRetry({ state: "output-available", input, output: partial }, { places: [{ number: 2, state: "failed", reason: "Лимит", retryable: true }], start: vi.fn() });
    expect(failed.items[1]).toEqual({ state: "failed", key: "g1:2", reason: "Лимит", onRetry: expect.any(Function) });
    const useless = withRetry({ state: "output-available", input, output: partial }, { places: [{ number: 2, state: "failed", reason: "Отказ", retryable: false }], start: vi.fn() });
    expect(useless.items[1]).not.toHaveProperty("onRetry");
  });

  it("«Стоп»: в places — остановленные места с повтором; items прежний, чтобы старый скин их не увидел", () => {
    const stopped = withRetry({ state: "output-error", input, errorText: "Выполнение прервано" }, { places: [], start: vi.fn() });
    expect(stopped).toMatchObject({ items: [], stopped: true });
    expect(stopped.places).toEqual([1, 2, 3].map((n) => ({ state: "stopped", key: `g1:${n}`, onRetry: expect.any(Function) })));
    const running = withRetry({ state: "output-error", input, errorText: "Выполнение прервано" }, { places: [{ number: 2, state: "running" }], start: vi.fn() });
    expect(running.items).toEqual([{ state: "loading", key: "g1:2" }]);
    expect(running.places!.map((place) => place.state)).toEqual(["stopped", "loading", "stopped"]);
  });

  it("предел ответа: у мест сверх него кнопки нет, и вызовы ответа считаются вместе", () => {
    const part = { type: "tool-generate_images", toolCallId: "g1", state: "output-error", input: { ...input, count: 8 }, errorText: "x" } as unknown as ToolUIPart;
    const other = { type: "tool-generate_images", toolCallId: "g0", state: "output-available", input, output: partial } as unknown as ToolUIPart;
    const withButton = (calls: ToolUIPart[]) =>
      withRetry(part as never, { places: [], start: vi.fn(), limit: { maxImages: 4, calls } }).places!.map((place) => "onRetry" in place);
    expect(withButton([part])).toEqual([true, true, true, true, false, false, false, false]);
    expect(withButton([other, part])).toEqual([true, false, false, false, false, false, false, false]);
  });

  it("единственное остановленное место рисуется — пометки «остановлено» нет", () => {
    const view = withRetry({ state: "output-error", input: { ...input, count: 1 }, errorText: "x" }, { places: [{ number: 1, state: "running" }], start: vi.fn() });
    expect(view).toMatchObject({ items: [{ state: "loading" }], stopped: false });
  });

  it("запустить нельзя (нет права, чат закрыт) — места видны, повтора нет", () => {
    const view = withRetry({ state: "output-available", input, output: partial }, { places: [] });
    expect(view.items.some((item) => "onRetry" in item)).toBe(false);
  });

  it("старая запись с отказом по содержанию и недописанный вход — без повтора", () => {
    const old = { ...partial, ошибки: [{ номер: 2, причина: "rejected by the safety system" }] };
    expect(withRetry({ state: "output-available", input, output: old }, { places: [], start: vi.fn() }).items[1]).not.toHaveProperty("onRetry");
    expect(withRetry({ state: "output-error", input: {}, errorText: "x" }, { places: [], start: vi.fn() }).places![0]).not.toHaveProperty("onRetry");
  });
});
