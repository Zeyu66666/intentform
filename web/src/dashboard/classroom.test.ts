import { describe, expect, it } from "vitest";

import { ROSTER_MAX_ENTRIES } from "@intentform/schema";

import {
  collectionStatusText,
  fromDatetimeLocalValue,
  rosterDraftSummary,
  toDatetimeLocalValue,
} from "./classroom";

describe("datetime-local 转换", () => {
  it("空值与非法值安全返回空串或 null", () => {
    expect(toDatetimeLocalValue(null)).toBe("");
    expect(toDatetimeLocalValue(undefined)).toBe("");
    expect(toDatetimeLocalValue("")).toBe("");
    expect(toDatetimeLocalValue("not-a-date")).toBe("");

    expect(fromDatetimeLocalValue("")).toBeNull();
    expect(fromDatetimeLocalValue("   ")).toBeNull();
    expect(fromDatetimeLocalValue("2026-02-30T10:00")).toBeNull();
    expect(fromDatetimeLocalValue("invalid")).toBeNull();
  });

  it("本地时间字符串与 UTC ISO-8601 可往返转换", () => {
    const local = "2026-11-27T14:30";
    const iso = fromDatetimeLocalValue(local);
    expect(iso).not.toBeNull();
    if (iso === null) return;
    expect(iso.endsWith("Z")).toBe(true);
    expect(toDatetimeLocalValue(iso)).toBe(local);
  });
});

describe("collectionStatusText", () => {
  it("手动关闭优先于截止时间", () => {
    expect(collectionStatusText(true, null)).toBe("已停止收集");
    expect(collectionStatusText(true, "2099-01-01T00:00:00.000Z")).toBe("已停止收集");
  });

  it("未关闭时区分无截止时间、未到期与已过期", () => {
    expect(collectionStatusText(false, null)).toBe("收集中");
    expect(collectionStatusText(false, "2099-01-01T00:00:00.000Z")).toContain("将于");
    expect(collectionStatusText(false, "2020-01-01T00:00:00.000Z")).toContain("已于");
  });
});

describe("rosterDraftSummary", () => {
  it("支持多分隔符并按归一化键去重计数", () => {
    expect(rosterDraftSummary("张三\n李四, 张三; 王五\t赵六")).toEqual({
      count: 4,
      truncated: false,
    });
    expect(rosterDraftSummary("Alice\n alice ")).toEqual({
      count: 1,
      truncated: false,
    });
    expect(rosterDraftSummary("   \n , ")).toEqual({
      count: 0,
      truncated: false,
    });
  });

  it("超过人数上限时标记 truncated 并截断计数", () => {
    const names = Array.from({ length: ROSTER_MAX_ENTRIES + 5 }, (_, i) => `学生${String(i + 1)}`).join("\n");
    expect(rosterDraftSummary(names)).toEqual({
      count: ROSTER_MAX_ENTRIES,
      truncated: true,
    });
  });
});
