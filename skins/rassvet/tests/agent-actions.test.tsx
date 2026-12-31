// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ToolApprovalView } from "@ykurilov/agent-chat-react";
import type { ComponentProps } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RassvetGeneratedImages } from "../src/media";
import { RassvetAgentNotice, RassvetSpendingNotice } from "../src/notices";
import { RassvetHelperCallRow, RassvetToolCallRow } from "../src/work";
import { setupBrowserStubs } from "./browser-stubs";

setupBrowserStubs();
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

type RowProps = ComponentProps<typeof RassvetToolCallRow>;
const row = (props: Partial<RowProps>) => <RassvetToolCallRow toolName="send_email" title="Отправить письмо" state="running" input={{ to: "a@example.com" }} open={false} onOpenChange={vi.fn()} {...props} />;
const asked = (props: Partial<Extract<ToolApprovalView, { state: "requested" }>> = {}): ToolApprovalView => ({ state: "requested", onDecide: vi.fn(), pending: false, failed: false, canAlways: false, ...props });
const request = () => screen.getByRole("group", { name: "Отправить письмо" });
const button = (name: string) => screen.queryByRole("button", { name });

describe("подтверждение действия", () => {
  it("видно, что агент хочет и с какими данными; каждая кнопка сообщает своё решение", () => {
    for (const [name, decision] of [["Разрешить", "allow"], ["Отклонить", "deny"], ["Всегда в этом чате", "always"]] as const) {
      const onDecide = vi.fn();
      const { unmount } = render(row({ input: { to: "a@example.com", copies: 2 }, approval: asked({ canAlways: true, onDecide }) }));
      for (const text of ["to", "a@example.com", "copies", "2"]) expect(request().textContent).toContain(text);
      fireEvent.click(button(name)!);
      expect(onDecide.mock.calls).toEqual([[decision]]);
      unmount();
    }
  });

  it("«Всегда» есть, только если его разрешает приложение", () => {
    render(row({ approval: asked() }));
    expect(button("Всегда в этом чате")).toBeNull();
  });

  it.each([
    ["агент ещё завершает ответ", { waitingForTurn: true, pending: true }],
    ["решение уходит", { pending: true }],
  ])("%s: нажать нельзя", (_name, state) => {
    const onDecide = vi.fn();
    render(row({ approval: asked({ ...state, onDecide }) }));
    fireEvent.click(button("Разрешить")!);
    expect(onDecide).not.toHaveBeenCalled();
  });

  it("решение не дошло: причина видна, решить можно снова", () => {
    const onDecide = vi.fn();
    const { rerender } = render(row({ approval: asked({ onDecide }) }));
    fireEvent.click(button("Разрешить")!);
    rerender(row({ approval: asked({ onDecide, pending: true }) }));
    rerender(row({ approval: asked({ onDecide, failed: true, failureText: "Чат занят" }) }));
    expect(screen.getByRole("alert").textContent).toBe("Чат занят");
    fireEvent.click(button("Разрешить")!);
    expect(onDecide).toHaveBeenCalledTimes(2);
  });

  it("решено с клавиатуры: фокус остаётся на строке с итогом", () => {
    const { rerender, container } = render(row({ approval: asked() }));
    button("Разрешить")!.focus();
    fireEvent.click(button("Разрешить")!);
    rerender(row({ approval: { state: "allowed" } }));
    expect(document.activeElement).toBe(container.querySelector("summary"));
    expect(document.activeElement?.textContent).toContain("Разрешено");
  });

  it("разрешённое действие: раскрытие ведёт слой поведения, под раскрытой строкой результат", () => {
    const onOpenChange = vi.fn();
    const done = { approval: { state: "allowed" } as const, state: "done" as const, output: "Ушло", onOpenChange };
    const { rerender, container } = render(row(done));
    expect(screen.queryByText("Ушло")).toBeNull();
    fireEvent.click(container.querySelector("summary")!);
    expect(onOpenChange).toHaveBeenCalledWith(true);
    rerender(row({ ...done, open: true }));
    expect(screen.getByText("Ушло")).toBeTruthy();
  });

  it("у действия без данных результат тоже можно открыть", () => {
    const { container } = render(row({ input: undefined, approval: { state: "always" }, state: "done", output: "Ушло", open: true }));
    expect(container.querySelector("summary")?.textContent).toContain("Разрешено в этом чате");
    expect(screen.getByText("Ушло")).toBeTruthy();
  });

  it("разрешённое действие сорвалось: это видно без раскрытия", () => {
    render(row({ approval: { state: "allowed" }, state: "error", errorText: "Нет сети" }));
    expect(screen.getByText(/Отправить письмо/, { selector: ".rassvet-fault" })).toBeTruthy();
  });

  it("отклонённое действие — только строка с итогом, без сбоя", () => {
    const { container } = render(row({ approval: { state: "denied" }, state: "error", open: true }));
    expect(container.textContent).toContain("Отклонено");
    expect(container.querySelector(".rassvet-fault")).toBeNull();
  });

  it("помощник просит о своём действии, после решения итог стоит в его строке", () => {
    const onDecide = vi.fn();
    const helper = (approval: ToolApprovalView) => (
      <RassvetHelperCallRow name="mailer" title="Почтовик" task="Напиши" steps={[]} text="" status="running" approval={approval} {...(approval.state === "requested" && { approvalAction: { toolName: "send_email", title: "Отправить письмо", input: { to: "a@example.com" } } })} open={false} onOpenChange={vi.fn()} />
    );
    const { rerender } = render(helper(asked({ onDecide })));
    expect(request().textContent).toContain("a@example.com");
    fireEvent.click(button("Разрешить")!);
    expect(onDecide).toHaveBeenCalledWith("allow");
    rerender(helper({ state: "allowed" }));
    expect(button("Разрешить")).toBeNull();
    expect(screen.getByRole("button", { name: /Почтовик.*Разрешено/ })).toBeTruthy();
  });
});

