import { compareSingleAnswer, type ChoiceOption, assertNever, compareMultiAnswer } from "@intentform/schema";
import { unitsConflict } from "./verify-units.ts";
import {
  printedLetters,
  extractExplicitSingleOptionRef,
  extractExclusiveSingleOptionRef,
  extractExplicitMultiOptionRefs,
} from "./verify-options.ts";
import { parsePureNumericText, formatExtractedNumber, extractNumericConclusion } from "./verify-numbers.ts";

/* --------------------- 推导结论与落盘答案自洽检测（#2/#4） --------------------- */

export type SelfConsistencyMode = "verify" | "generate";

export type SelfConsistencyOutcome<T> =
  | { readonly status: "consistent" }
  | { readonly status: "corrected"; readonly corrected: T; readonly note: string }
  | { readonly status: "conflict"; readonly note: string };

/** 没有明确选项声明时，再根据数值和单位核对。 */
export function checkNumericOption(
  options: readonly ChoiceOption[],
  candidate: string,
  text: string,
  mode: SelfConsistencyMode,
): SelfConsistencyOutcome<string> {
  const letters = printedLetters(options);
  const numeric = extractNumericConclusion(text);
  if (numeric.kind === "none") return { status: "consistent" };
  if (numeric.kind === "ambiguous") {
    if (mode === "generate") return { status: "consistent" };
    return {
      status: "conflict",
      note: `推导中出现多个冲突数值结论（${numeric.values.join("/")}）`,
    };
  }
  // generate 阶段仅认 Tier 1 显式最终答案声明词，严禁抓裸 `= <num>` 或中间算式
  if (mode === "generate" && numeric.kind !== "explicit") {
    return { status: "consistent" };
  }

  const finalNum = numeric.num;
  const candidateOpt = options.find((option) => compareSingleAnswer(option.id, candidate));
  const candidateNum =
    candidateOpt === undefined ? undefined : parsePureNumericText(candidateOpt.text);

  if (candidateNum !== undefined) {
    const valueMatches = Math.abs(candidateNum.value - finalNum.value) <= 1e-6;
    const unitConflicts = unitsConflict(finalNum.unit, candidateNum.unit);
    if (valueMatches && !unitConflicts) {
      return { status: "consistent" };
    }
    if (unitConflicts) {
      const matchingOpts = options.filter((option) => {
        const optNum = parsePureNumericText(option.text);
        return (
          optNum !== undefined &&
          Math.abs(optNum.value - finalNum.value) <= 1e-6 &&
          !unitsConflict(finalNum.unit, optNum.unit) &&
          (finalNum.unit === undefined || optNum.unit === finalNum.unit)
        );
      });
      if (numeric.kind === "explicit" && matchingOpts.length === 1) {
        const matched = matchingOpts[0];
        if (matched !== undefined && !compareSingleAnswer(matched.id, candidate)) {
          return {
            status: "corrected",
            corrected: matched.id,
            note: `计算结果为 ${formatExtractedNumber(finalNum)}，对应选项 ${letters(matched.id)}，与选项 ${letters(candidate)} 的单位不同`,
          };
        }
      }
      return {
        status: "conflict",
        note: `计算结果为 ${formatExtractedNumber(finalNum)}，与选项 ${letters(candidate)}（${candidateOpt?.text ?? ""}）的单位不同`,
      };
    }
  }

  const matchingOpts = options.filter((option) => {
    const optNum = parsePureNumericText(option.text);
    return (
      optNum !== undefined &&
      Math.abs(optNum.value - finalNum.value) <= 1e-6 &&
      !unitsConflict(finalNum.unit, optNum.unit)
    );
  });
  if (numeric.kind === "explicit" && matchingOpts.length === 1) {
    const matched = matchingOpts[0];
    if (matched !== undefined && !compareSingleAnswer(matched.id, candidate)) {
      return {
        status: "corrected",
        corrected: matched.id,
        note: `计算结果为 ${formatExtractedNumber(finalNum)}，对应选项 ${letters(matched.id)}，答案却选了选项 ${letters(candidate)}`,
      };
    }
  }
  if (candidateNum !== undefined && Math.abs(candidateNum.value - finalNum.value) > 1e-6) {
    return {
      status: "conflict",
      note: `计算结果为 ${formatExtractedNumber(finalNum)}，与选项 ${letters(candidate)}（${candidateOpt?.text ?? ""}）不符`,
    };
  }

  return { status: "consistent" };
}

