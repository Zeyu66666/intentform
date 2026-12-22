import { compareSingleAnswer, type ChoiceOption } from "@intentform/schema";
import { unitsConflict } from "./verify-units.ts";
import { printedLetters } from "./verify-options.ts";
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
