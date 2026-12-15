import { describe, expect, it } from "vitest";

import type { FormBlueprint, FormItem, RegeneratedItemEntry } from "@intentform/schema";

import type { FieldEntry, FieldErrorEntry } from "../stream/generate-machine";
import {
  analyzeMissingBlueprint,
  filterResolvedFieldErrors,
  findMissingBlueprintNumbers,
  mergeBackfilledEntries,
} from "./item-recovery";

const BLUEPRINT_3_SEC: FormBlueprint = {
  title: "高三数学综合卷",
  kind: "quiz",
  sections: [
    { title: "一、单项选择题", count: 3 },
    { title: "二、多项选择题", count: 2 },
    { title: "三、解答题", count: 2 },
  ],
  totalCount: 7,
  typeMix: { single: 3, multi: 2, short: 2 },
  totalScore: 55,
  knowledgePoints: [{ id: "kp_math", name: "数学综合" }],
  items: [
    { number: 1, section: 1, score: 5, type: "single", knowledgePoint: "kp_math", difficulty: "basic", action: "a1" },
    { number: 2, section: 1, score: 5, type: "single", knowledgePoint: "kp_math", difficulty: "basic", action: "a2" },
    { number: 3, section: 1, score: 5, type: "single", knowledgePoint: "kp_math", difficulty: "standard", action: "a3" },
    { number: 4, section: 2, score: 6, type: "multi", knowledgePoint: "kp_math", difficulty: "standard", action: "a4" },
    { number: 5, section: 2, score: 6, type: "multi", knowledgePoint: "kp_math", difficulty: "advanced", action: "a5" },
    { number: 6, section: 3, score: 14, type: "short", knowledgePoint: "kp_math", difficulty: "comprehensive", action: "a6" },
    { number: 7, section: 3, score: 14, type: "short", knowledgePoint: "kp_math", difficulty: "advanced", action: "a7" },
  ],
};

function makeSingle(id: string): FormItem {
  return {
    type: "single",
    id,
    title: `题目 ${id}`,
    required: true,
    score: 5,
    bloom: "apply",
    knowledgePoint: "kp_math",
    options: [
      { id: "a", text: "A" },
      { id: "b", text: "B" },
    ],
    explanation: "解析",
    answer: "a",
  };
}

function makeMulti(id: string): FormItem {
  return {
    type: "multi",
    id,
    title: `多选 ${id}`,
    required: true,
    score: 6,
    bloom: "analyze",
    knowledgePoint: "kp_math",
    options: [
      { id: "a", text: "A" },
      { id: "b", text: "B" },
    ],
    explanation: "解析",
    answer: ["a", "b"],
  };
}

function makeShort(id: string): FormItem {
  return {
    type: "short",
    id,
    title: `解答 ${id}`,
    required: true,
    maxLength: 800,
    score: 14,
    bloom: "evaluate",
    knowledgePoint: "kp_math",
    explanation: "评分要点",
  };
}

