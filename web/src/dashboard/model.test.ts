import { describe, expect, it } from "vitest";

import type { CollectionStat, FormSummary, ItemStat, SubmissionRow, SubmissionSummary } from "@intentform/schema";

import {
  EMPTY_SUBMISSIONS_TEXT,
  NO_AVERAGE_TEXT,
  NO_RATE_TEXT,
  collectionRateBarWidth,
  collectionRateText,
  correctRateText,
  coverageGapsOf,
  formatRateDelta,
  ratePercentText,
  rateBarWidth,
  rateToBarWidth,
  UNPUBLISHED_TEXT,
  formOptionLabel,
  isPublished,
  kindLabel,
  gradeInputValue,
  needsGrading,
  parseGradeDrafts,
  parseGradeInput,
  pendingText,
  pickInitialForm,
  rowScoreText,
  ungradedCount,
  sharePath,
  sortRowsNewestFirst,
  statsOf,
  statusLabel,
} from "./model";

function form(partial: Partial<FormSummary> & Pick<FormSummary, "id">): FormSummary {
  return {
    title: "第一单元小测",
    kind: "quiz",
    status: "draft",
    draftVersionId: "ver-1",
    updatedAt: "2024-05-01T08:00:00.000Z",
    ...partial,
  };
}

function summary(partial: Partial<SubmissionSummary>): SubmissionSummary {
  return { versionId: "ver-2", versionN: 2, kind: "quiz", count: 0, avgScore: null, maxScore: 20, pendingCount: 0, ...partial };
}

/** 一行提交的最小合法形状：新字段（R-02 之后）统一从这里补，免得每个用例都写一遍。 */
function row(partial: Partial<SubmissionRow> & Pick<SubmissionRow, "submissionId">): SubmissionRow {
  return {
    createdAt: "",
    score: 0,
    maxScore: 10,
    pendingScore: 0,
    manualScores: {},
    answers: {},
    ...partial,
  };
}

describe("statsOf", () => {
  it("avgScore: null 显示占位符，绝不显示 0（没人交 ≠ 全员 0 分）", () => {
    const stats = statsOf(summary({ count: 0, avgScore: null }));
    expect(stats.averageText).toBe(NO_AVERAGE_TEXT);
    expect(stats.averageIsUnknown).toBe(true);
    expect(stats.isEmpty).toBe(true);
    expect(stats.count).toBe(0);
    // 属性里没有 "0" 这种伪值可被误用：averageText 就是占位符本身。
    expect(stats.averageText).not.toBe("0");
  });

  it("有提交时给平均分（保留一位）与满分、版本号", () => {
    const stats = statsOf(summary({ count: 3, avgScore: 13.5, maxScore: 20 }));
    expect(stats.averageText).toBe("13.5");
    expect(stats.averageIsUnknown).toBe(false);
    expect(stats.isEmpty).toBe(false);
    expect(stats.maxScoreText).toBe("20");
    expect(stats.versionLabel).toBe("第 2 版");
  });

  it("平均 0 分是真实数据，必须显示 0", () => {
    const stats = statsOf(summary({ count: 2, avgScore: 0 }));
    expect(stats.averageText).toBe("0");
    expect(stats.averageIsUnknown).toBe(false);
  });

  it("空数据提示语存在且唯一（界面只引用这个常量）", () => {
    expect(EMPTY_SUBMISSIONS_TEXT).toBe("还没有人提交");
  });
});

function collection(partial: Partial<CollectionStat>): CollectionStat {
  return { itemId: "s1", title: "反馈", type: "short", total: 0, answered: 0, rate: null, ...partial };
}

describe("survey 回收率", () => {
  it("零提交显示 —，不显示 0% 或空条", () => {
    const stat = collection({});
    expect(collectionRateText(stat)).toBe(NO_RATE_TEXT);
    expect(collectionRateBarWidth(stat)).toBe(0);
  });

  it("有回收时按提交份数显示填写率", () => {
    const stat = collection({ total: 3, answered: 2, rate: 0.6667 });
    expect(collectionRateText(stat)).toBe("66.7%");
    expect(collectionRateBarWidth(stat)).toBe(67);
  });

  it("选项分布与字段统计共用同一个百分比口径", () => {
    expect(ratePercentText(null)).toBe(NO_RATE_TEXT);
    expect(ratePercentText(1)).toBe("100%");
    expect(ratePercentText(0.5)).toBe("50%");
    expect(ratePercentText(0)).toBe("0%");
  });
});


