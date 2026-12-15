/**
 * 蓝图就地编辑的三条不变量（`blueprint-edit.ts` 的注释是它们的来源）：
 * 章节和 = 题型和 = totalCount；问卷总分恒为 0；删除章节不丢题。
 *
 * 这些函数是纯的，测试直接喂结构、断言结构；界面只负责把结果画出来。
 */

import { describe, expect, it } from "vitest";

import { assessBlueprintFigureEligibility, assessItemFigureEligibility, blueprintIssues, parseBlueprint, planDifferences, requestedStructure, type FormBlueprint } from "@intentform/schema";

import {
  addItemSpecs,
  addKnowledgePoint,
  addQuota,
  addSection,
  appendItemSpec,
  appendItemSpecBlockReason,
  canAddItemSpecs,
  canAppendItemSpec,
  clearItemSpecs,
  quotaRemaining,
  removeItemSpec,
  removeKnowledgePoint,
  removeQuota,
  removeSection,
  resolveRetryAction,
  transitionBlueprintKind,
  withDifficultyCount,
  withFigurePlanEnabled,
  withItemAction,
  withItemDifficulty,
  withItemKnowledgePoint,
  withItemNote,
  withItemScore,
  withItemSection,
  withItemType,
  withKind,
  withKnowledgeId,
  withKnowledgeName,
  withQuotaCount,
  withQuotaKnowledgePoint,
  withQuotaType,
  withSectionCount,
  withSectionTitle,
  withTitle,
  withTotalScore,
  withTypeCount,
} from "./blueprint-edit";

const BASE: FormBlueprint = {
  title: "二次函数随堂测",
  kind: "quiz",
  sections: [
    { title: "基础", count: 3 },
    { title: "应用", count: 2 },
  ],
  totalCount: 5,
  typeMix: { single: 2, fill: 2, short: 1 },
  totalScore: 25,
  knowledgePoints: [{ id: "kp_vertex", name: "顶点坐标" }],
};

function sumSections(blueprint: FormBlueprint): number {
  return blueprint.sections.reduce((sum, section) => sum + section.count, 0);
}

function sumTypes(blueprint: FormBlueprint): number {
  return Object.values(blueprint.typeMix).reduce((sum, count) => sum + (count ?? 0), 0);
}

function sumDifficulty(blueprint: FormBlueprint): number {
  const mix = blueprint.difficultyMix;
  if (mix === undefined) return 0;
  return (["basic", "standard", "comprehensive", "advanced"] as const).reduce(
    (sum, level) => sum + (mix[level] ?? 0),
    0,
  );
}

function expectValid(blueprint: FormBlueprint): void {
  const parsed = parseBlueprint(blueprint);
  expect(parsed.ok).toBe(true);
  expect(sumSections(blueprint)).toBe(blueprint.totalCount);
  expect(sumTypes(blueprint)).toBe(blueprint.totalCount);
}

describe("withSectionCount", () => {
  it("改章节题量后题型按原比例重分，仍能通过蓝图校验", () => {
    const next = withSectionCount(BASE, 0, 5);
    expect(next.sections.map((section) => section.count)).toEqual([5, 2]);
    expect(next.totalCount).toBe(7);
    expectValid(next);
    // 原比例 2:2:1，7 题按最大余数法分配为 3:3:1（.8/.8/.4 的小数位排序）。
    expect(next.typeMix).toMatchObject({ single: 3, fill: 3, short: 1 });
  });

  it("所有章节清零时至少留 1 题，不会得到 0 题的蓝图", () => {
    const next = withSectionCount(
      { ...BASE, sections: [{ title: "唯一", count: 1 }], totalCount: 1, typeMix: { single: 1 } },
      0,
      0,
    );
    expect(next.totalCount).toBe(1);
    expect(next.sections[0]?.count).toBe(1);
    expect(next.typeMix.single).toBe(1);
    expectValid(next);
  });
});

describe("withTypeCount", () => {
  it("改题型数量后章节按原比例重分，和精确等于 totalCount", () => {
    const next = withTypeCount(BASE, "single", 4);
    expect(next.typeMix.single).toBe(4);
    expect(next.totalCount).toBe(7);
    expect(next.sections.map((section) => section.count)).toEqual([4, 3]);
    expectValid(next);
  });

  it("用最大余数法分配，余数不被丢掉（5 题分成 1:1:1 → 2:2:1）", () => {
    const next = withTypeCount(
      {
        ...BASE,
        sections: [
          { title: "A", count: 1 },
          { title: "B", count: 1 },
          { title: "C", count: 1 },
        ],
        totalCount: 3,
        typeMix: { single: 3 },
      },
      "single",
      5,
    );
    expect(next.sections.map((section) => section.count)).toEqual([2, 2, 1]);
    expectValid(next);
  });

  it("分节不是可计数题型：传 section 原样返回", () => {
    expect(withTypeCount(BASE, "section", 9)).toBe(BASE);
  });
});

