// @vitest-environment jsdom
import { act, cleanup, render } from "@testing-library/react";
import { useRef } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { naturalWidth, useCrowdedRow } from "../src/composer-row";

/*
 * Раскладка поля — по ширине строки и кнопок, без памяти о пути: при той же ширине — та же раскладка, сужали окно или
 * расширяли. Смена раскладки сама меняет замер (полоса прокрутки, контейнер по содержимому, сжатые кнопки) — от этого
 * раскладка обратно не переключается.
 */

let fire: () => void = () => {};
beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class {
    constructor(callback: () => void) { fire = callback; }
    observe() {}
    unobserve() {}
    disconnect() {}
  });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

/**
 * Строка шириной `width`; в два ряда замер другой на `crowdedShift` — так его меняет сама раскладка. `controls` — кнопки:
 * число или замер по корню поля и ширине строки.
 */
function setup(initial: number, { controls = 142 as number | ((root: HTMLElement, width: number) => number), crowdedShift = 0 } = {}) {
  const view = { width: initial, switches: 0, controls };
  function Row() {
    const root = useRef<HTMLDivElement>(null);
    const crowded = useCrowdedRow(root, (element) => ({
      inner: view.width + (element.dataset.crowded === "true" ? crowdedShift : 0),
      controls: typeof view.controls === "number" ? view.controls : view.controls(element, view.width),
    }), true);
    return <div ref={root} data-crowded={String(crowded)}><textarea readOnly /><button type="button">+</button></div>;
  }
  const { container } = render(<Row />);
  const field = container.firstElementChild as HTMLElement;
  let last = field.dataset.crowded;
  new MutationObserver(() => { if (field.dataset.crowded !== last) { last = field.dataset.crowded; view.switches++; } }).observe(field, { attributes: true });
  const resize = (width: number) => act(() => {
    view.width = width;
    fire();
  });
  const setControls = (controls: number) => act(() => {
    view.controls = controls;
    fire();
  });
  return { view, field, resize, setControls, crowded: () => field.dataset.crowded === "true" };
}

describe("поле в одну строку: раскладка не зависит от пути и не колеблется", () => {
  // Кнопкам 142 px: строка 316 — одна строка; 315 — тексту меньше 55 %.
  it("та же ширина — та же раскладка, сужали окно или расширяли", async () => {
    const { resize, crowded } = setup(400);
    for (const width of [380, 340, 316]) await resize(width);
    expect(crowded()).toBe(false);
    await resize(300);
    expect(crowded()).toBe(true);
    await resize(316);
    expect(crowded()).toBe(false);
  });

  it("в два ряда строка шире (полоса прокрутки ушла, контейнер по содержимому) — обратно не переключается", async () => {
    const { resize, crowded, view } = setup(400, { crowdedShift: 100 });
    await resize(310);
    expect(crowded()).toBe(true);
    for (let tick = 0; tick < 5; tick++) await act(() => fire());
    expect(crowded()).toBe(true);
    expect(view.switches).toBe(1);
    // Окно и правда стало шире порога — одна строка.
    await resize(316);
    expect(crowded()).toBe(false);
  });

  it("в два ряда строка уже — тоже без колебаний, обратно по настоящему расширению", async () => {
    const { resize, crowded, view } = setup(400, { crowdedShift: -30 });
    await resize(310);
    await resize(312);
    expect(crowded()).toBe(true);
    await resize(316);
    expect(crowded()).toBe(false);
    expect(view.switches).toBe(2);
  });

  it("кнопка появилась у порога — два ряда сразу и без колебаний; ушла — снова одна строка", async () => {
    // Строка 330: со 142 px кнопок — одна строка; «Стоп» рядом с «Отправить» (+40) — тексту меньше 55 %.
    const { resize, setControls, crowded, view } = setup(330, { crowdedShift: 100 });
    expect(crowded()).toBe(false);
    await setControls(182);
    expect(crowded()).toBe(true);
    for (let tick = 0; tick < 5; tick++) await act(() => fire());
    await resize(332);
    expect(crowded()).toBe(true);
    expect(view.switches).toBe(1);
    await setControls(142);
    expect(crowded()).toBe(false);
    for (let tick = 0; tick < 5; tick++) await act(() => fire());
    expect(view.switches).toBe(2);
  });

  it("кнопка стала шире в два ряда — решает её новая ширина, сдвиг раскладки к ней не прилипает", async () => {
    const { setControls, crowded } = setup(330, { crowdedShift: 100 });
    await setControls(182);
    expect(crowded()).toBe(true);
    await setControls(145);
    expect(crowded()).toBe(false);
  });

  it("полная ширина кнопок: на время замера сжатие снято, потом стиль прежний", () => {
    const button = document.createElement("div");
    button.style.flexShrink = "3";
    Object.defineProperty(button, "offsetWidth", { get: () => (button.style.flexShrink === "0" ? 120 : 60) });
    expect(naturalWidth([button, null])).toBe(120);
    expect(button.style.flexShrink).toBe("3");
  });

  it("кнопки сжимаются в тесной строке — окно шире шаг за шагом, раскладка меняется один раз, без щелчков 2→1→2", async () => {
    // Кнопкам нужно 200 px; в одной строке они сжимаются, оставляя тексту хотя бы 96 px.
    const bar = document.createElement("div");
    const view = { inner: 0, oneRow: true };
    Object.defineProperty(bar, "offsetWidth", {
      get: () => (bar.style.flexShrink === "0" || !view.oneRow ? 200 : Math.max(0, Math.min(200, view.inner - 96))),
    });
    const { resize, crowded, view: row } = setup(300, {
      controls: (element, width) => {
        view.inner = width;
        view.oneRow = element.dataset.crowded !== "true";
        return naturalWidth([bar]);
      },
    });
    expect(crowded()).toBe(true);
    const before = row.switches;
    for (let width = 300; width <= 700; width += 4) await resize(width);
    expect(crowded()).toBe(false);
    expect(row.switches - before).toBe(1);
  });
});
