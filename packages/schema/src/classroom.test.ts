import { describe, expect, it } from "vitest";
import {
  COLLECTION_CLOSED_MESSAGE,
  DUPLICATE_SUBMISSION_MESSAGE,
  ROSTER_LABEL_MAX_CHARS,
  ROSTER_MAX_ENTRIES,
  ROSTER_TEXT_MAX_CHARS,
  SUBMIT_TOKEN_MAX_CHARS,
  evaluateCollectionStatus,
  extractRosterLabels,
  isoDateTimeNullableSchema,
  normalizeRosterLabel,
  parseRosterText,
  redactRosterLabel,
  updateRosterRequestSchema,
  type CollectionStatus,
  type PublicRosterView,
} from "./classroom.ts";
import type { FillViewResponse, SubmitResponse } from "./api.ts";

const VC3_FORBIDDEN_SUBSTRINGS = [
  "answer",
  "explanation",
  "bloom",
  "knowledgePoint",
  "objectives",
] as const;

describe("课堂交付常量与文案（P47）", () => {
  it("硬上限与提示文案符合契约", () => {
    expect(ROSTER_MAX_ENTRIES).toBe(500);
    expect(ROSTER_LABEL_MAX_CHARS).toBe(64);
    expect(ROSTER_TEXT_MAX_CHARS).toBe(32_000);
    expect(SUBMIT_TOKEN_MAX_CHARS).toBe(256);
    expect(DUPLICATE_SUBMISSION_MESSAGE).toBe("请勿重复提交，如需重新作答请刷新页面");
    expect(COLLECTION_CLOSED_MESSAGE).toBe("本表单已停止收集，无法提交");
  });
});

describe("N-10 轻量名单纯函数", () => {
  it("normalizeRosterLabel 去首尾空白、折叠连续空白并转小写", () => {
    expect(normalizeRosterLabel("  Alice   Smith \t ")).toBe("alice smith");
    expect(normalizeRosterLabel(" 张  三 ")).toBe("张 三");
    expect(normalizeRosterLabel("")).toBe("");
  });

  it("parseRosterText 支持换行/中英文逗号/分号/制表符切分，过滤空串并保序去重", () => {
    const raw = "  Alice Smith \r\n Bob,张三，李四;王五；Alice   smith\t  \n  , bob ";
    expect(parseRosterText(raw)).toEqual(["Alice Smith", "Bob", "张三", "李四", "王五"]);
  });

  it("parseRosterText 全空白或纯分隔符返回空数组", () => {
    expect(parseRosterText("  \r\n,，;；\t  ")).toEqual([]);
  });

  it("redactRosterLabel 按两位零填充生成脱敏别名，不泄露原名任何字符", () => {
    expect(redactRosterLabel(0)).toBe("学生#01");
    expect(redactRosterLabel(8)).toBe("学生#09");
    expect(redactRosterLabel(9)).toBe("学生#10");
    expect(redactRosterLabel(99)).toBe("学生#100");
  });
});

describe("N-10 updateRosterRequestSchema 与 extractRosterLabels", () => {
  it("text 与 entries 二选一，均按严格对象校验", () => {
    const byText = updateRosterRequestSchema.parse({ text: "张三，李四\n张三" });
    expect(extractRosterLabels(byText)).toEqual(["张三", "李四"]);

    const byEntries = updateRosterRequestSchema.parse({
      entries: ["  Alice  Smith ", "Bob", "alice smith"],
    });
    expect(extractRosterLabels(byEntries)).toEqual(["Alice Smith", "Bob"]);

    // 两个都带、都不带、带额外键都拒
    expect(updateRosterRequestSchema.safeParse({}).success).toBe(false);
    expect(
      updateRosterRequestSchema.safeParse({ text: "张三", entries: ["张三"] }).success,
    ).toBe(false);
    expect(updateRosterRequestSchema.safeParse({ text: "张三", extra: true }).success).toBe(false);
    expect(
      updateRosterRequestSchema.safeParse({ entries: ["张三"], extra: true }).success,
    ).toBe(false);
  });

  it("允许空名单清空（空文本或空数组）", () => {
    expect(updateRosterRequestSchema.safeParse({ text: "" }).success).toBe(true);
    expect(updateRosterRequestSchema.safeParse({ entries: [] }).success).toBe(true);
  });

  it("text 去重后超过 500 人被拒，去重后正好 500 人通过", () => {
    const overLimit = Array.from({ length: ROSTER_MAX_ENTRIES + 1 }, (_, i) => `学生${String(i)}`).join("\n");
    expect(updateRosterRequestSchema.safeParse({ text: overLimit }).success).toBe(false);

    const exactWithDupes = Array.from(
      { length: ROSTER_MAX_ENTRIES + 50 },
      (_, i) => `学生${String(i % ROSTER_MAX_ENTRIES)}`,
    ).join("\n");
    const parsed = updateRosterRequestSchema.safeParse({ text: exactWithDupes });
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(extractRosterLabels(parsed.data)).toHaveLength(ROSTER_MAX_ENTRIES);
    }
  });

  it("text 或 entries 单条超长或总文本超长被拒", () => {
    const tooLongLabel = "甲".repeat(ROSTER_LABEL_MAX_CHARS + 1);
    expect(updateRosterRequestSchema.safeParse({ text: `张三\n${tooLongLabel}` }).success).toBe(
      false,
    );
    expect(updateRosterRequestSchema.safeParse({ entries: [tooLongLabel] }).success).toBe(false);
    expect(updateRosterRequestSchema.safeParse({ entries: ["   "] }).success).toBe(false);
    expect(
      updateRosterRequestSchema.safeParse({ text: "a".repeat(ROSTER_TEXT_MAX_CHARS + 1) }).success,
    ).toBe(false);
  });
});

