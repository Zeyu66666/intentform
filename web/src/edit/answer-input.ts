/**
 * 答案编辑的纯函数（P18）：Schema 里的答案 ⇄ 面板上的输入草稿。
 *
 * 分成这一层，是因为四种题型的答案形状差得很远（字符串 / 字符串数组 / 两个空 /
 * 数值 + 容差），而面板只应该关心"怎么显示、怎么收字符串"。转换与「人话标签」
 * 都放在这里，`patch-plan` 与 `ItemEditor` 不各写一遍。
 */

import {
  assertNever,
  readableChoiceReason,
  type AnswerPayload,
  type ChoiceOption,
  type FormItem,
  type FillMode,
  type RewriteExplanationResponse,
} from "@intentform/schema";

import { describeFailure } from "../api/failures";
import type { ApiResult } from "../api/http";

/** 面板持有的答案草稿：数字也先留原文，解析失败就是 `NaN`，不静默当 0。 */
export type AnswerDraft =
  | { readonly type: "single"; readonly id: string }
  | { readonly type: "multi"; readonly ids: readonly string[] }
  | { readonly type: "fill"; readonly blanks: readonly string[]; readonly fillModes?: readonly FillMode[] }
  | { readonly type: "number"; readonly value: string; readonly tolerance: string };

export function fillModePayload(modes: readonly FillMode[] | undefined): { fillModes?: FillMode[] } {
  return modes && modes.length > 0 ? { fillModes: [...modes] } : {};
}

/** 教师增删一行时保留前后未动的答案规则，新增空默认按文本比较。 */
export function alignFillModes(
  before: readonly string[], after: readonly string[], modes: readonly FillMode[] | undefined,
): readonly FillMode[] {
  if (!modes?.length) return [];
  if (before.length === after.length) return modes;
  let prefix = 0;
  while (prefix < Math.min(before.length, after.length) && before[prefix] === after[prefix]) prefix++;
  let suffix = 0;
  while (suffix < Math.min(before.length, after.length) - prefix &&
    before[before.length - 1 - suffix] === after[after.length - 1 - suffix]) suffix++;
  return after.map((_, i) => {
    if (i < prefix) return modes[i] ?? "text";
    if (i >= after.length - suffix) return modes[i + before.length - after.length] ?? "text";
    return "text";
  });
}

/** 这道题能不能编辑答案（只有四种自动判分题型）。 */
export function supportsAnswer(item: FormItem): boolean {
  return item.type === "single" || item.type === "multi" || item.type === "fill" || item.type === "number";
}

/** Schema → 草稿。没有答案时给出"空"的草稿（而不是 `null`），面板才能正常渲染输入框。 */
export function answerDraftOf(item: FormItem): AnswerDraft | null {
  switch (item.type) {
    case "single":
      return { type: "single", id: item.answer ?? "" };
    case "multi":
      return { type: "multi", ids: item.answer ?? [] };
    case "fill":
      return { type: "fill", blanks: item.answer ?? [""], ...fillModePayload(item.fillModes) };
    case "number":
      return {
        type: "number",
        value: item.answer === undefined ? "" : String(item.answer.value),
        tolerance: item.answer === undefined ? "0" : String(item.answer.tolerance),
      };
    case "short":
    case "scale":
    case "section":
      return null;
  }
}

/** 契约载荷 → 草稿（草稿里存的是载荷，面板要的是可编辑形状）。 */
export function answerDraftOfPayload(payload: AnswerPayload): AnswerDraft {
  switch (payload.type) {
    case "single":
      return { type: "single", id: payload.answer };
    case "multi":
      return { type: "multi", ids: payload.answer };
    case "fill":
      return { type: "fill", blanks: payload.answer, ...fillModePayload(payload.fillModes) };
    case "number":
      return {
        type: "number",
        value: String(payload.answer.value),
        tolerance: String(payload.answer.tolerance),
      };
  }
}

/** 草稿 → 契约载荷。空值在这里不校验，校验在 `patch-plan` 里做（它要报具体题号）。 */
export function toAnswerPayload(draft: AnswerDraft): AnswerPayload {
  switch (draft.type) {
    case "single":
      return { type: "single", answer: draft.id };
    case "multi":
      return { type: "multi", answer: [...draft.ids] };
    case "fill":
      return { type: "fill", answer: draft.blanks.map((blank) => blank.trim()), ...fillModePayload(draft.fillModes) };
    case "number":
      return {
        type: "number",
        // `Number("")` 是 0：空输入必须当"没填"，不能静默变成正确答案 0。
        answer: {
          value: draft.value.trim() === "" ? Number.NaN : Number(draft.value),
          tolerance: draft.tolerance.trim() === "" ? Number.NaN : Number(draft.tolerance),
        },
      };
  }
}

