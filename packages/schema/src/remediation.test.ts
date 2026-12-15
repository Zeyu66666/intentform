import { describe, expect, it } from "vitest";
import {
  BLOOM_LEVELS,
  DIFFICULTY_LEVELS,
  LIMITS,
  type BloomLevel,
} from "./constants.ts";
import { blueprintSchema, type QuotaType } from "./blueprint.ts";
import {
  buildRemedialPlan,
  compareMasteryMatrices,
  remedialBlueprintRequestSchema,
  remedialTargetSchema,
  type MasteryCell,
  type MasteryMatrix,
  type MasteryMatrixRow,
  type RemedialAggregateInput,
} from "./remediation.ts";

function makeRow(
  objectiveId: string,
  objectiveName: string,
  overallRate: number | null,
  cellOverrides: Partial<Record<BloomLevel, Partial<MasteryCell>>> = {},
): MasteryMatrixRow {
  const cells = {} as Record<BloomLevel, MasteryCell>;
  for (const bloom of BLOOM_LEVELS) {
    const override = cellOverrides[bloom];
    cells[bloom] = {
      objectiveId,
      bloom,
      itemCount: override?.itemCount ?? 0,
      earnedScore: override?.earnedScore ?? 0,
      possibleScore: override?.possibleScore ?? 0,
      rate: override?.rate !== undefined ? override.rate : null,
      ...(override?.topDistractor !== undefined ? { topDistractor: override.topDistractor } : {}),
    };
  }
  return {
    objectiveId,
    objectiveName,
    overallRate,
    cells,
  };
}

function makeMatrix(rows: readonly MasteryMatrixRow[]): MasteryMatrix {
  return {
    blooms: BLOOM_LEVELS,
    rows,
  };
}

function assertBlueprintInvariants(result: ReturnType<typeof buildRemedialPlan>, targetKpIds: ReadonlySet<string>): void {
  const parsed = blueprintSchema.safeParse(result.blueprint);
  expect(parsed.success).toBe(true);

  const bp = result.blueprint;
  expect(bp.kind).toBe("quiz");
  expect(bp.totalScore).toBe(bp.totalCount * 5);
  expect(bp.items).toHaveLength(bp.totalCount);
  expect(bp.items?.every(item => item.score === 5 && item.action.trim() !== "")).toBe(true);
  expect(bp.items?.every(item => item.type === "short" ? item.rubric?.includes("2 分") : !item.rubric)).toBe(true);

  const sectionSum = bp.sections.reduce((acc, s) => acc + s.count, 0);
  expect(sectionSum).toBe(bp.totalCount);

  const typeSum = Object.values(bp.typeMix).reduce((acc, n) => acc + (n ?? 0), 0);
  expect(typeSum).toBe(bp.totalCount);

  expect(bp.difficultyMix).toBeDefined();
  const diffSum = DIFFICULTY_LEVELS.reduce((acc, lvl) => acc + (bp.difficultyMix?.[lvl] ?? 0), 0);
  expect(diffSum).toBe(bp.totalCount);

  for (const kp of bp.knowledgePoints) {
    expect(LIMITS.idPattern.test(kp.id)).toBe(true);
  }

  const quotas = bp.quotas ?? [];
  const seenPairs = new Set<string>();
  const sumByType = new Map<QuotaType, number>();
  let totalQuota = 0;
  let targetQuota = 0;

  for (const q of quotas) {
    expect(LIMITS.idPattern.test(q.knowledgePoint)).toBe(true);
    const pairKey = `${q.knowledgePoint}\u0000${q.type}`;
    expect(seenPairs.has(pairKey)).toBe(false);
    seenPairs.add(pairKey);
    sumByType.set(q.type, (sumByType.get(q.type) ?? 0) + q.count);
    totalQuota += q.count;
    if (targetKpIds.has(q.knowledgePoint)) {
      targetQuota += q.count;
    }
  }

  for (const [type, sum] of sumByType) {
    expect(sum).toBeLessThanOrEqual(bp.typeMix[type] ?? 0);
  }
  expect(totalQuota).toBeLessThanOrEqual(bp.totalCount);
  expect(targetQuota / bp.totalCount).toBeGreaterThanOrEqual(0.7);

  expect(bp.styleNotes).toBeDefined();
  expect((bp.styleNotes ?? "").length).toBeLessThanOrEqual(500);
  expect(result.requirement.length).toBeGreaterThan(0);
  expect(result.requirement.length).toBeLessThanOrEqual(LIMITS.requirementMaxChars);
  expect(result.weakSummary.length).toBeGreaterThan(0);
}

