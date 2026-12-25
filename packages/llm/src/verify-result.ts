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
  compareFillAnswer,
  compareMultiAnswer,
  compareNumberAnswer,
  compareSingleAnswer,
  readableChoiceReason,
} from "@intentform/schema";
import { extractStemExpectedUnit } from "./verify-units.ts";
import { formatExtractedNumber, extractNumericConclusion } from "./verify-numbers.ts";
import {
  checkSingleSelfConsistency,
  checkMultiSelfConsistency,
  checkFillSelfConsistency,
  checkNumberSelfConsistency,
} from "./verify-consistency.ts";
import {
  type ParsedSolverEntry,
  parseMultiCandidate,
  parseFillCandidate,
  parseNumberCandidate,
} from "./verify-response.ts";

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

function appendConflictReason(base: string | undefined, note: string): string {
  const message = note + "，请核对。";
  return base?.trim() ? base.trim() + "\n" + message : message;
}

export function evaluateObjectiveItem(
  item: AnsweredObjectiveItem,
  entry: ParsedSolverEntry | undefined,
): VerifyItemResult {
  // 原始推导仍用于核对，显示时只把可确认的选项编号转为卷面字母。
  const reason = entry?.reason && (item.type === "single" || item.type === "multi")
    ? readableChoiceReason(item.options, entry.reason) : entry?.reason;
  const reasonPart = reason === undefined ? {} : { reason };
  const unsure = (note?: string): VerifyUnsureResult => ({
    id: item.id,
    itemType: item.type,
    verdict: "unsure",
    ...(note === undefined ? reasonPart : { reason: appendConflictReason(reason, note) }),
  });
  const agree = (): VerifyAgreeResult => ({
    id: item.id,
    itemType: item.type,
    verdict: "agree",
    ...reasonPart,
  });
  if (entry === undefined || entry.verdict === "unsure") return unsure();

  switch (item.type) {
    case "single": {
      if (typeof entry.answer !== "string") {
        return unsure();
      }
      const rawCandidate = entry.answer.trim();
      const optionIds = new Set(item.options.map((option) => option.id));
      if (rawCandidate === "" || !optionIds.has(rawCandidate)) {
        return unsure();
      }
      const consistency = checkSingleSelfConsistency(item.options, rawCandidate, entry.reason);
      if (consistency.status === "conflict") {
        return unsure(consistency.note);
      }
      const candidate = consistency.status === "corrected" ? consistency.corrected : rawCandidate;
      if (compareSingleAnswer(item.answer, candidate)) {
        return agree();
      }
      return {
        id: item.id,
        itemType: "single",
        verdict: "disagree",
        suggestedAnswer: candidate,
        ...reasonPart,
      };
    }
    case "multi": {
      const optionIds = new Set(item.options.map((option) => option.id));
      const rawCandidate = parseMultiCandidate(entry.answer, optionIds);
      if (rawCandidate === undefined) {
        return unsure();
      }
      const consistency = checkMultiSelfConsistency(item.options, rawCandidate, entry.reason);
      if (consistency.status === "conflict") {
        return unsure(consistency.note);
      }
      const candidate = consistency.status === "corrected" ? consistency.corrected : rawCandidate;
      if (compareMultiAnswer(item.answer, candidate)) {
        return agree();
      }
      return {
        id: item.id,
        itemType: "multi",
        verdict: "disagree",
        suggestedAnswer: candidate,
        ...reasonPart,
      };
    }
    case "fill": {
      const rawCandidate = parseFillCandidate(entry.answer, item.answer.length);
      if (rawCandidate === undefined) {
        return unsure();
      }
      const consistency = checkFillSelfConsistency(rawCandidate, entry.reason);
      if (consistency.status === "conflict") {
        return unsure(consistency.note);
      }
      const candidate = consistency.status === "corrected" ? consistency.corrected : rawCandidate;
      if (compareFillAnswer(item.answer, candidate, item.fillModes)) {
        return agree();
      }
      return {
        id: item.id,
        itemType: "fill",
        verdict: "disagree",
        suggestedAnswer: candidate,
        ...reasonPart,
      };
    }
    case "number": {
      const rawCandidate = parseNumberCandidate(entry.answer);
      if (rawCandidate === undefined) {
        return unsure();
      }
      const consistency = checkNumberSelfConsistency(
        rawCandidate,
        item.answer.tolerance,
        entry.reason,
        "verify",
        item.title,
      );
      if (consistency.status === "conflict") {
        return unsure(consistency.note);
      }
      const candidate = consistency.status === "corrected" ? consistency.corrected : rawCandidate;
      if (compareNumberAnswer(item.answer, candidate)) {
        return agree();
      }
      const warning = numericUnitWarning(entry.reason, item.title);
      if (warning !== undefined) return unsure(warning);
      return {
        id: item.id,
        itemType: "number",
        verdict: "disagree",
        suggestedAnswer: candidate,
        ...reasonPart,
      };
    }
    default:
      return assertNever(item);
  }
}
