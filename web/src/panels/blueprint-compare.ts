/**
 * 蓝图与生成结果的实时对照摘要（N-13，纯函数，无 React）。
 *
 * 复用 `@intentform/schema` 的 `compareWithBlueprint`，避免前后端出现第二套偏差口径。
 */

import {
  FIELD_TYPE_LABELS,
  compareWithBlueprint,
  isFieldType,
  type BlueprintDeviation,
  type FormBlueprint,
  type FormItem,
} from "@intentform/schema";

export type BlueprintDiffKey = "count" | "score" | "typeMix" | "knowledgePoints";

export interface BlueprintDiffItem {
  readonly key: BlueprintDiffKey;
  readonly label: string;
  readonly summary: string;
  readonly ok: boolean;
}

export interface BlueprintDiffSummary {
  readonly isExact: boolean;
  readonly deviation: BlueprintDeviation;
  readonly items: readonly BlueprintDiffItem[];
}

function scoreOfItem(item: FormItem): number {
  switch (item.type) {
    case "single":
    case "multi":
    case "fill":
    case "number":
    case "short":
      return item.score ?? 0;
    case "scale":
    case "section":
      return 0;
  }
}

function signedDelta(delta: number): string {
  return delta > 0 ? `+${String(delta)}` : String(delta);
}

function summarizeCountItem(
  blueprint: FormBlueprint,
  actualCount: number,
  deviation: BlueprintDeviation,
): BlueprintDiffItem {
  const countOk = deviation.countDelta === 0 && deviation.sectionMismatches.length === 0;
  if (countOk) {
    return {
      key: "count",
      label: "题量",
      summary: `${String(actualCount)}/${String(blueprint.totalCount)} 题`,
      ok: true,
    };
  }
  const parts: string[] = [];
  if (deviation.countDelta !== 0) {
    parts.push(`${String(actualCount)}/${String(blueprint.totalCount)} 题（${signedDelta(deviation.countDelta)}）`);
  } else {
    parts.push(`${String(actualCount)}/${String(blueprint.totalCount)} 题`);
  }
  if (deviation.sectionMismatches.length > 0) {
    parts.push(`${String(deviation.sectionMismatches.length)} 处分节题量偏差`);
  }
  return {
    key: "count",
    label: "题量",
    summary: parts.join(" · "),
    ok: false,
  };
}

function summarizeScoreItem(
  blueprint: FormBlueprint,
  actualScore: number,
  deviation: BlueprintDeviation,
): BlueprintDiffItem {
  if (blueprint.kind === "survey" && deviation.scoreDelta === 0) {
    return {
      key: "score",
      label: "总分",
      summary: "无分值",
      ok: true,
    };
  }
  const scoreOk = deviation.scoreDelta === 0;
  return {
    key: "score",
    label: "总分",
    summary: scoreOk
      ? `${String(actualScore)} 分`
      : `${String(actualScore)}/${String(blueprint.totalScore)} 分（${signedDelta(deviation.scoreDelta)}）`,
    ok: scoreOk,
  };
}

function summarizeTypeMixItem(
  blueprint: FormBlueprint,
  kpNames: ReadonlyMap<string, string>,
  deviation: BlueprintDeviation,
): BlueprintDiffItem {
  const mixEntries = Object.entries(deviation.typeMixDelta);
  const ok =
    mixEntries.length === 0 &&
    deviation.quotaMismatches.length === 0 &&
    deviation.sectionTypeMismatches.length === 0;
  if (ok) {
    const quotaCount = blueprint.quotas?.length ?? 0;
    return {
      key: "typeMix",
      label: "题型配额",
      summary: quotaCount > 0 ? `已对齐（${String(quotaCount)} 项配额）` : "已对齐",
      ok: true,
    };
  }

  const parts: string[] = [];
  for (const [type, delta] of mixEntries) {
    const label = isFieldType(type) ? FIELD_TYPE_LABELS[type] : type;
    parts.push(`${label} ${signedDelta(delta)}`);
  }
  for (const quota of deviation.quotaMismatches.slice(0, 2)) {
    const kpName = kpNames.get(quota.knowledgePoint) ?? quota.knowledgePoint;
    parts.push(
      `${kpName}·${FIELD_TYPE_LABELS[quota.type]} ${String(quota.actual)}/${String(quota.planned)}`,
    );
  }
  if (deviation.quotaMismatches.length > 2) {
    parts.push(`另有 ${String(deviation.quotaMismatches.length - 2)} 项配额偏差`);
  }
  if (deviation.sectionTypeMismatches.length > 0) {
    parts.push(`${String(deviation.sectionTypeMismatches.length)} 题错分节`);
  }
  return {
    key: "typeMix",
    label: "题型配额",
    summary: parts.join("；"),
    ok: false,
  };
}

function summarizeKnowledgeItem(
  blueprint: FormBlueprint,
  kpNames: ReadonlyMap<string, string>,
  deviation: BlueprintDeviation,
): BlueprintDiffItem {
  const ok =
    deviation.missingKnowledgePoints.length === 0 &&
    deviation.extraKnowledgePoints.length === 0;
  const totalKps = blueprint.knowledgePoints.length;
  if (ok) {
    return {
      key: "knowledgePoints",
      label: "知识点覆盖",
      summary: totalKps === 0 ? "未指定" : `${String(totalKps)}/${String(totalKps)} 个`,
      ok: true,
    };
  }
  const parts: string[] = [];
  if (deviation.missingKnowledgePoints.length > 0) {
    const names = deviation.missingKnowledgePoints
      .map((id) => kpNames.get(id) ?? id)
      .join("、");
    parts.push(`缺 ${names}`);
  }
  if (deviation.extraKnowledgePoints.length > 0) {
    parts.push(`多 ${deviation.extraKnowledgePoints.join("、")}`);
  }
  return {
    key: "knowledgePoints",
    label: "知识点覆盖",
    summary: parts.join("；"),
    ok: false,
  };
}

/**
 * 对照教师确认的蓝图与当前生成字段，产出 N-13 对比栏所需的结构化状态。
 */
export function summarizeBlueprintDiff(
  blueprint: FormBlueprint,
  fields: readonly FormItem[],
): BlueprintDiffSummary {
  const actualCount = fields.filter((item) => item.type !== "section").length;
  const actualScore =
    blueprint.kind === "survey"
      ? 0
      : fields.reduce((sum, item) => sum + scoreOfItem(item), 0);

  const deviation = compareWithBlueprint(blueprint, {
    items: fields,
    totalScore: actualScore,
    objectives: blueprint.knowledgePoints,
  });

  const kpNames = new Map(blueprint.knowledgePoints.map((kp) => [kp.id, kp.name]));

  return {
    isExact: deviation.isExact,
    deviation,
    items: [
      summarizeCountItem(blueprint, actualCount, deviation),
      summarizeScoreItem(blueprint, actualScore, deviation),
      summarizeTypeMixItem(blueprint, kpNames, deviation),
      summarizeKnowledgeItem(blueprint, kpNames, deviation),
    ],
  };
}
