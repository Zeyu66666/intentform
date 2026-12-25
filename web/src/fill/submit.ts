/**
 * 提交状态机 + 提交体构造（纯函数，无 React）。
 *
 * 三个必须在这里（而不是 `.tsx`）成立的事实：
 *   1. `formVersionId` 取的是**本次渲染的** `view.versionId`。§3.5 的旧版拒绝策略
 *      全靠它：页面拿着 v1 渲染、服务端已发 v2，比对不等就回 409。
 *      少了这个字段，旧页面就会用新答案判分 —— 那是判分口径污染，不是小 bug。
 *   2. 409 `version_conflict` 有专属状态：先禁用旧版提交，等学生确认切换，
 *      绝不自动刷新（学生刚写了半页，自动刷新等于把答案冲掉）。重试也没用，
 *      因为页面渲染的还是旧版，所以这个分支不能落到通用的"失败可重试"上。
 *   3. 成功后仅在教师已开启解析时展示本次成功响应中的解析。
 */

import {
  COLLECTION_CLOSED_MESSAGE,
  DUPLICATE_SUBMISSION_MESSAGE,
  LIMITS,
  VERSION_CONFLICT_MESSAGE,
  ROSTER_SUBMIT_CODE_MAX_CHARS,
  type AnswerValue,
  type FillViewResponse,
  type FormKind,
  type PublicRosterView,
  type SubmitRequest,
  type SubmitResponse,
  type SubmitReviewItem,
} from "@intentform/schema";

import {
  describeFailure,
  isCollectionClosed,
  isDuplicateSubmission,
  isVersionConflict,
} from "../api/failures";
import type { ApiResult } from "../api/http";
import { isAnswerable, isAnswered, type AnswerState } from "./answers";
import { collectMissingRequired, type MissingField } from "./validate";

/**
 * 多空填空题的分隔符：全角「／」。
 *
 * 为什么不用半角 `/`：数学答案里 `1/2`、`3/4` 很常见，按半角切会把一个答案
 * 切成两个空，学生莫名其妙得 0 分。没有全角分隔符时保留原文，由服务端按实际空数区分分数与分隔符。
 */
export const BLANK_SEPARATOR = "／";

/** 旧版只有一个输入框，兼容之前的多空答案。 */
/** 一个元素 = 一个空。首尾空白先 trim：服务端按 trim 后比对。 */
export function splitBlanks(text: string): readonly string[] {
  return text.split(BLANK_SEPARATOR).map((part) => part.trim());
}

/**
 * 从界面状态生成线缆形状。
 *
 * 只提交**实际作答**的字段：空答案不出现在请求体里（服务端把它当"没答"，
 * 与"答了个空字符串"区分开）。未知字段、`section` 也不会被提交。
 */
export function toWireAnswers(
  items: FillViewResponse["form"]["items"],
  answers: AnswerState,
): SubmitRequest["answers"] {
  const wire: Record<string, AnswerValue> = {};

  for (const item of items) {
    if (!isAnswerable(item)) continue;
    const value = answers[item.id];
    if (!isAnswered(value)) continue;

    if (item.type === "fill") {
      // 新版逐空输入框中，分数、比以及文本中的斜杠均属于当前空。
      if (typeof value === "string" && item.blankCount === 1) {
        wire[item.id] = [value.trim()];
      } else if (typeof value === "string") {
        wire[item.id] = value.includes("/") && !value.includes(BLANK_SEPARATOR)
          ? value.trim()
          : [...splitBlanks(value)];
      } else {
        wire[item.id] = value.map(part => part.trim());
      }
      continue;
    }
    wire[item.id] = value;
  }

  return wire;
}

export type RosterSelectionResult =
  | { readonly ok: true; readonly code?: string }
  | { readonly ok: false; readonly message: string };

export function resolveRosterSelection(
  roster: PublicRosterView | undefined,
  value: string,
): RosterSelectionResult {
  if (roster === undefined) return { ok: true };
  const code = value.trim();
  if (code === "" || code.length > ROSTER_SUBMIT_CODE_MAX_CHARS) {
    return { ok: false, message: "请输入老师发放的个人提交码" };
  }
  return { ok: true, code };
}

export function buildSubmitRequest(
  view: FillViewResponse,
  answers: AnswerState,
  rosterSubmitCode?: string,
): SubmitRequest {
  return {
    slug: view.slug,
    formVersionId: view.versionId,
    answers: toWireAnswers(view.form.items, answers),
    ...(view.submitToken === undefined ? {} : { submitToken: view.submitToken }),
    ...(rosterSubmitCode === undefined ? {} : { rosterSubmitCode }),
  };
}

