/**
 * P45 答案独立核对争议的纯函数提取、展示格式化与采纳改题逻辑。
 *
 * 复用 `@intentform/schema` 的 `parseDisputePayload` 解析 `field_error.raw`，
 * 不在前端重复定义争议载荷 schema；题型分支全部穷举 `switch` + `assertNever`。
 */

import {
  assertNever,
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

    const item =
      (fieldError.id !== "" ? byId.get(fieldError.id) : undefined) ??
      byIndex.get(fieldError.index);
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
    case "single": {
      const option =
        item.type === "single"
          ? item.options.find((entry) => entry.id === payload.suggestedAnswer)
          : undefined;
      return option === undefined
        ? payload.suggestedAnswer
        : `${payload.suggestedAnswer}（${option.text}）`;
    }
    case "multi": {
      if (item.type !== "multi") {
        return payload.suggestedAnswer.join("、");
      }
      return payload.suggestedAnswer
        .map((id) => {
          const option = item.options.find((entry) => entry.id === id);
          return option === undefined ? id : `${id}（${option.text}）`;
        })
        .join("、");
    }
    case "fill":
      return payload.suggestedAnswer.join("／");
    case "number":
      return String(payload.suggestedAnswer);
    default:
      return assertNever(payload);
  }
}

/** 不可变地把模型建议答案应用到题目上（仅当题型与载荷匹配时替换 `answer`）。 */
export function applySuggestedAnswer(item: FormItem, payload: AnswerDisputePayload): FormItem {
  switch (item.type) {
    case "single":
      if (payload.itemType !== "single") return item;
      return { ...item, answer: payload.suggestedAnswer };
    case "multi":
      if (payload.itemType !== "multi") return item;
      return { ...item, answer: [...payload.suggestedAnswer] };
    case "fill":
      if (payload.itemType !== "fill") return item;
      return { ...item, answer: [...payload.suggestedAnswer] };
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