describe("remedialTargetSchema & remedialBlueprintRequestSchema", () => {
  it("接受合法目标与默认题量 6，并裁剪空白", () => {
    const target = remedialTargetSchema.parse({ objectiveId: "  kp_vertex  ", bloom: "apply" });
    expect(target).toEqual({ objectiveId: "kp_vertex", bloom: "apply" });

    const req = remedialBlueprintRequestSchema.parse({
      versionId: "  v_12  ",
      targets: [{ objectiveId: "kp_vertex" }, { objectiveId: "kp_axis", bloom: "analyze" }],
    });
    expect(req.versionId).toBe("v_12");
    expect(req.totalCount).toBe(6);
    expect(req.targets).toHaveLength(2);
  });

  it("拒绝非法 targets 数量、题量越界与未知 bloom", () => {
    expect(remedialBlueprintRequestSchema.safeParse({ targets: [] }).success).toBe(false);
    expect(
      remedialBlueprintRequestSchema.safeParse({
        targets: Array.from({ length: 13 }, (_, i) => ({ objectiveId: `kp_${String(i)}` })),
      }).success,
    ).toBe(false);
    expect(
      remedialBlueprintRequestSchema.safeParse({
        targets: [{ objectiveId: "kp_1" }],
        totalCount: 2,
      }).success,
    ).toBe(false);
    expect(
      remedialBlueprintRequestSchema.safeParse({
        targets: [{ objectiveId: "kp_1" }],
        totalCount: 21,
      }).success,
    ).toBe(false);
    expect(
      remedialBlueprintRequestSchema.safeParse({
        targets: [{ objectiveId: "kp_1" }],
        totalCount: 6.5,
      }).success,
    ).toBe(false);
    expect(
      remedialTargetSchema.safeParse({ objectiveId: "kp_1", bloom: "memorize" }).success,
    ).toBe(false);
    expect(remedialTargetSchema.safeParse({ objectiveId: "   " }).success).toBe(false);
    expect(remedialTargetSchema.safeParse({ objectiveId: "a".repeat(65) }).success).toBe(false);
  });
});

