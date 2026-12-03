import type { ComposerAttachmentItem } from "@ykurilov/agent-chat-react";
import { useChatLabels } from "@ykurilov/agent-chat-react";
import { useLayoutEffect } from "react";
import { findAttachmentChips } from "./upload-progress";

/*
 * «Повторить» у сорвавшейся загрузки (договор скина 39). У плашки `@tandem/ui` такой кнопки нет: её ставит скин. У файла —
 * подпись-кнопка в строке «Не загрузилось», у картинки — круглая кнопка посреди превью. Нажатие зовёт свежий `onRetry`.
 */

const retryMark = "data-agent-chat-upload-retry";
/** Значок «повторить» (стрелка по кругу), как у значков lucide в `@tandem/ui`. */
const ICON = '<svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/></svg>';

/** `disabled` — поле занято (идёт ответ или отправка закрыта): кнопка видна, но недоступна, как «Убрать» и «+». */
export function useUploadRetry(wrapperRef: { current: HTMLElement | null }, items: readonly ComposerAttachmentItem[] | undefined, disabled: boolean) {
  const labels = useChatLabels().uploadRetry;
  useLayoutEffect(() => {
    const chips = wrapperRef.current && items ? findAttachmentChips(wrapperRef.current, items.length) : undefined;
    if (!chips) return;
    chips.forEach((chip, index) => {
      const item = items![index]!;
      showRetry(chip, item.status === "error" ? item.onRetry : undefined, labels.text, labels.label(item.name), disabled);
    });
  });
}

function showRetry(chip: HTMLLIElement, onRetry: (() => void) | undefined, text: string, label: string, disabled: boolean) {
  let button = chip.querySelector<HTMLButtonElement>(`[${retryMark}]`);
  if (!onRetry) {
    button?.remove();
    return;
  }
  const image = chip.querySelector("img");
  // Подпись «Не загрузилось» — вторая строка в блоке «имя, подпись»; React мог заменить её текст и выкинуть кнопку.
  const caption = image ? undefined : chip.querySelector<HTMLElement>(":scope > span > span:nth-child(2)");
  if (!image && !caption) return;
  if (!button) {
    button = document.createElement("button");
    button.type = "button";
    button.setAttribute(retryMark, "");
    button.className = "tandem-focus";
    if (image) {
      button.innerHTML = ICON;
      Object.assign(button.style, {
        position: "absolute", left: "50%", top: "50%", transform: "translate(-50%, -50%)", width: "28px", height: "28px",
        display: "grid", placeItems: "center", borderRadius: "999px", border: "0",
        background: "var(--foreground)", color: "var(--surface)",
      });
    } else {
      Object.assign(button.style, {
        display: "inline-flex", alignItems: "center", gap: "3px", marginLeft: "6px", padding: "0", border: "0", background: "none",
        font: "inherit", fontWeight: "600", color: "var(--action)", textDecoration: "underline", textUnderlineOffset: "2px",
      });
    }
  }
  if (image) {
    if (button.parentElement !== chip) chip.append(button);
  } else {
    button.textContent = text;
    if (button.parentElement !== caption) caption!.append(button);
  }
  button.setAttribute("aria-label", label);
  button.title = label;
  button.disabled = disabled;
  button.style.cursor = disabled ? "default" : "pointer";
  button.style.opacity = disabled ? "0.5" : image ? "0.85" : "1";
  button.onclick = () => {
    if (!button!.disabled) onRetry();
  };
}
