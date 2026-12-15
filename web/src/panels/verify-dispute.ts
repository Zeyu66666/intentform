/**
 * P45 答案独立核对争议的纯函数提取、展示格式化与采纳改题逻辑。
 *
 * 复用 `@intentform/schema` 的 `parseDisputePayload` 解析 `field_error.raw`，
 * 不在前端重复定义争议载荷 schema；题型分支全部穷举 `switch` + `assertNever`。
 */

import { choiceLabel } from "../render/choice";
import {
  assertNever,
  compareExplicitFill,
  compareFillAnswer,
  fillInstructionsByBlank,
  fractionRule,
  fractionCandidateAllowed,
  missingPositiveSign,
  type FillMode,
  parseDisputePayload,
  type AnswerDisputePayload,
  type FormItem,
} from "@intentform/schema";

import type { FieldEntry, FieldErrorEntry } from "../stream/generate-machine";

/** 一道题目与它对应的已解析核对争议。 */
export interface DisputeNotice {
  readonly fieldError: FieldErrorEntry;
  readonly item: FormItem;
  readonly payload: AnswerDisputePayload;
}

/**
 * 从当前预览字段与未解决错误中提取尚未被教师处理的 `E_ANSWER_DISPUTED` 争议，
 * 返回按题目 `id` 索引的只读映射。
 */
export function extractDisputes(
  fields: readonly FieldEntry[],
  errors: ReadonlyMap<number, FieldErrorEntry>,
  resolvedIds: ReadonlySet<string>,
): ReadonlyMap<string, DisputeNotice> {
  const byId = new Map<string, FormItem>();
  const byIndex = new Map<number, FormItem>();
  for (const entry of fields) {
    byId.set(entry.node.id, entry.node);
    byIndex.set(entry.index, entry.node);
  }

  const disputes = new Map<string, DisputeNotice>();
  for (const fieldError of errors.values()) {
    if (!fieldError.codes.includes("E_ANSWER_DISPUTED")) continue;

    // 仅旧录像缺 id 时按题号找。删除或重生成后同序号可能已是另一道题。
    if (fieldError.resolvedBySeq !== null) continue;
    const item = fieldError.id ? byId.get(fieldError.id) : byIndex.get(fieldError.index);
    if (item === undefined) continue;
    if (resolvedIds.has(item.id)) continue;

    const payload = parseDisputePayload(fieldError.raw);
    if (payload === null) continue;
    if (payload.itemType !== item.type) continue;

    disputes.set(item.id, { fieldError, item, payload });
  }

  return disputes;
}

/** 把模型建议答案格式化为教师可读文本。 */
export function formatSuggestedAnswer(item: FormItem, payload: AnswerDisputePayload): string {
  switch (payload.itemType) {
    case "single":
      return item.type === "single" ? choiceLabel(item.options, payload.suggestedAnswer) : "题型已更改";
    case "multi":
      return item.type === "multi" ? payload.suggestedAnswer.map(id => choiceLabel(item.options, id)).join("、") : "题型已更改";
    case "fill":
      return payload.suggestedAnswer.join("／");
    case "number":
      return String(payload.suggestedAnswer);
    default:
      return assertNever(payload);
  }
}

export type DisputeAction =
  | { readonly kind: "replace" }
  | { readonly kind: "allowRational"; readonly modes: readonly FillMode[] }
  | { readonly kind: "editFirst"; readonly reason: string };

/** 先区分数学分歧和可接受写法。改变答案或放宽判分均需要教师显式点选。 */
export function disputeAction(item: FormItem, payload: AnswerDisputePayload): DisputeAction {
  if (item.type !== payload.itemType) return { kind: "editFirst", reason: "题型已改变，请重新核对" };
  if (item.type === "single" || item.type === "multi") {
    const ids = payload.itemType === "single" ? [payload.suggestedAnswer] :
      payload.itemType === "multi" ? payload.suggestedAnswer : [];
    if (!ids.length || new Set(ids).size !== ids.length || ids.some(id => !item.options.some(o => o.id === id))) {
      return { kind: "editFirst", reason: "建议答案与现有选项不符，请先检查选项" };
    }
  }
  if (item.type !== "fill" || payload.itemType !== "fill" || !item.answer) return { kind:"replace" };
  const next = payload.suggestedAnswer;
  if (next.length !== item.answer.length) {
    return { kind:"editFirst", reason:"建议答案的空数与原题不同，请先编辑题目" };
  }
  const instructions = fillInstructionsByBlank(item.title, item.answer.length);
  const restricted = /禁止|不得|不允许|不可|不能|不要|不接受|保留|精确|舍入|小数(?:点后|形式|位)|有效数字|必须|正负号|正号|带符号|最简|指定格式|科学[计记]数|编号|整数形式|只填整数|用小数|用分数/u;
  const modes: FillMode[] = [];
  let equivalent = true;
  let widened = false;
  let incompatible = false;
  for (const [i, answer] of item.answer.entries()) {
    const candidate = next[i] ?? "";
    const mode = item.fillModes?.[i] ?? "text";
    const instruction = instructions[i] ?? item.title;
    if (candidate !== answer && (!fractionCandidateAllowed(instruction,candidate) ||
        missingPositiveSign(instruction,candidate,instructions.length))) {
      return { kind: "editFirst", reason: "建议答案可能不符合这空的书写要求，请先核对答案" };
    }
    if (compareFillAnswer([answer], [candidate], [mode])) {
      modes.push(mode);
    } else if ((mode === "text" || mode === "decimal") && compareExplicitFill(answer, candidate, "rational")) {
      const rule = fractionRule(instruction);
      if (rule === "precision" || rule === "noFraction" || rule === "fractionOnly" || rule === "conflict" ||
          (!rule && restricted.test(instruction)) ||
          /^[+-]?0\d/u.test(answer.trim()) ||
          (rule === "reducedRational" && !compareExplicitFill(answer,candidate,rule))) {
        return { kind: "editFirst", reason: "题目可能限定了书写格式，请先检查判分方式" };
      }
      modes.push(rule ?? "rational");
      widened = true;
    } else {
      equivalent = false;
      if (mode !== "text" && !compareExplicitFill(candidate,candidate,mode)) incompatible = true;
    }
  }
  if (equivalent && widened) return { kind:"allowRational", modes };
  if (incompatible || widened) {
    return { kind:"editFirst", reason:"建议答案与当前判分方式不兼容，请先编辑答案与判分方式" };
  }
  return { kind:"replace" };
}

/** 数值等价时保留原答案和解析，只扩大有差异的空的可接受记法。 */
export function applySuggestedAnswer(item: FormItem, payload: AnswerDisputePayload): FormItem {
  const action = disputeAction(item, payload);
  if (action.kind === "editFirst") return item;
  switch (item.type) {
    case "single":
      if (payload.itemType !== "single") return item;
      return { ...item, answer: payload.suggestedAnswer };
    case "multi":
      if (payload.itemType !== "multi") return item;
      return { ...item, answer: [...payload.suggestedAnswer] };
    case "fill": {
      if (payload.itemType !== "fill") return item;
      if (action.kind === "allowRational") return { ...item, fillModes: [...action.modes] };
      return { ...item, answer: [...payload.suggestedAnswer] };
    }
    case "number":
      if (payload.itemType !== "number") return item;
      return {
        ...item,
        answer: {
          value: payload.suggestedAnswer,
          tolerance: item.answer?.tolerance ?? 0,
        },
      };
    case "short":
    case "scale":
    case "section":
      return item;
    default:
      return assertNever(item);
  }
}
