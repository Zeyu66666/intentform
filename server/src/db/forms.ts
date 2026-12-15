/**
 * forms / form_versions 仓库。
 *
 * 关键约束（《计划 v3.0》§3.5）：
 * - 每条按 id 取表单的查询都带 `teacher_id`，越权在 SQL 层就查不到；
 * - 版本行只增不改：本文件没有 updateVersion / deleteVersion，唯一写版本的入口是
 *   `appendVersion`，且它只做 INSERT；
 * - `publishVersion` 是**写指针**：只更新 forms 的三个字段，不碰版本行；
 * - 同一表单的版本号 `n` 单调递增，由 `MAX(n)+1` 在事务里生成，靠
 *   `UNIQUE (form_id, n)` 兜住并发。
 */

import type { Db } from "./index.ts";

export interface FormRow {
  readonly id: string;
  readonly teacher_id: string;
  readonly title: string;
  readonly kind: string;
  readonly draft_version_id: string;
  readonly published_version_id: string | null;
  readonly slug: string | null;
  readonly status: string;
  readonly updated_at: string;
}

export interface FormVersionRow {
  readonly id: string;
  readonly form_id: string;
  readonly n: number;
  readonly schema_json: string;
  readonly source: string;
  readonly parent_id: string | null;
  readonly prompt_version: string;
  readonly created_at: string;
}

export interface NewForm {
  readonly id: string;
  readonly teacherId: string;
  readonly title: string;
  readonly kind: string;
  readonly updatedAt: string;
}

export interface NewVersion {
  readonly id: string;
  readonly formId: string;
  readonly schemaJson: string;
  readonly source: string;
  readonly parentId: string | null;
  readonly promptVersion: string;
  readonly createdAt: string;
}

export interface PublishInput {
  readonly teacherId: string;
  readonly formId: string;
  readonly versionId: string;
  readonly slug: string;
  readonly updatedAt: string;
}

/** 建表单与落 v1 必须同生同死，所以包在一个事务里；可选同时落派生关系（P46）。 */
export function insertFormWithInitialVersion(
  db: Db,
  form: NewForm,
  version: NewVersion,
  derivedFromId?: string,
  sourceVersionId?: string,
): void {
  const run = db.transaction((): void => {
    db.prepare(
      `INSERT INTO forms
         (id, teacher_id, title, kind, draft_version_id, published_version_id, slug, status, updated_at)
       VALUES (?, ?, ?, ?, ?, NULL, NULL, 'draft', ?)`,
    ).run(form.id, form.teacherId, form.title, form.kind, version.id, form.updatedAt);
    insertVersionLine(db, version, 1);
    if (derivedFromId !== undefined) {
      setFormDerivation(db, form.id, derivedFromId, form.updatedAt, sourceVersionId);
    }
  });
  run();
}

