import { describe, expect, it } from "vitest";
import {
  blindReviewBatches, LIMITS,
  type DifficultyLevel, type IndependentReviewRow, type ReviewFinding, type ReviewTask,
} from "@intentform/schema";
import { selectReviewSample } from "./review-sample";

const numberTask = (id: string, number: number, title = `计算 ${number}`): ReviewTask => ({
  number, item: { id, type: "number", title, required: true },
});
const shortTask = (id: string, number: number, title = "说明理由"): ReviewTask => ({
  number, item: { id, type: "short", title, required: true, maxLength: 500 },
});
const withTarget = (task: ReviewTask, difficulty: DifficultyLevel): ReviewTask => ({
  ...task, target: { difficulty, action: "直接求解", rubric: "关键结论正确" },
});
const localRow = (
  task: ReviewTask, overrides: Partial<IndependentReviewRow> = {},
): IndependentReviewRow => ({
  itemId: task.item.id, number: task.number, source: "local",
  level: "standard", target: task.target?.difficulty ?? null, basis: "本地依据",
  solution: "", findings: [], ...overrides,
});
const finding = (kind: ReviewFinding["kind"]): ReviewFinding => ({
  kind, evidence: "本地证据", correction: "修正题目",
});
const ids = (tasks: readonly ReviewTask[]): readonly string[] =>
  tasks.map(task => task.item.id);