describe("item-recovery", () => {
  it("P1-2 & P1-4：B1 真槽位布局下即使是非数字 ID，仍按 FieldEntry.index 精准识别中间缺槽、插回真实 slotIndex 并结清该槽结构错误", () => {
    // 蓝图确定性槽位：sec_1=0, #1=1, #2=2, #3=3, sec_2=4, #4=5, #5=6, sec_3=7, #6=8, #7=9
    // 故意缺失 #2(slot=2) 与 #4(slot=5)，且所有已有题目使用非数字 ID（alpha/gamma/epsilon/zeta/eta）。
    const partialEntries: FieldEntry[] = [
      { seq: 1, index: 0, node: { type: "section", id: "sec_1", title: "一、单项选择题" }, tMs: 0 },
      { seq: 2, index: 1, node: makeSingle("item_alpha"), tMs: 10 },
      { seq: 3, index: 3, node: makeSingle("item_gamma"), tMs: 20 },
      { seq: 4, index: 4, node: { type: "section", id: "sec_2", title: "二、多项选择题" }, tMs: 0 },
      { seq: 5, index: 6, node: makeMulti("item_epsilon"), tMs: 30 },
      { seq: 6, index: 7, node: { type: "section", id: "sec_3", title: "三、解答题" }, tMs: 0 },
      { seq: 7, index: 8, node: makeShort("item_zeta"), tMs: 40 },
      { seq: 8, index: 9, node: makeShort("item_eta"), tMs: 50 },
    ];

    const analysis = analyzeMissingBlueprint(partialEntries, BLUEPRINT_3_SEC);
    expect(analysis).toEqual({ missingNumbers: [2, 4], collapsedSections: false });

    const backfilled: RegeneratedItemEntry[] = [
      { number: 2, section: 1, item: makeSingle("q02") },
      { number: 4, section: 2, item: makeMulti("q04") },
    ];
    const merged = mergeBackfilledEntries(partialEntries, BLUEPRINT_3_SEC, backfilled);
    expect(merged.entries.map((entry) => ({ index: entry.index, id: entry.node.id }))).toEqual([
      { index: 0, id: "sec_1" },
      { index: 1, id: "item_alpha" },
      { index: 2, id: "q02" },
      { index: 3, id: "item_gamma" },
      { index: 4, id: "sec_2" },
      { index: 5, id: "q04" },
      { index: 6, id: "item_epsilon" },
      { index: 7, id: "sec_3" },
      { index: 8, id: "item_zeta" },
      { index: 9, id: "item_eta" },
    ]);
    expect([...merged.resolvedSlotIndices].sort((a, b) => a - b)).toEqual([2, 5]);
    expect(findMissingBlueprintNumbers(merged.entries, BLUEPRINT_3_SEC, backfilled)).toEqual([]);

    // P1-4：原槽位 2 的结构性错误（E_SCHEMA_SHAPE）被结清，而另一题（slot 1）的答案争议（E_ANSWER_DISPUTED）必须原样保留。
    const rawErrors = new Map<number, FieldErrorEntry>([
      [
        2,
        {
          seq: 99,
          index: 2,
          id: "q02",
          codes: ["E_SCHEMA_SHAPE"],
          raw: "bad",
          resolvedBySeq: null,
        },
      ],
      [
        1,
        {
          seq: 100,
          index: 1,
          id: "item_alpha",
          codes: ["E_ANSWER_DISPUTED"],
          raw: "{}",
          resolvedBySeq: null,
        },
      ],
    ]);
    const effective = filterResolvedFieldErrors(rawErrors, merged.resolvedSlotIndices);
    expect(effective.has(2)).toBe(false);
    expect(effective.get(1)?.codes).toEqual(["E_ANSWER_DISPUTED"]);
  });

  it("单流合并分节并截断尾题时，标记 collapsedSections=true 并支持多轮补齐", () => {
    const collapsedEntries: FieldEntry[] = [
      { seq: 1, index: 0, node: { type: "section", id: "sec_obj", title: "客观题" }, tMs: 0 },
      { seq: 2, index: 1, node: makeSingle("q01"), tMs: 10 },
      { seq: 3, index: 2, node: makeSingle("q02"), tMs: 20 },
      { seq: 4, index: 3, node: makeSingle("q03"), tMs: 30 },
      { seq: 5, index: 4, node: makeMulti("q04"), tMs: 40 },
      { seq: 6, index: 5, node: makeMulti("q05"), tMs: 50 },
    ];
    const analysis1 = analyzeMissingBlueprint(collapsedEntries, BLUEPRINT_3_SEC);
    expect(analysis1).toEqual({ missingNumbers: [6, 7], collapsedSections: true });

    const round1: RegeneratedItemEntry[] = [{ number: 6, section: 3, item: makeShort("q06") }];
    const afterRound1 = mergeBackfilledEntries(collapsedEntries, BLUEPRINT_3_SEC, round1);
    expect(findMissingBlueprintNumbers(afterRound1.entries, BLUEPRINT_3_SEC, round1)).toEqual([7]);

    const round2: RegeneratedItemEntry[] = [...round1, { number: 7, section: 3, item: makeShort("q07") }];
    const afterRound2 = mergeBackfilledEntries(collapsedEntries, BLUEPRINT_3_SEC, round2);
    expect(findMissingBlueprintNumbers(afterRound2.entries, BLUEPRINT_3_SEC, round2)).toEqual([]);
  });

  it("末尾整个分节尚未流出时，补齐自动按真槽位补建缺失 section 标题头并去重", () => {
    const earlyStop: FieldEntry[] = [
      { seq: 1, index: 0, node: { type: "section", id: "sec_1", title: "一、单项选择题" }, tMs: 0 },
      { seq: 2, index: 1, node: makeSingle("q01"), tMs: 10 },
      { seq: 3, index: 2, node: makeSingle("q02"), tMs: 20 },
      { seq: 4, index: 3, node: makeSingle("q03"), tMs: 30 },
    ];
    expect(findMissingBlueprintNumbers(earlyStop, BLUEPRINT_3_SEC)).toEqual([4, 5, 6, 7]);
    const merged = mergeBackfilledEntries(earlyStop, BLUEPRINT_3_SEC, [
      { number: 6, section: 3, item: makeShort("q06") },
      { number: 6, section: 3, item: makeShort("q06") },
    ]);
    expect(
      merged.entries
        .filter((entry) => entry.node.type === "section")
        .map((entry) => ({ index: entry.index, title: entry.node.title })),
    ).toEqual([
      { index: 0, title: "一、单项选择题" },
      { index: 7, title: "三、解答题" },
    ]);
    expect(merged.entries.find((entry) => entry.node.id === "q06")?.index).toBe(8);
    expect(merged.entries.filter((entry) => entry.node.id === "q06")).toHaveLength(1);
  });
});
