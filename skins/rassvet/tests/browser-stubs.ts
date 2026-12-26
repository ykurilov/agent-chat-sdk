import { afterEach, beforeEach, vi } from "vitest";

/** Чего нет в jsdom, а деталям «Рассвета» нужно: наблюдатель размеров, ширина экрана, окно `<dialog>`. */
export function setupBrowserStubs() {
  beforeEach(() => {
    // Насовсем, а не `stubGlobal`: кадр анимации точек агента приходит и после уборки теста.
    globalThis.matchMedia = ((query: string) => ({ matches: query.includes("min-width"), media: query, addEventListener: () => undefined, removeEventListener: () => undefined })) as unknown as typeof matchMedia;
    globalThis.ResizeObserver ??= class {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
    HTMLDialogElement.prototype.showModal = function () {
      this.open = true;
    };
    HTMLDialogElement.prototype.close = function () {
      this.open = false;
    };
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  });
  afterEach(() => vi.restoreAllMocks());
}
