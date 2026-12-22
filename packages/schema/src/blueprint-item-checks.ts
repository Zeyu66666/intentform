import { z } from "zod";
import type { BlueprintItemSpec, FormBlueprint } from "./blueprint.ts";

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
