/**
 * 蓝图与生成结果的实时对照摘要（N-13，纯函数，无 React）。
 *
 * 复用 `@intentform/schema` 的 `compareWithBlueprint`，避免前后端出现第二套偏差口径。
 */

import {
  FIELD_TYPE_LABELS,
  compareWithBlueprint,
  isFieldType,
  materialRequiresFigure,
  stemReferencesFigure,
  type BlueprintDeviation,
  type BlueprintItemBindingConflict,
  type BlueprintItemSpec,
  type FormBlueprint,
  type FormItem,
} from "@intentform/schema";

export type BlueprintDiffKey = "count" | "score" | "typeMix" | "knowledgePoints" | "items";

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
      label: "题型和题量",
      summary: quotaCount > 0 ? `符合 ${String(quotaCount)} 项要求` : "符合计划",
      ok: true,
    };
  }

  const parts: string[] = [];
  for (const [type, delta] of mixEntries) {
    const label = isFieldType(type) ? FIELD_TYPE_LABELS[type] : type;
    parts.push(`${label} ${signedDelta(delta)}`);
  }
  for (const quota of deviation.quotaMismatches.slice(0, 2)) {
    const kpName = kpNames.get(quota.knowledgePoint) ?? "未命名知识点";
    parts.push(
      `${kpName}·${FIELD_TYPE_LABELS[quota.type]} ${String(quota.actual)}/${String(quota.planned)}`,
    );
  }
  if (deviation.quotaMismatches.length > 2) {
    parts.push(`另有 ${String(deviation.quotaMismatches.length - 2)} 项题量不符`);
  }
  if (deviation.sectionTypeMismatches.length > 0) {
    parts.push(`${String(deviation.sectionTypeMismatches.length)} 题所在章节不符`);
  }
  return {
    key: "typeMix",
    label: "题型和题量",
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
      .map((id) => kpNames.get(id) ?? "未命名知识点")
      .join("、");
    parts.push(`缺 ${names}`);
  }
  if (deviation.extraKnowledgePoints.length > 0) {
    parts.push(`另有 ${deviation.extraKnowledgePoints.length} 个计划外知识点`);
  }
  return {
    key: "knowledgePoints",
    label: "知识点覆盖",
    summary: parts.join("；"),
    ok: false,
  };
}

/**
 * 逐题规格的兑现情况。只有蓝图真的给了 `items` 时才出现在对照条里——
 * 旧蓝图没有规格，多一行人只会让人以为漏了什么。
 */
