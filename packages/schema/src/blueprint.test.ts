/**
 * 蓝图契约与「蓝图 → 成品」偏差（省赛 R-06）。
 *
 * 蓝图是**承诺**：说 8 题就得是 8 题，说 4 单选 2 填空就得是 4 和 2。
 * 这些用例钉的是「不认嘴上说的、只认能对上账的结构」。
 */

import { describe, expect, it } from "vitest";

import {
  assessBlueprintFigureEligibility,
  assessItemFigureEligibility,
  blueprintIssues,
  blueprintSchema,
  compareWithBlueprint,
  defaultItemSpecs,
  materialRequiresFigure,
  parseBlueprint,
  resolveBlueprintItemBindings,
  stemReferencesFigure,
  summarizeBlueprint,
  type FormBlueprint,
} from "./blueprint.ts";
import { formSchema } from "./types.ts";

function blueprintJson(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    title: "二次函数入门测验",
    kind: "quiz",
    sections: [
      { title: "基础", count: 4 },
      { title: "应用", count: 4 },
    ],
    totalCount: 8,
    typeMix: { single: 4, fill: 2, short: 2 },
    totalScore: 40,
    knowledgePoints: [
      { id: "kp-open", name: "开口方向" },
      { id: "kp-vertex", name: "顶点坐标" },
    ],
    ...overrides,
  };
}

describe("blueprintSchema", () => {
  it("接受自洽的蓝图", () => {
    const parsed = blueprintSchema.parse(blueprintJson());
    expect(parsed.totalCount).toBe(8);
    expect(parsed.typeMix.single).toBe(4);
  });

  it("章节题量之和 ≠ 总题量 → 拒绝", () => {
    const result = blueprintSchema.safeParse(
      blueprintJson({ sections: [{ title: "基础", count: 3 }] }),
    );
    expect(result.success).toBe(false);
  });

  it("题型分布之和 ≠ 总题量 → 拒绝", () => {
    const result = blueprintSchema.safeParse(
      blueprintJson({ typeMix: { single: 4, fill: 2 } }),
    );
    expect(result.success).toBe(false);
  });

  it("问卷的总分必须是 0", () => {
    const result = blueprintSchema.safeParse(
      blueprintJson({
        kind: "survey",
        typeMix: { short: 4, scale: 4 },
        totalScore: 40,
      }),
    );
    expect(result.success).toBe(false);
  });

  it("题量超过字段上限 → 拒绝", () => {
    const result = blueprintSchema.safeParse(
      blueprintJson({
        sections: [{ title: "全部", count: 999 }],
        totalCount: 999,
        typeMix: { single: 999 },
      }),
    );
    expect(result.success).toBe(false);
  });

  it("接受知识点 + 题型的配额；缺省时 quotas 不存在", () => {
    const withQuotas = blueprintSchema.parse(
      blueprintJson({ quotas: [{ knowledgePoint: "kp-open", type: "short", count: 1 }] }),
    );
    expect(withQuotas.quotas).toEqual([{ knowledgePoint: "kp-open", type: "short", count: 1 }]);
    expect(blueprintSchema.parse(blueprintJson()).quotas).toBeUndefined();
  });

  it("配额指向不存在的知识点 → 拒绝", () => {
    const result = blueprintSchema.safeParse(
      blueprintJson({ quotas: [{ knowledgePoint: "kp-missing", type: "short", count: 1 }] }),
    );
    expect(result.success).toBe(false);
  });

  it("同一知识点 + 题型的配额重复 → 拒绝", () => {
    const result = blueprintSchema.safeParse(
      blueprintJson({
        quotas: [
          { knowledgePoint: "kp-open", type: "short", count: 1 },
          { knowledgePoint: "kp-open", type: "short", count: 1 },
        ],
      }),
    );
    expect(result.success).toBe(false);
  });

  it("配额超过该题型总数 → 拒绝", () => {
    const result = blueprintSchema.safeParse(
      blueprintJson({ quotas: [{ knowledgePoint: "kp-open", type: "short", count: 3 }] }),
    );
    expect(result.success).toBe(false);
  });


  it("接受难度分布与风格备注；旧蓝图不强制补字段", () => {
    const parsed = blueprintSchema.parse(
      blueprintJson({
        difficultyMix: { basic: 2, standard: 2, comprehensive: 2, advanced: 2 },
        styleNotes: "压轴题包含参数讨论",
      }),
    );
    expect(parsed.difficultyMix?.advanced).toBe(2);
    expect(parsed.styleNotes).toBe("压轴题包含参数讨论");
    expect(blueprintSchema.parse(blueprintJson()).difficultyMix).toBeUndefined();
  });

  it("难度分布之和不等于总题量 → 拒绝", () => {
    const result = blueprintSchema.safeParse(
      blueprintJson({ difficultyMix: { basic: 4, standard: 2, comprehensive: 1, advanced: 0 } }),
    );
    expect(result.success).toBe(false);
  });

  it("难度分布拒绝未知键", () => {
    const result = blueprintSchema.safeParse(
      blueprintJson({ difficultyMix: { basic: 8, standard: 0, comprehensive: 0, advanced: 0, easy: 0 } }),
    );
    expect(result.success).toBe(false);
  });
});


describe("summarizeBlueprint", () => {
  it("拼成一句人话：8 题 / 单选 4 · 填空 2 · 简答 2 / 共 40 分 / 2 个知识点", () => {
    const summary = summarizeBlueprint(blueprintSchema.parse(blueprintJson()));
    expect(summary).toContain("8 题");
    expect(summary).toContain("单选 4");
    expect(summary).toContain("40 分");
    expect(summary).toContain("顶点坐标");
  });
});