describe("表单元信息", () => {
  it("未发布 = 没有 publishedVersionId；未发布不给学生链接", () => {
    const draft = form({ id: "f1", status: "draft" });
    expect(isPublished(draft)).toBe(false);
    expect(sharePath(draft)).toBeNull();
  });

  it("已发布且有 slug 才拼得出 /f/:slug", () => {
    const published = form({ id: "f2", status: "published", publishedVersionId: "ver-2", slug: "abc123" });
    expect(isPublished(published)).toBe(true);
    expect(sharePath(published)).toBe("/f/abc123");
  });

  it("状态/种类/下拉标签都用中文，未发布标记存在", () => {
    expect(statusLabel("draft")).toBe("草稿");
    expect(statusLabel("published")).toBe("已发布");
    expect(kindLabel("quiz")).toBe("测验");
    expect(kindLabel("survey")).toBe("问卷");
    expect(UNPUBLISHED_TEXT).toBe("未发布");
    expect(formOptionLabel(form({ id: "f3", status: "published", publishedVersionId: "v1" }))).toBe(
      "第一单元小测 · 已发布 · 测验",
    );
  });
});

describe("pickInitialForm", () => {
  const draft = form({ id: "draft-1" });
  const published = form({ id: "pub-1", status: "published", publishedVersionId: "ver-2", slug: "s1" });

  it("URL 指定的表单优先（刷新后仍看同一份）", () => {
    expect(pickInitialForm([published, draft], "draft-1")?.id).toBe("draft-1");
  });

  it("指定的 id 不存在时回落：已发布优先，其次列表第一份", () => {
    expect(pickInitialForm([draft, published], "nope")?.id).toBe("pub-1");
    expect(pickInitialForm([draft], null)?.id).toBe("draft-1");
  });

  it("空列表返回 null（界面显示去生成页的引导）", () => {
    expect(pickInitialForm([], null)).toBeNull();
  });
});

describe("sortRowsNewestFirst", () => {
  const rows: readonly SubmissionRow[] = [
    row({ submissionId: "s-old", createdAt: "2024-05-01T08:00:00.000Z", score: 5, maxScore: 20 }),
    row({ submissionId: "s-new", createdAt: "2024-05-02T08:00:00.000Z", score: 12, maxScore: 20 }),
    row({ submissionId: "s-mid", createdAt: "2024-05-01T09:00:00.000Z", score: 8, maxScore: 20 }),
  ];

  it("时间倒序：最近提交在最上面", () => {
    expect(sortRowsNewestFirst(rows).map((row) => row.submissionId)).toEqual(["s-new", "s-mid", "s-old"]);
  });

  it("同一时刻用 submissionId 兜底，顺序稳定且不改入参", () => {
    const same: readonly SubmissionRow[] = [
      row({ submissionId: "b", createdAt: "2024-05-01T08:00:00.000Z", score: 1, maxScore: 2 }),
      row({ submissionId: "a", createdAt: "2024-05-01T08:00:00.000Z", score: 1, maxScore: 2 }),
    ];
    expect(sortRowsNewestFirst(same).map((row) => row.submissionId)).toEqual(["a", "b"]);
    expect(same.map((row) => row.submissionId)).toEqual(["b", "a"]);
  });

  it("空列表安全", () => {
    expect(sortRowsNewestFirst([])).toEqual([]);
  });
});

describe("rowScoreText", () => {
  it("得分 / 满分，都用服务端给的值", () => {
    expect(rowScoreText(row({ submissionId: "s1", createdAt: "", score: 8, maxScore: 10 }))).toBe("8 / 10");
    expect(rowScoreText(row({ submissionId: "s2", createdAt: "", score: 2.5, maxScore: 10 }))).toBe("2.5 / 10");
  });
});

