import { z } from "zod";
import type { BlueprintItemSpec, FormBlueprint } from "./blueprint.ts";
import { DIFFICULTY_LABELS, DIFFICULTY_LEVELS, isAutoGradedType } from "./constants.ts";
import { QUOTA_TYPES, FIELD_TYPE_LABELS, expectedTypesOfSection } from "./blueprint-fields.ts";

export function checkSpecPositions(
  blueprint: FormBlueprint,
  specItems: readonly BlueprintItemSpec[],
  knownPoints: ReadonlySet<string>,
  sectionSumValid: boolean,
  ctx: z.RefinementCtx,
): void {
  const sectionRanges: {
    readonly section: number;
    readonly title: string;
    readonly start: number;
    readonly end: number;
  }[] = [];
  let numberCursor = 1;
  blueprint.sections.forEach((section, index) => {
    const start = numberCursor;
    const end = numberCursor + section.count - 1;
    sectionRanges.push({ section: index + 1, title: section.title, start, end });
    numberCursor += section.count;
  });

  const seenNumbers = new Set<number>();
  specItems.forEach((item, index) => {
    if (seenNumbers.has(item.number)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["items", index, "number"],
        message: `第 ${String(item.number)} 题写了两次逐题规格`,
      });
    }
    seenNumbers.add(item.number);
    if (item.number > blueprint.totalCount) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["items", index, "number"],
        message: `第 ${String(item.number)} 题超出总题量 ${String(blueprint.totalCount)}`,
      });
    }
    if (item.section > blueprint.sections.length) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["items", index, "section"],
        message: `第 ${String(item.number)} 题指向第 ${String(item.section)} 节，但蓝图只有 ${String(blueprint.sections.length)} 节`,
      });
    } else if (
      sectionSumValid &&
      item.number >= 1 &&
      item.number <= blueprint.totalCount &&
      item.section >= 1
    ) {
      const expectedRange = sectionRanges.find(
        (range) => range.start <= range.end && item.number >= range.start && item.number <= range.end,
      );
      if (expectedRange !== undefined && item.section !== expectedRange.section) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["items", index, "section"],
          message: `第 ${String(item.number)} 题应落在第 ${String(expectedRange.section)} 节「${expectedRange.title}」（题号 ${String(expectedRange.start)}–${String(expectedRange.end)}），不能指向第 ${String(item.section)} 节`,
        });
      }
    }
    if (!knownPoints.has(item.knowledgePoint)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["items", index, "knowledgePoint"],
        message: `第 ${String(item.number)} 题的主考点已删除，请重新选择`,
      });
    }
  });

  const missingNumbers: number[] = [];
  for (let number = 1; number <= blueprint.totalCount; number += 1) {
    if (!seenNumbers.has(number)) missingNumbers.push(number);
  }
  if (missingNumbers.length > 0) {
    const rest = missingNumbers.length > 5 ? ` 等 ${String(missingNumbers.length)} 题` : "";
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["items"],
      message: `逐题规格缺少第 ${missingNumbers.slice(0, 5).join("、")}${rest} 题；必须连续覆盖 1–${String(blueprint.totalCount)}`,
    });
  }
}

function formatItemNumbers(items: readonly { readonly number: number }[], limit = 6): string {
  if (items.length === 0) return "";
  const sorted = [...items].map((item) => item.number).sort((left, right) => left - right);
  const shown = sorted.slice(0, limit).join("、");
  const rest = sorted.length > limit ? ` 等 ${String(sorted.length)} 题` : "";
  return `（第 ${shown} 题${rest}）`;
}

