/**
 * P45 答案独立核对契约与客观题答案比较器（唯一事实源）。
 *
 * 两件事收敛在同一份纯函数契约里，避免服务端判分、LLM 独立核对与前端复核各抄一套：
 * 1. **客观题答案比较器**：从 `server/src/grading.ts` 抽离的 `single`/`multi`/`fill`/`number`
 *    等价判定口径，判分与独立核对共用同一份实现，绝不漂移。
 * 2. **核对争议载荷与阶段摘要**：复用既有 SSE `field_error`（`codes: ["E_ANSWER_DISPUTED"]`）
 *    与 `thinking`（`kind: "summary"`）通道，不扩展 7 类 SSE 事件类别。
 */

import { z } from "zod";

import { LIMITS } from "./constants.ts";
import type { DeepReadonly } from "./types.ts";

/** 独立核对的三态判定：一致 / 存疑 / 不确定。 */
export const VERIFY_VERDICTS = ["agree", "disagree", "unsure"] as const;

export type VerifyVerdict = (typeof VERIFY_VERDICTS)[number];

/** 阶段摘要固定前缀：用于 `thinking(kind="summary")` 的识别与反解析。 */
export const VERIFY_SUMMARY_PREFIX = "答案核对完成：";

export interface VerifySummaryCounts {
  readonly total: number;
  readonly agree: number;
  readonly disagree: number;
  readonly unsure: number;
}

/** 填空题文本归一化：去首尾空白并转小写，不做模糊匹配。 */
export function normalizeFillText(value: string): string {
  return value.trim().toLowerCase();
}

/**
 * 把 `string` 形态的填空输入按空数拆段。
 *
 * 分隔符同时接受全角「／」与半角 `/`；当题目只有一个空（`blanks <= 1`）时不拆，
 * 避免把 `1/2`、`(a+b)/2` 里的斜杠误判为多空分隔符。
 */
export function splitFillInput(text: string, blanks: number): readonly string[] {
  if (blanks <= 1) return [text];
  return text.split(/[／/]/);
}

function toSegments(value: string | readonly string[]): readonly string[] {
  return typeof value === "string" ? [value] : value;
}

/** 单选题答案比较：去首尾空白后精确比选项 id；多段或空数组判错。 */
export function compareSingleAnswer(
  expected: string,
  candidate: string | readonly string[],
): boolean {
  const wanted = expected.trim();
  if (wanted === "") return false;
  const segments = toSegments(candidate);
  if (segments.length !== 1) return false;
  const given = segments[0];
  if (given === undefined) return false;
  return given.trim() === wanted;
}

/** 多选题答案比较：顺序无关（排序后逐项精确比对），少选、多选或重复均判错。 */
export function compareMultiAnswer(
  expected: readonly string[],
  candidate: string | readonly string[],
): boolean {
  if (expected.length === 0) return false;
  const segments = toSegments(candidate);
  const given = segments.map((entry) => entry.trim()).sort();
  const wanted = expected.map((entry) => entry.trim()).sort();
  if (given.length !== wanted.length) return false;
  return given.every((entry, index) => entry === wanted[index]);
}

/** 填空题答案比较：按空逐下标比对，归一化为 `normalizeFillText`，不做模糊匹配。 */
export function compareFillAnswer(
  expected: readonly string[],
  candidate: string | readonly string[],
): boolean {
  if (expected.length === 0) return false;
  const raw = typeof candidate === "string" ? splitFillInput(candidate, expected.length) : candidate;
  if (raw.length !== expected.length) return false;
  return raw.every((entry, index) => {
    const wanted = expected[index];
    if (wanted === undefined) return false;
    return normalizeFillText(entry) === normalizeFillText(wanted);
  });
}

/** 数值题答案比较：解析成有限数值后与 `expected.value` 差值 `<= expected.tolerance` 判对。 */
export function compareNumberAnswer(
  expected: { readonly value: number; readonly tolerance: number },
  candidate: string | readonly string[] | number,
): boolean {
  if (
    !Number.isFinite(expected.value) ||
    !Number.isFinite(expected.tolerance) ||
    expected.tolerance < 0
  ) {
    return false;
  }

  let parsed: number;
  if (typeof candidate === "number") {
    parsed = candidate;
  } else {
    const segments = toSegments(candidate);
    if (segments.length !== 1) return false;
    const given = segments[0];
    if (given === undefined) return false;
    const text = given.trim();
    if (text === "") return false;
    parsed = Number(text);
  }

  if (!Number.isFinite(parsed)) return false;
  return Math.abs(parsed - expected.value) <= expected.tolerance;
}

const disputeBaseSchema = z.object({
  verdict: z.literal("disagree"),
  reason: z.string().optional(),
});

export const singleDisputePayloadSchema = disputeBaseSchema.extend({
  itemType: z.literal("single"),
  suggestedAnswer: z.string().min(1),
});

export const multiDisputePayloadSchema = disputeBaseSchema.extend({
  itemType: z.literal("multi"),
  suggestedAnswer: z.array(z.string().min(1)).min(1),
});

export const fillDisputePayloadSchema = disputeBaseSchema.extend({
  itemType: z.literal("fill"),
  suggestedAnswer: z.array(z.string().min(1)).min(1),
});

export const numberDisputePayloadSchema = disputeBaseSchema.extend({
  itemType: z.literal("number"),
  suggestedAnswer: z.number().finite(),
});

