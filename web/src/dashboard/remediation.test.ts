import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import {
  BLOOM_LEVELS,
  type BloomLevel,
  type DerivedFromComparison,
  type FormBlueprint,
  type MasteryCell,
  type MasteryMatrix,
  type MasteryMatrixRow,
} from "@intentform/schema";

import { DerivedFromCard, MasteryCard } from "./MasteryCard";
import {
  REMEDIAL_HANDOFF_STORAGE_KEY,
  consumeRemedialHandoff,
  defaultWeakTargets,
  masteryTone,
  practiceRequest,
  saveRemedialHandoff,
  toggleRemedialTarget,
  type StorageLike,
} from "./remediation";

function makeCell(
  objectiveId: string,
  bloom: BloomLevel,
  overrides: Partial<MasteryCell> = {},
): MasteryCell {
  return {
    objectiveId,
    bloom,
    itemCount: 0,
    earnedScore: 0,
    possibleScore: 0,
    rate: null,
    ...overrides,
  };
}

function makeRow(
  objectiveId: string,
  objectiveName: string,
  overallRate: number | null,
  overrides: Partial<Record<BloomLevel, Partial<MasteryCell>>> = {},
): MasteryMatrixRow {
  const cells = Object.fromEntries(
    BLOOM_LEVELS.map((bloom) => [bloom, makeCell(objectiveId, bloom, overrides[bloom])]),
  ) as Record<BloomLevel, MasteryCell>;
  return {
    objectiveId,
    objectiveName,
    overallRate,
    cells,
  };
}

function makeMemoryStorage(): StorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, value);
    },
    removeItem: (key) => {
      map.delete(key);
    },
  };
}

const VALID_BLUEPRINT: FormBlueprint = {
  title: "二次函数巩固卷",
  kind: "quiz",
  sections: [{ title: "一、薄弱点专项巩固", count: 3 }],
  totalCount: 3,
  typeMix: { single: 2, multi: 0, fill: 1, number: 0, short: 0, scale: 0 },
  totalScore: 15,
  knowledgePoints: [{ id: "kp_root", name: "求根公式" }],
};

describe("masteryTone", () => {
  it("按语义 token 分档输出样式，不出现 dark: 变体", () => {
    expect(masteryTone(null)).toBe("bg-bg text-muted");
    expect(masteryTone(0)).toBe("border-danger text-danger");
    expect(masteryTone(0.59)).toBe("border-danger text-danger");
    expect(masteryTone(0.6)).toBe("border-accent text-accent");
    expect(masteryTone(0.79)).toBe("border-accent text-accent");
    expect(masteryTone(0.8)).toBe("border-success text-success");
    expect(masteryTone(1)).toBe("border-success text-success");
  });
});

describe("defaultWeakTargets", () => {
  it("优先选中 itemCount > 0 && rate < 0.75 的单元格并按得分率升序", () => {
    const matrix: MasteryMatrix = {
      blooms: BLOOM_LEVELS,
      rows: [
        makeRow("kp_vertex", "顶点坐标", 0.85, {
          apply: { itemCount: 1, rate: 0.85 },
          analyze: { itemCount: 1, rate: 0.7 },
        }),
        makeRow("kp_root", "求根公式", 0.4, {
          remember: { itemCount: 1, rate: 0.4 },
          understand: { itemCount: 0, rate: null },
        }),
      ],
    };

    expect(defaultWeakTargets(matrix)).toEqual([
      { objectiveId: "kp_root", bloom: "remember" },
      { objectiveId: "kp_vertex", bloom: "analyze" },
    ]);
  });

  it("所有有题单元格 >= 0.75 时兜底选中最低分那一格", () => {
    const matrix: MasteryMatrix = {
      blooms: BLOOM_LEVELS,
      rows: [
        makeRow("kp_vertex", "顶点坐标", 0.9, {
          remember: { itemCount: 1, rate: 0.95 },
          apply: { itemCount: 1, rate: 0.78 },
        }),
      ],
    };

    expect(defaultWeakTargets(matrix)).toEqual([{ objectiveId: "kp_vertex", bloom: "apply" }]);
  });

  it("空矩阵或全无提交数据时返回空数组", () => {
    const empty: MasteryMatrix = {
      blooms: BLOOM_LEVELS,
      rows: [makeRow("kp_vertex", "顶点坐标", null)],
    };
    expect(defaultWeakTargets(empty)).toEqual([]);
  });
});

describe("toggleRemedialTarget", () => {
  it("支持点击添加与再次点击取消", () => {
    const first = toggleRemedialTarget([], "kp_root", "apply");
    expect(first).toEqual([{ objectiveId: "kp_root", bloom: "apply" }]);
    const second = toggleRemedialTarget(first, "kp_root", "apply");
    expect(second).toEqual([]);
  });
});