describe("compareWithBlueprint", () => {
  const blueprint: FormBlueprint = blueprintSchema.parse(blueprintJson());

  function quiz(
    items: readonly unknown[],
    objectives: readonly { id: string; name: string }[] = [],
    totalScore = 40,
  ): ReturnType<typeof formSchema.parse> {
    return formSchema.parse({
      meta: { version: 1, kind: "quiz", title: "二次函数入门测验", objectives, totalScore },
      items,
    });
  }

  it("完全对上：偏差全为 0、isExact 为真", () => {
    const schema = quiz(
      [
        { id: "sec-base", type: "section", title: "基础" },
        {
          id: "q-one",
          type: "single",
          title: "a",
          score: 5,
          options: [{ id: "o1", text: "x" }, { id: "o2", text: "y" }],
          answer: "o1",
          knowledgePoint: "kp-open",
        },
        {
          id: "q-two",
          type: "single",
          title: "b",
          score: 5,
          options: [{ id: "o1", text: "x" }, { id: "o2", text: "y" }],
          answer: "o1",
        },
        {
          id: "q-three",
          type: "single",
          title: "c",
          score: 5,
          options: [{ id: "o1", text: "x" }, { id: "o2", text: "y" }],
          answer: "o1",
        },
        {
          id: "q-four",
          type: "single",
          title: "d",
          score: 5,
          options: [{ id: "o1", text: "x" }, { id: "o2", text: "y" }],
          answer: "o1",
        },
        { id: "sec-app", type: "section", title: "应用" },
        { id: "q-five", type: "fill", title: "e", score: 5, answer: ["x"] },
        { id: "q-six", type: "fill", title: "f", score: 5, answer: ["y"] },
        { id: "q-seven", type: "short", title: "g", score: 5, maxLength: 100 },
        {
          id: "q-eight",
          type: "short",
          title: "h",
          score: 5,
          maxLength: 100,
          knowledgePoint: "kp-vertex",
        },
      ],
      [{ id: "kp-open", name: "开口方向" }, { id: "kp-vertex", name: "顶点坐标" }],
    );
    const deviation = compareWithBlueprint(blueprint, {
      items: schema.items,
      totalScore: schema.meta.totalScore ?? 0,
      objectives: schema.meta.objectives,
    });
    expect(deviation).toMatchObject({ countDelta: 0, scoreDelta: 0, isExact: true });
    expect(deviation.missingKnowledgePoints).toEqual([]);
  });

  it("少出两题、总分少 10、知识点缺一个：偏差如实给出", () => {
    const schema = quiz(
      [
        {
          id: "q-one",
          type: "single",
          title: "a",
          score: 5,
          options: [{ id: "o1", text: "x" }, { id: "o2", text: "y" }],
          answer: "o1",
          knowledgePoint: "kp-open",
        },
        { id: "q-two", type: "fill", title: "b", score: 5, answer: ["x"] },
        { id: "q-three", type: "short", title: "c", score: 5, knowledgePoint: "kp-disc", maxLength: 100 },
      ],
      [
        { id: "kp-open", name: "开口方向" },
        { id: "kp-vertex", name: "顶点坐标" },
        { id: "kp-disc", name: "判别式" },
      ],
      30,
    );
    const deviation = compareWithBlueprint(blueprint, {
      items: schema.items,
      totalScore: schema.meta.totalScore ?? 0,
      objectives: schema.meta.objectives,
    });
    expect(deviation.countDelta).toBe(-5);
    expect(deviation.scoreDelta).toBe(-10);
    expect(deviation.typeMixDelta).toMatchObject({ single: -3, fill: -1, short: -1 });
    expect(deviation.missingKnowledgePoints).toEqual(["kp-vertex"]);
    expect(deviation.extraKnowledgePoints).toEqual(["kp-disc"]);
    expect(deviation.isExact).toBe(false);
  });

  it("分节不算题量（蓝图说的是题目数）", () => {
    const schema = quiz([{ id: "sec-only", type: "section", title: "只有分节" }], [], 0);
    const deviation = compareWithBlueprint(blueprint, {
      items: schema.items,
      totalScore: schema.meta.totalScore ?? 0,
      objectives: schema.meta.objectives,
    });
    expect(deviation.countDelta).toBe(-8);
  });

  it("配额未兑现：列出 (知识点, 题型) 的计划数与实际数，并判为不精确", () => {
    const withQuota = blueprintSchema.parse(
      blueprintJson({ quotas: [{ knowledgePoint: "kp-open", type: "short", count: 1 }] }),
    );
    const schema = quiz([
      {
        id: "q-one",
        type: "single",
        title: "a",
        score: 5,
        options: [{ id: "o1", text: "x" }, { id: "o2", text: "y" }],
        answer: "o1",
        knowledgePoint: "kp-open",
      },
    ]);
    const deviation = compareWithBlueprint(withQuota, {
      items: schema.items,
      totalScore: schema.meta.totalScore ?? 0,
      objectives: schema.meta.objectives,
    });
    expect(deviation.quotaMismatches).toEqual([
      { knowledgePoint: "kp-open", type: "short", planned: 1, actual: 0 },
    ]);
    expect(deviation.isExact).toBe(false);
  });

  it("配额兑现后不再产生配额差异", () => {
    const withQuota = blueprintSchema.parse(
      blueprintJson({ quotas: [{ knowledgePoint: "kp-open", type: "short", count: 1 }] }),
    );
    const schema = quiz(
      [
        { id: "q-seven", type: "short", title: "g", score: 5, maxLength: 100, knowledgePoint: "kp-open" },
      ],
      [{ id: "kp-open", name: "开口方向" }],
    );
    const deviation = compareWithBlueprint(withQuota, {
      items: schema.items,
      totalScore: schema.meta.totalScore ?? 0,
      objectives: schema.meta.objectives,
    });
    expect(deviation.quotaMismatches).toEqual([]);
  });

  it("分节对账：题量按位置比，解答题里混入填空题会被指出", () => {
    const withSections = blueprintSchema.parse({
      ...blueprintJson(),
      sections: [
        { title: "一、填空题", count: 3 },
        { title: "二、解答题", count: 2 },
      ],
      totalCount: 5,
      typeMix: { fill: 3, short: 2 },
      totalScore: 25,
    });
    const schema = quiz(
      [
        { id: "sec-fill", type: "section", title: "一、填空题" },
        { id: "q-fill-1", type: "fill", title: "a", score: 5, answer: ["x"] },
        { id: "q-fill-2", type: "fill", title: "b", score: 5, answer: ["y"] },
        { id: "sec-answer", type: "section", title: "二、解答题" },
        { id: "q-short-1", type: "short", title: "c", score: 5, maxLength: 100 },
        { id: "q-fill-3", type: "fill", title: "d", score: 5, answer: ["z"] },
      ],
      [],
      25,
    );
    const deviation = compareWithBlueprint(withSections, {
      items: schema.items,
      totalScore: schema.meta.totalScore ?? 0,
      objectives: schema.meta.objectives,
    });

    // 填空题计划 3 道、实际只有 2 道；解答题计划 2、实际 2（题量对，但里面混了填空）。
    expect(deviation.sectionMismatches).toEqual([
      { title: "一、填空题", planned: 3, actual: 2, actualTitle: "一、填空题" },
    ]);
    expect(deviation.sectionTypeMismatches).toEqual([
      { section: "二、解答题", itemId: "q-fill-3", type: "fill", expected: ["short"] },
    ]);
    expect(deviation.isExact).toBe(false);
  });
});