function insertVersionLine(db: Db, version: NewVersion, n: number): void {
  db.prepare(
    `INSERT INTO form_versions
       (id, form_id, n, schema_json, source, parent_id, prompt_version, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    version.id,
    version.formId,
    n,
    version.schemaJson,
    version.source,
    version.parentId,
    version.promptVersion,
    version.createdAt,
  );
}

/** 追加一个新版本（发布后的「改草稿」）。刻意不接受调用方指定 `n`。 */
export function appendVersion(db: Db, version: NewVersion): FormVersionRow {
  const run = db.transaction((): FormVersionRow => {
    const next = db
      .prepare<[string], { n: number | null }>(
        "SELECT MAX(n) AS n FROM form_versions WHERE form_id = ?",
      )
      .get(version.formId);
    const n = (next?.n ?? 0) + 1;
    insertVersionLine(db, version, n);
    const row = findVersion(db, version.formId, version.id);
    if (row === undefined) {
      throw new Error(`version row vanished after insert: ${version.id}`);
    }
    return row;
  });
  return run();
}

/**
 * 在线表单的统一定义：存在且没有被逻辑删除。
 *
 * 删除表单必须保留版本行（追加式触发器 + 历史判分依据），所以 `forms` 这一行
 * 不会消失；所有教师侧/学生侧读取都要靠这个条件把墓碑挡在外面。把 SQL 片段
 * 收在一处，新增查询时漏写一条的概率比到处复制小得多。
 */
const NOT_DELETED = "NOT EXISTS (SELECT 1 FROM form_deletions d WHERE d.form_id = forms.id)";

export function listForms(db: Db, teacherId: string): readonly FormRow[] {
  return db
    .prepare<[string], FormRow>(
      `SELECT * FROM forms
        WHERE teacher_id = ? AND ${NOT_DELETED}
        ORDER BY updated_at DESC, id DESC`,
    )
    .all(teacherId);
}

export function findForm(db: Db, teacherId: string, formId: string): FormRow | undefined {
  return db
    .prepare<[string, string], FormRow>(
      `SELECT * FROM forms
        WHERE id = ? AND teacher_id = ? AND ${NOT_DELETED}`,
    )
    .get(formId, teacherId);
}

/**
 * 只查归属，不带 `teacher_id` 条件——**仅供区分 403 与 404**。
 * 返回值一律不经过响应体：调用方只能拿它决定「存在但不是你的」还是「不存在」。
 *
 * 已删除的表单对所有人都是「不存在」：墓碑告诉我们的不是「它是别人的」，
 * 而是「它已经不在线上了」，回 403 会泄漏「这个 id 曾经存在」。
 */
export function findFormOwnerId(db: Db, formId: string): string | undefined {
  const row = db
    .prepare<[string], { teacher_id: string }>(
      `SELECT teacher_id FROM forms WHERE id = ? AND ${NOT_DELETED}`,
    )
    .get(formId);
  return row?.teacher_id;
}

/** 学生端入口：只认已发布（`published_version_id` 非空）且未删除的表单。 */
export function findPublishedFormBySlug(db: Db, slug: string): FormRow | undefined {
  return db
    .prepare<[string], FormRow>(
      `SELECT * FROM forms
        WHERE slug = ? AND status = 'published' AND published_version_id IS NOT NULL
          AND ${NOT_DELETED}`,
    )
    .get(slug);
}

/**
 * 逻辑删除。
 *
 * 归属条件写在 INSERT ... SELECT 里而不是「先 findForm 再 insert」：两个老师
 * 同时点删除时，只有 owner 那一行能产生 tombstone，affected rows 就是答案。
 * 重复删除不报错也不新增行（主键冲突 DO NOTHING），由调用方按 0 行回 404。
 */
export function softDeleteForm(
  db: Db,
  teacherId: string,
  formId: string,
  deletedAt: string,
): boolean {
  const result = db
    .prepare(
      `INSERT INTO form_deletions (form_id, teacher_id, deleted_at)
       SELECT id, teacher_id, ? FROM forms WHERE id = ? AND teacher_id = ?
       ON CONFLICT(form_id) DO NOTHING`,
    )
    .run(deletedAt, formId, teacherId);
  return result.changes > 0;
}

export function findVersion(
  db: Db,
  formId: string,
  versionId: string,
): FormVersionRow | undefined {
  return db
    .prepare<[string, string], FormVersionRow>(
      "SELECT * FROM form_versions WHERE id = ? AND form_id = ?",
    )
    .get(versionId, formId);
}

/** 取某表单最新版本（详情页在 draft 指针之外给个兜底）。 */
export function latestVersion(db: Db, formId: string): FormVersionRow | undefined {
  return db
    .prepare<[string], FormVersionRow>(
      "SELECT * FROM form_versions WHERE form_id = ? ORDER BY n DESC LIMIT 1",
    )
    .get(formId);
}

export function isSlugTaken(db: Db, slug: string): boolean {
  const row = db
    .prepare<[string], { c: number }>("SELECT COUNT(*) AS c FROM forms WHERE slug = ?")
    .get(slug);
  return (row?.c ?? 0) > 0;
}

/**
 * 发布 = 写指针。三件事原子完成：指向新版本、状态变 published、首次发布时落 slug。
 * 归属与「版本必须属于该表单」都写进 WHERE，用 affected rows 判断成败——
 * 这样就不存在「先查再写」之间被换掉的窗口。
 *
 * `slug = COALESCE(slug, ?)`：换版不动短链，学生手上那张二维码继续有效。
 */
export function publishVersion(db: Db, input: PublishInput): boolean {
  const result = db
    .prepare(
      `UPDATE forms
          SET published_version_id = ?,
              status = 'published',
              slug = COALESCE(slug, ?),
              updated_at = ?
        WHERE id = ?
          AND teacher_id = ?
          AND ${NOT_DELETED}
          AND EXISTS (
                SELECT 1 FROM form_versions v
                 WHERE v.id = ? AND v.form_id = forms.id
              )`,
    )
    .run(
      input.versionId,
      input.slug,
      input.updatedAt,
      input.formId,
      input.teacherId,
      input.versionId,
    );
  return result.changes === 1;
}

/** 草稿指针推进（改草稿后详情页要能看到最新版本）。只动指针，不动版本行。 */
/** 改标题：仍然带 `teacher_id`，越权在 SQL 层查不到。 */
export function updateFormTitle(
  db: Db,
  input: { readonly teacherId: string; readonly formId: string; readonly title: string; readonly updatedAt: string },
): boolean {
  const result = db
    .prepare("UPDATE forms SET title = ?, updated_at = ? WHERE id = ? AND teacher_id = ?")
    .run(input.title, input.updatedAt, input.formId, input.teacherId);
  return result.changes > 0;
}

export function setDraftVersion(db: Db, formId: string, versionId: string, updatedAt: string): void {
  db.prepare("UPDATE forms SET draft_version_id = ?, updated_at = ? WHERE id = ?").run(
    versionId,
    updatedAt,
    formId,
  );
}

/* ------------------------------ 重做栈（2026-11-02） ------------------------------ */

/**
 * 压入撤销时退出的版本。`seq` 用 `MAX+1` 自增，弹栈只取最大的一条。
 *
 * 只存 id：版本行不可变，重做就是把草稿指针拨回去，不需要再存一份 Schema。
 */
export function pushRedo(db: Db, formId: string, versionId: string): void {
  const run = db.transaction((): void => {
    const row = db
      .prepare<[string], { seq: number | null }>(
        "SELECT MAX(seq) AS seq FROM form_redo_stack WHERE form_id = ?",
      )
      .get(formId);
    db.prepare("INSERT INTO form_redo_stack (form_id, seq, version_id) VALUES (?, ?, ?)").run(
      formId,
      (row?.seq ?? 0) + 1,
      versionId,
    );
  });
  run();
}

/** 弹出栈顶（最近一次撤销掉的版本）；空栈返回 undefined。 */
export function popRedo(db: Db, formId: string): string | undefined {
  const run = db.transaction((): string | undefined => {
    const top = db
      .prepare<[string], { seq: number; version_id: string }>(
        "SELECT seq, version_id FROM form_redo_stack WHERE form_id = ? ORDER BY seq DESC LIMIT 1",
      )
      .get(formId);
    if (top === undefined) return undefined;
    db.prepare("DELETE FROM form_redo_stack WHERE form_id = ? AND seq = ?").run(formId, top.seq);
    return top.version_id;
  });
  return run();
}

/** 撤销后又产生了新的草稿版本：旧分支作废，清空重做栈。 */
export function clearRedo(db: Db, formId: string): void {
  db.prepare("DELETE FROM form_redo_stack WHERE form_id = ?").run(formId);
}

export function redoDepth(db: Db, formId: string): number {
  const row = db
    .prepare<[string], { c: number }>("SELECT COUNT(*) AS c FROM form_redo_stack WHERE form_id = ?")
    .get(formId);
  return row?.c ?? 0;
}

/* --------------------------- 表单展示设置（A-18） --------------------------- */

/**
 * 读表单设置。**没有行 = 全部默认值**（答案解析关闭），
 * 所以老数据、种子数据都不需要回填——「没有记录」和「显式关闭」在这里等价。
 */
export function getFormSettings(
  db: Db,
  formId: string,
): { readonly showAnswersAfterSubmit: boolean; readonly aiGradingEnabled: boolean } {
  const row = db
    .prepare<[string], { show_answers_after_submit: number; ai_grading_enabled: number }>(
      "SELECT show_answers_after_submit, ai_grading_enabled FROM form_settings WHERE form_id = ?",
    )
    .get(formId);
  return {
    showAnswersAfterSubmit: row?.show_answers_after_submit === 1,
    aiGradingEnabled: row?.ai_grading_enabled === 1,
  };
}

/** 覆盖写设置。`form_id` 是主键，重复写就是改这一行。 */
export function setFormSettings(
  db: Db,
  formId: string,
  settings: { readonly showAnswersAfterSubmit: boolean; readonly aiGradingEnabled: boolean },
  updatedAt: string,
): void {
  db.prepare(
    `INSERT INTO form_settings (form_id, show_answers_after_submit, ai_grading_enabled, updated_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(form_id) DO UPDATE SET
       show_answers_after_submit = excluded.show_answers_after_submit,
       ai_grading_enabled = excluded.ai_grading_enabled,
       updated_at = excluded.updated_at`,
  ).run(
    formId,
    settings.showAnswersAfterSubmit ? 1 : 0,
    settings.aiGradingEnabled ? 1 : 0,
    updatedAt,
  );
}

/* --------------------------- 表单派生关系（P46） --------------------------- */

/** 记录派生关系（巩固卷 -> 原测验）。重复写入按覆盖处理。 */
export function setFormDerivation(
  db: Db,
  formId: string,
  derivedFromId: string,
  createdAt: string,
  sourceVersionId?: string,
): void {
  db.prepare(
    `INSERT INTO form_derivations (form_id, derived_from_id, created_at, source_version_id)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(form_id) DO UPDATE SET
       derived_from_id = excluded.derived_from_id,
       source_version_id = excluded.source_version_id,
       created_at = excluded.created_at`,
  ).run(formId, derivedFromId, createdAt, sourceVersionId ?? null);
}

interface PracticeSource {
  readonly derived_from_id: string;
  readonly source_version_id: string | null;
}

export function findPracticeSource(db: Db, formId: string): PracticeSource | undefined {
  return db.prepare<[string], PracticeSource>(
    "SELECT derived_from_id, source_version_id FROM form_derivations WHERE form_id = ?",
  ).get(formId);
}

export function findFormDerivation(db: Db, formId: string): string | undefined {
  return findPracticeSource(db, formId)?.derived_from_id;
}

/** 批量查询多个表单的派生关系，供列表接口一次读完，避免 N+1 查询。 */
export function findFormDerivationsMap(
  db: Db,
  formIds: readonly string[],
): ReadonlyMap<string, string> {
  const result = new Map<string, string>();
  if (formIds.length === 0) return result;
  const chunkSize = 500;
  for (let offset = 0; offset < formIds.length; offset += chunkSize) {
    const slice = formIds.slice(offset, offset + chunkSize);
    const placeholders = slice.map(() => "?").join(", ");
    const rows = db
      .prepare<unknown[], { form_id: string; derived_from_id: string }>(
        `SELECT form_id, derived_from_id FROM form_derivations WHERE form_id IN (${placeholders})`,
      )
      .all(...slice);
    for (const row of rows) {
      result.set(row.form_id, row.derived_from_id);
    }
  }
  return result;
}
