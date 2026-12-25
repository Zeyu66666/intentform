import { describe, expect, it } from "vitest";
import type { DifficultyLevel, IndependentReviewRow, ReviewTask } from "@intentform/schema";
import { buildReviewContext, selectRiskTasks, type ReviewCacheEntry } from "./paper-review-model";
import {
  applyReviewFailure, applyReviewSuccess, beginReview, cancelReview,
  createReviewState, pruneReviewState,
} from "./paper-review-state";

const shortTask = (id: string, number: number, title: string): ReviewTask => ({
  number, item: { id, type: "short", title, required: true, maxLength: 500 },
});
const withTarget = (task: ReviewTask, difficulty: DifficultyLevel): ReviewTask => ({
  ...task, target: { difficulty, action: "直接求解", rubric: "关键步骤与结果正确" },
});
const modelRow = (task: ReviewTask, overrides: Partial<IndependentReviewRow> = {}): IndependentReviewRow => ({
  itemId: task.item.id, number: task.number, source: "model",
  level: "standard", target: task.target?.difficulty ?? null, basis: "核对依据",
  solution: "独立求解", comparison: "对照一致", answers: ["结果"], findings: [],
  ...overrides,
});
const keys = (entries: Readonly<Record<string, ReviewCacheEntry>>) => Object.keys(entries).sort();

describe("审题状态：提交、复用、失效与隔离", () => {
  it("成功后提交题目与统计，改无关题仅清除失效项并保留未改项", () => {
    const first = shortTask("q_first", 1, "阅读下列材料并概括要点");
    const second = shortTask("q_second", 2, "写出你对这段文字的感想");
    const context = buildReviewContext([first, second], "preview", "k1");
    let state = createReviewState("preview", "k1");
    state = beginReview(state, "preview", context, "*", 1);
    expect(state.pending).toBe("*");
    expect(state.activeId).toBe(1);
    const accounting = {
      calls: 2, usage: { promptTokens: 20, completionTokens: 8 }, usageMissing: false,
    };
    state = applyReviewSuccess(
      state, "preview", context, 1, [first, second],
      [modelRow(first), modelRow(second)], accounting, undefined,
    );
    expect(keys(state.entries)).toEqual(["q_first", "q_second"]);
    expect(state.pending).toBeUndefined();
    expect(state.activeId).toBeUndefined();
    expect(state.accounting).toEqual(accounting);
    expect(state.notice).toBeUndefined();

    const edited = { ...second, item: { ...second.item, explanation: "只改第二题" } };
    const nextContext = buildReviewContext([first, edited], "preview", "k2");
    const pruned = pruneReviewState(state, "preview", nextContext);
    expect(keys(pruned.entries)).toEqual(["q_first"]);
    expect(pruned.accounting).toEqual(accounting);
    expect(pruned.contextKey).toBe("k2");
    expect(pruned.pending).toBeUndefined();
    expect(pruned.activeId).toBeUndefined();
    expect(pruned.notice).toBeUndefined();
    expect([...pruned.retryIds]).toEqual(["q_second"]);
    const naturalRows: IndependentReviewRow[] = [first, edited].map(task => ({
      itemId: task.item.id, number: task.number, source: "local", level: "standard",
      target: null, basis: "本地依据", solution: "", findings: [],
    }));
    expect(selectRiskTasks([first, edited], naturalRows, pruned.entries, pruned.retryIds)
      .map(task => task.item.id)).toEqual(["q_second"]);
    const stale = applyReviewSuccess(
      pruned, "preview", context, 1, [first, second],
      [modelRow(first), modelRow(second)], { calls: 1, usageMissing: true }, undefined,
    );
    expect(stale).toBe(pruned);
    let refreshed = beginReview(pruned, "preview", nextContext, "risk", 2);
    refreshed = applyReviewSuccess(
      refreshed, "preview", nextContext, 2, [edited], [modelRow(edited)],
      { calls: 1, usageMissing: true }, undefined,
    );
    expect([...refreshed.retryIds]).toEqual([]);
    expect(keys(refreshed.entries)).toEqual(["q_first", "q_second"]);
  });

  it("关联题修改后双方结果都失效，scope 切换清空且不接受旧 scope 响应", () => {
    const coil: ReviewTask = {
      number: 2, item: {
        id: "coil", type: "single", title: "N 极朝下，磁铁靠近闭合线圈，感应电流产生的磁场方向是？",
        required: true, answer: "up",
        options: [{ id: "up", text: "竖直向上" }, { id: "down", text: "竖直向下" }],
      },
    };
    const other: ReviewTask = {
      number: 3, item: {
        id: "test", type: "short", required: true, maxLength: 500,
        title: "N极朝下靠近线圈，穿过线圈的磁场方向竖直向下，某同学认为感应磁场方向竖直向上。指出错误步骤。",
      },
    };
    const preview = buildReviewContext([coil, other], "preview", "p1");
    let state = beginReview(createReviewState("preview", "p1"), "preview", preview, "*", 1);
    state = applyReviewSuccess(
      state, "preview", preview, 1, [coil, other], [modelRow(coil), modelRow(other)],
      { calls: 2, usage: { promptTokens: 10, completionTokens: 4 }, usageMissing: false }, undefined,
    );
    expect(keys(state.entries)).toEqual(["coil", "test"]);
    const editedOther = { ...other, item: { ...other.item, title: "阅读材料并概括要点。" } };
    const changed = buildReviewContext([coil, editedOther], "preview", "p2");
    const afterEdit = pruneReviewState(state, "preview", changed);
    expect(keys(afterEdit.entries)).toEqual([]);
    expect(afterEdit.accounting.calls).toBe(2);
    const otherScope = buildReviewContext([coil], "other", "o1");
    const isolated = pruneReviewState(state, "other", otherScope);
    expect(isolated.scopeKey).toBe("other");
    expect(isolated.entries).toEqual({});
    expect(isolated.accounting).toEqual({ calls: 0, usageMissing: false });
    const oldScopeResponse = applyReviewSuccess(
      isolated, "preview", preview, 1, [coil, other], [modelRow(coil), modelRow(other)],
      { calls: 2, usage: { promptTokens: 1, completionTokens: 1 }, usageMissing: false }, undefined,
    );
    expect(oldScopeResponse).toBe(isolated);
  });
});