describe("蓝图与单题自动配图资格判定（#5）", () => {
  const mixedBlueprint = blueprintSchema.parse({
    title: "高三数学综合模拟测验",
    kind: "quiz",
    sections: [{ title: "综合", count: 8 }],
    totalCount: 8,
    typeMix: { single: 6, short: 2 },
    totalScore: 40,
    knowledgePoints: [
      { id: "kp-solid", name: "立体几何与空间角" },
      { id: "kp-conic", name: "椭圆与双曲线" },
      { id: "kp-complex", name: "复数四则运算" },
      { id: "kp-binomial", name: "二项式定理" },
      { id: "kp-set", name: "集合与常用逻辑用语" },
      { id: "kp-seq", name: "等差与等比数列" },
      { id: "kp-piece-eval", name: "分段函数求值" },
      { id: "kp-piece-graph", name: "分段函数图像与交点" },
    ],
  });

  it("blueprintSchema 校验 figurePlan 引用合法性与唯一性", () => {
    const valid = blueprintSchema.parse({
      ...mixedBlueprint,
      figurePlan: [{ knowledgePoint: "kp-solid", enabled: false, reason: "手动关闭" }],
    });
    expect(valid.figurePlan).toHaveLength(1);

    const unknownKp = blueprintSchema.safeParse({
      ...mixedBlueprint,
      figurePlan: [{ knowledgePoint: "kp-missing", enabled: true }],
    });
    expect(unknownKp.success).toBe(false);

    const duplicateKp = blueprintSchema.safeParse({
      ...mixedBlueprint,
      figurePlan: [
        { knowledgePoint: "kp-solid", enabled: true },
        { knowledgePoint: "kp-solid", enabled: false },
      ],
    });
    expect(duplicateKp.success).toBe(false);
  });

  it("assessBlueprintFigureEligibility 精准区分可配图考点与纯代数考点", () => {
    const result = assessBlueprintFigureEligibility(mixedBlueprint);
    const byId = new Map(result.items.map((entry) => [entry.knowledgePoint, entry]));

    expect(byId.get("kp-solid")).toMatchObject({ recommended: true, enabled: true, templateHint: "M08" });
    expect(byId.get("kp-conic")).toMatchObject({ recommended: true, enabled: true, templateHint: "M05" });
    expect(byId.get("kp-piece-graph")).toMatchObject({ recommended: true, enabled: true, templateHint: "M02" });

    expect(byId.get("kp-complex")).toMatchObject({ recommended: false, enabled: false });
    expect(byId.get("kp-binomial")).toMatchObject({ recommended: false, enabled: false });
    expect(byId.get("kp-set")).toMatchObject({ recommended: false, enabled: false });
    expect(byId.get("kp-seq")).toMatchObject({ recommended: false, enabled: false });
    expect(byId.get("kp-piece-eval")).toMatchObject({ recommended: false, enabled: false });

    expect(result.eligibleCount).toBe(3);
    expect(result.enabledCount).toBe(3);
  });

  it("assessBlueprintFigureEligibility 尊重教师在 figurePlan 中的手动开关且问卷恒关闭", () => {
    const toggled = blueprintSchema.parse({
      ...mixedBlueprint,
      figurePlan: [
        { knowledgePoint: "kp-solid", enabled: false },
        { knowledgePoint: "kp-complex", enabled: true },
      ],
    });
    const result = assessBlueprintFigureEligibility(toggled);
    const byId = new Map(result.items.map((entry) => [entry.knowledgePoint, entry]));
    expect(byId.get("kp-solid")?.recommended).toBe(true);
    expect(byId.get("kp-solid")?.enabled).toBe(false);
    expect(byId.get("kp-complex")?.recommended).toBe(false);
    expect(byId.get("kp-complex")?.enabled).toBe(true);

    const survey = blueprintSchema.parse({
      title: "满意度问卷",
      kind: "survey",
      sections: [{ title: "反馈", count: 2 }],
      totalCount: 2,
      typeMix: { scale: 2 },
      totalScore: 0,
      knowledgePoints: [{ id: "kp-solid", name: "立体几何满意度" }],
    });
    const surveyResult = assessBlueprintFigureEligibility(survey);
    expect(surveyResult.eligibleCount).toBe(0);
    expect(surveyResult.enabledCount).toBe(0);
  });

  it("assessItemFigureEligibility 区分几何/函数图像/理化实验 vs 纯代数计算与文字题", () => {
    const form = formSchema.parse({
      meta: { version: 1, kind: "quiz", title: "测验", objectives: [], totalScore: 50 },
      items: [
        {
          id: "q_solid",
          type: "short",
          title: "在三棱锥 $P-ABC$ 中，$PA \\perp$ 底面 $ABC$，求二面角大小。",
          score: 10,
          knowledgePoint: "kp-solid",
        },
        {
          id: "q_physics",
          type: "single",
          title: "质量为 $m$ 的滑块静止在倾角为 $30^\\circ$ 的斜面上，求受力分析中的摩擦力。",
          score: 5,
          options: [
            { id: "a", text: "1" },
            { id: "b", text: "2" },
          ],
          answer: "a",
        },
        {
          id: "q_chem",
          type: "single",
          title: "实验室用蒸馏装置分离乙醇与水混合物时，冷凝水的进出方向是？",
          score: 5,
          options: [
            { id: "a", text: "下进上出" },
            { id: "b", text: "上进下出" },
          ],
          answer: "a",
        },
        {
          id: "q_complex",
          type: "single",
          title: "已知复数 $z = \\frac{1+i}{1-i}$，则 $|z|$ 等于？",
          score: 5,
          knowledgePoint: "kp-complex",
          options: [
            { id: "a", text: "1" },
            { id: "b", text: "2" },
          ],
          answer: "a",
        },
        {
          id: "q_binomial",
          type: "fill",
          title: "在 $(2x-1)^5$ 的二项展开式中，$x^3$ 的系数为？",
          score: 5,
          knowledgePoint: "kp-binomial",
          answer: ["80"],
        },
        {
          id: "q_set",
          type: "single",
          title: "已知集合 $A=\\{1,2,3\\}, B=\\{2,3,4\\}$，则 $A\\cap B=$？",
          score: 5,
          knowledgePoint: "kp-set",
          options: [
            { id: "a", text: "{2,3}" },
            { id: "b", text: "{1,4}" },
          ],
          answer: "a",
        },
        {
          id: "q_seq",
          type: "fill",
          title: "已知等差数列 $\\{a_n\\}$ 中 $a_1=2, a_5=10$，求前 5 项和 $S_5$。",
          score: 5,
          knowledgePoint: "kp-seq",
          answer: ["30"],
        },
        {
          id: "q_piece_eval",
          type: "fill",
          title: "已知分段函数 $f(x)=\\begin{cases} x+1, x\\le 0 \\\\ 2^x, x>0 \\end{cases}$，则 $f(f(-1))=$？",
          score: 5,
          knowledgePoint: "kp-piece-eval",
          answer: ["1"],
        },
        {
          id: "q_piece_graph",
          type: "single",
          title: "画出分段函数 $f(x)$ 的图像，求它与直线 $y=k$ 的交点个数。",
          score: 5,
          knowledgePoint: "kp-piece-graph",
          options: [
            { id: "a", text: "1" },
            { id: "b", text: "2" },
          ],
          answer: "a",
        },
        {
          id: "sec_1",
          type: "section",
          title: "一、立体几何",
        },
      ],
    });

    const byId = new Map(form.items.map((item) => [item.id, item]));
    expect(assessItemFigureEligibility(byId.get("q_solid")!, mixedBlueprint)).toMatchObject({
      eligible: true,
      templateHint: "M08",
    });
    expect(assessItemFigureEligibility(byId.get("q_physics")!)).toMatchObject({
      eligible: true,
      templateHint: "P03",
    });
    expect(assessItemFigureEligibility(byId.get("q_chem")!)).toMatchObject({
      eligible: true,
      templateHint: "C02",
    });
    expect(assessItemFigureEligibility(byId.get("q_piece_graph")!, mixedBlueprint)).toMatchObject({
      eligible: true,
      templateHint: "M02",
    });

    expect(assessItemFigureEligibility(byId.get("q_complex")!, mixedBlueprint).eligible).toBe(false);
    expect(assessItemFigureEligibility(byId.get("q_binomial")!, mixedBlueprint).eligible).toBe(false);
    expect(assessItemFigureEligibility(byId.get("q_set")!, mixedBlueprint).eligible).toBe(false);
    expect(assessItemFigureEligibility(byId.get("q_seq")!, mixedBlueprint).eligible).toBe(false);
    expect(assessItemFigureEligibility(byId.get("q_piece_eval")!, mixedBlueprint).eligible).toBe(false);
    expect(assessItemFigureEligibility(byId.get("sec_1")!, mixedBlueprint).eligible).toBe(false);

    // 蓝图显式关闭某考点时，即便题干含立体几何词也服从蓝图开关
    const disabledSolid = blueprintSchema.parse({
      ...mixedBlueprint,
      figurePlan: [{ knowledgePoint: "kp-solid", enabled: false }],
    });
    expect(assessItemFigureEligibility(byId.get("q_solid")!, disabledSolid).eligible).toBe(false);
  });

  it("Round 2 回归：纯求值与集合元素个数意图优先排除，不被「二次函数」关键词误判可配图（Major #4）", () => {
    const form = formSchema.parse({
      meta: { version: 1, kind: "quiz", title: "二次函数专项", objectives: [], totalScore: 20 },
      items: [
        {
          id: "q_quad_eval",
          type: "fill",
          title: "已知二次函数 $f(x)=x^2+1$，求 $f(2)$",
          score: 5,
          answer: ["5"],
        },
        {
          id: "q_quad_set",
          type: "fill",
          title: "求以二次函数零点组成的集合的元素个数",
          score: 5,
          answer: ["2"],
        },
        {
          id: "q_quad_graph",
          type: "single",
          title: "已知二次函数 $f(x)=x^2-4x+3$，求其顶点坐标与开口方向",
          score: 5,
          options: [
            { id: "a", text: "(2,-1)，向上" },
            { id: "b", text: "(-2,-1)，向下" },
          ],
          answer: "a",
        },
        {
          id: "q_quad_explicit",
          type: "single",
          title: "如图，已知二次函数 $f(x)=x^2+1$，求 $f(2)$",
          score: 5,
          options: [
            { id: "a", text: "5" },
            { id: "b", text: "3" },
          ],
          answer: "a",
        },
      ],
    });
    const byId = new Map(form.items.map((item) => [item.id, item]));
    expect(assessItemFigureEligibility(byId.get("q_quad_eval")!).eligible).toBe(false);
    expect(assessItemFigureEligibility(byId.get("q_quad_set")!).eligible).toBe(false);
    expect(assessItemFigureEligibility(byId.get("q_quad_graph")!)).toMatchObject({
      eligible: true,
      templateHint: "M01",
    });
    expect(assessItemFigureEligibility(byId.get("q_quad_explicit")!)).toMatchObject({
      eligible: true,
      templateHint: "M01",
    });
  });
});