describe("N-12 收卷控制", () => {
  it("isoDateTimeNullableSchema 接受 null 与合法 ISO-8601 时间，拒绝非法时间", () => {
    expect(isoDateTimeNullableSchema.parse(null)).toBeNull();
    expect(isoDateTimeNullableSchema.parse("  2026-12-01T10:30:00Z  ")).toBe(
      "2026-12-01T10:30:00Z",
    );
    expect(isoDateTimeNullableSchema.parse("2026-12-01T10:30:00+08:00")).toBe(
      "2026-12-01T10:30:00+08:00",
    );
    expect(isoDateTimeNullableSchema.safeParse("2026-12-01").success).toBe(false);
    expect(isoDateTimeNullableSchema.safeParse("not-a-date").success).toBe(false);
    expect(isoDateTimeNullableSchema.safeParse("2026-13-45T99:99:00Z").success).toBe(false);
    expect(isoDateTimeNullableSchema.safeParse("").success).toBe(false);
  });

  it("evaluateCollectionStatus：manual 优先于 deadline", () => {
    const closesAt = "2026-12-01T10:00:00.000Z";
    const beforeDeadline = Date.parse("2026-12-01T09:00:00.000Z");
    const afterDeadline = Date.parse("2026-12-01T11:00:00.000Z");

    expect(evaluateCollectionStatus({ isClosed: true, closesAt: null }, beforeDeadline)).toEqual({
      closed: true,
      reason: "manual",
    });
    expect(evaluateCollectionStatus({ isClosed: true, closesAt }, beforeDeadline)).toEqual({
      closed: true,
      reason: "manual",
      closesAt,
    });
    expect(evaluateCollectionStatus({ isClosed: true, closesAt }, afterDeadline)).toEqual({
      closed: true,
      reason: "manual",
      closesAt,
    });
  });

  it("evaluateCollectionStatus：deadline 未到期开启、到期及正好到达关闭", () => {
    const closesAt = "2026-12-01T10:00:00.000Z";
    const deadlineMs = Date.parse(closesAt);

    expect(evaluateCollectionStatus({ isClosed: false, closesAt }, deadlineMs - 1)).toEqual({
      closed: false,
      closesAt,
    });
    expect(evaluateCollectionStatus({ isClosed: false, closesAt }, deadlineMs)).toEqual({
      closed: true,
      reason: "deadline",
      closesAt,
    });
    expect(evaluateCollectionStatus({ isClosed: false, closesAt }, deadlineMs + 60_000)).toEqual({
      closed: true,
      reason: "deadline",
      closesAt,
    });
    expect(evaluateCollectionStatus({ isClosed: false, closesAt: null }, deadlineMs)).toEqual({
      closed: false,
    });
  });
});

describe("VC3 字节级零泄漏红线（学生端公共契约字段名检查）", () => {
  it("CollectionStatus / PublicRosterView / FillViewResponse / SubmitResponse 新增契约键不含禁用词", () => {
    const collectionStatus: CollectionStatus = {
      closed: false,
      reason: "manual",
      closesAt: "2026-12-01T10:00:00.000Z",
    };
    const roster: PublicRosterView = {
      enabled: true,
      allowResubmit: false,
      entries: [{ id: "r_1", label: "张三" }],
    };
    const fillView: FillViewResponse = {
      ok: true,
      formId: "f_1",
      versionId: "v_1",
      versionN: 1,
      slug: "k3x9",
      form: {
        meta: { version: 1, kind: "quiz", title: "小测", totalScore: 5 },
        items: [],
      },
      submitToken: "tok_1",
      collectionStatus,
      roster,
    };
    const submitResponse: SubmitResponse = {
      ok: true,
      submissionId: "s_1",
      score: 5,
      maxScore: 5,
      pendingScore: 0,
    };

    const serialized = JSON.stringify({
      fillView,
      submitResponse,
      messages: [DUPLICATE_SUBMISSION_MESSAGE, COLLECTION_CLOSED_MESSAGE],
    });
    for (const forbidden of VC3_FORBIDDEN_SUBSTRINGS) {
      expect(serialized).not.toContain(forbidden);
      expect(serialized.toLowerCase()).not.toContain(forbidden.toLowerCase());
    }
  });
});
