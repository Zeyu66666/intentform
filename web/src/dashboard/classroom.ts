/**
 * 课堂交付看板纯函数（P47：N-10 轻量名单 + N-12 收卷控制）。
 */

import { ROSTER_LABEL_MAX_CHARS, ROSTER_MAX_ENTRIES, ROSTER_TEXT_MAX_CHARS, parseRosterText } from "@intentform/schema";

import { formatDateTime } from "../format";

const LOCAL_DATETIME_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/;

/** 将 ISO-8601 时间转换为 `<input type="datetime-local">` 所需的本地时间字符串 `YYYY-MM-DDTHH:mm`。 */
export function toDatetimeLocalValue(iso: string | null | undefined): string {
  if (iso === null || iso === undefined || iso.trim() === "") return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";

  const pad = (value: number): string => String(value).padStart(2, "0");
  return `${String(date.getFullYear())}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(
    date.getHours(),
  )}:${pad(date.getMinutes())}`;
}

/** 将 `<input type="datetime-local">` 的本地时间字符串转为 UTC ISO-8601 字符串；空串或无效值返回 `null`。 */
export function fromDatetimeLocalValue(localValue: string): string | null {
  const trimmed = localValue.trim();
  if (trimmed === "") return null;

  const match = LOCAL_DATETIME_RE.exec(trimmed);
  if (match === null) {
    const fallback = new Date(trimmed);
    return Number.isNaN(fallback.getTime()) ? null : fallback.toISOString();
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = match[6] === undefined ? 0 : Number(match[6]);
  const date = new Date(year, month - 1, day, hour, minute, second, 0);

  if (
    Number.isNaN(date.getTime()) ||
    date.getFullYear() !== year ||
    date.getMonth() !== month - 1 ||
    date.getDate() !== day ||
    date.getHours() !== hour ||
    date.getMinutes() !== minute
  ) {
    return null;
  }

  return date.toISOString();
}

/** 根据手动开关与截止时间生成简洁的收集状态说明。 */
export function collectionStatusText(closed: boolean, closesAt: string | null): string {
  if (closed) return "已停止收集";
  if (closesAt !== null) {
    const deadlineMs = Date.parse(closesAt);
    if (Number.isFinite(deadlineMs)) {
      return Date.now() >= deadlineMs
        ? `已于 ${formatDateTime(closesAt)} 截止`
        : `将于 ${formatDateTime(closesAt)} 截止`;
    }
  }
  return "收集中";
}

/** 与保存接口使用相同的去重规则和限制，完整保留粘贴的文本，教师可直接修正。 */
export function rosterDraftSummary(text: string): {
  readonly count: number;
  readonly problem: string | null;
} {
  const labels = parseRosterText(text);
  const count = labels.length;
  if (text.length > ROSTER_TEXT_MAX_CHARS) {
    return { count, problem: `名单内容过长，请至少减少 ${text.length - ROSTER_TEXT_MAX_CHARS} 个字符。` };
  }
  if (count > ROSTER_MAX_ENTRIES) {
    return { count, problem: `名单最多 ${ROSTER_MAX_ENTRIES} 人，请减少 ${count - ROSTER_MAX_ENTRIES} 人。` };
  }
  const longEntry = labels.findIndex(label => label.length > ROSTER_LABEL_MAX_CHARS);
  if (longEntry !== -1) {
    return { count, problem: `第 ${longEntry + 1} 位成员的姓名或学号超过 ${ROSTER_LABEL_MAX_CHARS} 个字符。` };
  }
  return { count, problem: null };
}