describe("待批改（R-02）", () => {
  const shortItems = [
    { itemId: "q03", title: "第一道简答", score: 5 },
    { itemId: "q04", title: "第二道简答", score: 5 },
  ];

  it("pendingText 只在还有待批分时附加说明，批完就是空串", () => {
    expect(pendingText(row({ submissionId: "s1", score: 28, maxScore: 40, pendingScore: 10 }))).toContain("10");
    expect(pendingText(row({ submissionId: "s2", score: 40, maxScore: 40, pendingScore: 0 }))).toBe("");
  });

  it("rowScoreText 把待批额度挂在得分后面，不再让 28/40 看起来像扣了 12 分", () => {
    const text = rowScoreText(row({ submissionId: "s1", score: 28, maxScore: 40, pendingScore: 10 }));
    expect(text).toContain("28 / 40");
    expect(text).toContain("待批改");
  });

  it("重交前的历史作答不计入待批改，保留未评分分值供查看", () => {
    const old = row({ submissionId: "old", pendingScore: 5, isLatest: false });
    const current = row({ submissionId: "new", pendingScore: 0, isLatest: true });
    const anonymous = row({ submissionId: "anon", pendingScore: 5 });
    expect([old, current, anonymous].filter(needsGrading)).toEqual([anonymous]);
    expect(rowScoreText(old)).toContain("5 分未批改");
    expect(rowScoreText(old)).not.toContain("待批改");
    expect(sortRowsNewestFirst([{ ...old, submissionId: "a" }, current])[0]).toBe(current);
  });

  it("已批 0 分不再要求教师动手", () => {
    expect(needsGrading(row({ submissionId: "s1", pendingScore: 5 }))).toBe(true);
    expect(needsGrading(row({ submissionId: "s2", pendingScore: 0, manualScores: { q03: 0 } }))).toBe(false);
  });

  it("gradeInputValue 区分「没批」（空串）与「批了 0 分」（\"0\"）", () => {
    expect(gradeInputValue(row({ submissionId: "s1" }), "q03")).toBe("");
    expect(gradeInputValue(row({ submissionId: "s1", manualScores: { q03: 0 } }), "q03")).toBe("0");
  });

  it("parseGradeInput 拒绝空、非整数、负号与超满分，且不做静默取整", () => {
    const emptyResult = parseGradeInput("", 5);
    expect(emptyResult.ok).toBe(false);
    if (!emptyResult.ok) expect(emptyResult.reason).toContain("请填写");
    expect(parseGradeInput("3.7", 5).ok).toBe(false);
    expect(parseGradeInput("-1", 5).ok).toBe(false);
    expect(parseGradeInput("6", 5).ok).toBe(false);
    expect(parseGradeInput(" 5 ", 5)).toEqual({ ok: true, score: 5 });
    expect(parseGradeInput("0", 5)).toEqual({ ok: true, score: 0 });
  });

  it("parseGradeDrafts 按顺序指出第一处空/越界，整批通过时返回全部分值", () => {
    const items = [
      { itemId: "q03", score: 5 },
      { itemId: "q04", score: 10 },
    ];
    const all = parseGradeDrafts({ q03: "4", q04: "8" }, items);
    expect(all.ok).toBe(true);
    if (all.ok) expect([...all.scores.entries()]).toEqual([
      ["q03", 4],
      ["q04", 8],
    ]);

    expect(parseGradeDrafts({ q03: "", q04: "8" }, items)).toMatchObject({
      ok: false,
      itemId: "q03",
    });
    expect(parseGradeDrafts({ q03: "4", q04: "" }, items)).toMatchObject({
      ok: false,
      itemId: "q04",
    });
    expect(parseGradeDrafts({ q03: "4", q04: "11" }, items)).toMatchObject({
      ok: false,
      itemId: "q04",
    });
  });

  it("ungradedCount 与 pendingScore 对账：两者不能各算一套", () => {
    const graded = row({ submissionId: "s1", manualScores: { q03: 5 } });
    expect(ungradedCount(graded, shortItems)).toBe(1);
    expect(ungradedCount(row({ submissionId: "s2", manualScores: { q03: 5, q04: 4 } }), shortItems)).toBe(0);
  });
});

/* ------------------------------ 每题正确率（R-04） ------------------------------ */

function stat(partial: Partial<ItemStat> & Pick<ItemStat, "itemId">): ItemStat {
  return {
    title: "单选",
    score: 5,
    total: 0,
    answered: 0,
    correct: 0,
    rate: null,
    ...partial,
  };
}