/**
 * 写入 `field_error.raw`（当 `codes` 含 `E_ANSWER_DISPUTED` 时）的结构化争议载荷。
 *
 * 按 `itemType` 判别联合，确保 `suggestedAnswer` 的类型与对应客观题型严格匹配。
 */
export const answerDisputePayloadSchema = z.discriminatedUnion("itemType", [
  singleDisputePayloadSchema,
  multiDisputePayloadSchema,
  fillDisputePayloadSchema,
  numberDisputePayloadSchema,
]);

export type SingleDisputePayload = DeepReadonly<z.infer<typeof singleDisputePayloadSchema>>;
export type MultiDisputePayload = DeepReadonly<z.infer<typeof multiDisputePayloadSchema>>;
export type FillDisputePayload = DeepReadonly<z.infer<typeof fillDisputePayloadSchema>>;
export type NumberDisputePayload = DeepReadonly<z.infer<typeof numberDisputePayloadSchema>>;

export type AnswerDisputePayload =
  | SingleDisputePayload
  | MultiDisputePayload
  | FillDisputePayload
  | NumberDisputePayload;

/** 截断字符串且不劈开 UTF-16 代理对，避免产生非法孤立代理码元。 */
function sliceCodeUnitSafe(text: string, maxLength: number): string {
  if (maxLength <= 0) return "";
  if (maxLength >= text.length) return text;
  const lastCode = text.charCodeAt(maxLength - 1);
  if (lastCode >= 0xd800 && lastCode <= 0xdbff) {
    return text.slice(0, maxLength - 1);
  }
  return text.slice(0, maxLength);
}

/**
 * 将争议载荷序列化为 JSON，严格保证长度 `<= LIMITS.rawLineMax`。
 *
 * 超长时优先二分截断 `reason`（末尾补 `…`），以保持合法 JSON 与完整 `suggestedAnswer`；
 * 若省略 `reason` 后仍超限（极端长答案），按上限截断以防止 SSE 帧契约校验失败。
 */
export function serializeDisputePayload(payload: AnswerDisputePayload): string {
  const full = JSON.stringify(payload);
  if (full.length <= LIMITS.rawLineMax) {
    return full;
  }

  const { reason, ...withoutReason } = payload;
  const baseJson = JSON.stringify(withoutReason);

  if (reason !== undefined && baseJson.length < LIMITS.rawLineMax) {
    let low = 1;
    let high = reason.length;
    let best: string | null = null;

    while (low <= high) {
      const mid = Math.floor((low + high) / 2);
      const prefix = sliceCodeUnitSafe(reason, mid);
      const candidateReason = prefix.length < reason.length ? `${prefix}…` : prefix;
      const encoded = JSON.stringify({ ...withoutReason, reason: candidateReason });
      if (encoded.length <= LIMITS.rawLineMax) {
        best = encoded;
        low = mid + 1;
      } else {
        high = mid - 1;
      }
    }

    if (best !== null) {
      return best;
    }
  }

  if (baseJson.length <= LIMITS.rawLineMax) {
    return baseJson;
  }

  return sliceCodeUnitSafe(baseJson, LIMITS.rawLineMax);
}

/** 安全解析 `field_error.raw` 中的争议载荷；非 JSON 或不满足 schema 时返回 `null`。 */
export function parseDisputePayload(raw: string): AnswerDisputePayload | null {
  const trimmed = raw.trim();
  if (trimmed === "") return null;

  let value: unknown;
  try {
    value = JSON.parse(trimmed);
  } catch {
    return null;
  }

  const parsed = answerDisputePayloadSchema.safeParse(value);
  if (!parsed.success) return null;
  return parsed.data;
}

/** 生成 `verify` 阶段的 `thinking(kind="summary")` 摘要文案。 */
export function formatVerifySummary(counts: VerifySummaryCounts): string {
  const total = Math.max(0, Math.trunc(counts.total));
  const agree = Math.max(0, Math.trunc(counts.agree));
  const disagree = Math.max(0, Math.trunc(counts.disagree));
  const unsure = Math.max(0, Math.trunc(counts.unsure));
  return `${VERIFY_SUMMARY_PREFIX}共 ${total} 题，一致 ${agree}、存疑 ${disagree}、不确定 ${unsure}`;
}

const VERIFY_SUMMARY_RE = new RegExp(
  `^${VERIFY_SUMMARY_PREFIX}共\\s*(\\d+)\\s*题[，,]\\s*一致\\s*(\\d+)\\s*[、，,]\\s*存疑\\s*(\\d+)\\s*[、，,]\\s*不确定\\s*(\\d+)\\s*$`,
);

/** 从 `thinking(kind="summary")` 的 `delta` 解析核对统计；不匹配时返回 `null`。 */
export function parseVerifySummary(delta: string): VerifySummaryCounts | null {
  const match = VERIFY_SUMMARY_RE.exec(delta.trim());
  if (match === null) return null;

  const total = Number(match[1]);
  const agree = Number(match[2]);
  const disagree = Number(match[3]);
  const unsure = Number(match[4]);

  if (
    !Number.isSafeInteger(total) ||
    !Number.isSafeInteger(agree) ||
    !Number.isSafeInteger(disagree) ||
    !Number.isSafeInteger(unsure)
  ) {
    return null;
  }

  return { total, agree, disagree, unsure };
}