/** 与 HTTP 客户端完全相同的 JSON 序列化，包含题号、令牌、提交码及转义字符。 */
export function submissionCapacity(request: SubmitRequest): {
  readonly over: boolean;
  readonly remaining: number;
  readonly message: string | null;
} {
  const bytes = new TextEncoder().encode(JSON.stringify(request)).byteLength;
  const remaining = LIMITS.submissionMaxBytes - bytes;
  const limit = LIMITS.submissionMaxBytes / 1024;
  if (remaining < 0) {
    return {
      over: true, remaining,
      message: `整卷超过 ${limit} KiB 上限 ${-remaining} 字节。作答仍在本页，请精简后提交。`,
    };
  }
  return {
    over: false, remaining,
    message: remaining < LIMITS.submissionMaxBytes / 10 ? `整卷还可填写 ${remaining} 字节，常用汉字约占 3 字节。` : null,
  };
}

export interface SubmitSuccess {
  readonly summary: string;
  /** 尚未评分的简答题单独说明，不能算作学生已得分或扣分。 */
  readonly pendingNotice?: string;
  /**
   * 提交后答案解析（A-18）。只有教师打开了该表单的开关，服务端才会返回；
   * 默认 `undefined`，界面因此什么也不多画。
   */
  readonly review?: readonly SubmitReviewItem[];
}

export type SubmitState =
  | { readonly kind: "idle" }
  /** 必答项没填完：把清单交给界面列出来（不静默放行）。 */
  | { readonly kind: "blocked"; readonly missing: readonly MissingField[] }
  | { readonly kind: "submitting" }
  | { readonly kind: "success"; readonly success: SubmitSuccess }
  | { readonly kind: "conflict"; readonly message: string }
  | { readonly kind: "duplicate"; readonly message: string }
  | { readonly kind: "closed"; readonly message: string }
  | { readonly kind: "failed"; readonly message: string };

/** 纯简答卷等待教师批改时不显示零分。 */
export function formatSuccess(
  kind: FormKind,
  score: number,
  maxScore: number,
  pendingScore = 0,
): string {
  if (kind !== "quiz") return "已提交";
  const base = `${String(score)} / ${String(maxScore)} 分`;
  if (pendingScore <= 0) return base;
  return pendingScore === maxScore ? "已交卷" : `当前得分 ${base}`;
}

export function missingSummary(missing: readonly MissingField[]): string {
  return `还有 ${String(missing.length)} 道必答题未完成`;
}

/**
 * 点提交时的第一个状态：先本地跑必答校验，过了才进 `submitting`。
 * 注意 `blocked` 不是错误态 —— 学生补完就能再点，所以按钮不该禁用。
 */
export function beginSubmit(
  items: FillViewResponse["form"]["items"],
  answers: AnswerState,
): SubmitState {
  const missing = collectMissingRequired(items, answers);
  return missing.length > 0 ? { kind: "blocked", missing } : { kind: "submitting" };
}

export function mapSubmitOutcome(
  outcome: ApiResult<SubmitResponse>,
  kind: FormKind,
): SubmitState {
  if (outcome.ok) {
    return {
      kind: "success",
      success: {
        summary: formatSuccess(
          kind,
          outcome.data.score,
          outcome.data.maxScore,
          outcome.data.pendingScore,
        ),
        ...(kind === "quiz" && outcome.data.pendingScore > 0
          ? { pendingNotice: `简答题共 ${outcome.data.pendingScore} 分，待老师批改` }
          : {}),
        // 有才带：没有这个键时 `success.review` 是 `undefined`，界面一行都不多画。
        ...(outcome.data.review === undefined ? {} : { review: outcome.data.review }),
      },
    };
  }

  if (isVersionConflict(outcome.failure)) {
    // 文案来自契约常量：服务端与前端说的是同一句话，改口径只改一处。
    return { kind: "conflict", message: VERSION_CONFLICT_MESSAGE };
  }

  if (isDuplicateSubmission(outcome.failure)) {
    return {
      kind: "duplicate",
      message:
        outcome.failure.message !== "" ? outcome.failure.message : DUPLICATE_SUBMISSION_MESSAGE,
    };
  }

  if (isCollectionClosed(outcome.failure)) {
    return {
      kind: "closed",
      message: outcome.failure.message !== "" ? outcome.failure.message : COLLECTION_CLOSED_MESSAGE,
    };
  }

  return {
    kind: "failed",
    message: describeFailure(outcome.failure, {
      notFound: "这个填写链接已失效（表单可能已被下架）",
      unauthorized: "这个表单暂时不接受提交",
    }),
  };
}

/**
 * 提交按钮能不能点。
 * - `submitting` / `success` / `conflict` 一律不能（冲突要先刷新页面）；
 * - `blocked` 可以 —— 那是本地校验的提示，补完再交是正常流程。
 */
export function canSubmit(state: SubmitState): boolean {
  switch (state.kind) {
    case "idle":
    case "blocked":
    case "failed":
      return true;
    case "submitting":
    case "success":
    case "conflict":
    case "duplicate":
    case "closed":
      return false;
    default:
      return assertNeverState(state);
  }
}

function assertNeverState(state: never): never {
  throw new Error(`未处理的提交状态: ${JSON.stringify(state)}`);
}