/* --------------------------- 逐题规格（第一阶段） --------------------------- */

interface ItemSpecOverrides {
  readonly number?: number;
  readonly section?: number;
  readonly type?: "single" | "multi" | "fill" | "number" | "short";
  readonly knowledgePoint?: string;
  readonly difficulty?: "basic" | "standard" | "comprehensive" | "advanced";
  readonly score?: number;
  readonly action?: string;
}

function itemSpec(overrides: ItemSpecOverrides = {}): Record<string, unknown> {
  return {
    number: 1,
    section: 1,
    score: 4,
    type: "single",
    knowledgePoint: "kp-open",
    difficulty: "basic",
    action: "读顶点式说出开口方向",
    ...overrides,
  };
}

const ITEM_SPECS = [
  itemSpec({ number: 1 }),
  itemSpec({ number: 2, knowledgePoint: "kp-vertex" }),
  itemSpec({ number: 3 }),
  itemSpec({ number: 4, knowledgePoint: "kp-vertex", difficulty: "standard" }),
  itemSpec({ number: 5, section: 2, type: "fill", difficulty: "standard" }),
  itemSpec({ number: 6, section: 2, type: "fill", knowledgePoint: "kp-vertex", difficulty: "standard" }),
  itemSpec({ number: 7, section: 2, type: "short", score: 8, difficulty: "comprehensive" }),
  itemSpec({
    number: 8,
    section: 2,
    type: "short",
    score: 8,
    knowledgePoint: "kp-vertex",
    difficulty: "advanced",
  }),
];

function blueprintWithItems(
  mutate: (items: Record<string, unknown>[]) => void = () => undefined,
): Record<string, unknown> {
  const items = ITEM_SPECS.map((spec) => ({ ...spec }));
  mutate(items);
  return blueprintJson({
    difficultyMix: { basic: 3, standard: 3, comprehensive: 1, advanced: 1 },
    items,
  });
}

function issueMessages(value: unknown): readonly string[] {
  return blueprintIssues(value).map((issue) => issue.message);
}

describe("blueprintSchema · 逐题规格", () => {
  it("完整且自洽的逐题规格被接受", () => {
    const parsed = blueprintSchema.parse(blueprintWithItems());
    expect(parsed.items).toHaveLength(8);
    expect(parsed.items?.[7]?.difficulty).toBe("advanced");
  });

  it("题号缺一道 → 点名缺第几题", () => {
    const messages = issueMessages(
      blueprintWithItems((items) => {
        items.splice(2, 1);
      }),
    );
    expect(messages.join("\n")).toContain("缺少第 3 题");
  });

  it("某节题量与分节承诺不符 → 点名节号与两边题数", () => {
    const messages = issueMessages(
      blueprintWithItems((items) => {
        const target = items[4];
        if (target !== undefined) target["section"] = 1;
      }),
    );
    expect(messages.join("\n")).toContain("第 2 节「应用」承诺 4 题，逐题规格写了 3 题");
  });

  it("题型分布对不上 → 点名题型与两边道数", () => {
    const messages = issueMessages(
      blueprintWithItems((items) => {
        const target = items[4];
        if (target !== undefined) target["type"] = "single";
      }),
    );
    expect(messages.join("\n")).toContain("逐题规格里填空 1 道 ≠ 题型分布 2 道");
  });

  it("分值合计对不上总分 → 拒绝并给出两边数字", () => {
    const messages = issueMessages(
      blueprintWithItems((items) => {
        const target = items[7];
        if (target !== undefined) target["score"] = 4;
      }),
    );
    expect(messages.join("\n")).toContain("逐题规格分值合计 36 ≠ 总分 40");
  });

  it("难度档题数对不上 → 点名档位", () => {
    const messages = issueMessages(
      blueprintWithItems((items) => {
        const target = items[7];
        if (target !== undefined) target["difficulty"] = "comprehensive";
      }),
    );
    expect(messages.join("\n")).toContain("「压轴」0 道 ≠ 难度分布 1 道");
  });

  it("配额没有在逐题规格里兑现 → 点名知识点与题型", () => {
    const blueprint = blueprintJson({
      difficultyMix: { basic: 3, standard: 3, comprehensive: 1, advanced: 1 },
      quotas: [{ knowledgePoint: "kp-open", type: "short", count: 2 }],
      items: ITEM_SPECS,
    });
    expect(issueMessages(blueprint).join("\n")).toContain(
      "「开口方向 · 简答」2 道，逐题规格只写了 1 道",
    );
  });

  it("分节标题写明题型时逐题规格不许排错节", () => {
    const blueprint = blueprintJson({
      sections: [
        { title: "单选题", count: 4 },
        { title: "解答题", count: 4 },
      ],
      difficultyMix: { basic: 3, standard: 3, comprehensive: 1, advanced: 1 },
      items: ITEM_SPECS,
    });
    expect(issueMessages(blueprint).join("\n")).toContain(
      "第 5 题是填空，但第 2 节「解答题」只能放简答",
    );
  });

  it("关键动作为空 → 逐条点名第几题（补全骨架后必须先写动作）", () => {
    const messages = issueMessages(
      blueprintWithItems((items) => {
        const target = items[0];
        if (target !== undefined) target["action"] = "";
      }),
    );
    expect(messages.join("\n")).toContain("第 1 题：关键动作至少要写清楚学生要做什么");
  });

  it("没有逐题规格的旧蓝图照旧通过（可选字段不改变旧语义）", () => {
    expect(blueprintSchema.safeParse(blueprintJson()).success).toBe(true);
    expect(blueprintIssues(blueprintJson())).toEqual([]);
  });

  it("问卷带逐题规格 → 明确要求整份省略（问卷没有分值语义）", () => {
    const messages = issueMessages(
      blueprintJson({
        kind: "survey",
        typeMix: { short: 8 },
        totalScore: 0,
        items: ITEM_SPECS,
      }),
    );
    expect(messages.join("\n")).toContain("问卷没有分值语义，逐题规格请整份省略 items");
  });
});

describe("defaultItemSpecs", () => {
  it("多种题量和总分下，逐题分值均为允许范围内的整数且总分不变", () => {
    for (const totalCount of [2,3,7,20,100]) {
      for (const totalScore of [0,1,totalCount,totalCount * 4 + 1,totalCount * 99,totalCount * 100]) {
        const plan = {
          title:"混合练习", kind:"quiz", totalCount, totalScore, typeMix:{single:1,short:totalCount-1},
          sections:[{title:"练习",count:totalCount}], knowledgePoints:[{id:"kp_a",name:"计算"}],
        } as const;
        for (const score of [undefined,0,3,100,101]) {
          const rows = defaultItemSpecs(plan, type => type === "single" ? score : undefined);
          expect(rows.length).toBe(totalCount);
          if (totalScore >= totalCount) expect(rows.every(row => row.score >= 1)).toBe(true);
          expect(rows.every(row => Number.isInteger(row.score) && row.score >= 0 && row.score <= 100)).toBe(true);
          expect(rows.reduce((sum,row) => sum + row.score,0)).toBe(totalScore);
        }
      }
    }
  });
  it("按章节、题型、难度摊开骨架，关键动作留空", () => {
    const blueprint = blueprintSchema.parse(
      blueprintJson({ difficultyMix: { basic: 3, standard: 3, comprehensive: 1, advanced: 1 } }),
    );
    const specs = defaultItemSpecs(blueprint);
    expect(specs).toHaveLength(8);
    expect(specs.every((spec) => spec.action === "")).toBe(true);
    expect(specs.map((spec) => spec.section)).toEqual([1, 1, 1, 1, 2, 2, 2, 2]);
    expect(specs.map((spec) => spec.difficulty)).toEqual([
      "basic",
      "basic",
      "basic",
      "standard",
      "standard",
      "standard",
      "comprehensive",
      "advanced",
    ]);
    expect(specs.reduce((sum, spec) => sum + spec.score, 0)).toBe(40);
    expect(specs.filter((spec) => spec.type === "short")).toHaveLength(2);
  });

  it("补上关键动作后整份蓝图通过校验", () => {
    const blueprint = blueprintSchema.parse(
      blueprintJson({ difficultyMix: { basic: 3, standard: 3, comprehensive: 1, advanced: 1 } }),
    );
    const items = defaultItemSpecs(blueprint).map((spec, index) => ({
      ...spec,
      action: `完成第 ${String(index + 1)} 题的关键动作`,
    }));
    const parsed = blueprintSchema.safeParse({
      ...blueprintJson({ difficultyMix: { basic: 3, standard: 3, comprehensive: 1, advanced: 1 } }),
      items,
    });
    expect(parsed.success).toBe(true);
  });

  it("没有知识点时摊不出规格", () => {
    const blueprint = blueprintSchema.parse(blueprintJson({ knowledgePoints: [] }));
    expect(defaultItemSpecs(blueprint)).toEqual([]);
  });
});

