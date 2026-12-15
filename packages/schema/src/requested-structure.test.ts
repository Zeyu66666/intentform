import { describe, expect, it } from "vitest";
import { requestedStructure, planDifferences } from "./requested-structure.ts";

describe("从教师明确写出的题型和分值核对计划", () => {
  it("区分开头的题型数量、并列题型各自的数量和整卷分值", () => {
    expect(requestedStructure("2 道单选，填空、数值和简答各 1 道，共 25 分")).toEqual({
      counts: { single: 2, fill: 1, number: 1, short: 1 }, totalScore: 25,
    });
  });
  it("题型在前、全角数字、中文数字、每题分值和补答", () => {
    expect(requestedStructure("单项选择题：３ 道，多选和填空各两道。每题五分\n- 题量：７ 题")).toEqual({
      counts: { single: 3, multi: 2, fill: 2 }, totalCount: 7, perItem: 5,
    });
    expect(requestedStructure("请出二十道题，满分一百分，前两题考函数")).toMatchObject({
      totalCount: 20, totalScore: 100,
    });
  });
  it("数量冲突时不替教师猜，题号、用时与不等式也不算数量", () => {
    expect(requestedStructure("第 12 题用图。至少3道单选，简答不超过２道，共20分钟")).toEqual({counts:{}});
    expect(requestedStructure("3道多选，改成4道多选")).toEqual({ counts: {} });
    expect(requestedStructure("共8题，其中3道考函数，第2题难一些")).toEqual({ counts: {}, totalCount: 8 });
  });
  it("按原要求逐项提示，问卷略过分值，不改教师已调整的结构", () => {
    const request = requestedStructure("共6题，4道单选、2道填空，总分30分");
    const plan = { title: "随堂练习", kind: "quiz", sections: [{ title: "练习", count: 5 }],
      typeMix: {single: 5}, totalScore: 20, totalCount: 5, knowledgePoints: [] } as const;
    expect(planDifferences(request, plan)).toEqual([
      "整卷原要求 6 题，计划 5 题", "单选原要求 4 题，计划 5 题",
      "填空原要求 2 题，计划 0 题", "总分原要求 30 分，计划 20 分",
    ]);
    expect(planDifferences(requestedStructure("每题5分"), plan)).toEqual(["总分原要求 25 分，计划 20 分"]);
    expect(planDifferences(requestedStructure("满分30分"), {...plan, kind:"survey",totalScore:0})).toEqual([]);
    expect(planDifferences(request, { ...plan, totalCount:6,typeMix:{single:4,fill:2},totalScore:30 })).toEqual([]);
    expect(plan.totalCount).toBe(5);
  });
});