describe("删除章节", () => {
  it("删除章节把题量并进第一章，不减少总题量", () => {
    const next = removeSection(BASE, 0);
    expect(next.sections).toEqual([{ title: "应用", count: 5 }]);
    expect(next.totalCount).toBe(5);
    expectValid(next);
  });

  it("只剩一个章节时拒绝删除", () => {
    const one: FormBlueprint = {
      ...BASE,
      sections: [{ title: "只有一章", count: 5 }],
    };
    expect(removeSection(one, 0)).toBe(one);
  });

  it("新增章节默认 0 题，结构仍然自洽", () => {
    const next = addSection(BASE);
    expect(next.sections).toHaveLength(3);
    expect(next.sections[2]?.count).toBe(0);
    expectValid(next);
  });
});

describe("标题、总分与题型", () => {
  it("改标题只动标题", () => {
    const next = withTitle(BASE, "新标题");
    expect(next.title).toBe("新标题");
    expect(next.sections).toBe(BASE.sections);
    expectValid(next);
  });

  it("改章节标题只动目标章节", () => {
    const next = withSectionTitle(BASE, 1, "综合应用");
    expect(next.sections.map((section) => section.title)).toEqual(["基础", "综合应用"]);
    expectValid(next);
  });

  it("问卷总分恒为 0，不论输入多少", () => {
    const survey: FormBlueprint = { ...BASE, kind: "survey", totalScore: 0 };
    expect(withTotalScore(survey, 50).totalScore).toBe(0);
    expect(withTotalScore(BASE, 40).totalScore).toBe(40);
  });
});

describe("知识点编辑", () => {
  it("改名字与 id 只影响目标知识点", () => {
    const named = withKnowledgeName(BASE, 0, "开口方向");
    expect(named.knowledgePoints[0]?.name).toBe("开口方向");
    expect(named.knowledgePoints[0]?.id).toBe("kp_vertex");
    const renamed = withKnowledgeId(named, 0, "kp_open");
    expect(renamed.knowledgePoints[0]).toEqual({ id: "kp_open", name: "开口方向" });
  });

  it("新增知识点避开已有 id，删除按位置生效", () => {
    const added = addKnowledgePoint(BASE);
    expect(added.knowledgePoints).toHaveLength(2);
    expect(added.knowledgePoints[1]?.id).not.toBe("kp_vertex");
    expect(added.knowledgePoints[1]?.id).toMatch(/^kp_\d+$/);

    const removed = removeKnowledgePoint(added, 0);
    expect(removed.knowledgePoints).toEqual([added.knowledgePoints[1]]);
  });
});

