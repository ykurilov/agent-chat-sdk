import { describe, expect, it } from "vitest";
import { noticeTimeText } from "../src/notices/notice-time";

const local = (day: number, hour: number, minute: number) => new Date(2026, 9, day, hour, minute);
const at = local(5, 14, 32).toISOString();

describe("время уведомления словами", () => {
  it("сегодня — часы и минуты, раньше — ещё и день", () => {
    expect(noticeTimeText(at, { now: local(5, 18, 0) })).toBe("14:32");
    const older = noticeTimeText(at, { now: local(6, 9, 0) });
    expect(older).toMatch(/5 окт/);
    expect(older).toContain("14:32");
  });

  it("год прошёл — с годом; язык — из словаря; незнакомый язык не роняет чат", () => {
    expect(noticeTimeText(at, { now: new Date(2027, 0, 2) })).toContain("2026");
    expect(noticeTimeText(at, { now: local(6, 9, 0), locale: "en" })).toMatch(/Oct/);
    expect(noticeTimeText(at, { now: local(5, 18, 0), locale: "не язык" })).toBe("14:32");
  });

  it("не время — пусто", () => {
    expect(noticeTimeText("вчера")).toBe("");
  });
});
