import { describe, expect, it } from "vitest";
import {
  blindReviewBatches,
  type DifficultyLevel, type IndependentReviewRow, type ReviewTask,
} from "@intentform/schema";
import {
  addAccounting, buildReviewContext, cacheEntryFor, readReviewAccounting,
  reviewCallsUpperBound, reviewRelationPeers, riskReasons, selectRiskTasks,
  taskSignature, validCacheEntries,
  type ReviewCacheEntry, type ReviewContext,
} from "./paper-review-model";

it("审题部分缺报仍能汇总已知下限",()=>{
  expect(readReviewAccounting({calls:2,usage:{reportedCalls:1,promptTokens:2,completionTokens:4}})?.usageMissing).toBe(true);
});

const shortTask = (id: string, number: number, title: string): ReviewTask => ({
  number, item: { id, type: "short", title, required: true, maxLength: 500 },
});
const withTarget = (task: ReviewTask, difficulty: DifficultyLevel): ReviewTask => ({
  ...task, target: { difficulty, action: "直接求解", rubric: "关键步骤与结果正确" },
});
const localRow = (
  task: ReviewTask, overrides: Partial<IndependentReviewRow> = {},
): IndependentReviewRow => ({
  itemId: task.item.id, number: task.number, source: "local",
  level: "standard", target: task.target?.difficulty ?? null, basis: "本地依据",
  solution: "", findings: [], ...overrides,
});
const modelRow = (
  task: ReviewTask, overrides: Partial<IndependentReviewRow> = {},
): IndependentReviewRow => ({
  itemId: task.item.id, number: task.number, source: "model",
  level: "standard", target: task.target?.difficulty ?? null, basis: "核对依据",
  solution: "独立求解", comparison: "对照一致", answers: ["结果"], findings: [],
  ...overrides,
});
const cacheAll = (context: ReviewContext): Readonly<Record<string, ReviewCacheEntry>> => {
  const entries: Record<string, ReviewCacheEntry> = {};
  for (const task of context.tasks) {
    const row = context.local.find(item => item.itemId === task.item.id);
    if (row) entries[task.item.id] = cacheEntryFor(row, context, context.tasks);
  }
  return entries;
};
const keys = (entries: Readonly<Record<string, ReviewCacheEntry>>) => Object.keys(entries).sort();

const clueQuestion: ReviewTask = {
  number: 2, item: {
    id: "coil", type: "single", title: "N 极朝下，磁铁靠近闭合线圈，感应电流产生的磁场方向是？",
    required: true, answer: "up",
    options: [{ id: "up", text: "竖直向上" }, { id: "down", text: "竖直向下" }],
  },
};
const clueOther: ReviewTask = {
  number: 3, item: {
    id: "test", type: "short", required: true, maxLength: 500,
    title: "N极朝下靠近线圈，穿过线圈的磁场方向竖直向下，某同学认为感应磁场方向竖直向上。指出错误步骤。",
  },
};
const independent: ReviewTask = {
  number: 4, item: { id: "plain", type: "short", title: "解方程 2x+1=5", required: true, maxLength: 500 },
};

