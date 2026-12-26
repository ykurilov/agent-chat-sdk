// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { ComponentProps } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RassvetChatList } from "../src/chat-list";
import { rassvetMemorySkin, rassvetSkin } from "../src/index";
import { RassvetMediaViewer } from "../src/media";
import { RassvetWidget } from "../src/widgets";
import { RassvetWorkSteps } from "../src/work";
import { setupBrowserStubs } from "./browser-stubs";

setupBrowserStubs();
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const list = (props: Partial<ComponentProps<typeof RassvetChatList>> = {}) => (
  <RassvetChatList status="ready" items={[{ id: "c1", title: "Отпуск", active: true }]} onSelect={vi.fn()} onCreate={vi.fn()} creating={false} onRename={vi.fn()} onRequestDelete={vi.fn()} {...props} />
);

describe("части скина «Рассвет»", () => {
  it("список чатов: переименование через меню строки, удаление через подтверждение", () => {
    const onRename = vi.fn();
    const onConfirm = vi.fn();
    const { rerender } = render(list({ onRename }));
    fireEvent.click(screen.getByRole("button", { name: /Отпуск.+|.+Отпуск/ }));
    fireEvent.click(screen.getByText("Переименовать"));
    const name = screen.getByRole("textbox");
    fireEvent.change(name, { target: { value: "Бали" } });
    fireEvent.keyDown(name, { key: "Enter" });
    expect(onRename).toHaveBeenCalledWith("c1", "Бали");

    rerender(list({ deleteRequest: { title: "Отпуск", pending: false, onConfirm, onCancel: vi.fn() } }));
    const dialog = within(screen.getByRole("dialog", { name: /Удалить/ }));
    fireEvent.click(dialog.getByRole("button", { name: "Удалить" }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it("виджет выбора отвечает нажатой строкой, форма — введёнными значениями", () => {
    const onChoose = vi.fn();
    const { unmount } = render(<RassvetWidget kind="choice" active pending={false} question="Куда?" options={["Море", "Горы"]} onChoose={onChoose} />);
    fireEvent.click(screen.getByRole("button", { name: /Горы/ }));
    expect(onChoose).toHaveBeenCalledWith("Горы");
    unmount();

    const onSubmit = vi.fn();
    render(<RassvetWidget kind="form" active pending={false} title="Заявка" fields={[{ name: "city", label: "Город", kind: "text", required: true }]} onSubmit={onSubmit} />);
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "Убуд" } });
    fireEvent.click(screen.getByRole("button", { name: "Отправить" }));
    expect(onSubmit).toHaveBeenCalledWith({ city: "Убуд" });
  });

  it("дата в форме: дни раньше и позже предела закрыты", () => {
    render(<RassvetWidget kind="form" active pending={false} title="Заявка" fields={[{ name: "day", label: "День", kind: "date", required: true, min: "2030-05-10", max: "2030-05-20" }]} onSubmit={vi.fn()} />);
    const closed = (day: string) => document.querySelector<HTMLInputElement>(`input[value="${day}"]`)?.disabled;
    expect(["2030-05-09", "2030-05-10", "2030-05-20", "2030-05-21"].map(closed)).toEqual([true, false, false, true]);
  });

  it("вопрос стоит, пока ответ в пути, а после отказа снова принимает ответ", () => {
    const onChoose = vi.fn();
    const choice = (props: { active?: boolean; pending?: boolean; failure?: string; chosen?: string }) => (
      <RassvetWidget kind="choice" active pending={false} question="Куда?" options={["Море", "Горы"]} onChoose={onChoose} {...props} />
    );
    const { rerender } = render(choice({}));
    const sea = screen.getByRole("button", { name: /Море/ });
    fireEvent.click(sea);
    rerender(choice({ pending: true }));
    rerender(choice({ pending: true, active: false, chosen: "Море" }));
    expect(screen.getByRole("button", { name: /Море/ })).toBe(sea);
    expect(sea.getAttribute("aria-pressed")).toBe("true");

    rerender(choice({ pending: true }));
    rerender(choice({ failure: "Не отправилось" }));
    expect(screen.getByRole("alert").textContent).toBe("Не отправилось");
    fireEvent.click(screen.getByRole("button", { name: /Горы/ }));
    expect(onChoose.mock.calls).toEqual([["Море"], ["Горы"]]);

    rerender(choice({ active: false, chosen: "Горы" }));
    const answered = screen.getByRole("button", { name: /Горы/ });
    expect(answered.getAttribute("aria-pressed")).toBe("true");
    expect(answered.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(answered);
    expect(onChoose).toHaveBeenCalledTimes(2);
  });

  it("раскрытие законченной работы ведёт слой поведения", () => {
    const onOpenChange = vi.fn();
    const { container } = render(<RassvetWorkSteps state="done" count={1} steps={[{ key: "1", phrase: "Нашёл билеты", failed: false }] as never} open={false} onOpenChange={onOpenChange} />);
    fireEvent.click(container.querySelector("summary")!);
    expect(onOpenChange).toHaveBeenCalledWith(true);
    expect(container.querySelector("details")!.open).toBe(false);
  });

  it("просмотр со схемой: стрелка листает, Escape закрывает и не доходит до страницы", () => {
    const onClose = vi.fn();
    const onIndexChange = vi.fn();
    const onPageKey = vi.fn();
    render(
      <div onKeyDown={onPageKey}>
        <RassvetMediaViewer
          items={[
            { key: "d", kind: "diagram", svg: "<svg></svg>", source: "graph TD" },
            { key: "i", kind: "image", src: "/a.png", alt: "Кот" },
          ]}
          index={0}
          onIndexChange={onIndexChange}
          onClose={onClose}
        />
      </div>,
    );
    const dialog = screen.getByRole("dialog");
    fireEvent.keyDown(dialog, { key: "ArrowRight" });
    expect(onIndexChange).toHaveBeenCalledWith(1);
    onPageKey.mockClear();
    fireEvent.keyDown(dialog, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onPageKey).not.toHaveBeenCalled();
  });

  it("запись памяти правится и сохраняется по Ctrl+Enter", () => {
    const onSave = vi.fn();
    render(<rassvetMemorySkin.MemoryNoteEditor mode="edit" path="Дом" content="Кот" onPathChange={vi.fn()} onContentChange={vi.fn()} onSave={onSave} onCancel={vi.fn()} canSave pending={false} errors={{}} />);
    const content = screen.getByDisplayValue("Кот");
    expect(document.activeElement).toBe(content);
    fireEvent.keyDown(content, { key: "Enter", ctrlKey: true });
    expect(onSave).toHaveBeenCalledTimes(1);
  });

  it("закрытая панель агента остаётся в разметке, при открытии фокус встаёт в поле", () => {
    const { AgentPanel } = rassvetSkin;
    const panel = (open: boolean) => (
      <AgentPanel open={open} mode="overlay" width={400} title="Агент" listOpen={false} onListOpenChange={vi.fn()} onClose={vi.fn()} onEscape={vi.fn()} list={null}>
        <textarea aria-label="Поле" />
      </AgentPanel>
    );
    const { rerender, container } = render(panel(false));
    expect(container.querySelector("aside")?.hidden).toBe(true);
    rerender(panel(true));
    expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "Поле" }));
  });
});
