/**
 * 课堂交付仓库（P47：N-10 轻量名单 + N-11 防重放令牌 + N-12 收卷控制）。
 *
 * 隐私红线：本文件所有函数绝不向日志/stderr 输出任何学生姓名、学号或名单内容。
 */

import { randomBytes } from "node:crypto";
import { normalizeRosterLabel, type RosterEntry } from "@intentform/schema";
import type { Db } from "./index.ts";

export interface CollectionControlRecord {
  readonly isClosed: boolean;
  readonly closesAt: string | null;
  readonly rosterAllowResubmit: boolean;
}

export interface SubmissionIdentityRecord {
  readonly submissionId: string;
  readonly formId: string;
  readonly formVersionId: string;
  readonly rosterEntryId: string;
  readonly labelSnapshot: string;
  readonly createdAt: string;
}

export interface ConsumeSubmitTokenInput {
  readonly tokenId: string;
  readonly formId: string;
  readonly expiresAtSec: number;
  readonly usedAt: string;
}

function newRosterEntryId(): string {
  return `rst_${randomBytes(8).toString("hex")}`;
}

/** 读收卷控制与名单重交策略；无行时返回全部默认值。 */
export function getCollectionControl(db: Db, formId: string): CollectionControlRecord {
  const row = db
    .prepare<
      [string],
      {
        is_closed: number;
        closes_at: string | null;
        roster_allow_resubmit: number;
      }
    >(
      `SELECT is_closed, closes_at, roster_allow_resubmit
         FROM form_collection_controls
        WHERE form_id = ?`,
    )
    .get(formId);
  if (row === undefined) {
    return {
      isClosed: false,
      closesAt: null,
      rosterAllowResubmit: false,
    };
  }
  return {
    isClosed: row.is_closed === 1,
    closesAt: row.closes_at,
    rosterAllowResubmit: row.roster_allow_resubmit === 1,
  };
}

/** 覆盖写收卷控制与名单重交策略。 */
export function setCollectionControl(
  db: Db,
  formId: string,
  control: CollectionControlRecord,
  updatedAt: string,
): void {
  db.prepare(
    `INSERT INTO form_collection_controls
       (form_id, is_closed, closes_at, roster_allow_resubmit, updated_at)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(form_id) DO UPDATE SET
       is_closed = excluded.is_closed,
       closes_at = excluded.closes_at,
       roster_allow_resubmit = excluded.roster_allow_resubmit,
       updated_at = excluded.updated_at`,
  ).run(
    formId,
    control.isClosed ? 1 : 0,
    control.closesAt,
    control.rosterAllowResubmit ? 1 : 0,
    updatedAt,
  );
}

export function hasRoster(db: Db, formId: string): boolean {
  return db.prepare("SELECT 1 FROM form_roster_entries WHERE form_id = ? LIMIT 1").get(formId) !== undefined;
}

/** 按教师导入顺序读取表单的轻量名单。 */
export function listRosterEntries(db: Db, formId: string): readonly RosterEntry[] {
  return db
    .prepare<[string], { id: string; label: string }>(
      `SELECT id, label
         FROM form_roster_entries
        WHERE form_id = ?
        ORDER BY sort_order ASC, created_at ASC, id ASC`,
    )
    .all(formId)
    .map((row) => ({ id: row.id, label: row.label }));
}

/**
 * 原子替换表单的轻量名单。
 *
 * 按归一化键复用原有条目的 `id`，保证已有成员在教师增删改名单顺序后
 * 仍能与历史 `submission_identities` 保持关联；新成员分配新 `rst_` 前缀 id。
 */