function summarizeItemSpecItem(
  blueprint: FormBlueprint,
  deviation: BlueprintDeviation,
): BlueprintDiffItem {
  const planned = blueprint.items?.length ?? 0;
  const mismatches = deviation.itemMismatches;
  if (mismatches.length === 0) {
    return { key: "items", label: "逐题核对", summary: `${String(planned)}/${String(planned)} 题`, ok: true };
  }
  const parts = mismatches
    .slice(0, 2)
    .map(
      (entry) =>
        `第 ${entry.number} 题${entry.missing ? "未生成" : planMessage(entry.reasons[0] ?? "")}`,
    );
  return {
    key: "items",
    label: "逐题核对",
    summary: `${String(mismatches.length)} 题与计划不同，${parts.join("；")}${mismatches.length > 2 ? "…" : ""}`,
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
  const baseItems = [
    summarizeCountItem(blueprint, actualCount, deviation),
    summarizeScoreItem(blueprint, actualScore, deviation),
    summarizeTypeMixItem(blueprint, kpNames, deviation),
    summarizeKnowledgeItem(blueprint, kpNames, deviation),
  ];

  return {
    isExact: deviation.isExact,
    deviation,
    items:
      (blueprint.items?.length ?? 0) === 0
        ? baseItems
        : [...baseItems, summarizeItemSpecItem(blueprint, deviation)],
  };
}

export interface PreviewMaterialNotice {
  readonly tone: "ok" | "pending" | "missing" | "info";
  readonly label: string;
  readonly needsFigureAction: boolean;
}

/** 教师预览单题材料状态：缺配图、配图生成中、已配图、纯文字/数据表要求，或偏离蓝图停用材料继承提示。 */
export function assessPreviewMaterialStatus(
  item: FormItem,
  spec: BlueprintItemSpec | undefined,
  previewFigure: { readonly status: "loading" | "ready" | "failed" | "removed" } | undefined,
  options?: {
    readonly specMatched?: boolean;
    readonly conflicts?: readonly BlueprintItemBindingConflict[];
  },
): PreviewMaterialNotice | null {
  if (item.type === "section" || item.type === "scale") return null;
  const specMatched = options?.specMatched ?? true;
  const hasPositionConflict = options?.conflicts?.includes("position") === true;
  const mismatchLabel = hasPositionConflict
    ? "无法确认题号，未使用原计划中的材料。请检查这道题。"
    : "章节、题型或考点与计划不同，未使用原计划中的材料。请检查这道题。";
  const specMaterial = spec?.material?.trim() ?? "";
  const stemNeedFigure = stemReferencesFigure(item.title);
  if (spec !== undefined && !specMatched) {
    if (specMaterial !== "") {
      if (previewFigure?.status === "loading") {
        return { tone: "pending", label: "正在绘图，未使用原计划中的材料。", needsFigureAction: false };
      }
      if (Boolean(item.image) || previewFigure?.status === "ready") {
        return {
          tone: "info",
          label: "已配图，未使用原计划中的材料。请检查图与题目是否相符。",
          needsFigureAction: false,
        };
      }
      if (previewFigure?.status === "failed") {
        return {
          tone: "missing",
          label: mismatchLabel,
          needsFigureAction: false,
        };
      }
      return {
        tone: "missing",
        label: mismatchLabel,
        needsFigureAction: stemNeedFigure,
      };
    }
    if (!stemNeedFigure) return null;
    if (Boolean(item.image) || previewFigure?.status === "ready") {
      return { tone: "ok", label: "材料：已配图", needsFigureAction: false };
    }
    if (previewFigure?.status === "loading") {
      return { tone: "pending", label: "材料：配图生成中", needsFigureAction: false };
    }
    if (previewFigure?.status === "failed") {
      return { tone: "missing", label: "材料：缺配图（自动生成失败）", needsFigureAction: false };
    }
    return { tone: "missing", label: "材料：待补配图", needsFigureAction: true };
  }
  const requiresFigure = materialRequiresFigure(spec?.material) || stemNeedFigure;
  if (requiresFigure) {
    if (Boolean(item.image) || previewFigure?.status === "ready") {
      return { tone: "ok", label: "材料：已配图", needsFigureAction: false };
    }
    if (previewFigure?.status === "loading") {
      return { tone: "pending", label: "材料：配图生成中", needsFigureAction: false };
    }
    if (previewFigure?.status === "failed") {
      return { tone: "missing", label: "材料：缺配图（自动生成失败）", needsFigureAction: false };
    }
    return { tone: "missing", label: "材料：待补配图", needsFigureAction: true };
  }
  if (specMaterial !== "") {
    return { tone: "info", label: `材料要求：${specMaterial}`, needsFigureAction: false };
  }
  return null;
}

/** 仅改写程序对计划的检查结果。原始数据和提供给模型的修复说明保持不变。 */
export function planMessage(value: string): string {
  if (/问卷没有分值语义/u.test(value)) return "问卷不计分，请清空逐题设置。";
  if (/^(?:Expected |Required|Invalid |String must|Number must|Array must)|\b(?:items|typeMix|knowledgePoints|difficultyMix|totalScore|totalCount)\b/u.test(value)) {
    return "请检查题型、题量和分值是否填写完整。";
  }
  return value.replace(/主考点是[a-zA-Z0-9_-]+，/gu,"主考点不在计划中，")
    .replace(/规格要求/gu, "计划为").replace(/逐题规格/gu,"逐题设置")
    .replace(/关键动作至少要写清楚学生要做什么/gu,"请写清学生需要完成的步骤")
    .replace(/关键动作/gu,"解题步骤").replace(/发布门禁/gu,"发布检查")
    .replace(/未通过校验/gu, "有误").replace(/未得到完整规格/gu,"未能生成完整的逐题设置")
    .replace(/逐题展开/gu, "生成逐题设置").replace(/规格/gu, "设置")
    .replace(/蓝图/gu,"出题计划").replace(/配额/gu,"指定题量").replace(/承诺/gu,"计划安排");
}