describe("知识点 × 题型配额", () => {
  it("加配额只占位，不增加题量", () => {
    const next = addQuota(BASE);
    expect(next.quotas).toEqual([{ knowledgePoint: "kp_vertex", type: "single", count: 1 }]);
    expect(sumTypes(next)).toBe(next.totalCount);
    expectValid(next);
  });

  it("没有知识点或没有题型余量时加配额原样返回", () => {
    const noPoints: FormBlueprint = { ...BASE, knowledgePoints: [] };
    expect(addQuota(noPoints)).toBe(noPoints);
    const full: FormBlueprint = {
      ...BASE,
      typeMix: { single: 1 },
      quotas: [{ knowledgePoint: "kp_vertex", type: "single", count: 1 }],
    };
    expect(addQuota(full)).toBe(full);
  });

  it("题量夹在 1..该题型剩余容量", () => {
    const one = addQuota(BASE);
    expect(quotaRemaining(one, "single")).toBe(1);
    expect(withQuotaCount(one, 0, 99).quotas?.[0]?.count).toBe(2);
    expect(withQuotaCount(one, 0, 0).quotas?.[0]?.count).toBe(1);
    expectValid(withQuotaCount(one, 0, 2));
  });

  it("换题型按新题型余量裁剪；没有余量的题型不换", () => {
    const one = addQuota(BASE);
    const changed = withQuotaType(one, 0, "short");
    expect(changed.quotas?.[0]).toEqual({ knowledgePoint: "kp_vertex", type: "short", count: 1 });
    expectValid(changed);

    const fullShort: FormBlueprint = {
      ...BASE,
      quotas: [{ knowledgePoint: "kp_vertex", type: "short", count: 1 }],
    };
    expect(withQuotaType(fullShort, 0, "short")).toBe(fullShort);
    expect(withQuotaType(fullShort, 0, "multi")).toBe(fullShort);
  });

  it("改知识点只动目标条目的引用", () => {
    const two: FormBlueprint = {
      ...BASE,
      knowledgePoints: [
        { id: "kp_vertex", name: "顶点坐标" },
        { id: "kp_open", name: "开口方向" },
      ],
      quotas: [
        { knowledgePoint: "kp_vertex", type: "single", count: 1 },
        { knowledgePoint: "kp_vertex", type: "short", count: 1 },
      ],
    };
    const changed = withQuotaKnowledgePoint(two, 1, "kp_open");
    expect(changed.quotas?.[1]?.knowledgePoint).toBe("kp_open");
    expect(changed.quotas?.[0]?.knowledgePoint).toBe("kp_vertex");
    expectValid(changed);
  });

  it("改知识点或题型时不制造重复组合", () => {
    const two: FormBlueprint = {
      ...BASE,
      knowledgePoints: [
        { id: "kp_vertex", name: "顶点坐标" },
        { id: "kp_open", name: "开口方向" },
      ],
      quotas: [
        { knowledgePoint: "kp_vertex", type: "single", count: 1 },
        { knowledgePoint: "kp_open", type: "single", count: 1 },
      ],
    };
    expect(withQuotaKnowledgePoint(two, 1, "kp_vertex")).toBe(two);
    expect(withQuotaType(two, 1, "single")).toBe(two);
  });

  it("删除配额按位置生效", () => {
    const two: FormBlueprint = { ...BASE, quotas: [
      { knowledgePoint: "kp_vertex", type: "single", count: 1 },
      { knowledgePoint: "kp_vertex", type: "short", count: 1 },
    ] };
    expect(removeQuota(two, 0).quotas).toEqual([{ knowledgePoint: "kp_vertex", type: "short", count: 1 }]);
  });

  it("题型总数调小会裁剪配额而不是把蓝图改成非法", () => {
    const one = addQuota(BASE);
    const shrunk = withTypeCount(one, "single", 0);
    expect((shrunk.quotas ?? []).every((quota) => quota.type !== "single")).toBe(true);
    expectValid(shrunk);
  });

  it("章节重分导致题型容量变小时同样裁剪", () => {
    const withTwo: FormBlueprint = {
      ...BASE,
      typeMix: { single: 5 },
      quotas: [{ knowledgePoint: "kp_vertex", type: "single", count: 2 }],
    };
    const next = withSectionCount(withTwo, 0, 1);
    expect((next.quotas ?? []).every((quota) => quota.count <= (next.typeMix.single ?? 0))).toBe(true);
    expectValid(next);
  });

  it("删除知识点连带删除它的配额；改 id 同步改写引用", () => {
    const one = addQuota(BASE);
    const removed = removeKnowledgePoint(one, 0);
    expect(removed.quotas).toEqual([]);
    expectValid(removed);

    const renamed = withKnowledgeId(one, 0, "kp_open");
    expect(renamed.quotas?.[0]?.knowledgePoint).toBe("kp_open");
    expectValid(renamed);
  });
});

describe("难度分布编辑", () => {
  const withDifficulty: FormBlueprint = {
    ...BASE,
    difficultyMix: { basic: 2, standard: 2, comprehensive: 1, advanced: 0 },
  };

  it("改难度题量后总题量跟着变，章节与题型按比例重分", () => {
    const next = withDifficultyCount(withDifficulty, "advanced", 3);
    expect(next.difficultyMix?.advanced).toBe(3);
    expect(next.totalCount).toBe(8);
    expect(sumDifficulty(next)).toBe(next.totalCount);
    expect(sumSections(next)).toBe(next.totalCount);
    expect(sumTypes(next)).toBe(next.totalCount);
    expectValid(next);
  });

  it("改章节题量时难度按原比例重分，不丢档", () => {
    const next = withSectionCount(withDifficulty, 0, 4);
    expect(next.totalCount).toBe(6);
    expect(sumDifficulty(next)).toBe(6);
    expectValid(next);
  });

  it("没有难度字段的旧蓝图不会被凭空补上", () => {
    const next = withTypeCount(BASE, "single", 3);
    expect(next.difficultyMix).toBeUndefined();
    expectValid(next);
  });
});