describe("buildRemedialPlan", () => {
  const baseInput: RemedialAggregateInput = {
    sourceTitle: "高一数学·二次函数小测",
    objectives: [
      { id: "kp_vertex", name: "二次函数顶点坐标" },
      { id: "kp_axis", name: "对称轴与单调性" },
      { id: "kp_zero", name: "零点与判别式" },
    ],
    masteryMatrix: makeMatrix([
      makeRow("kp_vertex", "二次函数顶点坐标", 0.35, {
        apply: { itemCount: 2, earnedScore: 7, possibleScore: 20, rate: 0.35 },
      }),
      makeRow("kp_axis", "对称轴与单调性", 0.45, {
        understand: { itemCount: 1, earnedScore: 9, possibleScore: 20, rate: 0.45 },
      }),
      makeRow("kp_zero", "零点与判别式", 0.85, {
        remember: { itemCount: 1, earnedScore: 17, possibleScore: 20, rate: 0.85 },
      }),
    ]),
    targets: [
      { objectiveId: "kp_vertex", bloom: "apply" },
      { objectiveId: "kp_axis", bloom: "understand" },
    ],
    distractorStems: [
      {
        objectiveId: "kp_vertex",
        bloom: "apply",
        itemTitle: "求函数 y = x^2 - 4x + 1 的顶点坐标",
        topOptionLabel: "(-2, -3)",
        wrongRate: 0.65,
      },
      {
        objectiveId: "kp_zero",
        bloom: "remember",
        itemTitle: "判别式大于零时的根的个数",
        topOptionLabel: "1 个实根",
        wrongRate: 0.15,
      },
    ],
  };

  it("生成自洽巩固蓝图，薄弱点配额 >= 70%，styleNotes 仅引用聚合掌握率与高频误选项", () => {
    const result = buildRemedialPlan(baseInput);
    assertBlueprintInvariants(result, new Set(["kp_vertex", "kp_axis"]));

    expect(result.blueprint.totalCount).toBe(6);
    expect(result.blueprint.totalScore).toBe(30);
    expect(result.blueprint.title).toContain("二次函数小测");

    const notes = result.blueprint.styleNotes ?? "";
    expect(notes).toContain("二次函数顶点坐标");
    expect(notes).toContain("35%");
    expect(notes).toContain("求函数 y = x^2 - 4x + 1 的顶点坐标");
    expect(notes).toContain("(-2, -3)");
    // 目标薄弱点已有高频错选时，优先引用目标薄弱点的错选，不混入非目标题干
    expect(notes).not.toContain("判别式大于零时的根的个数");
    expect(result.weakSummary).toContain("二次函数顶点坐标");
    expect(result.weakSummary).toContain("对称轴与单调性");
  });

  it("只引用所选知识点与能力的误选，没数据时不拿其他题代替", () => {
    const result = buildRemedialPlan({
      ...baseInput, targets: [{ objectiveId: "kp_vertex", bloom: "understand" }],
    });
    expect(result.blueprint.styleNotes).toContain("暂无数据");
    expect(result.requirement).not.toMatch(/顶点坐标」|判别式大于零|35%|高频误选/u);
    expect(result.weakSummary).not.toContain("误选");
  });

  it("同一考点选择两种能力时按所占分值合算，不能把最低一格当作整体结果", () => {
    const result = buildRemedialPlan({
      ...baseInput,
      targets: [{ objectiveId: "kp_vertex", bloom: "apply" }, { objectiveId: "kp_vertex", bloom: "analyze" }],
      masteryMatrix: makeMatrix([makeRow("kp_vertex", "二次函数顶点坐标", 0.4, {
        apply: { itemCount: 1, earnedScore: 2, possibleScore: 10, rate: 0.2 },
        analyze: { itemCount: 3, earnedScore: 27, possibleScore: 30, rate: 0.9 },
      })]),
    });
    expect(result.blueprint.styleNotes).toContain("72.5%");
    expect(result.blueprint.styleNotes).toContain("65%");
    expect(result.blueprint.styleNotes).not.toContain("错误率");
    expect(result.requirement).not.toMatch(/聚合|配额|蓝图|kp_vertex/u);
  });

  it("去重重复 target objectiveId 并合并同一知识点下的多个 bloom 层级", () => {
    const result = buildRemedialPlan({
      ...baseInput,
      targets: [
        { objectiveId: "kp_vertex", bloom: "apply" },
        { objectiveId: "kp_vertex", bloom: "analyze" },
        { objectiveId: "kp_vertex", bloom: "apply" },
      ],
      totalCount: 6,
    });

    assertBlueprintInvariants(result, new Set(["kp_vertex"]));
    const kpIds = result.blueprint.knowledgePoints.map((kp) => kp.id);
    expect(kpIds.filter((id) => id === "kp_vertex")).toHaveLength(1);
    expect(result.blueprint.styleNotes).toContain("应用/分析");
  });

  it("按所选能力逐题安排，简答考查重点，错选只用于相关题目", () => {
    const result = buildRemedialPlan({ ...baseInput, targets: [
      { objectiveId: "kp_vertex", bloom: "apply" }, { objectiveId: "kp_vertex", bloom: "analyze" },
      { objectiveId: "kp_vertex", bloom: "evaluate" }, { objectiveId: "kp_vertex", bloom: "create" },
      { objectiveId: "kp_axis", bloom: "understand" },
    ] });
    const items = result.blueprint.items ?? [];
    expect(items.filter(item => item.knowledgePoint === "kp_vertex")).toHaveLength(4);
    expect(items.some(item => item.action.includes("构造"))).toBe(true);
    expect(items.find(item => item.type === "short")?.section).toBe(1);
    expect(items.filter(item => item.section === 2).map(item => item.knowledgePoint)).toEqual(["kp_zero"]);
    expect(items.filter(item => item.pitfall?.includes("(-2, -3)")).map(item => item.knowledgePoint)).toEqual(["kp_vertex"]);
    expect(JSON.stringify(items)).not.toContain("1 个实根");
  });

  it("单个考点连续练习 3 至 20 题时，题目要求有区分，题数、分值、难度与题型逐条对应", () => {
    for (let count = 3; count <= LIMITS.remedialQuestionsMax; count++) {
      const result = buildRemedialPlan({ ...baseInput, objectives: baseInput.objectives.slice(0, 1),
        targets: [{ objectiveId: "kp_vertex", bloom: "apply" }], totalCount: count,
        masteryMatrix: makeMatrix(baseInput.masteryMatrix.rows.slice(0, 1)),
      });
      assertBlueprintInvariants(result, new Set(["kp_vertex"]));
      expect(new Set(result.blueprint.items?.map(item => item.action)).size).toBe(count);
      expect(result.blueprint.items?.filter(item => item.pitfall)).toHaveLength(1);
    }
  });

  it("在 3..20 全部合法题量与越界钳制下均满足 >= 70% 目标占比与 blueprintSchema 契约", () => {
    const countsToTest = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 12, 15, 20, 35, Number.NaN];
    for (const rawCount of countsToTest) {
      const result = buildRemedialPlan({
        ...baseInput,
        totalCount: rawCount,
      });
      const expectedCount = Number.isFinite(rawCount)
        ? Math.min(20, Math.max(3, Math.round(rawCount)))
        : 6;
      expect(result.blueprint.totalCount).toBe(expectedCount);
      assertBlueprintInvariants(result, new Set(["kp_vertex", "kp_axis"]));
    }
  });

  it("自动归一化短 id / 非法字符 id / 冲突 id 为合法 LIMITS.idPattern", () => {
    const result = buildRemedialPlan({
      sourceTitle: "单元测试",
      objectives: [
        { id: "k1", name: "知识点一" },
        { id: "KP One!", name: "知识点二" },
        { id: "kp_one", name: "知识点三" },
      ],
      masteryMatrix: makeMatrix([
        makeRow("k1", "知识点一", 0.3),
        makeRow("KP One!", "知识点二", 0.4),
        makeRow("kp_one", "知识点三", 0.5),
      ]),
      targets: [{ objectiveId: "k1" }, { objectiveId: "KP One!" }, { objectiveId: "kp_one" }],
      distractorStems: [],
      totalCount: 6,
    });

    const kpIds = new Set(result.blueprint.knowledgePoints.map((kp) => kp.id));
    expect(kpIds.size).toBe(3);
    assertBlueprintInvariants(result, kpIds);
  });

  it("目标数量大于 totalCount 时按最弱优先截断，确保每个蓝图知识点都可被覆盖", () => {
    const rows = [
      makeRow("kp_a", "考点A", 0.8),
      makeRow("kp_b", "考点B", 0.2),
      makeRow("kp_c", "考点C", 0.5),
      makeRow("kp_d", "考点D", 0.1),
      makeRow("kp_e", "考点E", 0.3),
    ];
    const result = buildRemedialPlan({
      sourceTitle: "多薄弱点小测",
      objectives: rows.map((r) => ({ id: r.objectiveId, name: r.objectiveName })),
      masteryMatrix: makeMatrix(rows),
      targets: rows.map((r) => ({ objectiveId: r.objectiveId })),
      distractorStems: [],
      totalCount: 3,
    });

    expect(result.blueprint.knowledgePoints).toHaveLength(3);
    const selectedIds = new Set(result.blueprint.knowledgePoints.map((kp) => kp.id));
    expect(selectedIds).toEqual(new Set(["kp_b", "kp_d", "kp_e"]));
    assertBlueprintInvariants(result, selectedIds);
  });

  it("超长标题、超长错选题干与空统计下仍截断在契约上限之内", () => {
    const result = buildRemedialPlan({
      sourceTitle: "超长标题".repeat(80),
      objectives: [{ id: "kp_long", name: "超长知识点名称".repeat(20) }],
      masteryMatrix: makeMatrix([makeRow("kp_long", "超长知识点名称".repeat(20), null)]),
      targets: [{ objectiveId: "kp_long" }],
      distractorStems: Array.from({ length: 6 }, (_, idx) => ({
        objectiveId: "kp_long",
        itemTitle: `第${String(idx + 1)}题非常长的题干描述`.repeat(15),
        topOptionLabel: `非常长的误选项内容${String(idx + 1)}`.repeat(10),
        wrongRate: 0.7,
      })),
      totalCount: 5,
    });

    expect(result.blueprint.title.length).toBeLessThanOrEqual(LIMITS.formTitleMax);
    expect((result.blueprint.styleNotes ?? "").length).toBeLessThanOrEqual(500);
    expect(result.blueprint.styleNotes).toContain("暂无数据");
    assertBlueprintInvariants(result, new Set(["kp_long"]));
  });
});

