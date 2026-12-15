/**
 * 建表与迁移（《计划 v3.0》§3.5 六张表）。
 *
 * 三条贯穿整个持久层的规则，写在最上面，后面每个仓库函数都要遵守：
 *
 * 1. **form_versions 是追加式的**：写入后任何代码路径都不许 UPDATE / DELETE。
 *    这里用触发器把这条焊死在数据库里，而不是靠「我们记得别写」。仓库层也
 *    干脆不提供 updateVersion / deleteVersion 这样的函数——没有 API 就没人能误用。
 *    连 `forms` 的 ON DELETE CASCADE 也到不了版本行（触发器优先），这是有意的：
 *    历史提交的判分依据不能被连带擦掉。
 *
 * 2. **发布是写指针**：`forms.published_version_id` 指向某个已存在的版本行，
 *    发布本身不产生新版本、不改旧版本。所以「发布后再改 Schema」物理上做不到，
 *    快照天然成立（VC1 验的就是这个）。
 *
 * 3. **归属条件进 SQL**：`forms` 的每一处查询都带 `teacher_id = ?`，不靠上层
 *    「先查再判断」，因为那种写法忘一次就是越权。
 *
 * 全部语句都是 `CREATE ... IF NOT EXISTS`，迁移幂等：启动即执行，重复启动无副作用。
 */

