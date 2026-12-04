import { useLayoutEffect, useRef, useState } from "react";
import type { RefObject } from "react";

/** Тексту в одной строке с кнопками нужно не меньше этой доли строки… */
const minTextShare = 0.55;
/** …и не меньше этой ширины: в неё помещается обычная подсказка поля. */
const minTextPx = 160;
/** На широкой строке столько тексту хватает всегда, даже если это меньше доли. */
const enoughTextPx = 320;

/** `inner` — ширина строки внутри рамки, `controls` — кнопки с промежутками. */
export interface RowSize {
  inner: number;
  controls: number;
}

/** `inner` — ширина строки внутри рамки, `controls` — кнопки с промежутками. Не измерено (0) — помещается. */
export function textFitsInRow(inner: number, controls: number): boolean {
  if (inner <= 0) return true;
  return inner - controls >= Math.max(Math.min(inner * minTextShare, enoughTextPx), minTextPx);
}

/**
 * Полная ширина элементов, как будто их ничто не сжимает: на время замера им запрещено сжиматься, потом всё как было.
 * Кнопки, сжатые в тесной строке, иначе дали бы замер, который зависит от раскладки и ширины строки.
 */
export function naturalWidth(elements: ReadonlyArray<HTMLElement | null | undefined>): number {
  const present = elements.filter((element): element is HTMLElement => !!element);
  const before = present.map((element) => element.style.flexShrink);
  for (const element of present) element.style.flexShrink = "0";
  const width = present.reduce((sum, element) => sum + element.offsetWidth, 0);
  present.forEach((element, index) => (element.style.flexShrink = before[index]!));
  return width;
}

/**
 * Поле с кнопками в одну строку, пока тексту хватает места; иначе `true` — кнопки уходят в ряд под текстом.
 * `measure` возвращает ширину строки и полную ширину кнопок (`naturalWidth`): кнопки меряются одинаково в любой
 * раскладке, поэтому появление, уход или новая ширина кнопки решают раскладку сразу и окончательно. Решение — только по
 * замеру, без памяти о пути: при той же ширине и тех же кнопках — та же раскладка, сужали окно или расширяли.
 *
 * Сама смена раскладки может сдвинуть ширину строки: у поля в два ряда появилась или ушла полоса прокрутки страницы,
 * контейнер приложения растёт по содержимому. Этот сдвиг запоминается в момент смены (замер до и сразу после) и
 * вычитается, пока поле в два ряда: ширина переводится в мерки одной строки, и смена раскладки не вызывает обратную.
 * Возврат в одну строку обнуляет сдвиг — там замер прямой.
 *
 * Наблюдатель за размерами — один на жизнь поля; кнопки, появившиеся позже, он берёт под наблюдение после отрисовки.
 */
export function useCrowdedRow(root: RefObject<HTMLElement | null>, measure: (root: HTMLElement) => RowSize | null, enabled: boolean): boolean {
  const [crowded, setCrowded] = useState(false);
  const measureNow = useRef(measure);
  measureNow.current = measure;
  /** Раскладка, которая сейчас в DOM; замер, по которому решали в последний раз (в мерках одной строки); сдвиг ширины в два ряда. */
  const row = useRef<{ shown: boolean; decidedOn: RowSize | null; shift: number }>({ shown: false, decidedOn: null, shift: 0 });
  const refresh = useRef<((shown: boolean) => void) | null>(null);
  useLayoutEffect(() => {
    const element = root.current;
    const state = row.current;
    if (!enabled || !element) {
      Object.assign(state, { shown: false, decidedOn: null, shift: 0 });
      setCrowded(false);
      return;
    }
    /** Замер в мерках одной строки. */
    const asOneRow = (): RowSize | null => {
      const size = measureNow.current(element);
      if (!size || !state.shown) return size;
      return { inner: size.inner + state.shift, controls: size.controls };
    };
    const update = () => {
      const size = asOneRow();
      state.decidedOn = size;
      setCrowded(size !== null && !textFitsInRow(size.inner, size.controls));
    };
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(update);
    const watched = new WeakSet<Element>();
    refresh.current = (shown: boolean) => {
      if (shown !== state.shown) {
        // Раскладка только что сменилась в DOM: разница замеров до и после — её собственный сдвиг.
        const before = state.decidedOn;
        state.shown = shown;
        state.shift = 0;
        const after = shown ? measureNow.current(element) : null;
        if (before && after) state.shift = before.inner - after.inner;
      }
      if (observer) for (const target of [element, ...element.querySelectorAll("button, [data-row-controls]")]) {
        if (watched.has(target)) continue;
        watched.add(target);
        observer.observe(target);
      }
      update();
    };
    return () => { observer?.disconnect(); refresh.current = null; };
  }, [enabled, root]);
  // Каждая отрисовка может сменить раскладку, добавить или убрать кнопку: перемерить и взять новые под наблюдение.
  useLayoutEffect(() => refresh.current?.(crowded));
  return crowded;
}