/** 答案的人话版本（差异/摘要用）：选项显示文字，不显示 id。 */
export function answerLabel(item: FormItem, payload: AnswerPayload): string {
  const optionText = (id: string): string => {
    if (item.type === "single" || item.type === "multi") {
      return item.options.find((option) => option.id === id)?.text ?? "选项已不存在";
    }
    return "题型已更改";
  };
  switch (payload.type) {
    case "single":
      return optionText(payload.answer);
    case "multi":
      return payload.answer.map(optionText).join("、");
    case "fill":
      return payload.answer.join("／");
    case "number":
      return payload.answer.tolerance === 0
        ? String(payload.answer.value)
        : `${String(payload.answer.value)} ± ${String(payload.answer.tolerance)}`;
  }
}

/** 规范化题目答案签名，用于检测答案是否变更（无有效答案时返回 `null`）。 */
export function answerSignatureOfItem(item: FormItem): string | null {
  switch (item.type) {
    case "single":
      return item.answer === undefined || item.answer === ""
        ? null
        : JSON.stringify({ type: "single", answer: item.answer });
    case "multi":
      return item.answer === undefined || item.answer.length === 0
        ? null
        : JSON.stringify({ type: "multi", answer: [...item.answer].sort() });
    case "fill": {
      if (item.answer === undefined) return null;
      const blanks = item.answer.map((entry) => entry.trim()).filter((entry) => entry !== "");
      return blanks.length === 0 ? null : JSON.stringify({ type: "fill", answer: blanks });
    }
    case "number":
      return item.answer === undefined
        ? null
        : JSON.stringify({
            type: "number",
            value: item.answer.value,
            tolerance: item.answer.tolerance,
          });
    case "short":
    case "scale":
    case "section":
      return null;
    default:
      return assertNever(item);
  }
}

/** 规范化编辑草稿答案签名（与 `answerSignatureOfItem` 同口径）。 */
export function answerSignatureOfDraft(draft: AnswerDraft | null): string | null {
  if (draft === null) return null;
  switch (draft.type) {
    case "single":
      return draft.id === "" ? null : JSON.stringify({ type: "single", answer: draft.id });
    case "multi":
      return draft.ids.length === 0
        ? null
        : JSON.stringify({ type: "multi", answer: [...draft.ids].sort() });
    case "fill": {
      const blanks = draft.blanks.map((entry) => entry.trim()).filter((entry) => entry !== "");
      return blanks.length === 0 ? null : JSON.stringify({ type: "fill", answer: blanks });
    }
    case "number": {
      const value = draft.value.trim() === "" ? Number.NaN : Number(draft.value);
      if (!Number.isFinite(value)) return null;
      const rawTol = draft.tolerance.trim() === "" ? 0 : Number(draft.tolerance);
      const tolerance = Number.isFinite(rawTol) && rawTol >= 0 ? rawTol : 0;
      return JSON.stringify({ type: "number", value, tolerance });
    }
    default:
      return assertNever(draft);
  }
}

/** 不可变地回填教师侧解析文本（仅适用于支持 `explanation` 的题型）。 */
export function withExplanationApplied(item: FormItem, explanation: string): FormItem {
  const trimmed = explanation.trim();
  switch (item.type) {
    case "single":
    case "multi":
    case "fill":
    case "number":
    case "short":
      return trimmed === "" ? item : { ...item, explanation: trimmed };
    case "scale":
    case "section":
      return item;
    default:
      return assertNever(item);
  }
}

/**
 * 解析重写请求发起时的完整题目快照（供 `App.tsx`、`GeneratedItemEditor.tsx`、`ItemEditor.tsx` 共用）。
 *
 * 响应返回时（无论成功、失败或回退 `verifyReason` 分支）必须与当前最新快照逐字段比对；
 * 只要题干、选项、答案、解析任一项在途被教师改动，立即丢弃晚到响应，保留最新编辑内容与过期提示。
 */
export interface RewriteItemSnapshot {
  readonly itemId: string;
  readonly stem: string;
  readonly optionsSignature: string;
  readonly answerSignature: string | null;
  readonly explanation: string;
}

