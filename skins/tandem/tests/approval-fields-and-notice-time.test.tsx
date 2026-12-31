// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TandemAgentNotice } from "../src/agent-notice";
import { TandemHelperCallRow } from "../src/helper-call-row";
import { TandemToolCallRow } from "../src/tool-call-row";

afterEach(cleanup);

const approval = { state: "requested", onDecide: vi.fn(), pending: false, failed: false, canAlways: false } as const;
const input = { folder: "Старое", dry_run: true };
const fieldLabels = { folder: "Папка" };
const names = () => [...document.querySelectorAll("dt")].map((name) => name.textContent);

describe("названия полей в просьбе", () => {
  it("в чате, у помощника и у фоновой задачи: есть название — оно, нет — ключ", () => {
    const action = { toolName: "clean", title: "Очистить папку", input, fieldLabels };
    const views = [
      <TandemToolCallRow {...action} state="running" approval={approval} open={false} onOpenChange={vi.fn()} />,
      <TandemHelperCallRow name="cleaner" task="Убери" steps={[]} text="" status="awaiting_approval" approval={approval} approvalAction={action} open={false} onOpenChange={vi.fn()} />,
      <TandemAgentNotice kind="task_awaiting_approval" title="Уборка" approval={approval} approvalAction={action} />,
    ];
    for (const view of views) {
      const { unmount } = render(view);
      expect(names()).toEqual(["Папка", "dry_run"]);
      expect(screen.getByText("Агент хочет: Очистить папку")).toBeTruthy();
      expect(screen.getByText("Старое")).toBeTruthy();
      unmount();
    }
  });

  it("старая просьба фоновой задачи (без approvalAction) — прежний вид: имя задачи, без данных", () => {
    render(<TandemAgentNotice kind="task_awaiting_approval" title="Уборка" approval={approval} />);
    expect(screen.getByText("Агент хочет: Уборка")).toBeTruthy();
    expect(names()).toEqual([]);
  });
});

describe("время уведомления", () => {
  it("стоит в плашке; у старого уведомления его нет", () => {
    const at = new Date().toISOString();
    const { container, rerender } = render(<TandemAgentNotice kind="task_done" title="Отчёт" at={at} />);
    expect(container.querySelector("time")?.getAttribute("datetime")).toBe(at);
    expect(container.querySelector("time")?.textContent).toMatch(/^\d{2}:\d{2}$/);
    rerender(<TandemAgentNotice kind="task_done" title="Отчёт" />);
    expect(container.querySelector("time")).toBeNull();
  });
});
