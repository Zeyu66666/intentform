/**
 * 课堂交付契约与纯函数（P47：N-10 轻量名单 + N-11 防重复提交令牌 + N-12 收卷控制）。
 *
 * 硬约束：
 * 1. 只依赖 `zod`，不接触任何 Node / 浏览器 API。
 * 2. VC3 字节级零泄漏红线：学生端可触达的所有类型与字段名（`CollectionStatus`、
 *    `PublicRosterView`）及其文案常量绝不含
 *    `answer` / `explanation` / `bloom` / `knowledgePoint` / `objectives`。
 */

import { z } from "zod";

/* --------------------------------- 硬上限与文案 --------------------------------- */

export const ROSTER_MAX_ENTRIES = 500;
export const ROSTER_LABEL_MAX_CHARS = 64;
export const ROSTER_TEXT_MAX_CHARS = 32_000;
export const SUBMIT_TOKEN_MAX_CHARS = 256;
export const ROSTER_SUBMIT_CODE_MAX_CHARS = 128;

export const DUPLICATE_SUBMISSION_MESSAGE = "请勿重复提交，如需重新作答请刷新页面";
export const COLLECTION_CLOSED_MESSAGE = "本表单已停止收集，无法提交";

/* ------------------------------- N-12 收卷控制 -------------------------------- */

export type CollectionClosedReason = "manual" | "deadline";

export interface CollectionStatus {
  readonly closed: boolean;
  readonly reason?: CollectionClosedReason;
  readonly closesAt?: string;
}

const ISO_DATETIME_PREFIX_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;

export const isoDateTimeNullableSchema = z.union([
  z.null(),
  z
    .string()
    .trim()
    .refine(
      (v) => ISO_DATETIME_PREFIX_RE.test(v) && Number.isFinite(Date.parse(v)),
      "截止时间需为合法的 ISO-8601 时间",
    ),
]);

/**
 * 评估表单当前的收集状态。
 *
 * 优先级：手动停止（`isClosed === true`）优先于定时截止（`closesAt`）；
 * 未手动停止且设定了合法截止时间时，`nowMs >= deadlineMs` 即视为已自动截卷。
 */
export function evaluateCollectionStatus(
  control: { readonly isClosed: boolean; readonly closesAt: string | null },
  nowMs: number = Date.now(),
): CollectionStatus {
  if (control.isClosed) {
    return {
      closed: true,
      reason: "manual",
      ...(control.closesAt === null ? {} : { closesAt: control.closesAt }),
    };
  }
  if (control.closesAt !== null) {
    const deadlineMs = Date.parse(control.closesAt);
    if (Number.isFinite(deadlineMs) && nowMs >= deadlineMs) {
      return {
        closed: true,
        reason: "deadline",
        closesAt: control.closesAt,
      };
    }
    return {
      closed: false,
      closesAt: control.closesAt,
    };
  }
  return { closed: false };
}

/* ------------------------------- N-10 轻量名单 -------------------------------- */

export interface RosterEntry {
  readonly id: string;
  readonly label: string;
}

export interface PublicRosterView {
  readonly enabled: true;
  readonly allowResubmit: boolean;
}

export interface TeacherRosterEntry extends RosterEntry {
  readonly submitCode: string;
}

export interface RosterMemberStatus {
  readonly entryId: string;
  readonly label: string;
  readonly submitted: boolean;
  readonly submissionCount: number;
  readonly latestSubmissionId?: string;
  readonly latestScore?: number;
  readonly latestCreatedAt?: string;
}

export interface RosterStatusSummary {
  readonly enabled: boolean;
  readonly allowResubmit: boolean;
  readonly total: number;
  readonly submittedCount: number;
  readonly missingCount: number;
  readonly entries: readonly RosterMemberStatus[];
}

export interface FormRosterResponse {
  readonly ok: true;
  readonly entries: readonly TeacherRosterEntry[];
  readonly allowResubmit: boolean;
}

const ROSTER_SPLIT_RE = /\r\n|\n|[,，;；\t]/;

function cleanRosterDisplayLabel(raw: string): string {
  return raw.trim().replace(/\s+/g, " ");
}

/** 名单标签归一化键：去首尾空白、折叠连续空白为单空格、转小写。 */
export function normalizeRosterLabel(raw: string): string {
  return cleanRosterDisplayLabel(raw).toLowerCase();
}

function dedupeRosterLabels(rawLabels: readonly string[]): readonly string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of rawLabels) {
    const cleaned = cleanRosterDisplayLabel(raw);
    if (cleaned.length === 0) continue;
    const key = normalizeRosterLabel(cleaned);
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(cleaned);
  }
  return result;
}

/**
 * 解析教师粘贴的名单文本：支持换行、中英文逗号、中英文分号与制表符分隔，
 * 按归一化键保序去重，并保留首个出现的原始大小写/格式。
 */
export function parseRosterText(text: string): readonly string[] {
  return dedupeRosterLabels(text.split(ROSTER_SPLIT_RE));
}

/** 导出脱敏别名：将名单序号映射为 `学生#01` 形态，绝不泄露原名任何字符。 */
export function redactRosterLabel(index: number): string {
  const safeIndex = Number.isFinite(index) && index >= 0 ? Math.floor(index) : 0;
  return `学生#${String(safeIndex + 1).padStart(2, "0")}`;
}

const updateRosterRequestBaseSchema = z.union([
  z.object({ text: z.string().max(ROSTER_TEXT_MAX_CHARS) }).strict(),
  z
    .object({
      entries: z
        .array(z.string().trim().min(1).max(ROSTER_LABEL_MAX_CHARS))
        .max(ROSTER_MAX_ENTRIES),
    })
    .strict(),
]);

export type UpdateRosterRequest = z.infer<typeof updateRosterRequestBaseSchema>;

/** 从 `UpdateRosterRequest` 提取归一化去重后的名单展示标签列表（保序）。 */
export function extractRosterLabels(request: UpdateRosterRequest): readonly string[] {
  return "text" in request ? parseRosterText(request.text) : dedupeRosterLabels(request.entries);
}

export const updateRosterRequestSchema = updateRosterRequestBaseSchema.superRefine(
  (value, ctx) => {
    const labels = extractRosterLabels(value);
    const fieldPath = "text" in value ? ["text"] : ["entries"];
    if (labels.length > ROSTER_MAX_ENTRIES) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: fieldPath,
        message: `名单人数不能超过 ${String(ROSTER_MAX_ENTRIES)} 人`,
      });
    }
    for (const label of labels) {
      if (label.length > ROSTER_LABEL_MAX_CHARS) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: fieldPath,
          message: `单条名单姓名不能超过 ${String(ROSTER_LABEL_MAX_CHARS)} 字`,
        });
        break;
      }
    }
  },
);