describe("saveRemedialHandoff / consumeRemedialHandoff", () => {
  it("选择 8 项时保留全部选择和所看版本，存储失败时报告失败", () => {
    const targets = Array.from({ length: 8 }, (_, i) => ({ objectiveId: "obj_" + i }));
    expect(practiceRequest("original", targets)).toEqual({ targets, versionId: "original", totalCount: 8 });
    const handoff = { sourceFormId: "source", sourceTitle: "原卷", requirement: "出三题", blueprint: VALID_BLUEPRINT, weakSummary: "小结" };
    expect(saveRemedialHandoff(handoff, null)).toBe(false);
    expect(saveRemedialHandoff(handoff, { ...makeMemoryStorage(), setItem() { throw Error("无法写入"); } })).toBe(false);
  });

  it("写入后可单次消费并立即清空", () => {
    const storage = makeMemoryStorage();
    saveRemedialHandoff(
      {
        sourceFormId: "form-src",
        sourceTitle: "原测验",
        sourceVersionId: "ver-original",
        requirement: "针对求根公式出 3 题巩固卷",
        blueprint: VALID_BLUEPRINT,
        weakSummary: "求根公式(40%)",
      },
      storage,
    );

    const first = consumeRemedialHandoff(storage);
    expect(first).not.toBeNull();
    expect(first?.sourceFormId).toBe("form-src");
    expect(first?.sourceVersionId).toBe("ver-original");
    expect(first?.blueprint.title).toBe("二次函数巩固卷");
    expect(consumeRemedialHandoff(storage)).toBeNull();
  });

  it("蓝图未通过 blueprintSchema.safeParse 或 JSON 损坏时返回 null 且清除脏数据", () => {
    const storage = makeMemoryStorage();
    storage.setItem(
      REMEDIAL_HANDOFF_STORAGE_KEY,
      JSON.stringify({
        sourceFormId: "form-src",
        sourceTitle: "原测验",
        requirement: "需求",
        blueprint: { ...VALID_BLUEPRINT, totalCount: 99 },
        weakSummary: "摘要",
      }),
    );

    expect(consumeRemedialHandoff(storage)).toBeNull();
    expect(storage.getItem(REMEDIAL_HANDOFF_STORAGE_KEY)).toBeNull();

    storage.setItem(REMEDIAL_HANDOFF_STORAGE_KEY, "{broken");
    expect(consumeRemedialHandoff(storage)).toBeNull();
    expect(storage.getItem(REMEDIAL_HANDOFF_STORAGE_KEY)).toBeNull();
  });
});

describe("MasteryCard & DerivedFromCard SSR", () => {
  it("渲染 6 列布鲁姆热力矩阵、高频干扰项提示与生成补救卷按钮，不含 dark:", () => {
    const matrix: MasteryMatrix = {
      blooms: BLOOM_LEVELS,
      rows: [
        makeRow("kp_root", "求根公式", 0.45, {
          analyze: { itemCount: 1, pendingCount: 2 },
          apply: {
            itemCount: 2,
            earnedScore: 4,
            possibleScore: 10,
            rate: 0.4,
            topDistractor: {
              itemId: "q_root",
              itemTitle: "一元二次方程求根公式",
              optionLabel: "漏掉正负号",
              count: 3,
              rate: 0.6,
            },
          },
        }),
      ],
    };

    const markup = renderToStaticMarkup(
      createElement(MasteryCard, {
        formId: "form-1",
        formTitle: "期中测验",
        versionId: "v_exam",
        matrix,
        api: {
          remedialBlueprint: async () => {
            throw new Error("SSR 不应触发请求");
          },
        },
      }),
    );

    expect(markup).toContain('data-testid="mastery-matrix"');
    expect(markup).toContain('data-testid="generate-remedial"');
    expect(markup).toContain('data-testid="mastery-cell-kp_root-apply"');
    expect(markup).toContain("求根公式");
    expect(markup).toContain("40%");
    expect(markup).toContain("待批简答暂不计入");
    expect(markup).toContain("2 处待批");
    expect(markup).toContain("漏掉正负号");
    expect(markup).toContain("border-danger text-danger");
    expect(markup).not.toContain("dark:");
  });

  it("DerivedFromCard 渲染对比原测验前后测掌握率与差值", () => {
    const comparison: DerivedFromComparison = {
      sourceFormId: "form-orig",
      sourceFormTitle: "第一次随堂测",
      sourceVersionN: 2,
      sourceSubmissionCount: 20,
      currentSubmissionCount: 18,
      comparisons: [
        {
          objectiveId: "kp_root",
          objectiveName: "求根公式",
          beforeRate: 0.4,
          afterRate: 0.8,
          delta: 0.4,
        },
      ],
    };

    const markup = renderToStaticMarkup(
      createElement(DerivedFromCard, { comparison }),
    );

    expect(markup).toContain("对比原测验");
    expect(markup).toContain("第一次随堂测");
    expect(markup).toContain("求根公式");
    expect(markup).toContain("40% → 80%");
    expect(markup).toContain("提高 40 个百分点");
    const render = (options: Partial<DerivedFromComparison>) => renderToStaticMarkup(
      createElement(DerivedFromCard, { comparison: { ...comparison, ...options } }));
    const missing = (beforeRate: number | null, afterRate: number | null) => render({ comparisons: [
      { objectiveId: "kp_a", objectiveName: "求根公式", beforeRate, afterRate, delta: null },
    ] });
    expect(render({ hasPendingGrades: true })).toContain("本次只对比已评分的题目");
    expect(missing(0, null)).toContain("原测验 0%，巩固练习暂无成绩");
    expect(missing(null, 1)).toContain("原测验暂无可比成绩，巩固练习 100%");
    expect(missing(null, null)).toContain("两次测验均暂无可比成绩");
    expect(render({ sourceVersionUnspecified: true })).toContain("没有保存当时的版本");
    expect(render({ sourceRepublished: true })).toContain("本次对比使用原测验第 2 版");
  });
});