/** 检查单选题的推导文本与候选答案是否自洽。 */
export function checkSingleSelfConsistency(
  options: readonly ChoiceOption[],
  candidate: string,
  text: string | undefined,
  mode: SelfConsistencyMode = "verify",
): SelfConsistencyOutcome<string> {
  if (text === undefined || text.trim() === "") return { status: "consistent" };

  const letters = printedLetters(options);
  const explicitOption = extractExplicitSingleOptionRef(text, options);
  if (explicitOption.kind === "multiple_conflict") {
    if (mode === "generate") return { status: "consistent" };
    return {
      status: "conflict",
      note: `解题过程给出了不同的选项 ${letters(...explicitOption.ids)}`,
    };
  }
  if (explicitOption.kind === "unique") {
    const res = explicitOption.resolution;
    switch (res.kind) {
      case "resolved":
        if (compareSingleAnswer(candidate, res.id)) {
          return { status: "consistent" };
        }
        return {
          status: "corrected",
          corrected: res.id,
          note: `解题过程选的是选项 ${letters(res.id)}，答案却选了选项 ${letters(candidate)}`,
        };
      case "ambiguous": {
        const hitsEither =
          compareSingleAnswer(candidate, res.byId) ||
          compareSingleAnswer(candidate, res.byPosition);
        if (mode === "generate") {
          return hitsEither
            ? { status: "consistent" }
            : {
                status: "conflict",
                note: `解析中的字母与试卷的选项顺序不符，无法确认选项 ${letters(candidate)} 是否正确`,
              };
        }
        // verify 侧遇到显示字母与内部 ID 错位歧义时，绝不放行可能误导的建议答案，降级 unsure
        return {
          status: "conflict",
          note: `解析中的字母与试卷的选项顺序不符，无法确定指的是选项 ${letters(res.byId)} 还是 ${letters(res.byPosition)}`,
        };
      }
      case "position_only":
      case "id_only":
        if (compareSingleAnswer(candidate, res.id)) {
          return { status: "consistent" };
        }
        return {
          status: "conflict",
          note: `解题过程选的是选项 ${letters(res.id)}，答案却选了选项 ${letters(candidate)}`,
        };
      default:
        return assertNever(res);
    }
  }

  return checkNumericOption(options, candidate, text, mode);
}

/** 检查多选题的推导文本与候选答案是否自洽。 */
export function checkMultiSelfConsistency(
  options: readonly ChoiceOption[],
  candidate: readonly string[],
  text: string | undefined,
  mode: SelfConsistencyMode = "verify",
): SelfConsistencyOutcome<readonly string[]> {
  if (text === undefined || text.trim() === "") return { status: "consistent" };

  const letters = printedLetters(options);
  // 先查多选题单项排他结论（如「故只选 B」「仅选 B」「只有 B 正确」）
  const exclusiveSingle = extractExclusiveSingleOptionRef(text, options);
  if (exclusiveSingle !== undefined) {
    if (exclusiveSingle.kind === "ambiguous") {
      const hitsEither =
        compareMultiAnswer(candidate, [exclusiveSingle.byId]) ||
        compareMultiAnswer(candidate, [exclusiveSingle.byPosition]);
      if (mode === "generate" && hitsEither) return { status: "consistent" };
      return {
        status: "conflict",
        note: `解析只选了一项，但字母与选项顺序不符，无法确定指的是选项 ${letters(exclusiveSingle.byId)} 还是 ${letters(exclusiveSingle.byPosition)}`,
      };
    }
    if (compareMultiAnswer(candidate, [exclusiveSingle.id])) {
      return { status: "consistent" };
    }
    return {
      status: "conflict",
      note: `解题过程只选了选项 ${letters(exclusiveSingle.id)}，与答案 ${letters(...candidate)} 不符`,
    };
  }

  const explicitOpts = extractExplicitMultiOptionRefs(text, options);
  if (explicitOpts.kind === "ambiguous") {
    const hitsEither =
      compareMultiAnswer(candidate, explicitOpts.byIds) ||
      compareMultiAnswer(candidate, explicitOpts.byPositions);
    if (mode === "generate") {
      return hitsEither
        ? { status: "consistent" }
        : {
            status: "conflict",
            note: `解析中的字母与试卷的选项顺序不符，无法确认答案 ${letters(...candidate)} 是否正确`,
          };
    }
    return {
      status: "conflict",
      note: `解析中的字母与试卷的选项顺序不符，无法确定指的是 ${letters(...explicitOpts.byIds)} 还是 ${letters(...explicitOpts.byPositions)}`,
    };
  }
  if (explicitOpts.kind === "resolved" && !compareMultiAnswer(candidate, explicitOpts.ids)) {
    if (explicitOpts.allAligned) {
      return {
        status: "corrected",
        corrected: explicitOpts.ids,
        note: `解析选了 ${letters(...explicitOpts.ids)}，与答案 ${letters(...candidate)} 不符`,
      };
    }
    if (mode === "verify") {
      return {
        status: "conflict",
        note: `解析选了 ${letters(...explicitOpts.ids)}，与答案 ${letters(...candidate)} 不符`,
      };
    }
  }
  return { status: "consistent" };
}
