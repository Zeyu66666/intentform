import {
  assertNever,
  formItemSchema,
  suggestLegacyFillModes,
  normalizeGeneratedFillModes,
  suggestFillModes,
  type FormKind,
} from "@intentform/schema";
import { promptMajor } from "./prompt.ts";
import type { GeneratedNode } from "./validate-line.ts";
import {
  checkFillSelfConsistency,
  checkMultiSelfConsistency,
  checkNumberSelfConsistency,
  checkSingleSelfConsistency,
} from "./verify.ts";

export type GeneratedConsistencyOutcome =
  | { readonly status: "consistent"; readonly node: GeneratedNode }
  | { readonly status: "corrected"; readonly node: GeneratedNode; readonly note: string }
  | { readonly status: "conflict"; readonly note: string };

/**
 * 出题阶段高置信自洽检查（#2）：
 * 当测验客观题的 `explanation` 末尾有明确选项或数值结论、却与 `answer` 冲突时，
 * 优先按高置信推导结论纠偏，无法安全纠偏时拦截交由修复环处理。
 */
export function reconcileGeneratedItemConsistency(
  node: GeneratedNode,
  kind: FormKind,
  version: string,
): GeneratedConsistencyOutcome {
  const result = checkGeneratedAnswer(node, kind);
  if (kind !== "quiz" || result.status === "conflict" || result.node.type !== "fill") return result;
  const item = result.node;
  // 纠偏后的答案也必须满足本题原有判分约束，不能把缺正号的答案放进带符号模式。
  if (result.status === "corrected" && item.fillModes && !formItemSchema.safeParse(item).success) {
    return { status: "conflict", note: "推导结论与逐空判分方式不符，请同时复查答案与格式" };
  }
  const major = promptMajor(version);
  if (major < 10 || !item.answer) return result;
  if (item.fillModes) {
    if (major < 11) return result;
    // 只在生成入口按题面校正，保存后的教师设置和既有版本不重算。
    const fillModes = normalizeGeneratedFillModes(item.title,item.answer,item.fillModes);
    if (fillModes.every((mode,i) => mode === item.fillModes?.[i])) return result;
    return { ...result, node:{ ...item, fillModes } };
  }
  const suggest = major >= 11 ? suggestFillModes : suggestLegacyFillModes;
  const fillModes = suggest(item.title, item.answer);
  if (fillModes.every(mode => mode === "text")) return result;
  return { ...result, node: { ...item, fillModes } };
}

function checkGeneratedAnswer(node: GeneratedNode, kind: FormKind): GeneratedConsistencyOutcome {
  if (kind !== "quiz") return { status: "consistent", node };
  switch (node.type) {
    case "single": {
      if (node.answer === undefined || node.explanation === undefined) {
        return { status: "consistent", node };
      }
      const checked = checkSingleSelfConsistency(node.options, node.answer, node.explanation, "generate");
      if (checked.status === "consistent") return { status: "consistent", node };
      if (checked.status === "corrected") {
        return {
          status: "corrected",
          node: { ...node, answer: checked.corrected },
          note: checked.note,
        };
      }
      return { status: "conflict", note: checked.note };
    }
    case "multi": {
      if (node.answer === undefined || node.explanation === undefined) {
        return { status: "consistent", node };
      }
      const checked = checkMultiSelfConsistency(node.options, node.answer, node.explanation, "generate");
      if (checked.status === "consistent") return { status: "consistent", node };
      if (checked.status === "corrected") {
        return {
          status: "corrected",
          node: { ...node, answer: [...checked.corrected] },
          note: checked.note,
        };
      }
      return { status: "conflict", note: checked.note };
    }
    case "fill": {
      if (node.answer === undefined || node.explanation === undefined) {
        return { status: "consistent", node };
      }
      const checked = checkFillSelfConsistency(node.answer, node.explanation, "generate");
      if (checked.status === "consistent") return { status: "consistent", node };
      if (checked.status === "corrected") {
        return {
          status: "corrected",
          node: { ...node, answer: [...checked.corrected] },
          note: checked.note,
        };
      }
      return { status: "conflict", note: checked.note };
    }
    case "number": {
      if (node.answer === undefined || node.explanation === undefined) {
        return { status: "consistent", node };
      }
      const checked = checkNumberSelfConsistency(
        node.answer.value,
        node.answer.tolerance,
        node.explanation,
        "generate",
        node.title,
      );
      if (checked.status === "consistent") return { status: "consistent", node };
      if (checked.status === "corrected") {
        return {
          status: "corrected",
          node: {
            ...node,
            answer: { value: checked.corrected, tolerance: node.answer.tolerance },
          },
          note: checked.note,
        };
      }
      return { status: "conflict", note: checked.note };
    }
    case "short":
    case "scale":
    case "section":
      return { status: "consistent", node };
    default:
      return assertNever(node);
  }
}