export function optionsSignatureOf(
  options: readonly ChoiceOption[] | null | undefined,
): string {
  if (options === null || options === undefined || options.length === 0) return "";
  return JSON.stringify(options.map((opt) => [opt.id, opt.text]));
}

export function rewriteSnapshotOfItem(item: FormItem): RewriteItemSnapshot {
  return {
    itemId: item.id,
    stem: item.title,
    optionsSignature: "options" in item ? optionsSignatureOf(item.options) : "",
    answerSignature: answerSignatureOfItem(item),
    explanation:
      item.type === "section"
        ? item.description ?? ""
        : "explanation" in item
          ? item.explanation ?? ""
          : "",
  };
}

export function rewriteSnapshotOfDraft(
  itemId: string,
  draft: {
    readonly stem: string;
    readonly options: readonly ChoiceOption[] | null;
    readonly answer: AnswerDraft | null;
    readonly explanation: string;
  },
): RewriteItemSnapshot {
  return {
    itemId,
    stem: draft.stem,
    optionsSignature: optionsSignatureOf(draft.options),
    answerSignature: answerSignatureOfDraft(draft.answer),
    explanation: draft.explanation,
  };
}

export function isRewriteSnapshotEqual(
  a: RewriteItemSnapshot,
  b: RewriteItemSnapshot,
): boolean {
  return (
    a.itemId === b.itemId &&
    a.stem === b.stem &&
    a.optionsSignature === b.optionsSignature &&
    a.answerSignature === b.answerSignature &&
    a.explanation === b.explanation
  );
}

export type DisputeRewriteDecision =
  | { readonly kind: "discard" }
  | { readonly kind: "apply"; readonly explanation: string }
  | { readonly kind: "fallback"; readonly explanation: string; readonly message: string }
  | { readonly kind: "error"; readonly message: string };

/**
 * 采纳模型建议答案后的解析重写落地裁决：
 * 成功分支与 `verifyReason` 回退分支统一受快照一致性保护，杜绝旧答案理由写入新答案题目。
 */
export function resolveDisputeRewriteDecision(options: {
  readonly requestSnapshot: RewriteItemSnapshot;
  readonly currentItem: FormItem | undefined;
  readonly outcome: ApiResult<RewriteExplanationResponse>;
  readonly verifyReason: string;
}): DisputeRewriteDecision {
  const { requestSnapshot, currentItem, outcome, verifyReason } = options;
  if (
    currentItem === undefined ||
    !isRewriteSnapshotEqual(requestSnapshot, rewriteSnapshotOfItem(currentItem))
  ) {
    return { kind: "discard" };
  }

  if (outcome.ok && outcome.data.explanation.trim() !== "") {
    return { kind: "apply", explanation: outcome.data.explanation };
  }

  const trimmedReason = verifyReason.trim();
  if (trimmedReason !== "") {
    return {
      kind: "fallback",
      explanation: currentItem.type === "single" || currentItem.type === "multi"
        ? readableChoiceReason(currentItem.options,trimmedReason) : trimmedReason,
      message: "暂时无法生成新解析，已改用答案核对时的解题步骤",
    };
  }

  return {
    kind: "error",
    message: outcome.ok
      ? "未能生成新解析"
      : describeFailure(outcome.failure, { notFound: "暂时无法重写解析" }),
  };
}

export type ManualRewriteDecision =
  | { readonly kind: "discard" }
  | { readonly kind: "apply"; readonly explanation: string }
  | { readonly kind: "error"; readonly message: string };

/** 手动点击「按新答案重写解析」后的落地裁决（供生成页与编辑页共用）。 */
export function resolveManualRewriteDecision(options: {
  readonly requestSnapshot: RewriteItemSnapshot;
  readonly currentSnapshot: RewriteItemSnapshot;
  readonly outcome: ApiResult<RewriteExplanationResponse>;
}): ManualRewriteDecision {
  const { requestSnapshot, currentSnapshot, outcome } = options;
  if (!isRewriteSnapshotEqual(requestSnapshot, currentSnapshot)) {
    return { kind: "discard" };
  }
  if (!outcome.ok) {
    return {
      kind: "error",
      message: describeFailure(outcome.failure, { notFound: "暂时无法重写解析" }),
    };
  }
  if (outcome.data.explanation.trim() === "") {
    return { kind: "error", message: "未能生成新解析" };
  }
  return { kind: "apply", explanation: outcome.data.explanation };
}