/** 建表语句 + 索引 + 追加式触发器。顺序有意义：先表后索引后触发器。 */
export const MIGRATION_STATEMENTS: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS teachers (
     id            TEXT PRIMARY KEY,
     email         TEXT NOT NULL UNIQUE,
     password_hash TEXT NOT NULL,
     created_at    TEXT NOT NULL
   )`,

  `CREATE TABLE IF NOT EXISTS forms (
     id                   TEXT PRIMARY KEY,
     teacher_id           TEXT NOT NULL REFERENCES teachers(id) ON DELETE CASCADE,
     title                TEXT NOT NULL,
     kind                 TEXT NOT NULL CHECK (kind IN ('quiz', 'survey')),
     draft_version_id     TEXT NOT NULL,
     published_version_id TEXT,
     slug                 TEXT UNIQUE,
     status               TEXT NOT NULL CHECK (status IN ('draft', 'published')),
     updated_at           TEXT NOT NULL
   )`,

  `CREATE INDEX IF NOT EXISTS idx_forms_teacher_id ON forms(teacher_id)`,

  `CREATE TABLE IF NOT EXISTS form_versions (
     id             TEXT PRIMARY KEY,
     form_id        TEXT NOT NULL REFERENCES forms(id) ON DELETE CASCADE,
     n              INTEGER NOT NULL,
     schema_json    TEXT NOT NULL,
     source         TEXT NOT NULL CHECK (source IN ('generate', 'patch', 'repair')),
     parent_id      TEXT,
     prompt_version TEXT NOT NULL,
     created_at     TEXT NOT NULL,
     UNIQUE (form_id, n)
   )`,

  // 2026-11-02 重做栈：撤销时把退出的版本压栈，重做按 LIFO 弹回。
  // 只存版本 id，不复制 Schema；版本行本身是追加式不可变的，指针回到哪一版就是哪一版。
  // 新 Patch 落库前清空本表——撤销后又改，旧分支不能再被「重做」复活。
  `CREATE TABLE IF NOT EXISTS form_redo_stack (
     form_id    TEXT NOT NULL REFERENCES forms(id) ON DELETE CASCADE,
     seq        INTEGER NOT NULL,
     version_id TEXT NOT NULL,
     PRIMARY KEY (form_id, seq)
   )`,

  `CREATE TABLE IF NOT EXISTS submissions (
     id              TEXT PRIMARY KEY,
     form_id         TEXT NOT NULL REFERENCES forms(id) ON DELETE CASCADE,
     form_version_id TEXT NOT NULL REFERENCES form_versions(id),
     answers_json    TEXT NOT NULL,
     score           INTEGER NOT NULL,
     max_score       INTEGER NOT NULL,
     ip_hash         TEXT NOT NULL,
     created_at      TEXT NOT NULL
   )`,

  `CREATE INDEX IF NOT EXISTS idx_submissions_form_version
     ON submissions(form_id, form_version_id)`,

  // 省赛 R-02：人工批改。**不改 submissions 行**——提交是只写一次的，判分依据
  // 必须留在当时那一行里。教师打的分单独成表，(提交, 题目) 为键，重打即覆盖，
  // 于是「改错了」是修正同一行，而不是在历史里插一条自相矛盾的记录。
  `CREATE TABLE IF NOT EXISTS manual_grades (
     submission_id TEXT NOT NULL REFERENCES submissions(id) ON DELETE CASCADE,
     item_id       TEXT NOT NULL,
     score         INTEGER NOT NULL,
     teacher_id    TEXT NOT NULL REFERENCES teachers(id) ON DELETE CASCADE,
     graded_at     TEXT NOT NULL,
     PRIMARY KEY (submission_id, item_id)
   )`,

  // 省赛附加 A-18：表单级展示设置。**不进版本快照**——它是「给不给学生看答案解析」
  // 的展示策略，不是卷面内容；改它不产生新版本，也不改变历史提交的判分依据。
  // 用单独一张表而不是给 forms 加列：本文件只跑 `CREATE ... IF NOT EXISTS`，
  // 给已存在的表加列要么写 ALTER 兼容逻辑，要么在各处判空，都不如一张新表干净。
  `CREATE TABLE IF NOT EXISTS form_settings (
     form_id                  TEXT PRIMARY KEY REFERENCES forms(id) ON DELETE CASCADE,
     show_answers_after_submit INTEGER NOT NULL DEFAULT 0 CHECK (show_answers_after_submit IN (0, 1)),
     -- A-23：AI 辅助评分默认关闭；开启后只允许把**简答题**原文发给模型。
     ai_grading_enabled       INTEGER NOT NULL DEFAULT 0 CHECK (ai_grading_enabled IN (0, 1)),
     updated_at               TEXT NOT NULL
   )`,

  // 表单逻辑删除（2026-11-05）：form_versions 的 DELETE 触发器禁止物理删版本，
  // 而版本又是历史提交的判分依据，所以「删除表单」只能是墓碑：forms / versions /
  // submissions 原样保留，所有在线查询用 NOT EXISTS 过滤掉 tombstone 过的 id。
  // 学生短链因此也自然失效——`findPublishedFormBySlug` 同样带这条过滤。
  `CREATE TABLE IF NOT EXISTS form_deletions (
     form_id    TEXT PRIMARY KEY REFERENCES forms(id) ON DELETE CASCADE,
     teacher_id TEXT NOT NULL REFERENCES teachers(id) ON DELETE CASCADE,
     deleted_at TEXT NOT NULL
   )`,

  // 题目配图（2026-11-08）：二进制单独存，版本快照只带 assetId。
  // 这样同一张图被多个版本引用时不会把 base64 复制进每一行 schema_json。
  // `mime` 只允许服务端嗅探出的 PNG/JPEG/WebP；`byte_length` 是响应头与排查用的冗余字段。
  `CREATE TABLE IF NOT EXISTS form_assets (
     id          TEXT PRIMARY KEY,
     form_id     TEXT NOT NULL REFERENCES forms(id) ON DELETE CASCADE,
     teacher_id  TEXT NOT NULL REFERENCES teachers(id) ON DELETE CASCADE,
     mime        TEXT NOT NULL,
     byte_length INTEGER NOT NULL,
     bytes       BLOB NOT NULL,
     created_at  TEXT NOT NULL
   )`,

  `CREATE INDEX IF NOT EXISTS idx_form_assets_form_id ON form_assets(form_id)`,

  // 薄弱点巩固卷派生关系（P46）：记录巩固卷由哪份原测验派生，
  // 供看板自动计算原测验与派生卷的前后测掌握率变化。不改 forms 表结构，保持幂等迁移。
  `CREATE TABLE IF NOT EXISTS form_derivations (
     form_id         TEXT PRIMARY KEY REFERENCES forms(id) ON DELETE CASCADE,
     derived_from_id TEXT NOT NULL REFERENCES forms(id) ON DELETE CASCADE,
     source_version_id TEXT REFERENCES form_versions(id),
     created_at      TEXT NOT NULL
   )`,

  `CREATE INDEX IF NOT EXISTS idx_form_derivations_source
     ON form_derivations(derived_from_id)`,

  `CREATE TABLE IF NOT EXISTS usage_daily (
     teacher_id TEXT NOT NULL REFERENCES teachers(id) ON DELETE CASCADE,
     day        TEXT NOT NULL,
     tokens     INTEGER NOT NULL,
     PRIMARY KEY (teacher_id, day)
   )`,

  `CREATE TABLE IF NOT EXISTS login_attempts (
     key          TEXT PRIMARY KEY,
     count        INTEGER NOT NULL,
     locked_until INTEGER NOT NULL
   )`,

  // P47 N-12 + N-10：表单级收卷控制与重交策略。独立建表，不修改已有表结构，保持幂等迁移。
  `CREATE TABLE IF NOT EXISTS form_collection_controls (
     form_id               TEXT PRIMARY KEY REFERENCES forms(id) ON DELETE CASCADE,
     is_closed             INTEGER NOT NULL DEFAULT 0 CHECK (is_closed IN (0, 1)),
     closes_at             TEXT,
     roster_allow_resubmit INTEGER NOT NULL DEFAULT 0 CHECK (roster_allow_resubmit IN (0, 1)),
     updated_at            TEXT NOT NULL
   )`,

  // P47 N-10：表单级轻量名单。同一表单内按归一化姓名唯一，保序存储。
  `CREATE TABLE IF NOT EXISTS form_roster_entries (
     id               TEXT PRIMARY KEY,
     form_id          TEXT NOT NULL REFERENCES forms(id) ON DELETE CASCADE,
     label            TEXT NOT NULL,
     normalized_label TEXT NOT NULL,
     sort_order       INTEGER NOT NULL,
     created_at       TEXT NOT NULL,
     UNIQUE(form_id, normalized_label)
   )`,

  `CREATE INDEX IF NOT EXISTS idx_form_roster_form_order
     ON form_roster_entries(form_id, sort_order)`,

  // P47 N-10：提交与轻量名单成员的关联快照，保留提交时的姓名快照以便名单变更后可追溯。
  `CREATE TABLE IF NOT EXISTS submission_identities (
     submission_id   TEXT PRIMARY KEY REFERENCES submissions(id) ON DELETE CASCADE,
     form_id         TEXT NOT NULL REFERENCES forms(id) ON DELETE CASCADE,
     form_version_id TEXT NOT NULL REFERENCES form_versions(id),
     roster_entry_id TEXT NOT NULL,
     label_snapshot  TEXT NOT NULL,
     created_at      TEXT NOT NULL
   )`,

  `CREATE INDEX IF NOT EXISTS idx_submission_identities_lookup
     ON submission_identities(form_id, form_version_id, roster_entry_id, created_at)`,

  // P47 N-11：一次性提交令牌消费记录，防重放与双击重复落库。
  `CREATE TABLE IF NOT EXISTS used_submit_tokens (
     token_id   TEXT PRIMARY KEY,
     form_id    TEXT NOT NULL REFERENCES forms(id) ON DELETE CASCADE,
     expires_at INTEGER NOT NULL,
     used_at    TEXT NOT NULL
   )`,

  `CREATE INDEX IF NOT EXISTS idx_used_submit_tokens_expires
     ON used_submit_tokens(expires_at)`,

  // P51：跨会话图形配方持久化。以 (form_id, item_id) 为主键覆盖写，
  // 不修改 form_versions 追加式快照，也不影响既有资产或表单图片展示。
  `CREATE TABLE IF NOT EXISTS form_figure_recipes (
     form_id          TEXT NOT NULL REFERENCES forms(id) ON DELETE CASCADE,
     item_id          TEXT NOT NULL,
     teacher_id       TEXT NOT NULL REFERENCES teachers(id) ON DELETE CASCADE,
     asset_id         TEXT NOT NULL,
     template_id      TEXT NOT NULL,
     template_version TEXT NOT NULL,
     spec_json        TEXT NOT NULL,
     alt              TEXT NOT NULL,
     legend_json      TEXT NOT NULL,
     annotations_json TEXT NOT NULL,
     updated_at       TEXT NOT NULL,
     PRIMARY KEY (form_id, item_id)
   )`,

  `CREATE INDEX IF NOT EXISTS idx_form_figure_recipes_form_id
     ON form_figure_recipes(form_id)`,

  // 追加式锁：UPDATE 直接 ABORT，DELETE 也 ABORT。
  `CREATE TRIGGER IF NOT EXISTS form_versions_append_only_update
     BEFORE UPDATE ON form_versions
   BEGIN
     SELECT RAISE(ABORT, 'form_versions is append-only: versions cannot be modified');
   END`,

  `CREATE TRIGGER IF NOT EXISTS form_versions_append_only_delete
     BEFORE DELETE ON form_versions
   BEGIN
     SELECT RAISE(ABORT, 'form_versions is append-only: versions cannot be deleted');
   END`,
];