describe("自动配图计划编辑（#5）", () => {
  it("更名后保留教师手动开关，重新判断图形和说明", () => {
    const plan = {...BASE,figurePlan:[{knowledgePoint:"kp_vertex",enabled:false,templateHint:"M01",reason:"二次函数图像"}]};
    const renamed = withKnowledgeName(plan,0,"凸透镜成像");
    const item = assessBlueprintFigureEligibility(renamed).items[0];
    expect(item).toMatchObject({enabled:false,templateHint:"P05"});
    expect(item?.reason).not.toContain("二次函数");
    expect(renamed.figurePlan).toEqual([{knowledgePoint:"kp_vertex",enabled:false}]);
    expect(withKnowledgeName(plan,0,plan.knowledgePoints[0]?.name ?? "")).toEqual(plan);
  });
  it("切换考点自动配图开关写入 figurePlan，且删改知识点保持引用一致", () => {
    const bp: FormBlueprint = {
      ...BASE,
      knowledgePoints: [
        { id: "kp_solid", name: "立体几何" },
        { id: "kp_complex", name: "复数运算" },
      ],
    };

    const toggled = withFigurePlanEnabled(bp, "kp_solid", false);
    expectValid(toggled);
    expect(toggled.figurePlan?.find((e) => e.knowledgePoint === "kp_solid")?.enabled).toBe(false);
    // 未点过的考点保留自动判断。默认不建议配图，不代表教师明确禁止后续看图题配图。
    expect(assessBlueprintFigureEligibility(toggled).items[1]?.enabled).toBe(false);
    expect(toggled.figurePlan?.find((e) => e.knowledgePoint === "kp_complex")).toBeUndefined();
    const question = {id:"q02",type:"fill",title:"如图所示，点 A 对应的复数是？",knowledgePoint:"kp_complex",
      required:true,score:5} as const;
    expect(assessItemFigureEligibility(question,toggled).eligible).toBe(true);
    const renamedTopic = withKnowledgeName(toggled, 1, "三角形");
    expect(assessBlueprintFigureEligibility(renamedTopic).items[1]).toMatchObject({enabled:true,templateHint:"M06"});

    const renamed = withKnowledgeId(toggled, 0, "kp_solid_2");
    expectValid(renamed);
    expect(renamed.figurePlan?.some((e) => e.knowledgePoint === "kp_solid_2")).toBe(true);

    const removed = removeKnowledgePoint(renamed, 0);
    expectValid(removed);
    expect(removed.figurePlan?.every((e) => e.knowledgePoint !== "kp_solid_2")).toBe(true);
  });
});

