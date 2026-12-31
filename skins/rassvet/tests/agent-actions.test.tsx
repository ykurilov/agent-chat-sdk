// @vitest-environment jsdom
import { noticeTimeText } from "@ykurilov/agent-chat-react";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { ToolApprovalView } from "@ykurilov/agent-chat-react";
import { Words } from "@ykurilov/rassvet";
import type { ComponentProps, ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RassvetGeneratedImages } from "../src/media";
import { RassvetAgentNotice, RassvetSpendingNotice } from "../src/notices";
import { useRassvetWords } from "../src/words";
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

  it("время события стоит у задачи, и у ждущей тоже; без `at` и у агента первым его нет", () => {
    const at = "2025-10-05T12:00:00.000Z";
    const time = noticeTimeText(at);
    const { container, rerender } = render(<RassvetAgentNotice kind="task_done" title="Отчёт" at={at} />);
    expect(screen.getByRole("note").textContent).toContain(time);
    rerender(<RassvetAgentNotice kind="task_awaiting_approval" title="Отчёт" approval={asked()} at={at} />);
    expect(container.textContent).toContain(time);
    rerender(<RassvetAgentNotice kind="task_done" title="Отчёт" />);
    expect(container.textContent).not.toMatch(/\d\d:\d\d/);
    rerender(<RassvetAgentNotice kind="conversation_started" title="" at={at} />);
    expect(container.textContent).not.toContain(time);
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
      <RassvetAgentNotice kind="task_awaiting_approval" title="Рассылка" approval={approval} approvalAction={approvalAction} />
    );
    const { container, rerender } = render(notice(asked()));
    for (const text of ["Рассылка", "Отправить письмо", "Кому", "a@example.com"]) expect(container.textContent).toContain(text);
    rerender(notice({ state: "allowed" }));
    expect(names(container)).toContain("Кому");
    rerender(notice(asked(), { toolName: "send_email" }));
    expect(container.textContent).toContain("Агент хочет: send_email");
  });
});

const WithWords = ({ children }: { children: ReactNode }) => <Words words={useRassvetWords()}>{children}</Words>;
const skinned = (part: ReactNode) => render(<WithWords>{part}</WithWords>);

describe("картинки агента", () => {
  const ready = { state: "ready" as const, key: "1", src: "/cat.png", alt: "Кот", onOpen: vi.fn() };

  it("несозданная картинка остаётся на своём месте с причиной, готовая рядом видна", () => {
    const { container } = skinned(<RassvetGeneratedImages ordered={2} aspectRatio="1:1" stopped={false} items={[{ state: "failed", key: "0", reason: "Отказ модели." }, ready]} />);
    const places = screen.getAllByRole("figure");
    expect(places[0]!.textContent).toContain("Картинка не создалась. Отказ модели.");
    expect(container.querySelector("img")?.getAttribute("src")).toBe("/cat.png");
    expect(screen.queryByRole("button", { name: "Повторить" })).toBeNull();
  });

  it("единственная несозданная: строка сбоя вместо места", () => {
    const { container } = skinned(<RassvetGeneratedImages ordered={1} aspectRatio="1:1" stopped={false} items={[{ state: "failed", key: "0", reason: "Отказ модели." }]} />);
    const fault = container.textContent;
    for (const text of ["Картинка не создалась", "Отказ модели."]) expect(fault).toContain(text);
    expect(screen.queryByRole("figure")).toBeNull();
  });

  it("остановка: недорисованные и не присланные не рисуются, готовая видна", () => {
    const { container, rerender } = skinned(<RassvetGeneratedImages ordered={3} aspectRatio="1:1" stopped items={[ready, { state: "loading", key: "2" }]} />);
    const places = screen.getAllByRole("figure");
    expect(places).toHaveLength(2);
    for (const place of places) expect(place.textContent).toContain("Создание остановлено");
    expect(screen.queryByRole("img", { name: /создаётся/ })).toBeNull();
    expect(container.querySelector("img")?.getAttribute("src")).toBe("/cat.png");
    rerender(<WithWords><RassvetGeneratedImages ordered={2} aspectRatio="1:1" stopped items={[]} /></WithWords>);
    expect(screen.getAllByRole("figure")).toHaveLength(2);
    rerender(<WithWords><RassvetGeneratedImages ordered={1} aspectRatio="1:1" stopped items={[]} /></WithWords>);
    expect(container.textContent).toContain("Создание остановлено");
    expect(screen.queryByRole("figure")).toBeNull();
  });

  it("повтор одной картинки: кнопка на её месте, идущий рисуется там же, остановленная повторяется так же", () => {
    const onRetry = vi.fn();
    const failed = { state: "failed" as const, key: "0", reason: "Отказ модели.", onRetry };
    const { rerender } = skinned(<RassvetGeneratedImages ordered={2} aspectRatio="1:1" stopped={false} items={[failed, ready]} places={[failed, ready]} />);
    fireEvent.click(within(screen.getAllByRole("figure")[0]!).getByRole("button"));
    expect(onRetry).toHaveBeenCalledTimes(1);

    const loading = { state: "loading" as const, key: "0" };
    rerender(<WithWords><RassvetGeneratedImages ordered={2} aspectRatio="1:1" stopped items={[loading]} places={[loading, { state: "stopped", key: "1", onRetry }]} /></WithWords>);
    expect(screen.getAllByRole("img", { name: /создаётся/ })).toHaveLength(1);
    const stopped = screen.getAllByRole("figure");
    expect(stopped).toHaveLength(1);
    expect(stopped[0]!.textContent).toContain("Создание остановлено");
    fireEvent.click(within(stopped[0]!).getByRole("button"));
    expect(onRetry).toHaveBeenCalledTimes(2);
  });

  it("единственная картинка: строка сбоя с «Повторить»", () => {
    const onRetry = vi.fn();
    const failed = { state: "failed" as const, key: "0", reason: "Отказ модели.", onRetry };
    skinned(<RassvetGeneratedImages ordered={1} aspectRatio="1:1" stopped={false} items={[failed]} places={[failed]} />);
    fireEvent.click(screen.getByRole("button", { name: /Повторить/ }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("подпись стоит у своей картинки, широкие идут одна под другой", () => {
    const { container } = skinned(<RassvetGeneratedImages ordered={2} aspectRatio="1:1" stopped={false} wide items={[{ ...ready, caption: "Наш кот" }, { ...ready, key: "2" }]} />);
    expect(screen.getAllByText("Наш кот")).toHaveLength(1);
    expect(screen.getByRole("figure", { name: "Наш кот" }).querySelector("img")?.getAttribute("src")).toBe("/cat.png");
    expect(container.querySelector("[data-wide]")).toBeTruthy();
  });

  it("сбой и остановка видны словами", () => {
    skinned(<RassvetGeneratedImages ordered={2} aspectRatio="1:1" stopped items={[{ state: "failed", key: "1", reason: "Нет денег" }, { state: "loading", key: "2" }]} />);
    expect(screen.getByText(/Нет денег/)).toBeTruthy();
    expect(screen.queryByRole("img")).toBeNull();
  });
});
