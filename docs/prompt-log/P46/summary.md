# P46 · 国赛 S3：学情掌握矩阵、测验干扰项分析、补救卷闭环与 N-13 蓝图对照

- 迭代：国赛 S3（第二圈教学闭环 + N-13） · 日期：`2026-11-27` · 涉及模块：`schema`、`server`、`web`、`scripts`、`deliverables`
- 会话导出：Swarm 并发交付，提交范围覆盖 `c8de9d5` 起全部原子提交
- 提交边界：契约先行（`packages/schema/src/remediation.ts` + `api.ts`），再并发落地 `server`（持久化 + 聚合 + 路由）、`web`（看板热力矩阵 + 选项分布 + 补救交接 + N-13 蓝图对照）与 `scripts/verify.mjs`（VC21），最后同步 `metrics.json` 与 DOCX/PDF 交付物

## 开工前写清的四件事

| 项 | 内容 |
|---|---|
| 目标 | 补全「出卷 → 作答 → 看板 → 针对性补救再出卷 → 前后测对比」的第二圈闭环，并落地 N-13 生成页「蓝图 vs 实际」可视化对照 |
| 取舍 | ① 严格遵守 `AGENTS.md` §1，不引图表库，看板「知识点掌握」热力矩阵全部用纯 CSS Grid + 语义 Token 绘制；② 不 `ALTER` 旧表，新建 `form_derivations` 表记录 `derivedFrom` 溯源关系；③ 聚合统计严格按当前查看版本的 `form_version_id` 汇总，零提交/无题保持 `null`（显示 `—`）绝不伪填 0 |
| 验收案例 | ① `pnpm check` 全绿；② `pnpm verify` 21/21（VC21 校验高频错选 `isTopDistractor`、薄弱格识别、`POST /api/forms/:id/remedial-blueprint` 偏向性配额、生成请求零金丝雀泄露、`derivedFrom` 前后测对比）；③ `server/src/remedial-route.test.ts` 金丝雀隐私测试（`CANARY_STUDENT_SECRET_991`）；④ N-13 蓝图对照仅在 `mode === "edit"` 渲染，`mode === "fill"` 零泄露；⑤ `metrics.json` 与 DOCX / 6 页 PDF 一致 |
| 停止条件 | 向补救蓝图或生成链路传递任何学生作答原文；跨 `form_version_id` 混算掌握率；引入第三方图表库或 `dark:` 类；`metrics.json` 与 DOCX/PDF 数字脱节 |

## 「学生答案永不进入生成链路」安全论证（`AGENTS.md` §5）

1. **类型隔离（编译期防线）**：`packages/schema/src/remediation.ts` 的 `RemedialAggregateInput` 类型定义仅接收 `sourceTitle`、`objectives`、`masteryMatrix`（每格仅含聚合分值/得分率与 `topDistractor` 引用）、`targets` 与 `distractorStems`（题干 + 选项标签 + 错选率），类型上不接受 `SubmissionRow` 或 `answers_json`。
2. **服务端隔离（边界防线）**：`server/src/remedial-route.ts` 仅读取已发布版本 `schema` 与聚合后的 `itemStats` / `masteryMatrix`，构造的 `blueprint.styleNotes` 与 `requirement` 仅含统计百分比与题干，不读取、不拼接任何学生作答文本或身份信息。
3. **测试与闭环锁死（运行时防线）**：`server/src/remedial-route.test.ts` 注入 `CANARY_STUDENT_SECRET_991` 并断言补救响应体零命中；`scripts/verify.mjs` **VC21** 注入 `CANARY_STUDENT_ANSWER_VC21`，断言补救响应、生成请求体与 SSE 流均零命中。
