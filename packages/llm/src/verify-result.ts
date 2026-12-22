import {
  VERIFY_VERDICTS,
  assertNever,
  type AutoGradedType,
  type FillField,
  type MultiField,
  type NumberField,
  type SingleField,
  type VerifySummaryCounts,
  type VerifyVerdict,
} from "@intentform/schema";
import { extractStemExpectedUnit } from "./verify-units.ts";
import { formatExtractedNumber, extractNumericConclusion } from "./verify-numbers.ts";

type AnsweredSingleItem = SingleField & { readonly answer: string };
type AnsweredMultiItem = MultiField & { readonly answer: readonly string[] };
type AnsweredFillItem = FillField & { readonly answer: readonly string[] };
type AnsweredNumberItem = NumberField & {
  readonly answer: { readonly value: number; readonly tolerance: number };
};
export type AnsweredObjectiveItem =
  | AnsweredSingleItem
  | AnsweredMultiItem
  | AnsweredFillItem
  | AnsweredNumberItem;

export interface VerifyAgreeResult {
  readonly id: string;
  readonly itemType: AutoGradedType;
  readonly verdict: "agree";
  readonly reason?: string;
}

export interface VerifyUnsureResult {
  readonly id: string;
  readonly itemType: AutoGradedType;
  readonly verdict: "unsure";
  readonly reason?: string;
}

export type VerifyDisagreeResult =
  | {
      readonly id: string;
      readonly itemType: "single";
      readonly verdict: "disagree";
      readonly suggestedAnswer: string;
      readonly reason?: string;
    }
  | {
      readonly id: string;
      readonly itemType: "multi";
      readonly verdict: "disagree";
      readonly suggestedAnswer: readonly string[];
      readonly reason?: string;
    }
  | {
      readonly id: string;
      readonly itemType: "fill";
      readonly verdict: "disagree";
      readonly suggestedAnswer: readonly string[];
      readonly reason?: string;
    }
  | {
      readonly id: string;
      readonly itemType: "number";
      readonly verdict: "disagree";
      readonly suggestedAnswer: number;
      readonly reason?: string;
    };

export type VerifyItemResult =
  | VerifyAgreeResult
  | VerifyDisagreeResult
  | VerifyUnsureResult;

export function summarizeVerifyResults(results: readonly VerifyItemResult[]): VerifySummaryCounts {
  const counts: Record<VerifyVerdict, number> = {
    agree: 0,
    disagree: 0,
    unsure: 0,
  };
  for (const result of results) {
    switch (result.verdict) {
      case "agree":
      case "disagree":
      case "unsure":
        counts[result.verdict] += 1;
        break;
      default:
        assertNever(result);
    }
  }
  const total = VERIFY_VERDICTS.reduce((sum, verdict) => sum + counts[verdict], 0);
  return {
    total,
    agree: counts.agree,
    disagree: counts.disagree,
    unsure: counts.unsure,
  };
}

/** 数值不同且推导的单位或限定无法确认时，只提示教师核对。 */
export function numericUnitWarning(reason: string | undefined, title: string): string | undefined {
  if (reason === undefined) return undefined;
  const extracted = extractNumericConclusion(reason);
  const expectedUnit = extractStemExpectedUnit(title);
  if (
    (extracted.kind === "explicit" || extracted.kind === "derived" || extracted.kind === "bare") &&
    (extracted.num.unverifiedAnnotation === true ||
      (extracted.num.unit !== undefined &&
        (expectedUnit.kind !== "unit" || expectedUnit.unit !== extracted.num.unit)))
  ) {
    return `无法确认理由中的单位/限定（${formatExtractedNumber(extracted.num)}）与题干作答单位相容`;
  }
  return undefined;
}