describe("correctRateText", () => {
  it("零提交时是 —，不是 0%", () => {
    // `0%` 会被读成「全班全错」，实际是「还没有人提交」——与平均分同一条口径。
    expect(correctRateText(stat({ itemId: "q1" }))).toBe(NO_RATE_TEXT);
    expect(NO_RATE_TEXT).not.toContain("0%");
  });

  it("有提交时按一位小数显示，整数不拖 .0", () => {
    expect(correctRateText(stat({ itemId: "q1", total: 3, rate: 1 }))).toBe("100%");
    expect(correctRateText(stat({ itemId: "q1", total: 3, rate: 0.6667 }))).toBe("66.7%");
    expect(correctRateText(stat({ itemId: "q1", total: 3, rate: 0 }))).toBe("0%");
  });
});

describe("rateBarWidth", () => {
  it("无数据宽度为 0（配合 — 文案，不构成 0% 的视觉暗示）", () => {
    expect(rateBarWidth(stat({ itemId: "q1" }))).toBe(0);
  });

  it("按百分比四舍五入成 0..100 的整数", () => {
    expect(rateBarWidth(stat({ itemId: "q1", total: 3, rate: 0.3333 }))).toBe(33);
    expect(rateBarWidth(stat({ itemId: "q1", total: 3, rate: 1 }))).toBe(100);
  });

  it("rateToBarWidth 与 formatRateDelta 统一边界口径", () => {
    expect(rateToBarWidth(null)).toBe(0);
    expect(rateToBarWidth(0.6667)).toBe(67);
    expect(formatRateDelta(null)).toBe(NO_RATE_TEXT);
    expect(formatRateDelta(0.25)).toBe("提高 25 个百分点");
    expect(formatRateDelta(-0.125)).toBe("下降 12.5 个百分点");
    expect(formatRateDelta(0)).toBe("持平");
  });
});

/* ------------------------------ 覆盖缺口 ------------------------------ */

type CoverageRows = Parameters<typeof coverageGapsOf>[0];

function coverageRow(
  counts: Partial<Record<"remember" | "understand" | "apply" | "analyze" | "evaluate" | "create", number>> = {},
): CoverageRows[number] {
  return {
    objectiveId: "kp_set_logic",
    objectiveName: "集合逻辑",
    counts: {
      remember: counts.remember ?? 0,
      understand: counts.understand ?? 0,
      apply: counts.apply ?? 0,
      analyze: counts.analyze ?? 0,
      evaluate: counts.evaluate ?? 0,
      create: counts.create ?? 0,
    },
  };
}

describe("coverageGapsOf", () => {
  it("一笔没有时六层全缺，面板给五档", () => {
    const gap = coverageGapsOf([coverageRow()])[0];
    expect(gap?.missingLabels).toEqual(["背诵", "解释", "套用", "拆解", "判断", "设计"]);
    expect(gap?.tiers.map((tier) => tier.title)).toEqual([
      "基础识记与直接套用",
      "理解与单一知识点变式",
      "综合应用与多知识点整合",
      "迁移探究与开放性题",
      "竞赛/拔尖与深度洞察",
    ]);
  });

  it("档内的两层只留一个入口，落在还缺的那一层", () => {
    // 背诵已有题、套用还没有 → 「基础识记与直接套用」这一档点下去补的是套用。
    const gap = coverageGapsOf([coverageRow({ remember: 2, understand: 1, analyze: 1, evaluate: 1, create: 1 })]);
    expect(gap[0]?.tiers).toEqual([{ id: "basic", title: "基础识记与直接套用", bloom: "apply" }]);
    expect(gap[0]?.missingLabels).toEqual(["套用"]);
  });

  it("六层齐了的知识点不是缺口，整行不出现", () => {
    const full = coverageRow({ remember: 1, understand: 1, apply: 1, analyze: 1, evaluate: 1, create: 1 });
    expect(coverageGapsOf([full])).toEqual([]);
  });

  it("顺序沿用矩阵行序，只看缺口的那几行", () => {
    const rows: CoverageRows = [
      coverageRow(),
      {
        objectiveId: "kp_vertex",
        objectiveName: "顶点坐标",
        counts: { remember: 1, understand: 1, apply: 1, analyze: 1, evaluate: 1, create: 1 },
      },
      {
        objectiveId: "kp_seq",
        objectiveName: "数列",
        counts: { remember: 0, understand: 1, apply: 1, analyze: 1, evaluate: 1, create: 1 },
      },
    ];
    expect(coverageGapsOf(rows).map((gap) => gap.objectiveId)).toEqual(["kp_set_logic", "kp_seq"]);
  });
});