describe("compareWithBlueprint · 逐题规格对账", () => {
  function formOf(items: readonly Record<string, unknown>[]): {
    items: ReturnType<typeof formSchema.parse>["items"];
    totalScore: number;
  } {
    const form = formSchema.parse({
      meta: { version: 1, kind: "quiz", title: "二次函数入门测验", objectives: [], totalScore: 40 },
      items,
    });
    return { items: form.items, totalScore: 40 };
  }

  const cleanForm: readonly Record<string, unknown>[] = [
    { id: "sec1", type: "section", title: "基础" },
    {
      id: "q01",
      type: "single",
      title: "第 1 题",
      score: 4,
      knowledgePoint: "kp-open",
      options: [
        { id: "a", text: "1" },
        { id: "b", text: "2" },
      ],
      answer: "a",
    },
    {
      id: "q02",
      type: "single",
      title: "第 2 题",
      score: 4,
      knowledgePoint: "kp-vertex",
      options: [
        { id: "a", text: "1" },
        { id: "b", text: "2" },
      ],
      answer: "a",
    },
    {
      id: "q03",
      type: "single",
      title: "第 3 题",
      score: 4,
      knowledgePoint: "kp-open",
      options: [
        { id: "a", text: "1" },
        { id: "b", text: "2" },
      ],
      answer: "a",
    },
    {
      id: "q04",
      type: "single",
      title: "第 4 题",
      score: 4,
      knowledgePoint: "kp-vertex",
      options: [
        { id: "a", text: "1" },
        { id: "b", text: "2" },
      ],
      answer: "a",
    },
    { id: "sec2", type: "section", title: "应用" },
    { id: "q05", type: "fill", title: "第 5 题", score: 4, knowledgePoint: "kp-open", answer: ["1"] },
    { id: "q06", type: "fill", title: "第 6 题", score: 4, knowledgePoint: "kp-vertex", answer: ["1"] },
    { id: "q07", type: "short", title: "第 7 题", score: 8, knowledgePoint: "kp-open", explanation: "参考解析" },
    { id: "q08", type: "short", title: "第 8 题", score: 8, knowledgePoint: "kp-vertex", explanation: "参考解析" },
  ];

  it("逐题全部兑现时 itemMismatches 为空、isExact 为真", () => {
    const blueprint = blueprintSchema.parse(blueprintWithItems());
    const form = formOf(cleanForm);
    const deviation = compareWithBlueprint(blueprint, {
      items: form.items,
      totalScore: 40,
      objectives: blueprint.knowledgePoints,
    });
    expect(deviation.itemMismatches).toEqual([]);
    expect(deviation.isExact).toBe(true);
  });

  it("第 4 题分值被改 → 点名题号、字段 id 与两边数字", () => {
    const blueprint = blueprintSchema.parse(blueprintWithItems());
    const form = formOf(cleanForm.map((item) => (item["id"] === "q04" ? { ...item, score: 5 } : item)));
    const deviation = compareWithBlueprint(blueprint, {
      items: form.items,
      totalScore: 40,
      objectives: blueprint.knowledgePoints,
    });
    expect(deviation.isExact).toBe(false);
    expect(deviation.itemMismatches).toHaveLength(1);
    expect(deviation.itemMismatches[0]).toMatchObject({ number: 4, itemId: "q04", missing: false });
    expect(deviation.itemMismatches[0]?.reasons.join("；")).toContain("分值是 5，规格要求 4");
  });

  it("第 6 题题型与考点都不对 → 两条理由都列出", () => {
    const blueprint = blueprintSchema.parse(blueprintWithItems());
    const form = formOf(
      cleanForm.map((item) =>
        item["id"] === "q06"
          ? { ...item, type: "number", answer: { value: 1, tolerance: 0 }, knowledgePoint: "kp-open" }
          : item,
      ),
    );
    const deviation = compareWithBlueprint(blueprint, {
      items: form.items,
      totalScore: 40,
      objectives: blueprint.knowledgePoints,
    });
    const target = deviation.itemMismatches.find((entry) => entry.number === 6);
    expect(target?.reasons.join("；")).toContain("题型是数值，规格要求填空");
    expect(target?.reasons.join("；")).toContain("主考点是开口方向，规格要求顶点坐标");
  });

  it("成品少一题 → 缺失题号被点名且 itemId 为空", () => {
    const blueprint = blueprintSchema.parse(blueprintWithItems());
    const form = formOf(cleanForm.filter((item) => item["id"] !== "q08"));
    const deviation = compareWithBlueprint(blueprint, {
      items: form.items,
      totalScore: 40,
      objectives: blueprint.knowledgePoints,
    });
    expect(
      deviation.itemMismatches.some(
        (entry) => entry.number === 8 && entry.missing && entry.itemId === "",
      ),
    ).toBe(true);
  });

  it("旧蓝图没有逐题规格时 itemMismatches 恒为空（老口径不变）", () => {
    const blueprint = blueprintSchema.parse(blueprintJson());
    const form = formOf(cleanForm);
    const deviation = compareWithBlueprint(blueprint, {
      items: form.items,
      totalScore: 40,
      objectives: blueprint.knowledgePoints,
    });
    expect(deviation.itemMismatches).toEqual([]);
  });

  it("blueprintIssues 不对已带题号的消息重复加前缀", () => {
    const messages = issueMessages(
      blueprintWithItems((items) => {
        const second = items[1];
        const third = items[2];
        const fifth = items[4];
        if (second !== undefined) second["section"] = 9;
        if (third !== undefined) third["knowledgePoint"] = "kp_missing";
        if (fifth !== undefined) fifth["type"] = "single";
      }),
    );
    const joined = messages.join("\n");
    expect(joined).toContain("第 2 题指向第 9 节");
    expect(joined).toContain("第 3 题的主考点已删除，请重新选择");
    expect(joined).not.toContain("kp_missing");
    expect(joined).not.toContain("第 2 题：第 2 题");
    expect(joined).not.toContain("第 3 题：第 3 题");

    const sectionMismatch = issueMessages(
      blueprintJson({
        sections: [
          { title: "单选题", count: 4 },
          { title: "解答题", count: 4 },
        ],
        difficultyMix: { basic: 3, standard: 3, comprehensive: 1, advanced: 1 },
        items: ITEM_SPECS,
      }),
    ).join("\n");
    expect(sectionMismatch).toContain("第 5 题是填空，但第 2 节「解答题」只能放简答");
    expect(sectionMismatch).not.toContain("第 5 题：第 5 题");
  });

  it("materialRequiresFigure 与 stemReferencesFigure 正确识别配图需求与题干引图", () => {
    expect(materialRequiresFigure(undefined)).toBe(false);
    expect(materialRequiresFigure("   ")).toBe(false);
    expect(materialRequiresFigure("4 组磁通量随时间变化数据表")).toBe(false);
    expect(materialRequiresFigure("无需配图，只给文字与表格")).toBe(false);
    expect(materialRequiresFigure("给出导轨与导体棒装置示意图")).toBe(true);
    expect(materialRequiresFigure("抛物线函数图像")).toBe(true);
    expect(materialRequiresFigure("请附空间线框图")).toBe(true);

    expect(stemReferencesFigure("如图所示，两平行导轨水平放置")).toBe(true);
    expect(stemReferencesFigure("见图，判断电流方向")).toBe(true);
    expect(stemReferencesFigure("已知二次函数 y=x^2-2x，求顶点坐标")).toBe(false);
  });

  it("assessItemFigureEligibility 支持传入逐题规格 material，且仍尊重 figurePlan 关闭开关", () => {
    const bp = blueprintSchema.parse(
      blueprintJson({
        knowledgePoints: [{ id: "kp_em", name: "电磁学文字计算" }],
      }),
    );
    const item = {
      id: "q_mat_1",
      type: "single",
      title: "根据所给条件求电阻两端的电压",
      required: true,
      score: 5,
      knowledgePoint: "kp_em",
      options: [
        { id: "a", text: "2 V" },
        { id: "b", text: "4 V" },
      ],
      answer: "a",
    } as const;
    expect(assessItemFigureEligibility(item, bp).eligible).toBe(false);

    const eligibleWithSpec = assessItemFigureEligibility(item, bp, {
      number: 1,
      section: 1,
      score: 5,
      type: "single",
      knowledgePoint: "kp_em",
      difficulty: "basic",
      action: "读取导轨位置并计算感应电压",
      material: "平行金属导轨与导体棒磁场示意图",
    });
    expect(eligibleWithSpec.eligible).toBe(true);
    expect(eligibleWithSpec.templateHint).toBe("P08");

    const disabledBp = blueprintSchema.parse({
      ...bp,
      figurePlan: [{ knowledgePoint: "kp_em", enabled: false, reason: "手动关闭" }],
    });
    expect(
      assessItemFigureEligibility(item, disabledBp, {
        number: 1,
        section: 1,
        score: 5,
        type: "single",
        knowledgePoint: "kp_em",
        difficulty: "basic",
        action: "读取导轨位置并计算感应电压",
        material: "平行金属导轨与导体棒磁场示意图",
      }).eligible,
    ).toBe(false);
  });

  it("电磁感应 8 题逐题规格蓝图通过校验且 compareWithBlueprint 精准定位对齐与偏差", () => {
    const physicsBlueprint = blueprintSchema.parse({
      title: "高三电磁感应专项测验",
      kind: "quiz",
      sections: [
        { title: "一、选择题", count: 4 },
        { title: "二、填空题", count: 2 },
        { title: "三、解答题", count: 2 },
      ],
      totalCount: 8,
      typeMix: { single: 4, fill: 2, short: 2 },
      totalScore: 40,
      knowledgePoints: [
        { id: "kp_flux", name: "磁通量与法拉第定律" },
        { id: "kp_lenz", name: "楞次定律与辨错" },
        { id: "kp_rod", name: "导轨切割与能量转化" },
      ],
      difficultyMix: { basic: 3, standard: 3, comprehensive: 1, advanced: 1 },
      items: [
        { number: 1, section: 1, score: 4, type: "single", knowledgePoint: "kp_flux", difficulty: "basic", action: "判断穿过闭合线圈的磁通量是否发生变化" },
        { number: 2, section: 1, score: 4, type: "single", knowledgePoint: "kp_lenz", difficulty: "basic", action: "用楞次定律判定感应电流方向" },
        { number: 3, section: 1, score: 4, type: "single", knowledgePoint: "kp_lenz", difficulty: "basic", action: "辨别给定推导中的错误假设并定位出错步骤", pitfall: "忽略原磁场减弱时的阻碍方向" },
        { number: 4, section: 1, score: 4, type: "single", knowledgePoint: "kp_flux", difficulty: "standard", action: "结合分段磁感应强度图像比较不同时段感应电动势大小", material: "给出分段 B-t 变化图像" },
        { number: 5, section: 2, score: 4, type: "fill", knowledgePoint: "kp_flux", difficulty: "standard", action: "从实验记录表读取各时段磁通量并计算平均电动势", material: "4 组磁通量随时间变化数据表" },
        { number: 6, section: 2, score: 4, type: "fill", knowledgePoint: "kp_rod", difficulty: "standard", action: "写出闭合回路中安培力与速度的定量关系", material: "导轨棒实验装置示意图" },
        { number: 7, section: 3, score: 8, type: "short", knowledgePoint: "kp_rod", difficulty: "comprehensive", action: "联立闭合回路条件与动力学方程求稳定速度", material: "两平行导轨在左侧通过定值电阻连成闭合回路的示意图", rubric: "电动势 2 分，电流与安培力 3 分，能量守恒 3 分" },
        { number: 8, section: 3, score: 8, type: "short", knowledgePoint: "kp_flux", difficulty: "advanced", action: "根据实验记录自行建立恒速下功率与速度模型并排除备选假设", material: "5 组恒速拉动固定线圈记录的数据表", rubric: "建立关系 3 分，排除错误模型 3 分，成立条件 2 分" },
      ],
    });
    expect(physicsBlueprint.items).toHaveLength(8);

    const exactForm = formOf([
      { id: "sec_1", type: "section", title: "一、选择题" },
      { id: "p_01", type: "single", title: "第 1 题", score: 4, knowledgePoint: "kp_flux", options: [{ id: "a", text: "A" }, { id: "b", text: "B" }], answer: "a" },
      { id: "p_02", type: "single", title: "第 2 题", score: 4, knowledgePoint: "kp_lenz", options: [{ id: "a", text: "A" }, { id: "b", text: "B" }], answer: "a" },
      { id: "p_03", type: "single", title: "第 3 题", score: 4, knowledgePoint: "kp_lenz", options: [{ id: "a", text: "A" }, { id: "b", text: "B" }], answer: "a" },
      { id: "p_04", type: "single", title: "第 4 题", score: 4, knowledgePoint: "kp_flux", options: [{ id: "a", text: "A" }, { id: "b", text: "B" }], answer: "a" },
      { id: "sec_2", type: "section", title: "二、填空题" },
      { id: "p_05", type: "fill", title: "第 5 题", score: 4, knowledgePoint: "kp_flux", answer: ["0.4"] },
      { id: "p_06", type: "fill", title: "第 6 题", score: 4, knowledgePoint: "kp_rod", answer: ["2"] },
      { id: "sec_3", type: "section", title: "三、解答题" },
      { id: "p_07", type: "short", title: "第 7 题", score: 8, knowledgePoint: "kp_rod", explanation: "分步解析" },
      { id: "p_08", type: "short", title: "第 8 题", score: 8, knowledgePoint: "kp_flux", explanation: "分步解析" },
    ]);
    const aligned = compareWithBlueprint(physicsBlueprint, {
      items: exactForm.items,
      totalScore: 40,
      objectives: physicsBlueprint.knowledgePoints,
    });
    expect(aligned.isExact).toBe(true);
    expect(aligned.itemMismatches).toEqual([]);

    // 模拟第 6 题错落入解答题且第 7 题分值被改为 6
    const drifted = formOf([
      ...exactForm.items.slice(0, 7),
      { id: "sec_3", type: "section", title: "三、解答题" },
      { id: "p_06", type: "fill", title: "第 6 题", score: 4, knowledgePoint: "kp_rod", answer: ["2"] },
      { id: "p_07", type: "short", title: "第 7 题", score: 6, knowledgePoint: "kp_rod", explanation: "分步解析" },
      { id: "p_08", type: "short", title: "第 8 题", score: 8, knowledgePoint: "kp_flux", explanation: "分步解析" },
    ]);
    const deviated = compareWithBlueprint(physicsBlueprint, {
      items: drifted.items,
      totalScore: 38,
      objectives: physicsBlueprint.knowledgePoints,
    });
    expect(deviated.isExact).toBe(false);
    expect(deviated.itemMismatches.find((entry) => entry.number === 6)).toMatchObject({
      number: 6,
      itemId: "p_06",
    });
    expect(deviated.itemMismatches.find((entry) => entry.number === 6)?.reasons.join("；")).toContain(
      "分节是「三、解答题」，规格要求第 2 节「二、填空题」",
    );
    expect(deviated.itemMismatches.find((entry) => entry.number === 7)?.reasons.join("；")).toContain(
      "分值是 6，规格要求 8",
    );
  });

  it("配额超写时同样拦截并点名具体题号；汇总不一致带上题目定位", () => {
    const blueprint = blueprintJson({
      difficultyMix: { basic: 3, standard: 3, comprehensive: 1, advanced: 1 },
      quotas: [{ knowledgePoint: "kp-open", type: "short", count: 1 }],
      items: ITEM_SPECS.map((item) =>
        item.number === 8 ? { ...item, knowledgePoint: "kp-open", type: "short" } : item,
      ),
    });
    const messages = issueMessages(blueprint).join("\n");
    expect(messages).toContain("「开口方向 · 简答」1 道，逐题规格写了 2 道（第 7、8 题）");

    const scoreOff = blueprintWithItems((items) => {
      const target = items[7];
      if (target !== undefined) target["score"] = 4;
    });
    const scoreMessages = issueMessages(scoreOff).join("\n");
    expect(scoreMessages).toContain("逐题规格分值合计 36 ≠ 总分 40（第 1 题 4 分");
  });

  it("defaultItemSpecs 在多考点下避开已有配额的 (考点, 题型)，不会把配额顶超", () => {
    const blueprint = blueprintSchema.parse({
      kind: "quiz",
      title: "配额分摊测试",
      sections: [{ title: "选择题", count: 2 }],
      totalCount: 2,
      typeMix: { single: 2 },
      totalScore: 10,
      knowledgePoints: [
        { id: "kp_a", name: "考点 A" },
        { id: "kp_b", name: "考点 B" },
      ],
      quotas: [{ knowledgePoint: "kp_a", type: "single", count: 1 }],
    });
    const specs = defaultItemSpecs(blueprint);
    expect(specs.filter((item) => item.knowledgePoint === "kp_a" && item.type === "single")).toHaveLength(1);
    expect(specs.filter((item) => item.knowledgePoint === "kp_b" && item.type === "single")).toHaveLength(1);
    const ready = {
      ...blueprint,
      items: specs.map((spec) => ({ ...spec, action: "判断正误" })),
    };
    expect(blueprintSchema.safeParse(ready).success).toBe(true);
  });

  it("materialRequiresFigure 覆盖折线图/柱状图/函数曲线且不误伤纯数据表与圆锥曲线计算", () => {
    expect(materialRequiresFigure("气温变化折线图")).toBe(true);
    expect(materialRequiresFigure("班级成绩柱状图")).toBe(true);
    expect(materialRequiresFigure("绘制函数曲线")).toBe(true);
    expect(materialRequiresFigure("提供一组纯数据表对比")).toBe(false);
    expect(materialRequiresFigure("求圆锥曲线离心率，纯文字作答")).toBe(false);
    expect(materialRequiresFigure("求圆锥曲线离心率")).toBe(false);
  });

  it("materialRequiresFigure 正确处理纯文字与配图混写及显式禁图指令", () => {
    expect(materialRequiresFigure("纯文字，同时附气温变化折线图")).toBe(true);
    expect(materialRequiresFigure("题干纯文字说明，另附函数图像")).toBe(true);
    expect(materialRequiresFigure("给出不规则图形的面积")).toBe(true);
    expect(materialRequiresFigure("无需配图，纯文字描述气温变化折线图")).toBe(false);
    expect(materialRequiresFigure("纯文字无配图")).toBe(false);
    expect(materialRequiresFigure("纯文字描述")).toBe(false);
  });

  it("defaultItemSpecs 在唯一考点且配额已满无法避让时返回空数组，不顶超精确配额", () => {
    const blueprint = blueprintSchema.parse({
      kind: "quiz",
      title: "单考点部分配额测试",
      sections: [{ title: "选择题", count: 2 }],
      totalCount: 2,
      typeMix: { single: 2 },
      totalScore: 10,
      knowledgePoints: [{ id: "kp_only", name: "唯一考点" }],
      quotas: [{ knowledgePoint: "kp_only", type: "single", count: 1 }],
    });
    expect(defaultItemSpecs(blueprint)).toEqual([]);
  });

  it("题号与分节连续题号区间交叉矛盾时拒绝并定位到对应分节范围", () => {
    const crossed = blueprintJson({
      sections: [
        { title: "基础", count: 1 },
        { title: "提高", count: 1 },
      ],
      totalCount: 2,
      typeMix: { single: 1, fill: 1 },
      totalScore: 10,
      items: [
        {
          number: 1,
          section: 2,
          score: 5,
          type: "single",
          knowledgePoint: "kp-open",
          difficulty: "basic",
          action: "判断开口方向",
        },
        {
          number: 2,
          section: 1,
          score: 5,
          type: "fill",
          knowledgePoint: "kp-vertex",
          difficulty: "basic",
          action: "求顶点横坐标",
        },
      ],
    });
    const messages = issueMessages(crossed).join("\n");
    expect(messages).toContain("第 1 题应落在第 1 节「基础」（题号 1–1），不能指向第 2 节");
    expect(messages).toContain("第 2 题应落在第 2 节「提高」（题号 2–2），不能指向第 1 节");
  });

  it("defaultItemSpecs 先满足受限题型分节，混合分节在前时不抢走后续单选题容量", () => {
    const blueprint = blueprintSchema.parse({
      kind: "quiz",
      title: "混合+单选测试",
      sections: [
        { title: "混合练习", count: 1 },
        { title: "单选题", count: 1 },
      ],
      totalCount: 2,
      typeMix: { single: 1, fill: 1 },
      totalScore: 10,
      knowledgePoints: [{ id: "kp_only", name: "唯一考点" }],
    });
    const specs = defaultItemSpecs(blueprint);
    expect(specs.map((item) => item.type)).toEqual(["fill", "single"]);
    expect(specs.map((item) => item.section)).toEqual([1, 2]);
  });

  it("materialRequiresFigure 识别「不要画电路图」「不需要图表」等显式禁图措辞", () => {
    expect(materialRequiresFigure("不要画电路图，只提供实验数据")).toBe(false);
    expect(materialRequiresFigure("不需要图表，只给实验数据")).toBe(false);
    expect(materialRequiresFigure("无需绘制折线图，纯文字描述")).toBe(false);
    expect(materialRequiresFigure("纯文字，同时附气温变化折线图")).toBe(true);
  });

  it("resolveBlueprintItemBindings 严格按分节、题型与主考点校验绑定，仅分值差不阻断绑定", () => {
    const blueprint = blueprintSchema.parse(
      blueprintJson({
        sections: [
          { title: "基础", count: 1 },
          { title: "应用", count: 1 },
        ],
        totalCount: 2,
        typeMix: { single: 1, fill: 1 },
        totalScore: 10,
        items: [
          {
            number: 1,
            section: 1,
            score: 5,
            type: "single",
            knowledgePoint: "kp-open",
            difficulty: "basic",
            action: "判断开口方向",
            material: "抛物线图像",
          },
          {
            number: 2,
            section: 2,
            score: 5,
            type: "fill",
            knowledgePoint: "kp-vertex",
            difficulty: "standard",
            action: "写出顶点坐标",
          },
        ],
      }),
    );
    const matchedScoreDiff = resolveBlueprintItemBindings(
      [
        { id: "sec_1", type: "section", title: "基础" },
        {
          id: "q_1",
          type: "single",
          title: "题1",
          required: true,
          score: 4,
          knowledgePoint: "kp-open",
          options: [{ id: "a", text: "上" }],
          answer: "a",
        },
        { id: "sec_2", type: "section", title: "应用" },
        {
          id: "q_2",
          type: "fill",
          title: "题2",
          required: true,
          score: 6,
          knowledgePoint: "kp-vertex",
          answer: ["(0,0)"],
        },
      ],
      blueprint,
    );
    expect(matchedScoreDiff.get("q_1")).toMatchObject({ matched: true, conflicts: [] });
    expect(matchedScoreDiff.get("q_2")).toMatchObject({ matched: true, conflicts: [] });

    const mismatched = resolveBlueprintItemBindings(
      [
        { id: "sec_1", type: "section", title: "基础" },
        { id: "sec_2", type: "section", title: "应用" },
        {
          id: "q_drifted",
          type: "fill",
          title: "计算磁通量",
          required: true,
          score: 5,
          knowledgePoint: "kp-vertex",
          answer: ["2"],
        },
      ],
      blueprint,
    );
    expect(mismatched.get("q_drifted")).toMatchObject({
      matched: false,
      conflicts: ["position", "section", "type", "knowledgePoint"],
    });
  });

  it("P1-2：分节题量漂移或存在未修复逐行缺口时记入 position 冲突，停止按题位继承材料", () => {
    const blueprint = blueprintSchema.parse(
      blueprintJson({
        sections: [
          { title: "一、选择题", count: 2 },
          { title: "二、填空题", count: 1 },
        ],
        totalCount: 3,
        typeMix: { single: 2, fill: 1 },
        totalScore: 15,
        items: [
          {
            number: 1,
            section: 1,
            score: 5,
            type: "single",
            knowledgePoint: "kp-open",
            difficulty: "basic",
            action: "读出上开口抛物线顶点",
            material: "开口向上的抛物线图像",
          },
          {
            number: 2,
            section: 1,
            score: 5,
            type: "single",
            knowledgePoint: "kp-open",
            difficulty: "basic",
            action: "读出下开口抛物线顶点",
            material: "开口向下的抛物线图像",
          },
          {
            number: 3,
            section: 2,
            score: 5,
            type: "fill",
            knowledgePoint: "kp-vertex",
            difficulty: "standard",
            action: "写出对称轴方程",
          },
        ],
      }),
    );
    // 第 1 节缺 1 题导致第 1 节与后续第 2 节均出现 position 冲突
    const missingOneInSec1 = resolveBlueprintItemBindings(
      [
        { id: "sec_1", type: "section", title: "一、选择题" },
        {
          id: "q_two",
          type: "single",
          title: "下开口题",
          required: true,
          score: 5,
          knowledgePoint: "kp-open",
          options: [{ id: "a", text: "上" }],
          answer: "a",
        },
        { id: "sec_2", type: "section", title: "二、填空题" },
        {
          id: "q_three",
          type: "fill",
          title: "对称轴",
          required: true,
          score: 5,
          knowledgePoint: "kp-vertex",
          answer: ["x=1"],
        },
      ],
      blueprint,
    );
    expect(missingOneInSec1.get("q_two")).toMatchObject({
      matched: false,
      conflicts: ["position"],
    });
    expect(missingOneInSec1.get("q_three")?.matched).toBe(false);
    expect(missingOneInSec1.get("q_three")?.conflicts).toContain("position");

    // 即使各节数量凑巧一致，存在未修复逐行错误时也必须全卷标 position 冲突
    const unresolvedGap = resolveBlueprintItemBindings(
      [
        { id: "sec_1", type: "section", title: "一、选择题" },
        {
          id: "q_1",
          type: "single",
          title: "题1",
          required: true,
          score: 5,
          knowledgePoint: "kp-open",
          options: [{ id: "a", text: "上" }],
          answer: "a",
        },
        {
          id: "q_2",
          type: "single",
          title: "题2",
          required: true,
          score: 5,
          knowledgePoint: "kp-open",
          options: [{ id: "a", text: "下" }],
          answer: "a",
        },
        { id: "sec_2", type: "section", title: "二、填空题" },
        {
          id: "q_3",
          type: "fill",
          title: "题3",
          required: true,
          score: 5,
          knowledgePoint: "kp-vertex",
          answer: ["x=1"],
        },
      ],
      blueprint,
      { hasUnresolvedPositionGap: true },
    );
    expect(unresolvedGap.get("q_1")).toMatchObject({ matched: false, conflicts: ["position"] });
    expect(unresolvedGap.get("q_2")).toMatchObject({ matched: false, conflicts: ["position"] });
    expect(unresolvedGap.get("q_3")).toMatchObject({ matched: false, conflicts: ["position"] });

    // Round 4 P1：任一较晚分节题量漂移（如第 1 节 1/1 正常、第 2 节溢出 2/1 或缺失 0/1）也必须让全卷（含第 1 节）fail-closed 失效
    const twoOneBlueprint = blueprintSchema.parse(
      blueprintJson({
        sections: [
          { title: "一、选择题", count: 1 },
          { title: "二、填空题", count: 1 },
        ],
        totalCount: 2,
        typeMix: { single: 1, fill: 1 },
        totalScore: 10,
        items: [
          {
            number: 1,
            section: 1,
            score: 5,
            type: "single",
            knowledgePoint: "kp-open",
            difficulty: "basic",
            action: "读出开口方向",
            material: "开口向上的抛物线图像",
          },
          {
            number: 2,
            section: 2,
            score: 5,
            type: "fill",
            knowledgePoint: "kp-vertex",
            difficulty: "standard",
            action: "写出顶点坐标",
          },
        ],
      }),
    );
    const laterSectionOverflow = resolveBlueprintItemBindings(
      [
        { id: "sec_1", type: "section", title: "一、选择题" },
        {
          id: "q_1",
          type: "single",
          title: "第 1 题",
          required: true,
          score: 5,
          knowledgePoint: "kp-open",
          options: [{ id: "a", text: "上" }],
          answer: "a",
        },
        { id: "sec_2", type: "section", title: "二、填空题" },
        {
          id: "q_2",
          type: "fill",
          title: "第 2 题",
          required: true,
          score: 5,
          knowledgePoint: "kp-vertex",
          answer: ["(0,0)"],
        },
        {
          id: "q_extra",
          type: "fill",
          title: "多出的第 3 题",
          required: true,
          score: 5,
          knowledgePoint: "kp-vertex",
          answer: ["(1,1)"],
        },
      ],
      twoOneBlueprint,
    );
    expect(laterSectionOverflow.get("q_1")).toMatchObject({ matched: false, conflicts: ["position"] });
    expect(laterSectionOverflow.get("q_2")).toMatchObject({ matched: false, conflicts: ["position"] });
    expect(laterSectionOverflow.get("q_extra")).toBeUndefined();

    const laterSectionMissing = resolveBlueprintItemBindings(
      [
        { id: "sec_1", type: "section", title: "一、选择题" },
        {
          id: "q_1",
          type: "single",
          title: "第 1 题",
          required: true,
          score: 5,
          knowledgePoint: "kp-open",
          options: [{ id: "a", text: "上" }],
          answer: "a",
        },
      ],
      twoOneBlueprint,
    );
    expect(laterSectionMissing.get("q_1")).toMatchObject({ matched: false, conflicts: ["position"] });
  });

  it("P1-5：仅含简答题的测验蓝图（无论是否带 items）必须在蓝图门禁直接拒收，避免确认后死在发布门禁", () => {
    const shortOnlyNoItems = blueprintJson({
      sections: [{ title: "解答题", count: 2 }],
      totalCount: 2,
      typeMix: { short: 2 },
      totalScore: 20,
    });
    expect(parseBlueprint(shortOnlyNoItems).ok).toBe(false);
    expect(issueMessages(shortOnlyNoItems).join("\n")).toContain("可自动判分题");

    const shortOnlyWithItems = blueprintJson({
      sections: [{ title: "解答题", count: 2 }],
      totalCount: 2,
      typeMix: { short: 2 },
      totalScore: 20,
      items: [
        {
          number: 1,
          section: 1,
          score: 10,
          type: "short",
          knowledgePoint: "kp-open",
          difficulty: "standard",
          action: "说明开口方向变化规律",
        },
        {
          number: 2,
          section: 1,
          score: 10,
          type: "short",
          knowledgePoint: "kp-vertex",
          difficulty: "comprehensive",
          action: "推导顶点坐标公式",
        },
      ],
    });
    expect(parseBlueprint(shortOnlyWithItems).ok).toBe(false);
    expect(issueMessages(shortOnlyWithItems).join("\n")).toContain("可自动判分题");
  });
});