describe("служебные сообщения", () => {
  it.each([
    ["task_done", "Фоновая задача готова"],
    ["task_failed", "Фоновая задача не удалась"],
    ["task_canceled", "Фоновая задача отменена"],
    ["task_interrupted", "Фоновая задача прервана"],
    ["task_timed_out", "Фоновая задача не уложилась в срок"],
  ] as const)("%s: имя задачи, что с ней, итог и причина", (kind, says) => {
    render(<RassvetAgentNotice kind={kind} title="Отчёт" result="Готов файл" errorText="Нет сети" />);
    const note = screen.getByRole("note").textContent;
    for (const text of ["Отчёт", says, "Готов файл", "Нет сети"]) expect(note).toContain(text);
  });

  it("задача ждёт разрешения: решают прямо в плашке, решённая остаётся строкой, без кнопок — тоже строка", () => {
    const onDecide = vi.fn();
    const notice = (approval?: ToolApprovalView) => <RassvetAgentNotice kind="task_awaiting_approval" title="Отчёт" {...(approval && { approval })} />;
    const { rerender, container } = render(notice(asked({ onDecide })));
    fireEvent.click(button("Отклонить")!);
    expect(onDecide).toHaveBeenCalledWith("deny");
    rerender(notice({ state: "denied" }));
    expect(container.textContent).toContain("Отклонено");
    rerender(notice());
    expect(screen.getByRole("note").textContent).toContain("Отчёт");
    expect(button("Отклонить")).toBeNull();
  });

  it("агент написал первым: черта с обычными словами", () => {
    render(<RassvetAgentNotice kind="conversation_started" title="" />);
    expect(screen.getByRole("separator", { name: "Агент написал первым" })).toBeTruthy();
  });

  it("лимит: область с тем же id стоит всегда, слова появляются в ней", () => {
    const { rerender, container } = render(<RassvetSpendingNotice id="limit" state="none" text="" />);
    const line = container.querySelector("#limit");
    expect(line?.textContent).toBe("");
    for (const [state, text] of [["warning", "Осталось 2 сообщения"], ["exhausted", "Лимит исчерпан"]] as const) {
      rerender(<RassvetSpendingNotice id="limit" state={state} text={text} />);
      expect(container.querySelector("#limit")).toBe(line);
      expect(line?.textContent).toBe(text);
    }
  });
});

describe("названия полей", () => {
  const action = { toolName: "send_email", title: "Отправить письмо", input: { to: "a@example.com", dry_run: "да" }, fieldLabels: { to: "Кому" } };
  const names = (container: HTMLElement) => [...container.querySelectorAll("dt")].map((name) => name.textContent);

  it("в чате, у помощника: есть название — оно, нет — ключ; решённая просьба их помнит", () => {
    const { container, rerender } = render(row({ ...action, approval: asked() }));
    expect(names(container)).toEqual(["Кому", "dry_run"]);
    rerender(row({ ...action, approval: { state: "allowed" } }));
    expect(names(container)).toEqual(["Кому", "dry_run"]);
    rerender(<RassvetHelperCallRow name="mailer" task="Напиши" steps={[]} text="" status="awaiting_approval" approval={asked()} approvalAction={action} open={false} onOpenChange={vi.fn()} />);
    expect(names(container)).toEqual(["Кому", "dry_run"]);
  });

  it("фоновая задача: видно действие и его данные, и пока ждёт, и после решения", () => {
    const notice = (approval: ToolApprovalView, approvalAction: { toolName: string; title?: string; input?: unknown } = action) => (
      <RassvetAgentNotice kind="task_awaiting_approval" title="Рассылка" approval={approval} approvalAction={approvalAction} at="2026-10-05T12:00:00.000Z" />
    );
    const { container, rerender } = render(notice(asked()));
    for (const text of ["Рассылка", "Отправить письмо", "Кому", "a@example.com"]) expect(container.textContent).toContain(text);
    // Вид времени в «Рассвете» ещё не утверждён: детали его некуда передать, своей строки нет.
    expect(container.querySelector("time")).toBeNull();
    rerender(notice({ state: "allowed" }));
    expect(names(container)).toContain("Кому");
    rerender(notice(asked(), { toolName: "send_email" }));
    expect(container.textContent).toContain("Агент хочет: send_email");
  });
});

describe("картинки агента", () => {
  const ready = { state: "ready" as const, key: "1", src: "/cat.png", alt: "Кот", onOpen: vi.fn() };

  it("подпись стоит у своей картинки, широкие идут одна под другой", () => {
    const { container } = render(<RassvetGeneratedImages ordered={2} aspectRatio="1:1" stopped={false} wide items={[{ ...ready, caption: "Наш кот" }, { ...ready, key: "2" }]} />);
    expect(screen.getAllByText("Наш кот")).toHaveLength(1);
    expect(screen.getByRole("figure", { name: "Наш кот" }).querySelector("img")?.getAttribute("src")).toBe("/cat.png");
    expect(container.querySelector("[data-wide]")).toBeTruthy();
  });

  it("сбой и остановка видны словами", () => {
    render(<RassvetGeneratedImages ordered={2} aspectRatio="1:1" stopped items={[{ state: "failed", key: "1", reason: "Нет денег" }, { state: "loading", key: "2" }]} />);
    expect(screen.getByText(/Нет денег/)).toBeTruthy();
    expect(screen.queryByRole("img")).toBeNull();
  });
});