describe("审题状态：取消、失败与未完成重试", () => {
  it("取消保留既有结果与统计，旧请求不能覆盖；失败只更新提示", () => {
    const task = shortTask("q_a", 1, "计算 1+1");
    const context = buildReviewContext([task], "preview", "k1");
    let state = beginReview(createReviewState("preview", "k1"), "preview", context, "*", 1);
    state = cancelReview(state, "preview", context);
    expect(state.notice).toBe("已停止在线审题。");
    expect(state.pending).toBeUndefined();
    expect(state.activeId).toBeUndefined();
    const canceledEmpty = state;
    expect(applyReviewSuccess(
      state, "preview", context, 1, [task], [modelRow(task)],
      { calls: 1, usageMissing: true }, undefined,
    )).toBe(canceledEmpty);
    expect(applyReviewFailure(state, "preview", context, 1, "迟到的失败")).toBe(canceledEmpty);

    const firstAccounting = {
      calls: 2, usage: { promptTokens: 15, completionTokens: 6 }, usageMissing: false,
    };
    state = beginReview(state, "preview", context, "*", 2);
    state = applyReviewSuccess(
      state, "preview", context, 2, [task], [modelRow(task)], firstAccounting, undefined,
    );
    state = beginReview(state, "preview", context, task.item.id, 3);
    expect(state.pending).toBe(task.item.id);
    state = cancelReview(state, "preview", context);
    expect(state.notice).toBe("已停止审题，保留上次结果。");
    expect(keys(state.entries)).toEqual(["q_a"]);
    expect(state.accounting).toEqual(firstAccounting);
    const canceledWithResult = state;
    expect(applyReviewSuccess(
      state, "preview", context, 3, [task], [modelRow(task, { level: "basic" })],
      { calls: 1, usageMissing: true }, undefined,
    )).toBe(canceledWithResult);

    state = beginReview(state, "preview", context, "*", 4);
    state = applyReviewFailure(state, "preview", context, 4, "请求失败");
    expect(state.notice).toBe("请求失败");
    expect(state.pending).toBeUndefined();
    expect(state.activeId).toBeUndefined();
    expect(keys(state.entries)).toEqual(["q_a"]);
    expect(state.accounting).toEqual(firstAccounting);
    expect(applyReviewSuccess(
      state, "preview", context, 4, [task], [modelRow(task)], { calls: 1, usageMissing: true }, undefined,
    )).toBe(state);
  });

  it("未完成结果只保留证据不计完成，风险重试可再次选中并累计调用与 usage 缺口", () => {
    const first = withTarget(shortTask("q_first", 1, "直接求值"), "standard");
    const second = withTarget(shortTask("q_second", 2, "计算另一个值"), "standard");
    const tasks = [first, second];
    const context = buildReviewContext(tasks, "preview", "k1");
    const local: IndependentReviewRow[] = tasks.map(task => ({
      itemId: task.item.id, number: task.number, source: "local", level: "standard",
      target: "standard", basis: "本地依据", solution: "", findings: [],
    }));
    let state = beginReview(createReviewState("preview", "k1"), "preview", context, "risk", 1);
    const incomplete: IndependentReviewRow = {
      itemId: first.item.id, number: first.number, source: "incomplete", level: null,
      target: "standard", basis: "未取得可靠结果", solution: "", findings: [],
    };
    state = applyReviewSuccess(
      state, "preview", context, 1, [first], [incomplete],
      { calls: 1, usageMissing: true }, "1 题未完成，已保留本地检查结果，请逐题复核。",
    );
    expect(state.entries.q_first?.row.source).toBe("incomplete");
    expect(state.accounting).toEqual({ calls: 1, usageMissing: true });
    expect(selectRiskTasks(tasks, local, state.entries).map(task => task.item.id)).toEqual(["q_first"]);

    state = beginReview(state, "preview", context, "risk", 2);
    state = applyReviewSuccess(
      state, "preview", context, 2, [first], [modelRow(first)],
      { calls: 2, usage: { promptTokens: 30, completionTokens: 12 }, usageMissing: false }, undefined,
    );
    expect(state.entries.q_first?.row.source).toBe("model");
    expect(state.notice).toBeUndefined();
    expect(state.accounting).toEqual({
      calls: 3, usage: { promptTokens: 30, completionTokens: 12 }, usageMissing: true,
    });
    expect(selectRiskTasks(tasks, local, state.entries)).toEqual([]);
  });
});
