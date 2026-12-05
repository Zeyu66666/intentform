# P47 · 国赛 S4：课堂可用性与收卷控制（N-10 / N-11 / N-12）

- 迭代：国赛 S4（课堂可用性：轻量名单、防重复提交、收卷控制） · 日期：`2026-11-27` · 涉及模块：`schema`、`server`、`web`、`scripts`、`deliverables`
- 会话导出：Swarm 并发交付，代码与证据提交范围覆盖 `38dc3f0`..`2ef1e2a` 及后续同步提交
- 提交边界：契约先行（`packages/schema/src/classroom.ts` + `api.ts`），并发落地 `server`（持久化 + 令牌签发验签 + 路由 + 统计脱敏）、`web`（收集控制 + 名单卡 + 学生页状态机 + CSV 脱敏勾选）与 `scripts/verify.mjs`（VC22），随后同步 `metrics.json`、README 与 6 页 DOCX/PDF 交付物

## 开工前写清的四件事

| 项 | 内容 |
|---|---|
| 目标 | 在不建学生账号体系、不破坏原有匿名作答体验的前提下，落地轻量名单（N-10）、一次性 HMAC 提交令牌防重放与单次提交约束（N-11）、手动/定时收卷控制（N-12）与 CSV 导出脱敏 |
| 取舍 | ① 不 `ALTER` 旧表，沿用 `CREATE TABLE IF NOT EXISTS` 新增 `form_collection_controls`、`form_roster_entries`、`submission_identities`、`used_submit_tokens` 四张辅助表；② 匿名表单（未配置名单）保持原有 `SubmissionRow` 7 键、`rosterStatus` 省略与 CSV 表头向后兼容；③ `submitRequestSchema.submitToken` 设为可选以兼容既有直调测试与 VC1–VC21，前端始终回传 `GET /f/:slug` 下发的令牌，服务端携带时强制验签+单次事务消费；④ `replaceRosterEntries` 按归一化标签复用既有 `id`，避免编辑名单时割裂已有提交的成员关联 |
| 验收案例 | ① `pnpm check` 全绿（107 个测试文件 / 1219 条用例）；② `pnpm verify` 22/22（VC22 完整覆盖令牌篡改 400 / 重放 409、缺名单 400、禁重交 409、允许重交按最后一次统计、`已交/未交` 汇总、CSV `student_label` 与 `?redact=1` 零原名泄漏、手动/定时收卷 403 `collection_closed` 与恢复）；③ VC3 学生端零泄漏校验持续通过；④ `metrics.json` 与 6 页 DOCX/PDF 一致 |
| 停止条件 | 向仓库或 seed 写入真实学生姓名/学号；日志打印学生身份或答卷原文；`GET /f/:slug` 或 `POST /api/submissions` 泄露教学/答案字段；CSV `?redact=1` 仍出现明文姓名 |

## 隐私与安全边界说明（N-10 / N-11 / N-12）

1. **轻量名单零真实 PII 入库与零日志**：所有预置 seed 与验收用例仅使用 `占位成员甲/乙/丙` 占位名，教师本地名单仅落于已 `.gitignore` 的 SQLite 数据目录；`server/src/roster-route.ts` 与 `submissions-route.ts` 的报错和日志严禁回显用户输入的学生姓名/学号。
2. **CSV 导出确定性脱敏（`?redact=1`）**：调用 `packages/schema/src/classroom.ts` 的 `redactRosterLabel(index)`，将成员列整体映射为 `学生#01` 占位串，不保留原名任何字符片段。
3. **一次性令牌与原子防重放**：`server/src/submit-token.ts` 使用 HMAC-SHA256 + `timingSafeEqual` 签发纯 `[0-9a-f.]` 格式令牌（严格规避 VC3 禁用关键字），提交落库时在同一 SQLite 事务内原子完成「`used_submit_tokens` 单次消费（重放返回 409 `duplicate_submission`）→ 未开重交查重（拦截时事务整体回滚，不误消耗新令牌）→ 写入 `submissions` 与 `submission_identities`」。
