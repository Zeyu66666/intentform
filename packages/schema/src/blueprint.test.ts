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
  blueprintSchema,
  compareWithBlueprint,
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