describe("selectReviewSample", () => {
  it("空输入和缺失本地记录均安全，且不修改输入", () => {
    expect(selectReviewSample([], [])).toEqual([]);
    const late = numberTask("q_late", 2, "计算 2+2");
    const first = numberTask("q_first", 1, "计算 1+1");
    const risks = Object.freeze([late, first]) as readonly ReviewTask[];
    const local = Object.freeze([localRow(first)]) as readonly IndependentReviewRow[];
    const before = JSON.stringify({ risks, local });
    const chosen = selectReviewSample(risks, local);
    expect(ids(chosen)).toEqual(["q_late", "q_first"]);
    expect(risks).toEqual([late, first]);
    expect(JSON.stringify({ risks, local })).toBe(before);
  });

  it("按事实、压轴、简答、警告或综合、待判断选取，稳定截断并恢复原题序", () => {
    const pending = numberTask("q_pending", 1);
    const warning = numberTask("q_warning", 2);
    const finale = withTarget(numberTask("q_finale", 3), "advanced");
    const condition = numberTask("q_condition", 4);
    const short = shortTask("q_short", 5);
    const lateFinale = withTarget(numberTask("q_late_final", 6), "advanced");
    const answer = numberTask("q_answer", 7);
    const comprehensive = withTarget(numberTask("q_comp", 8), "comprehensive");
    const risks = Object.freeze([
      pending, warning, finale, condition, short, lateFinale, answer, comprehensive,
    ]);
    const local = Object.freeze([
      localRow(pending, { level: null }),
      localRow(warning, { findings: [finding("bypass")] }),
      localRow(finale),
      localRow(condition, { findings: [finding("condition")] }),
      localRow(short),
      localRow(lateFinale),
      localRow(answer, { findings: [finding("answer")] }),
      localRow(comprehensive, { level: "comprehensive" }),
    ]);
    const chosen = selectReviewSample(risks, local);
    expect(chosen).toHaveLength(LIMITS.reviewBatchSize);
    expect(ids(chosen)).toEqual(["q_finale", "q_condition", "q_late_final", "q_answer"]);
    expect(blindReviewBatches(chosen)).toHaveLength(1);
    expect(ids(risks)).toEqual([
      "q_pending", "q_warning", "q_finale", "q_condition",
      "q_short", "q_late_final", "q_answer", "q_comp",
    ]);
  });

  it("本地 condition、options、answer、rubric 均按事实性问题优先", () => {
    const factualKinds: readonly ReviewFinding["kind"][] = [
      "condition", "options", "answer", "rubric",
    ];
    const factual = factualKinds.map((kind, i) => {
      const task = numberTask(`q_fact_${i}`, i + 1);
      return { task, row: localRow(task, { findings: [finding(kind)] }) };
    });
    const warning = numberTask("q_warning", 5);
    const pending = numberTask("q_pending", 6);
    const risks = Object.freeze([
      ...factual.map(entry => entry.task), warning, pending,
    ]);
    const local = [
      ...factual.map(entry => entry.row),
      localRow(warning, { findings: [finding("bypass")] }),
      localRow(pending, { level: null }),
    ];
    expect(ids(selectReviewSample(risks, local))).toEqual(factual.map(entry => entry.task.item.id));
  });

  it("其余警告与综合优先于待判断，同级按原顺序稳定截断", () => {
    const pending = numberTask("q_pending", 1);
    const comprehensive = withTarget(numberTask("q_comp", 2), "comprehensive");
    const bypass = numberTask("q_bypass", 3);
    const repeat = numberTask("q_repeat", 4);
    const figure = numberTask("q_figure", 5);
    const difficulty = numberTask("q_difference", 6);
    const risks = [pending, comprehensive, bypass, repeat, figure, difficulty];
    const local = [
      localRow(pending, { level: null }),
      localRow(comprehensive, { level: "comprehensive" }),
      localRow(bypass, { findings: [finding("bypass")] }),
      localRow(repeat, { findings: [finding("repeat")] }),
      localRow(figure, { findings: [finding("figure")] }),
      localRow(difficulty, { findings: [finding("difficulty")] }),
    ];
    expect(ids(selectReviewSample(risks, local))).toEqual([
      "q_comp", "q_bypass", "q_repeat", "q_figure",
    ]);
  });

  it("跨题提示冲突时跳过该题并尝试下一道，最终仍只有一批", () => {
    const clueQuestion: ReviewTask = {
      number: 2, item: {
        id: "coil", type: "single",
        title: "N 极朝下，磁铁靠近闭合线圈，感应电流产生的磁场方向是？",
        required: true, answer: "up",
        options: [{ id: "up", text: "竖直向上" }, { id: "down", text: "竖直向下" }],
      },
    };
    const clueOther: ReviewTask = {
      number: 3, item: {
        id: "clue_short", type: "short", required: true, maxLength: 500,
        title: "N极朝下靠近线圈，穿过线圈的磁场方向竖直向下，某同学认为感应磁场方向竖直向上。指出错误步骤。",
      },
    };
    const warningA = numberTask("q_warn_a", 4, "计算 1+1");
    const warningB = numberTask("q_warn_b", 5, "计算 2+2");
    const pending = numberTask("q_pending", 6, "计算 3+3");
    const risks = [clueQuestion, warningA, clueOther, warningB, pending];
    const local = [
      localRow(clueQuestion, { findings: [finding("answer")] }),
      localRow(warningA, { findings: [finding("bypass")] }),
      localRow(clueOther),
      localRow(warningB, { findings: [finding("repeat")] }),
      localRow(pending, { level: null }),
    ];
    expect(blindReviewBatches([clueQuestion, clueOther]).length).toBe(2);
    const chosen = selectReviewSample(risks, local);
    expect(ids(chosen)).toEqual(["coil", "q_warn_a", "q_warn_b", "q_pending"]);
    expect(chosen).toHaveLength(LIMITS.reviewBatchSize);
    expect(blindReviewBatches(chosen)).toHaveLength(1);
  });
});

it("同等题量优先复核靠后且有捷径或口径疑问的压轴题，不突破一批",()=>{
  const tasks=Array.from({length:7},(_,i)=>withTarget(shortTask("q0"+(i+1),i+1),"advanced"));
  const local=tasks.map((t,i)=>localRow(t,{findings:i===2?[finding("answer")]:
    i===5?[finding("bypass")]:i===6?[finding("uncertain")]:[]}));
  const selected=selectReviewSample(tasks,local);
  expect(ids(selected)).toEqual(["q01","q03","q06","q07"]);
  expect(blindReviewBatches(selected)).toHaveLength(1);
});
