import { describe, expect, it } from "vitest";

import { canonicalQuestionNumbers, resolveBlueprintItemBindings, type FormBlueprint, type FormItem } from "@intentform/schema";

import { assessPreviewMaterialStatus, summarizeBlueprintDiff } from "./blueprint-compare";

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
    expect(byKey.get("knowledgePoints")?.summary).toContain("另有 1 个计划外知识点");
  });
});

describe("summarizeBlueprintDiff · 逐题规格", () => {
  const WITH_SPECS: FormBlueprint = {
    ...BLUEPRINT,
    difficultyMix: { basic: 1, standard: 1, comprehensive: 0, advanced: 0 },
    items: [
      {
        number: 1,
        section: 1,
        score: 5,
        type: "single",
        knowledgePoint: "kp_vertex",
        difficulty: "basic",
        action: "读顶点",
      },
      {
        number: 2,
        section: 1,
        score: 5,
        type: "fill",
        knowledgePoint: "kp_vertex",
        difficulty: "standard",
        action: "写对称轴",
      },
    ],
  };

  it("中间缺题按槽位定位，仍停止继承全卷材料", () => {
    const fields = [EXACT_FIELDS[0]!, {...EXACT_FIELDS[2]!,id:"last_fill"}];
    const indices = [0,2];
    const diff = summarizeBlueprintDiff(WITH_SPECS, fields, indices);
    expect(diff.deviation.itemMismatches).toEqual([expect.objectContaining({number:1,missing:true})]);
    const binding = resolveBlueprintItemBindings(fields, WITH_SPECS, {slotIndices:indices}).get("last_fill");
    expect(binding).toMatchObject({spec:{number:2},matched:false,conflicts:["position"]});
    expect(canonicalQuestionNumbers(WITH_SPECS, fields, indices)?.get("last_fill")).toBe(2);
  });

  it("没有槽位、乱序、冲突或合成槽位时不猜测题号", () => {
    for (const indices of [undefined, [0,2], [0,2,1], [0,1,1], [0,1,10001], [1,2,3]]) {
      expect(canonicalQuestionNumbers(WITH_SPECS, EXACT_FIELDS, indices)).toBeUndefined();
    }
    const duplicate = EXACT_FIELDS.map(item=>({...item,id:"same"}));
    expect(canonicalQuestionNumbers(WITH_SPECS,duplicate,[0,1,2])).toBeUndefined();
    const fields = [EXACT_FIELDS[0]!, {...EXACT_FIELDS[2]!,id:"q02"}];
    const diff = summarizeBlueprintDiff(WITH_SPECS,fields);
    expect(diff.deviation.itemMismatches.find(m=>m.missing)?.number).toBe(2);
  });

  it("有规格时多一行「逐题兑现」；全部对上时 ok", () => {
    const diff = summarizeBlueprintDiff(WITH_SPECS, EXACT_FIELDS);
    expect(diff.isExact).toBe(true);
    expect(diff.items.map((item) => item.key)).toContain("items");
    const row = diff.items.find((item) => item.key === "items");
    expect(row?.ok).toBe(true);
    expect(row?.summary).toBe("2/2 题");
  });

  it("保留真实英文考点名，未列入计划的考点不展示编号", () => {
    const plan = {...WITH_SPECS, knowledgePoints:[{id:"kp_vertex",name:"API"},{id:"kp_json",name:"JSON"}]};
    const changes = (knowledgePoint: string) => summarizeBlueprintDiff(plan, EXACT_FIELDS.map(item =>
      item.type === "fill" ? {...item,knowledgePoint} : item)).items.find(row => row.key === "items")?.summary;
    expect(changes("kp_json")).toContain("主考点是JSON，计划为API");
    expect(changes("kp_other")).not.toContain("kp_other");
    expect(changes("kp_other")).toContain("主考点不在计划中");
  });

  it("某题分值没兑现时点名题号", () => {
    const fields = EXACT_FIELDS.map((item) =>
      item.type === "fill" ? { ...item, score: 8 } : item,
    );
    const diff = summarizeBlueprintDiff(WITH_SPECS, fields);
    expect(diff.isExact).toBe(false);
    const row = diff.items.find((item) => item.key === "items");
    expect(row?.ok).toBe(false);
    expect(row?.summary).toContain("第 2 题");
    expect(row?.summary).not.toContain("q_2");
    expect(row?.summary).toContain("分值是 8，计划为 5");
  });

  it("没有规格的旧蓝图不显示这一行", () => {
    const diff = summarizeBlueprintDiff(BLUEPRINT, EXACT_FIELDS);
    expect(diff.items.some((item) => item.key === "items")).toBe(false);
  });
});

describe("assessPreviewMaterialStatus", () => {
  const BASE_ITEM = EXACT_FIELDS[1]!;
  const SPEC = {
    number: 1,
    section: 1,
    score: 5,
    type: "single" as const,
    knowledgePoint: "kp_vertex",
    difficulty: "basic" as const,
    action: "读取抛物线开口方向",
    material: "给出抛物线示意图",
  };

  it("按需区分已配图、生成中、自动生成失败、待补配图、纯材料要求与无要求", () => {
    expect(
      assessPreviewMaterialStatus(
        { ...BASE_ITEM, image: { assetId: "asset_1", alt: "抛物线示意图" } },
        SPEC,
        undefined,
      ),
    ).toEqual({ tone: "ok", label: "材料：已配图", needsFigureAction: false });

    expect(assessPreviewMaterialStatus(BASE_ITEM, SPEC, { status: "loading" })).toEqual({
      tone: "pending",
      label: "材料：配图生成中",
      needsFigureAction: false,
    });

    expect(assessPreviewMaterialStatus(BASE_ITEM, SPEC, { status: "failed" })).toEqual({
      tone: "missing",
      label: "材料：缺配图（自动生成失败）",
      needsFigureAction: false,
    });

    expect(assessPreviewMaterialStatus(BASE_ITEM, SPEC, undefined)).toEqual({
      tone: "missing",
      label: "材料：待补配图",
      needsFigureAction: true,
    });

    expect(
      assessPreviewMaterialStatus(
        BASE_ITEM,
        { ...SPEC, material: "4 组磁通量随时间变化数据表" },
        undefined,
      ),
    ).toEqual({
      tone: "info",
      label: "材料要求：4 组磁通量随时间变化数据表",
      needsFigureAction: false,
    });

    expect(assessPreviewMaterialStatus(BASE_ITEM, undefined, undefined)).toBeNull();
  });

  it("逐题绑定错配（specMatched=false）且原规格含材料时停止继承并提示教师复核", () => {
    expect(
      assessPreviewMaterialStatus(BASE_ITEM, SPEC, undefined, { specMatched: false }),
    ).toEqual({
      tone: "missing",
      label: "章节、题型或考点与计划不同，未使用原计划中的材料。请检查这道题。",
      needsFigureAction: false,
    });

    expect(
      assessPreviewMaterialStatus(
        { ...BASE_ITEM, title: "如图所示，观察线圈运动" },
        SPEC,
        { status: "ready" },
        { specMatched: false },
      ),
    ).toEqual({
      tone: "info",
      label: "已配图，未使用原计划中的材料。请检查图与题目是否相符。",
      needsFigureAction: false,
    });
  });
});