describe("风险题选择", () => {
  it("覆盖待判断、目标冲突、警告和高难综合题，普通题不入选", () => {
    const task = withTarget(shortTask("q_risk", 1, "直接求值"), "standard");
    const okay = localRow(task);
    expect(riskReasons(task, okay)).toEqual([]);
    expect(riskReasons(task, { ...okay, level: null })).toContain("待判断");
    expect(riskReasons(task, { ...okay, level: "basic" })).toContain("目标冲突");
    expect(riskReasons(task, {
      ...okay, findings: [{ kind: "bypass", evidence: "提示过强", correction: "改问法" }],
    })).toContain("有警告");
    expect(riskReasons(task, okay, true)).toContain("未完成");
    const advanced = withTarget(task, "advanced");
    expect(riskReasons(advanced, localRow(advanced, { level: "advanced" }))).toContain("综合压轴");
    const comprehensive = withTarget(task, "comprehensive");
    expect(riskReasons(comprehensive, localRow(comprehensive, { level: "comprehensive" }))).toContain("综合压轴");
    const textRisk = shortTask("q_final", 2, "综合压轴：分类讨论参数");
    expect(riskReasons(textRisk, localRow(textRisk))).toContain("综合压轴");
    const highEstimate = shortTask("q_high", 3, "直接求值");
    expect(riskReasons(highEstimate, localRow(highEstimate, { level: "advanced" }))).toContain("综合压轴");
  });

  it("跳过已完成项，未完成项即使普通也会进入重试", () => {
    const normal = withTarget(shortTask("q_normal", 1, "直接求值"), "standard");
    const pending = withTarget(shortTask("q_pending", 2, "计算"), "standard");
    const mismatch = withTarget(shortTask("q_mismatch", 3, "计算"), "standard");
    const warning = withTarget(shortTask("q_warning", 4, "计算"), "standard");
    const high = withTarget(shortTask("q_high", 5, "计算"), "advanced");
    const retryTask = withTarget(shortTask("q_retry", 6, "直接求值"), "standard");
    const done = withTarget(shortTask("q_done", 7, "计算"), "advanced");
    const tasks = [normal, pending, mismatch, warning, high, retryTask, done];
    const rows = [
      localRow(normal),
      localRow(pending, { level: null }),
      localRow(mismatch, { level: "basic" }),
      localRow(warning, {
        findings: [{ kind: "bypass", evidence: "提示过强", correction: "改问法" }],
      }),
      localRow(high, { level: "advanced" }),
      localRow(retryTask),
      localRow(done, { level: "basic" }),
    ];
    const entry = (row: IndependentReviewRow): ReviewCacheEntry => ({
      row, ownSignature: "sig", peers: {},
    });
    const entries: Record<string, ReviewCacheEntry> = {
      q_retry: entry({ ...localRow(retryTask), source: "incomplete", level: null }),
      q_done: entry(modelRow(done)),
    };
    expect(selectRiskTasks(tasks, rows, entries).map(task => task.item.id)).toEqual([
      "q_pending", "q_mismatch", "q_warning", "q_high", "q_retry",
    ]);
  });
});

describe("调用预估与用量统计", () => {
  it("按盲解分批与对照批数估算上限，空集为零", () => {
    const independentTasks = Array.from({ length: 5 }, (_, i) =>
      shortTask(`q_plain_${i}`, i + 1, `计算 ${i + 1}`));
    expect(reviewCallsUpperBound([])).toBe(0);
    expect(reviewCallsUpperBound(independentTasks)).toBe(4);
    expect(blindReviewBatches([clueQuestion, clueOther]).length).toBe(2);
    expect(reviewCallsUpperBound([clueQuestion, clueOther])).toBe(3);
  });

  it("校验返回的调用数和用量，累计时保留缺口标记", () => {
    const first = readReviewAccounting({ calls: 2, usage: { promptTokens: 12, completionTokens: 5 } });
    const missing = readReviewAccounting({ calls: 1 });
    const zero = readReviewAccounting({ calls: 0 });
    expect(first).toEqual({
      calls: 2, usage: { promptTokens: 12, completionTokens: 5 }, usageMissing: false,
    });
    expect(missing).toEqual({ calls: 1, usageMissing: true });
    expect(zero).toEqual({ calls: 0, usageMissing: false });
    expect(addAccounting(first!, missing!)).toEqual({
      calls: 3, usage: { promptTokens: 12, completionTokens: 5 }, usageMissing: true,
    });
    expect(addAccounting(first!, readReviewAccounting({
      calls: 1, usage: { promptTokens: 3, completionTokens: 2 },
    })!)).toEqual({
      calls: 3, usage: { promptTokens: 15, completionTokens: 7 }, usageMissing: false,
    });
    for (const bad of [
      { calls: -1 }, { calls: 1.5 }, { calls: Number.NaN },
      { calls: 1, usage: { promptTokens: -1, completionTokens: 2 } },
      { calls: 1, usage: { promptTokens: 1, completionTokens: 0.5 } },
    ]) expect(readReviewAccounting(bad)).toBeUndefined();
  });
});