export function replaceRosterEntries(
  db: Db,
  formId: string,
  labels: readonly string[],
  nowIso: string,
): readonly RosterEntry[] | undefined {
  const run = db.transaction((): readonly RosterEntry[] | undefined => {
    const existing = db
      .prepare<[string], { id: string; normalized_label: string }>(
        "SELECT id, normalized_label FROM form_roster_entries WHERE form_id = ?",
      )
      .all(formId);
    const existingIdByNorm = new Map<string, string>(
      existing.map((row) => [row.normalized_label, row.id]),
    );

    const seenNorm = new Set<string>();
    const nextRows: { readonly id: string; readonly label: string; readonly normalized: string }[] =
      [];
    for (const raw of labels) {
      const cleaned = raw.trim().replace(/\s+/g, " ");
      if (cleaned.length === 0) continue;
      const normalized = normalizeRosterLabel(cleaned);
      if (seenNorm.has(normalized)) continue;
      seenNorm.add(normalized);
      const id = existingIdByNorm.get(normalized) ?? newRosterEntryId();
      nextRows.push({ id, label: cleaned, normalized });
    }

    // 已交成员的 ID 是成绩归属依据。删除再按姓名重建会把重交算作两个人，
    // 自动合并同名新生也不安全。拒绝整次破坏性替换，顺序调整仍复用 ID。
    const submitted = db.prepare<[string], { normalized_label: string }>(
      `SELECT r.normalized_label FROM form_roster_entries r
        WHERE r.form_id = ? AND EXISTS (
          SELECT 1 FROM submission_identities s
           WHERE s.form_id = r.form_id AND s.roster_entry_id = r.id
        )`,
    ).all(formId);
    if (submitted.some(row => !seenNorm.has(row.normalized_label))) return undefined;
    db.prepare("DELETE FROM form_roster_entries WHERE form_id = ?").run(formId);

    const insertStmt = db.prepare(
      `INSERT INTO form_roster_entries
         (id, form_id, label, normalized_label, sort_order, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    );
    for (const [index, entry] of nextRows.entries()) {
      insertStmt.run(entry.id, formId, entry.label, entry.normalized, index, nowIso);
    }

    return nextRows.map((entry) => ({ id: entry.id, label: entry.label }));
  });
  return run.immediate();
}

export function findRosterEntryById(
  db: Db,
  formId: string,
  entryId: string,
): RosterEntry | undefined {
  const row = db
    .prepare<[string, string], { id: string; label: string }>(
      "SELECT id, label FROM form_roster_entries WHERE form_id = ? AND id = ?",
    )
    .get(formId, entryId);
  return row === undefined ? undefined : { id: row.id, label: row.label };
}

export function insertSubmissionIdentity(db: Db, input: SubmissionIdentityRecord): void {
  db.prepare(
    `INSERT INTO submission_identities
       (submission_id, form_id, form_version_id, roster_entry_id, label_snapshot, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(
    input.submissionId,
    input.formId,
    input.formVersionId,
    input.rosterEntryId,
    input.labelSnapshot,
    input.createdAt,
  );
}

export function listSubmissionIdentities(
  db: Db,
  formId: string,
  formVersionId: string,
): readonly SubmissionIdentityRecord[] {
  return db
    .prepare<
      [string, string],
      {
        submission_id: string;
        form_id: string;
        form_version_id: string;
        roster_entry_id: string;
        label_snapshot: string;
        created_at: string;
      }
    >(
      `SELECT submission_id, form_id, form_version_id, roster_entry_id, label_snapshot, created_at
         FROM submission_identities
        WHERE form_id = ? AND form_version_id = ?
        ORDER BY created_at ASC, submission_id ASC`,
    )
    .all(formId, formVersionId)
    .map((row) => ({
      submissionId: row.submission_id,
      formId: row.form_id,
      formVersionId: row.form_version_id,
      rosterEntryId: row.roster_entry_id,
      labelSnapshot: row.label_snapshot,
      createdAt: row.created_at,
    }));
}

export function hasRosterSubmission(
  db: Db,
  formId: string,
  formVersionId: string,
  rosterEntryId: string,
): boolean {
  const row = db
    .prepare<[string, string, string], { found: number }>(
      `SELECT 1 AS found
         FROM submission_identities
        WHERE form_id = ? AND form_version_id = ? AND roster_entry_id = ?
        LIMIT 1`,
    )
    .get(formId, formVersionId, rosterEntryId);
  return row !== undefined;
}

export function wasSubmitTokenUsed(db: Db, tokenId: string): boolean {
  return db.prepare("SELECT 1 FROM used_submit_tokens WHERE token_id = ?").get(tokenId) !== undefined;
}

/** 续期复用同一个随机 ID。消费记录随提交保留，不能在签名过期时清除，否则可重复计分。 */
export function consumeSubmitToken(db: Db, input: ConsumeSubmitTokenInput): boolean {
  const result = db
    .prepare(
      `INSERT OR IGNORE INTO used_submit_tokens (token_id, form_id, expires_at, used_at)
       VALUES (?, ?, ?, ?)`,
    )
    .run(input.tokenId, input.formId, input.expiresAtSec, input.usedAt);
  return result.changes === 1;
}