export function checkSpecTotals(
  blueprint: FormBlueprint,
  specItems: readonly BlueprintItemSpec[],
  autoGradedPlanned: number,
  ctx: z.RefinementCtx,
): void {
  const pointNames = new Map(
    blueprint.knowledgePoints.map((point) => [point.id, point.name] as const),
  );
  blueprint.sections.forEach((section, index) => {
    const matching = specItems.filter((item) => item.section === index + 1);
    if (matching.length !== section.count) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["items"],
        message: `第 ${String(index + 1)} 节「${section.title}」承诺 ${String(section.count)} 题，逐题规格写了 ${String(matching.length)} 题${formatItemNumbers(matching)}`,
      });
    }
  });

  // 量表题没有 knowledgePoint，逐题规格表达不了它；两者同时出现就是自相矛盾。
  const scaleCount = blueprint.typeMix.scale ?? 0;
  if (scaleCount > 0) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["items"],
      message: `题型分布里有 ${String(scaleCount)} 道量表题，量表没有考点，写不了逐题规格；请去掉量表或整份省略逐题规格`,
    });
  }
  for (const type of QUOTA_TYPES) {
    const matching = specItems.filter((item) => item.type === type);
    const planned = blueprint.typeMix[type] ?? 0;
    if (matching.length !== planned) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["items"],
        message: `逐题规格里${FIELD_TYPE_LABELS[type]} ${String(matching.length)} 道 ≠ 题型分布 ${String(planned)} 道${formatItemNumbers(matching)}`,
      });
    }
  }
  if (
    blueprint.kind === "quiz" &&
    autoGradedPlanned > 0 &&
    !specItems.some((item) => isAutoGradedType(item.type))
  ) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["items"],
      message: "测验逐题规格至少要包含 1 道可自动判分题（单选、多选、填空或数值），仅含简答题无法通过发布门禁",
    });
  }

  const specScoreSum = specItems.reduce((sum, item) => sum + item.score, 0);
  if (specScoreSum !== blueprint.totalScore) {
    const scoreSummary =
      specItems
        .slice(0, 6)
        .map((item) => `第 ${String(item.number)} 题 ${String(item.score)} 分`)
        .join("、") + (specItems.length > 6 ? "…" : "");
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["items"],
      message: `逐题规格分值合计 ${String(specScoreSum)} ≠ 总分 ${String(blueprint.totalScore)}（${scoreSummary}）；对不上的题请逐题核对`,
    });
  }

  if (blueprint.difficultyMix !== undefined) {
    for (const level of DIFFICULTY_LEVELS) {
      const matching = specItems.filter((item) => item.difficulty === level);
      const planned = blueprint.difficultyMix[level] ?? 0;
      if (matching.length !== planned) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["items"],
          message: `逐题规格里「${DIFFICULTY_LABELS[level]}」${String(matching.length)} 道 ≠ 难度分布 ${String(planned)} 道${formatItemNumbers(matching)}`,
        });
      }
    }
  }

  for (const quota of blueprint.quotas ?? []) {
    const matching = specItems.filter(
      (item) => item.knowledgePoint === quota.knowledgePoint && item.type === quota.type,
    );
    if (matching.length === quota.count) continue;
    const pointName = pointNames.get(quota.knowledgePoint) ?? quota.knowledgePoint;
    const verb = matching.length < quota.count ? "只写了" : "写了";
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["items"],
      message: `配额要求「${pointName} · ${FIELD_TYPE_LABELS[quota.type]}」${String(quota.count)} 道，逐题规格${verb} ${String(matching.length)} 道${formatItemNumbers(matching)}`,
    });
  }

  // 分节标题已经写明题型（单选题/填空题/解答题）时，逐题规格不许把别的题型排进该节。
  specItems.forEach((item, index) => {
    const section = blueprint.sections[item.section - 1];
    if (section === undefined) return;
    const expected = expectedTypesOfSection(section.title);
    if (expected === undefined || expected.includes(item.type)) return;
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["items", index, "type"],
      message: `第 ${String(item.number)} 题是${FIELD_TYPE_LABELS[item.type]}，但第 ${String(item.section)} 节「${section.title}」只能放${expected
        .map((type) => FIELD_TYPE_LABELS[type])
        .join("/")}`,
    });
  });
}