describe("增量复用与保守失效", () => {
  it("签名忽略对象键顺序，题面、评分标准、目标或题序变化都会改变签名", () => {
    const task = shortTask("q_sig", 1, "计算 1+1");
    const reordered: ReviewTask = { item: { ...task.item }, number: task.number };
    expect(taskSignature(reordered)).toBe(taskSignature(task));
    expect(taskSignature({ ...task, number: 2 })).not.toBe(taskSignature(task));
    expect(taskSignature({ ...task, item: { ...task.item, explanation: "重写评分点" } }))
      .not.toBe(taskSignature(task));
  });

  it("改无关题只失效该题，未改项继续复用", () => {
    const original = buildReviewContext([clueQuestion, clueOther, independent], "preview", "k1");
    const entries = cacheAll(original);
    expect(keys(validCacheEntries(entries, original))).toEqual(["coil", "plain", "test"]);
    const edited = { ...independent, item: { ...independent.item, explanation: "只改这一题" } };
    const next = buildReviewContext([clueQuestion, clueOther, edited], "preview", "k2");
    expect(keys(validCacheEntries(entries, next))).toEqual(["coil", "test"]);
  });

  it("关联题被修改时双向失效，未关联题保留", () => {
    const original = buildReviewContext([clueQuestion, clueOther, independent], "preview", "k1");
    expect(reviewRelationPeers(original.tasks, original.local).get("coil")?.has("test")).toBe(true);
    const entries = cacheAll(original);
    const editedOther = { ...clueOther, item: { ...clueOther.item, title: "阅读一段无关材料并概括要点。" } };
    const next = buildReviewContext([clueQuestion, editedOther, independent], "preview", "k2");
    expect(keys(validCacheEntries(entries, next))).toEqual(["plain"]);
  });

  it("新出现的关联会让未改题的旧结果失效", () => {
    const unrelated = { ...clueOther, item: { ...clueOther.item, title: "阅读一段无关材料并概括要点。" } };
    const before = buildReviewContext([clueQuestion, unrelated, independent], "preview", "k1");
    expect(before.peers.get("coil")?.has("test") ?? false).toBe(false);
    const entries = cacheAll(before);
    const after = buildReviewContext([clueQuestion, clueOther, independent], "preview", "k2");
    expect(keys(validCacheEntries(entries, after))).toEqual(["plain"]);
  });

  it("跨题结论引用另一题时，被引用题变化会失效该结论；无引用时保守关联前题", () => {
    const first = shortTask("q_first", 1, "计算 1+1");
    const second = shortTask("q_second", 2, "计算 2+2");
    const context = buildReviewContext([first, second], "preview", "k1");
    const cited = modelRow(first, {
      findings: [{ kind: "repeat", evidence: "与第 2 题解法可能重复", correction: "调整设问" }],
    });
    const entry = cacheEntryFor(cited, context, [first, second]);
    expect(Object.keys(entry.peers)).toEqual(["q_second"]);
    const entries = { [first.item.id]: entry };
    expect(keys(validCacheEntries(entries, context))).toEqual(["q_first"]);
    const edited = { ...second, item: { ...second.item, title: "计算 3+3" } };
    const changed = buildReviewContext([first, edited], "preview", "k2");
    expect(keys(validCacheEntries(entries, changed))).toEqual([]);
    const uncited = modelRow(second, {
      findings: [{ kind: "repeat", evidence: "解法重复", correction: "调整设问" }],
    });
    const fallback = cacheEntryFor(uncited, context, [first, second]);
    expect(Object.keys(fallback.peers)).toEqual(["q_first"]);
  });
});