describe("逐题规格编辑", () => {
  const WITH_SPECS: FormBlueprint = {
    ...BASE,
    difficultyMix: { basic: 2, standard: 2, comprehensive: 1, advanced: 0 },
    items: [
      { number: 1, section: 1, score: 5, type: "single", knowledgePoint: "kp_vertex", difficulty: "basic", action: "读顶点" },
      { number: 2, section: 1, score: 5, type: "single", knowledgePoint: "kp_vertex", difficulty: "basic", action: "配方" },
      { number: 3, section: 1, score: 5, type: "fill", knowledgePoint: "kp_vertex", difficulty: "standard", action: "代入" },
      { number: 4, section: 2, score: 5, type: "fill", knowledgePoint: "kp_vertex", difficulty: "standard", action: "读表" },
      { number: 5, section: 2, score: 5, type: "short", knowledgePoint: "kp_vertex", difficulty: "comprehensive", action: "分类讨论" },
    ],
  };

  it("改动作、分值、分节、题型、考点、难度都落到对应那一条", () => {
    const action = withItemAction(WITH_SPECS, 1, "先把一般式配方");
    expect(action.items?.[1]?.action).toBe("先把一般式配方");

    const score = withItemScore(WITH_SPECS, 0, 7);
    expect(score.items?.[0]?.score).toBe(7);
    // 分值改了之后整卷分值合计不再等于 totalScore，界面要靠蓝图校验点名
    expect(parseBlueprint(score).ok).toBe(false);

    const section = withItemSection(WITH_SPECS, 0, 2);
    expect(section.items?.[0]?.section).toBe(2);

    const type = withItemType(WITH_SPECS, 2, "short");
    expect(type.items?.[2]?.type).toBe("short");
    // 量表不属于可写规格的题型，传入时原样不动
    expect(withItemType(WITH_SPECS, 2, "scale")).toBe(WITH_SPECS);

    const kp = withItemKnowledgePoint(WITH_SPECS, 0, "kp_missing");
    expect(kp).toBe(WITH_SPECS);

    const difficulty = withItemDifficulty(WITH_SPECS, 4, "advanced");
    expect(difficulty.items?.[4]?.difficulty).toBe("advanced");
    // 改单题难度时同步刷新顶层 difficultyMix，教师不必再去上面手改对应档位计数
    expect(difficulty.difficultyMix).toEqual({
      basic: 2,
      standard: 2,
      comprehensive: 0,
      advanced: 1,
    });
    expect(parseBlueprint(difficulty).ok).toBe(true);
  });

  it("连续调高多题难度时 difficultyMix 始终与逐题规格保持自洽，确认按钮不被误拦", () => {
    const step1 = withItemDifficulty(WITH_SPECS, 2, "advanced");
    const step2 = withItemDifficulty(step1, 3, "advanced");
    expect(step2.difficultyMix).toEqual({
      basic: 2,
      standard: 0,
      comprehensive: 1,
      advanced: 2,
    });
    expect(parseBlueprint(step2).ok).toBe(true);

    // 顶层无 difficultyMix 时不凭空补出该字段
    const { difficultyMix: _omitted, ...noMix } = WITH_SPECS;
    const updatedNoMix = withItemDifficulty(noMix, 0, "advanced");
    expect(updatedNoMix.difficultyMix).toBeUndefined();
    expect(updatedNoMix.items?.[0]?.difficulty).toBe("advanced");
    expect(parseBlueprint(updatedNoMix).ok).toBe(true);
  });

  it("材料/错因/给分点清空即删键，不留下空串；输入中保留空格", () => {
    const withNote = withItemNote(WITH_SPECS, 0, "material", "  给一张 4 行数据表  ");
    expect(withNote.items?.[0]?.material).toBe("给一张 4 行数据表");
    const typing = withItemNote(WITH_SPECS, 0, "material", "抛物线 y=x^2 ", { trim: false });
    expect(typing.items?.[0]?.material).toBe("抛物线 y=x^2 ");
    const cleared = withItemNote(withNote, 0, "material", "   ");
    expect(cleared.items?.[0]?.material).toBeUndefined();
    expect("material" in (cleared.items?.[0] ?? {})).toBe(false);
  });

  it("切回问卷时剔除逐题规格，总分输入非有限数字时安全兜底为 0", () => {
    const survey = withKind(WITH_SPECS, "survey");
    expect(survey.kind).toBe("survey");
    expect(survey.totalScore).toBe(0);
    expect(survey.items).toBeUndefined();
    expect("items" in survey).toBe(false);
    expect(parseBlueprint(survey).ok).toBe(true);

    expect(withTotalScore(BASE, Number.NaN).totalScore).toBe(0);
  });

  it.each([
    ["每题5分", [5,5,5,5,5]],
    ["2道单选题每题3分，填空2题每题4分，简答1题每题11分", [3,3,4,4,11]],
    ["选择题两道每题3分，填空题两道每题4分，解答题一道", [3,3,4,4,11]],
    ["选择题每题3分，填空题每题4分，简答题每题11分", [3,3,4,4,11]],
  ] as const)("补全逐题设置时沿用要求中的分值 %s", (requirement,scores) => {
    const request = requestedStructure(requirement);
    const resolved = addItemSpecs(BASE, request);
    expect(resolved.items?.map(item => item.score)).toEqual(scores);
    expect(planDifferences(request,resolved)).toEqual([]);
  });
  it.each([
    ["单选2题共6分，填空2题共8分，简答1题共11分", [3,3,4,4,11]],
    ["单选2题（7分），填空题2道（8分），解答1题10分", [4,3,4,4,10]],
    ["单选2题，填空2题，简答1题，满分25分，其中单选共6分，填空共8分", [3,3,4,4,11]],
    ["选择题共6分，填空共8分，简答共11分", [3,3,4,4,11]],
  ] as const)("按题型小计分配，余数从同题型第一题起分摊 %s", (requirement, scores) => {
    const request = requestedStructure(requirement);
    const plan = addItemSpecs(BASE, request);
    expect(plan.items?.map(item => item.score)).toEqual(scores);
    expect(planDifferences(request, plan)).toEqual([]);
  });
  it("选择题合计会扣除已分给单选题的分数", () => {
    const request = requestedStructure("选择题3题共11分，其中单选2题每题3分、多选1题，解答题2道共14分");
    const plan = addItemSpecs({...BASE,typeMix:{single:2,multi:1,short:2}}, request);
    expect(plan.items?.map(item => item.score)).toEqual([3,3,5,7,7]);
    expect(planDifferences(request, plan)).toEqual([]);
  });
  it("只改题型分数而整卷总分不变时也指出小计差异", () => {
    const request = requestedStructure("单选2题共6分，填空2题共8分，简答1题共11分");
    const plan = addItemSpecs(BASE, request);
    const revised = withItemScore(withItemScore(plan, 0, 4), 2, 3);
    expect(planDifferences(request,revised)).toEqual([
      "单选合计原要求 6 分，计划 7 分", "填空合计原要求 8 分，计划 7 分",
    ]);
  });
  it("题型小计与老师现设总分或单题上限冲突时仍给出可用计划", () => {
    for (const text of ["单选共1分，填空共12分，简答共12分", "单选共999分", "选择题共16分，单选共10分"]) {
      const request = requestedStructure(text);
      const plan = addItemSpecs(BASE, request);
      expect(plan.items?.every(item => item.score >= 1 && item.score <= 100)).toBe(true);
      expect(plan.items?.reduce((sum,item) => sum + item.score,0)).toBe(25);
      expect(planDifferences(request, plan).length).toBeGreaterThan(0);
    }
  });
  it("教师改过总分或已编辑逐题分值后不再强加原分数", () => {
    const request = requestedStructure("每题8分");
    const resolved = addItemSpecs(BASE, request);
    expect(resolved.items?.reduce((sum,item) => sum+item.score, 0)).toBe(BASE.totalScore);
    expect(planDifferences(request,resolved).length).toBeGreaterThan(0);
    expect(addItemSpecs(WITH_SPECS,request)).toBe(WITH_SPECS);
  });
  it("总分较高时单题不突破分值上限，确实分不下时提示调整", () => {
    const solved = addItemSpecs({...BASE,totalScore:480});
    expect(solved.items?.every(item => item.score <= 100)).toBe(true);
    expect(solved.items?.reduce((sum,item) => sum + item.score,0)).toBe(480);
    const impossible = {...BASE,totalScore:501};
    expect(canAddItemSpecs(impossible)).toBe(false);
    expect(blueprintIssues(impossible).map(x=>x.message).join(" ")).toContain("最多 500 分");
    expect(canAddItemSpecs({...BASE,kind:"survey",totalScore:0})).toBe(false);
  });

  it("补全骨架：关键动作留空、其余字段已按蓝图摊开", () => {
    const skeleton = addItemSpecs(BASE);
    expect(skeleton.items).toHaveLength(5);
    expect(skeleton.items?.every((item) => item.action === "")).toBe(true);
    expect(canAddItemSpecs(BASE)).toBe(true);
    // 骨架本身还不能确认生成：动作没写
    expect(parseBlueprint(skeleton).ok).toBe(false);
    expect(blueprintIssues(skeleton).some((issue) => issue.message.includes("关键动作"))).toBe(true);
  });

  it("已有规格时再补全不覆盖，清空后 items 消失", () => {
    expect(addItemSpecs(WITH_SPECS)).toBe(WITH_SPECS);
    expect(canAddItemSpecs(WITH_SPECS)).toBe(false);
    const cleared = clearItemSpecs(WITH_SPECS);
    expect(cleared.items).toBeUndefined();
    expect("items" in cleared).toBe(false);
    expect(parseBlueprint(cleared).ok).toBe(true);
  });

  it("改考点 id 时逐题规格跟着改，不留悬空引用", () => {
    const renamed = withKnowledgeId(WITH_SPECS, 0, "kp_vertex_2");
    expect(renamed.items?.every((item) => item.knowledgePoint === "kp_vertex_2")).toBe(true);
    expect(parseBlueprint(renamed).ok).toBe(true);
  });

  it("删考点时不静默改挂规格：引用保留，由蓝图校验逐条点名", () => {
    const twoPoints: FormBlueprint = {
      ...WITH_SPECS,
      knowledgePoints: [
        { id: "kp_vertex", name: "顶点坐标" },
        { id: "kp_open", name: "开口方向" },
      ],
    };
    const removed = removeKnowledgePoint(twoPoints, 0);
    // 规格原样保留（不替教师决定改挂到哪个考点）
    expect(removed.items).toEqual(twoPoints.items);
    expect(removed.items?.every((item) => item.knowledgePoint === "kp_vertex")).toBe(true);
    const parsed = parseBlueprint(removed);
    expect(parsed.ok).toBe(false);
    expect(blueprintIssues(removed).map((issue) => issue.message).join("\n")).toContain(
      "第 1 题的主考点已删除，请重新选择",
    );
    expect(blueprintIssues(removed).map((issue) => issue.message).join("\n")).not.toContain(
      "kp_vertex",
    );

    // 删掉最后一个考点也一样：规格保留，错误可见，等教师决定
    const noneLeft = removeKnowledgePoint(WITH_SPECS, 0);
    expect(noneLeft.items).toEqual(WITH_SPECS.items);
    expect(parseBlueprint(noneLeft).ok).toBe(false);
  });

  it("改章节题量不会偷偷重写规格，而是逐节点名不一致", () => {
    const next = withSectionCount(WITH_SPECS, 0, 2);
    expect(next.items).toEqual(WITH_SPECS.items);
    const messages = blueprintIssues(next).map((issue) => issue.message).join("\n");
    expect(messages).toContain("第 1 节「基础」承诺 2 题，逐题规格写了 3 题");
  });

  it("删分节时不把该节题目静默并入下一节：原节题标 0（已删重选），后续分节前移", () => {
    const threeSections: FormBlueprint = {
      ...WITH_SPECS,
      sections: [
        { title: "基础", count: 2 },
        { title: "提升", count: 2 },
        { title: "压轴", count: 1 },
      ],
      items: WITH_SPECS.items?.map((item, index) => ({
        ...item,
        section: index < 2 ? 1 : index < 4 ? 2 : 3,
      })),
    };
    const removed = removeSection(threeSections, 1);
    expect(removed.sections).toHaveLength(2);
    expect(removed.items?.map((item) => item.section)).toEqual([1, 1, 0, 0, 2]);
    expect(parseBlueprint(removed).ok).toBe(false);
    expect(blueprintIssues(removed).map((issue) => issue.message).join("\n")).toContain(
      "所属分节已删除，请重新选择",
    );
  });

  it("单考点含部分配额时 canAddItemSpecs 返回 false，addItemSpecs 原样保持", () => {
    const partialQuotaSingleKp: FormBlueprint = {
      title: "单考点部分配额",
      kind: "quiz",
      sections: [{ title: "基础", count: 2 }],
      totalCount: 2,
      typeMix: { single: 2 },
      totalScore: 10,
      knowledgePoints: [{ id: "kp_vertex", name: "顶点坐标" }],
      quotas: [{ knowledgePoint: "kp_vertex", type: "single", count: 1 }],
    };
    expect(canAddItemSpecs(partialQuotaSingleKp)).toBe(false);
    expect(addItemSpecs(partialQuotaSingleKp)).toBe(partialQuotaSingleKp);
  });

  it("withItemNote 在 trim: false 编辑中保留前导空格与纯空格占位，失焦 trim 后清空", () => {
    const leading = withItemNote(WITH_SPECS, 0, "material", " ", { trim: false });
    expect(leading.items?.[0]?.material).toBe(" ");

    const editedToSpaces = withItemNote(leading, 0, "material", "   ", { trim: false });
    expect(editedToSpaces.items?.[0]?.material).toBe("   ");

    const blurred = withItemNote(editedToSpaces, 0, "material", "   ");
    expect("material" in (blurred.items?.[0] ?? {})).toBe(false);
  });

  it("transitionBlueprintKind 在 quiz→survey→quiz 时完整恢复原测验总分与逐题规格，独立问卷切测验返回 null 触发重规划", () => {
    const toSurvey = transitionBlueprintKind(WITH_SPECS, "survey", null);
    expect(toSurvey.blueprint?.kind).toBe("survey");
    expect(toSurvey.blueprint?.totalScore).toBe(0);
    expect(toSurvey.blueprint?.items).toBeUndefined();
    expect(toSurvey.quizDraft).toEqual(WITH_SPECS);

    const backToQuiz = transitionBlueprintKind(toSurvey.blueprint!, "quiz", toSurvey.quizDraft);
    expect(backToQuiz.blueprint).toEqual(WITH_SPECS);
    expect(backToQuiz.quizDraft).toBeNull();

    const pureSurveyToQuiz = transitionBlueprintKind(toSurvey.blueprint!, "quiz", null);
    expect(pureSurveyToQuiz).toEqual({ blueprint: null, quizDraft: null });

    const directQuiz = withKind(toSurvey.blueprint!, "quiz");
    expect(directQuiz.totalScore).toBeGreaterThan(0);
    expect(parseBlueprint(directQuiz).ok).toBe(true);
  });

  it("appendItemSpec / removeItemSpec 增量增删单题规格时保留已有题目的动作与材料，新增题仍受门禁约束", () => {
    const twoItemReady: FormBlueprint = {
      title: "两题增量测试",
      kind: "quiz",
      sections: [{ title: "单选题", count: 2 }],
      totalCount: 2,
      typeMix: { single: 2 },
      totalScore: 10,
      knowledgePoints: [{ id: "kp_vertex", name: "顶点坐标" }],
      items: [
        {
          number: 1,
          section: 1,
          score: 5,
          type: "single",
          knowledgePoint: "kp_vertex",
          difficulty: "basic",
          action: "读出开口方向",
          material: "二次函数图像",
        },
        {
          number: 2,
          section: 1,
          score: 5,
          type: "single",
          knowledgePoint: "kp_vertex",
          difficulty: "standard",
          action: "求顶点坐标",
          rubric: "关键步骤 5 分",
        },
      ],
    };

    expect(canAppendItemSpec(twoItemReady)).toBe(false);
    expect(appendItemSpecBlockReason(twoItemReady)).toContain("增加分节题量");
    expect(appendItemSpecBlockReason({ ...twoItemReady, items: [] })).toBe("请先点击「生成逐题设置」");
    const expanded = withSectionCount(twoItemReady, 0, 3);
    expect(canAppendItemSpec(expanded)).toBe(true);

    const appended = appendItemSpec(expanded);
    expect(appended.items).toHaveLength(3);
    expect(appended.items?.[0]).toEqual(twoItemReady.items?.[0]);
    expect(appended.items?.[1]).toEqual(twoItemReady.items?.[1]);
    expect(appended.items?.[2]).toMatchObject({ number: 3, section: 1, type: "single", action: "" });
    expect(parseBlueprint(appended).ok).toBe(false);

    const removedMiddle = removeItemSpec(appended, 1);
    expect(removedMiddle.items).toHaveLength(2);
    expect(removedMiddle.items?.[0]?.material).toBe("二次函数图像");
    expect(removedMiddle.items?.[1]).toMatchObject({ number: 2, action: "" });
  });

  it("P1-3：resolveRetryAction 区分同品类复跑、跨品类恢复暂存测验蓝图与强制重新规划，绝不绕过蓝图发无蓝图 quiz", () => {
    const surveyBp = transitionBlueprintKind(WITH_SPECS, "survey", null).blueprint!;
    // 1) 测验切问卷暂存测验草稿并确认问卷，失败后切回测验 → 恢复暂存测验蓝图回到确认卡
    const withSavedQuiz = resolveRetryAction(
      {
        requirement: "出二次函数测验",
        clarifications: [],
        confirmedKind: "survey",
        blueprint: surveyBp,
        savedQuizBlueprint: WITH_SPECS,
      },
      "quiz",
      true,
    );
    expect(withSavedQuiz.action).toBe("restore_plan");
    if (withSavedQuiz.action === "restore_plan") {
      expect(withSavedQuiz.blueprint).toEqual(WITH_SPECS);
    }

    // 2) 未保留暂存测验草稿的问卷失败后切回测验，planFirst=true → 必须触发 replan
    const noSavedQuiz = resolveRetryAction(
      {
        requirement: "课堂学情调查",
        clarifications: [],
        confirmedKind: "survey",
        blueprint: surveyBp,
      },
      "quiz",
      true,
    );
    expect(noSavedQuiz).toEqual({
      action: "replan",
      requirement: "课堂学情调查",
      clarifications: [],
    });

    // 3) 同品类重试 → 原样复跑已确认请求并继续保留暂存测验
    const sameKind = resolveRetryAction(
      {
        requirement: "出二次函数测验",
        clarifications: [],
        confirmedKind: "survey",
        blueprint: surveyBp,
        savedQuizBlueprint: WITH_SPECS,
      },
      "survey",
      true,
    );
    expect(sameKind).toMatchObject({
      action: "rerun",
      blueprint: surveyBp,
      savedQuizBlueprint: WITH_SPECS,
    });

    // 4) 仅当教师主动关闭 planFirst=false 且无暂存蓝图时，才允许直接重跑
    const optOutPlan = resolveRetryAction(
      {
        requirement: "课堂学情调查",
        clarifications: [],
        confirmedKind: "survey",
      },
      "quiz",
      false,
    );
    expect(optOutPlan.action).toBe("rerun");
  });

  it("P2-1：多节扩题后 appendItemSpec 插入第一个缺口分节并连续重排，含量表或分节失衡时明确返回禁用原因", () => {
    const multiSectionDeficit: FormBlueprint = {
      title: "双节缺口测试",
      kind: "quiz",
      sections: [
        { title: "一、单选题", count: 2 },
        { title: "二、解答题", count: 1 },
      ],
      totalCount: 3,
      typeMix: { single: 2, short: 1 },
      totalScore: 20,
      knowledgePoints: [{ id: "kp_vertex", name: "顶点坐标" }],
      items: [
        {
          number: 1,
          section: 1,
          score: 5,
          type: "single",
          knowledgePoint: "kp_vertex",
          difficulty: "basic",
          action: "读出开口方向",
          material: "抛物线图像",
        },
        {
          number: 2,
          section: 2,
          score: 10,
          type: "short",
          knowledgePoint: "kp_vertex",
          difficulty: "comprehensive",
          action: "写出完整证明步骤",
          rubric: "列式 5 分，求值 5 分",
        },
      ],
    };

    expect(appendItemSpecBlockReason(multiSectionDeficit)).toBeNull();
    const inserted = appendItemSpec(multiSectionDeficit);
    expect(inserted.items).toHaveLength(3);
    expect(inserted.items?.map((item) => [item.number, item.section, item.type])).toEqual([
      [1, 1, "single"],
      [2, 1, "single"],
      [3, 2, "short"],
    ]);
    // 第 1 题与原第 2 题（现第 3 题）的材料、动作、给分点均完整保留
    expect(inserted.items?.[0]?.material).toBe("抛物线图像");
    expect(inserted.items?.[2]?.action).toBe("写出完整证明步骤");
    expect(inserted.items?.[2]?.rubric).toBe("列式 5 分，求值 5 分");
    // 补上新第 2 题关键动作后整份蓝图应直接通过 parseBlueprint（无分节题号错位）
    const completed = withItemAction(inserted, 1, "判断对称轴位置");
    expect(parseBlueprint(completed).ok).toBe(true);

    // 含量表题时禁用新增一题并给出可读原因
    const withScale: FormBlueprint = {
      ...multiSectionDeficit,
      typeMix: { single: 1, short: 1, scale: 1 },
    };
    expect(canAppendItemSpec(withScale)).toBe(false);
    expect(appendItemSpecBlockReason(withScale)).toContain("量表");
    expect(appendItemSpec(withScale)).toBe(withScale);

    // 章节题量与总题量不一致时禁用并说明
    const badSectionSum: FormBlueprint = {
      ...multiSectionDeficit,
      sections: [
        { title: "一、单选题", count: 1 },
        { title: "二、解答题", count: 1 },
      ],
    };
    expect(canAppendItemSpec(badSectionSum)).toBe(false);
    expect(appendItemSpecBlockReason(badSectionSum)).toContain("各节题量之和（2）与总题量（3）不一致");
  });
});
