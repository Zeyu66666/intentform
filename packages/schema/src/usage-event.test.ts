import { describe, expect, it } from "vitest";

import { parseSseEvent, safeParseSseEvent } from "./sse-events.ts";

describe("usage 事件契约（旧回放兼容 + 可选统计字段）", () => {
  it("旧 usage 事件不含 calls/reportedCalls/estimated/明细 仍可原样解析", () => {
    const oldEvent = { type: "usage", seq: 3, promptTokens: 10, completionTokens: 20, ms: 900 };
    const parsed = parseSseEvent(oldEvent);
    expect(parsed).toEqual(oldEvent);
    if (parsed.type === "usage") {
      expect(parsed.calls).toBeUndefined();
      expect(parsed.reportedCalls).toBeUndefined();
      expect(parsed.estimated).toBeUndefined();
      expect(parsed.reasoningTokens).toBeUndefined();
      expect(parsed.cachedTokens).toBeUndefined();
    }
  });

  it("新 usage 事件可携带可选明细、calls、reportedCalls、estimated 并往返一致", () => {
    const event = {
      type: "usage",
      seq: 4,
      promptTokens: 120,
      completionTokens: 50,
      reasoningTokens: 15,
      cachedTokens: 6,
      calls: 3,
      reportedCalls: 2,
      estimated: false,
      ms: 100,
    } as const;
    expect(parseSseEvent(event)).toEqual(event);
  });

  it("负数明细、负数 calls、非整数 reportedCalls 被拒绝", () => {
    expect(
      safeParseSseEvent({
        type: "usage",
        seq: 1,
        promptTokens: 10,
        completionTokens: 5,
        reasoningTokens: -1,
        ms: 0,
      }).success,
    ).toBe(false);
    expect(
      safeParseSseEvent({
        type: "usage",
        seq: 1,
        promptTokens: 10,
        completionTokens: 5,
        cachedTokens: 1.5,
        ms: 0,
      }).success,
    ).toBe(false);
    expect(
      safeParseSseEvent({
        type: "usage",
        seq: 1,
        promptTokens: 10,
        completionTokens: 5,
        calls: -1,
        ms: 0,
      }).success,
    ).toBe(false);
    expect(
      safeParseSseEvent({
        type: "usage",
        seq: 1,
        promptTokens: 10,
        completionTokens: 5,
        reportedCalls: 1.5,
        ms: 0,
      }).success,
    ).toBe(false);
  });
});
