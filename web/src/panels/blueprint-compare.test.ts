import { describe, expect, it } from "vitest";

import type { FormBlueprint, FormItem } from "@intentform/schema";

import { summarizeBlueprintDiff } from "./blueprint-compare";

const BLUEPRINT: FormBlueprint = {
  title: "二次函数随堂测",
  kind: "quiz",
  sections: [{ title: "一、基础题", count: 2 }],
  totalCount: 2,
  typeMix: { single: 1, multi: 0, fill: 1, number: 0, short: 0, scale: 0 },
  totalScore: 10,
  knowledgePoints: [{ id: "kp_vertex", name: "顶点坐标" }],
  quotas: [{ knowledgePoint: "kp_vertex", type: "single", count: 1 }],
};

const EXACT_FIELDS: readonly FormItem[] = [
  { type: "section", id: "sec_1", title: "一、基础题" },
  {
    type: "single",
    id: "q_1",
    title: "顶点坐标是？",
    required: true,
    score: 5,
    knowledgePoint: "kp_vertex",
    options: [
      { id: "a", text: "$(0,0)$" },
      { id: "b", text: "$(1,1)$" },
    ],
    answer: "a",
  },
  {
    type: "fill",
    id: "q_2",
    title: "对称轴为 ____",
    required: true,
    score: 5,
    knowledgePoint: "kp_vertex",
    answer: ["x=0"],
  },
];

describe("summarizeBlueprintDiff", () => {
  it("完全对齐时 isExact 为 true 且四项状态全 ok", () => {
    const diff = summarizeBlueprintDiff(BLUEPRINT, EXACT_FIELDS);
    expect(diff.isExact).toBe(true);
    expect(diff.items.map((item) => item.key)).toEqual([
      "count",
      "score",
      "typeMix",
      "knowledgePoints",
    ]);
    expect(diff.items.every((item) => item.ok)).toBe(true);
  });

  it("题量、总分、题型或知识点偏差时标记对应项为 false 并给出可读说明", () => {
    const deviatedFields: readonly FormItem[] = [
      { type: "section", id: "sec_1", title: "一、基础题" },
      {
        type: "short",
        id: "q_1",
        title: "简述顶点坐标求法",
        required: true,
        score: 8,
        knowledgePoint: "kp_other",
        maxLength: 200,
      },
    ];

    const diff = summarizeBlueprintDiff(BLUEPRINT, deviatedFields);
    expect(diff.isExact).toBe(false);

    const byKey = new Map(diff.items.map((item) => [item.key, item]));
    expect(byKey.get("count")?.ok).toBe(false);
    expect(byKey.get("count")?.summary).toContain("1/2 题");
    expect(byKey.get("score")?.ok).toBe(false);
    expect(byKey.get("score")?.summary).toContain("8/10 分");
    expect(byKey.get("typeMix")?.ok).toBe(false);
    expect(byKey.get("typeMix")?.summary).toContain("单选 -1");
    expect(byKey.get("knowledgePoints")?.ok).toBe(false);
    expect(byKey.get("knowledgePoints")?.summary).toContain("缺 顶点坐标");
    expect(byKey.get("knowledgePoints")?.summary).toContain("多 kp_other");
  });
});