describe("compareMasteryMatrices", () => {
  it("两份试卷的默认名称相同不能说明考点相同", () => {
    const before = makeMatrix([makeRow("kp_old", "知识点 1", 0.4)]);
    const after = makeMatrix([makeRow("kp_new", "知识点 1", 0.8)]);
    expect(compareMasteryMatrices(before, after)[0]).toMatchObject({ beforeRate: null, delta: null });
  });


  it("优先按 objectiveId 匹配并精确到 4 位小数", () => {
    const before = makeMatrix([
      makeRow("kp_1", "二次函数顶点", 0.4),
      makeRow("kp_2", "对称轴", 0.75),
      makeRow("kp_3", "未巩固知识点", 0.9),
    ]);
    const after = makeMatrix([
      makeRow("kp_1", "二次函数顶点（进阶）", 0.7),
      makeRow("kp_2", "对称轴", 0.55),
    ]);

    const deltas = compareMasteryMatrices(before, after);
    expect(deltas).toEqual([
      {
        objectiveId: "kp_1",
        objectiveName: "二次函数顶点（进阶）",
        beforeRate: 0.4,
        afterRate: 0.7,
        delta: 0.3,
      },
      {
        objectiveId: "kp_2",
        objectiveName: "对称轴",
        beforeRate: 0.75,
        afterRate: 0.55,
        delta: -0.2,
      },
    ]);
  });

  it("派生卷生成新 kp id 时回落到规范化 objectiveName 匹配", () => {
    const before = makeMatrix([
      makeRow("kp_old_1", "  Quadratic  Vertex ", 0.3333),
      makeRow("kp_old_2", "对称轴", 0.5),
    ]);
    const after = makeMatrix([
      makeRow("kp_new_a", "quadratic vertex", 0.6667),
      makeRow("kp_new_b", "  对称轴 ", 0.8),
      makeRow("kp_new_c", "全新考点", 0.9),
    ]);

    const deltas = compareMasteryMatrices(before, after);
    expect(deltas).toEqual([
      {
        objectiveId: "kp_new_a",
        objectiveName: "quadratic vertex",
        beforeRate: 0.3333,
        afterRate: 0.6667,
        delta: 0.3334,
      },
      {
        objectiveId: "kp_new_b",
        objectiveName: "  对称轴 ",
        beforeRate: 0.5,
        afterRate: 0.8,
        delta: 0.3,
      },
      {
        objectiveId: "kp_new_c",
        objectiveName: "全新考点",
        beforeRate: null,
        afterRate: 0.9,
        delta: null,
      },
    ]);
  });

  it("任一侧掌握率为 null 时 delta 为 null", () => {
    const before = makeMatrix([
      makeRow("kp_1", "考点一", null),
      makeRow("kp_2", "考点二", 0.4),
    ]);
    const after = makeMatrix([
      makeRow("kp_1", "考点一", 0.8),
      makeRow("kp_2", "考点二", null),
    ]);

    const deltas = compareMasteryMatrices(before, after);
    expect(deltas).toEqual([
      {
        objectiveId: "kp_1",
        objectiveName: "考点一",
        beforeRate: null,
        afterRate: 0.8,
        delta: null,
      },
      {
        objectiveId: "kp_2",
        objectiveName: "考点二",
        beforeRate: 0.4,
        afterRate: null,
        delta: null,
      },
    ]);
  });
});
