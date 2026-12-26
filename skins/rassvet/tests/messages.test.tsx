// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ComponentProps } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RassvetAgentMessage } from "../src/agent-message";
import { RassvetConnectionNotice, RassvetErrorNotice } from "../src/notices";
import { RassvetMessageEditor, RassvetUserMessage } from "../src/user-message";
import { RassvetWorkSteps } from "../src/work";
import { setupBrowserStubs } from "./browser-stubs";

setupBrowserStubs();
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

type AgentMessageProps = ComponentProps<typeof RassvetAgentMessage>;
const answer = (props: Partial<AgentMessageProps> = {}) => (
  <RassvetAgentMessage {...({ status: "done", onCopy: vi.fn(), empty: false, notice: null, children: <p>Ответ</p>, ...props } as AgentMessageProps)} />
);

describe("сообщения в скине «Рассвет»", () => {
  it("сбой: слова SDK без чужих пояснений и одна кнопка «Повторить»", () => {
    const onRetry = vi.fn();
    render(answer({ status: "error", children: null, onRetry, notice: <RassvetErrorNotice kind="rate_limited" text="Подождите минуту" onRetry={onRetry} /> } as Partial<AgentMessageProps>));
    expect(screen.getByText("Подождите минуту")).toBeTruthy();
    expect(screen.queryByText(/Завтра/)).toBeNull();
    const retries = screen.getAllByRole("button", { name: /Повторить/ });
    expect(retries).toHaveLength(1);
    fireEvent.click(retries[0]!);
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("остановленный ответ говорит, чем кончился, и повторяется одной кнопкой", () => {
    const onRetry = vi.fn();
    render(answer({ status: "stopped", onRetry }));
    fireEvent.click(screen.getByRole("button", { name: /Повторить/ }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["остановлен", "stopped"],
    ["оборвался", "interrupted"],
    ["упал", "error"],
  ] as const)("ответ %s, его можно и повторить, и переделать: по одной кнопке на каждое", (_, status) => {
    const onRetry = vi.fn();
    const onRegenerate = vi.fn();
    // При сбое слой поведения отдаёт повтор только в `ErrorNotice`.
    const retry = status === "error" ? { notice: <RassvetErrorNotice kind="overloaded" onRetry={onRetry} /> } : { onRetry };
    const { rerender } = render(answer({ status, onRegenerate, ...retry } as Partial<AgentMessageProps>));
    fireEvent.click(screen.getByRole("button", { name: "Повторить" }));
    expect(onRetry).toHaveBeenCalledTimes(1);
    expect(onRegenerate).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Ответить заново" }));
    expect(onRegenerate).toHaveBeenCalledTimes(1);

    rerender(answer({ status: "done", onRegenerate } as unknown as Partial<AgentMessageProps>));
    expect(screen.queryByRole("button", { name: "Повторить" })).toBeNull();
    expect(screen.getByRole("button", { name: "Ответить заново" })).toBeTruthy();
  });

  it("ответа нет: виден текст слоя поведения, копировать нечего; пустая строка молчит", () => {
    const { rerender } = render(answer({ status: "stopped", empty: true, emptyText: "Остановлено до ответа", children: null }));
    expect(screen.getByText("Остановлено до ответа")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Скопировать/ })).toBeNull();
    rerender(answer({ empty: true, emptyText: "", children: null }));
    expect(screen.queryByText("Остановлено до ответа")).toBeNull();
  });

  it("пока ответ идёт, действий нет; у ответа с продолжением нет копирования", () => {
    const { rerender } = render(answer({ status: "streaming" }));
    expect(screen.queryByRole("button")).toBeNull();
    rerender(answer({ continued: true }));
    expect(screen.queryByRole("button", { name: /Скопировать/ })).toBeNull();
    rerender(answer());
    expect(screen.getByRole("button", { name: /Скопировать/ })).toBeTruthy();
  });

  it("варианты листаются у ответа и у сообщения человека", () => {
    const onPrevious = vi.fn();
    const { unmount } = render(answer({ branches: { position: 2, count: 2, onPrevious } }));
    fireEvent.click(screen.getByRole("button", { name: "Предыдущий вариант" }));
    unmount();
    render(<RassvetUserMessage text="Вопрос" branches={{ position: 2, count: 2, onPrevious }} />);
    fireEvent.click(screen.getByRole("button", { name: "Предыдущий вариант" }));
    expect(onPrevious).toHaveBeenCalledTimes(2);
  });

  it("картинка сообщения без просмотра открывается ссылкой", () => {
    render(<RassvetUserMessage text="" attachments={{ items: [{ id: "1", name: "кот.png", url: "/cat.png", kind: "image" }] } as never} />);
    expect(screen.getByRole("link", { name: /кот\.png/ }).getAttribute("href")).toBe("/cat.png");
  });

  it("правка сообщения: Enter сохраняет, Escape отменяет, пустую не сохранить, причина отказа видна", () => {
    const onSave = vi.fn();
    const onCancel = vi.fn();
    const editor = (props: Partial<ComponentProps<typeof RassvetMessageEditor>> = {}) => (
      <RassvetMessageEditor value="Вопрос" onValueChange={vi.fn()} onSave={onSave} onCancel={onCancel} canSave {...props} />
    );
    const { rerender } = render(editor());
    const field = screen.getByRole("textbox");
    fireEvent.keyDown(field, { key: "Enter" });
    expect(onSave).toHaveBeenCalledTimes(1);
    rerender(editor({ canSave: false, error: "Нет связи" }));
    fireEvent.keyDown(field, { key: "Enter" });
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(screen.getByText("Нет связи")).toBeTruthy();
    fireEvent.keyDown(field, { key: "Escape" });
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it("правка целиком показывается на экране: деталь ставит фокус без прокрутки", () => {
    const shown: Element[] = [];
    const before = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = function () {
      shown.push(this);
    };
    try {
      render(<RassvetMessageEditor value="Вопрос" onValueChange={vi.fn()} onSave={vi.fn()} onCancel={vi.fn()} canSave />);
      expect(shown.some((element) => element.contains(screen.getByRole("textbox")))).toBe(true);
    } finally {
      Element.prototype.scrollIntoView = before;
    }
  });

  it("связь потеряна: можно подключиться снова", () => {
    const onRetry = vi.fn();
    render(<RassvetConnectionNotice state="offline" onRetry={onRetry} />);
    fireEvent.click(screen.getByRole("button"));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("сорвавшийся шаг не выглядит сделанным", () => {
    const steps = (failed: boolean) => {
      const { container, unmount } = render(<RassvetWorkSteps {...({ state: "done", count: 1, steps: [{ key: "1", phrase: "Ищу билеты", failed }], open: true, onOpenChange: vi.fn() } as ComponentProps<typeof RassvetWorkSteps>)} />);
      const html = container.innerHTML.replace(/_r_\w+_/g, "");
      unmount();
      return html;
    };
    expect(steps(true)).not.toBe(steps(false));
  });
});
