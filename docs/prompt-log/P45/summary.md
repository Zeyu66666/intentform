# P45 · 意图控制第五层「答案独立核对」

- 迭代：国赛 S2（答案独立核对） · 日期：`2026-11-26 ~ 27` · 涉及模块：`schema`、`llm`、`server`、`web`、`scripts`、`eval`、`deliverables`
- 会话导出：已完成 `scripts/export-session.mjs`；本轮在 Swarm 并发交付下由协调者与异构 Worker 共同推进，留痕提交范围覆盖 `a057c09` 起全部原子提交
- 提交边界：契约先行（`AGENTS.md` + `schema` + `grading.ts` 复用），再并发落地 `llm`、`server`、`web`、`verify`（VC20）、`eval`，最后同步 `metrics.json` 与 DOCX/PDF 交付物

## 开工前写清的四件事

| 项 | 内容 |
|---|---|
| 目标 | 落地意图控制第五层「答案独立核对」：对客观题（`single` / `multi` / `fill` / `number`）在**不提供原答案与解析**的前提下由模型独立作答，服务端调用统一比较器比对并标记 `disagree`（`E_ANSWER_DISPUTED`）为待复核，教师可在预览卡采纳模型答案、保留原答案或直接改题；配套四模式路径、VC20 闭环及 `eval --verify` 一致率统计 |
| 取舍 | ① 新增 `E_ANSWER_DISPUTED` 与阶段名 `verify`（保持 7 类 SSE 事件不变），并先取得人类确认后同步更新 `AGENTS.md` §7；② 默认生成不自动核对（提供生成页 `verifyAnswers` 开关，仅 `quiz` 可开启），以保住既有 `replay` 回放录像与 VC4/浏览器闭环行为不变；③ 不阻断保存与发布，仅在保存前给出非阻断轻提示；④ 真实 API 录制的 `verify.v1` 回放录像与 30 题 live 评测统一留到 S5 与 N-14/N-15 一起跑 |
| 验收案例 | ① `pnpm check` 全绿（99 文件 / 1137 用例）；② `pnpm verify` 20/20（VC20 断言 `verify` 阶段、`E_ANSWER_DISPUTED` 载荷、`done` 正常发出、学生端 `GET /f/:slug` 零泄露）；③ `packages/llm/src/verify.test.ts` 断言发给模型的提示词绝不含原 `answer`/`explanation`，且 `replay` 读临时 `verify.v1` fixture 正常、未命中显式抛 `llm_config`；④ `eval/run.mjs --mode mock --limit 2 --verify` 正常产出 `summary.answerVerify` 一致率报告；⑤ `node scripts/metrics.mjs --check` 与 DOCX/PDF 同步一致 |
| 停止条件 | 向核对模型传入原答案或解析；学生端 `publicView()` 或 `PreviewPanel` `fill` 模式渲染出异议/建议答案；无 `verifyAnswers` 时改变既有 `mockLines` 题目数与总分；只更新 `metrics.json` 而不重导 DOCX/PDF |

## 脱敏与留痕说明

- 本轮代码与文档已过 `node scripts/secret-scan.mjs` 与 `node scripts/secret-scan.mjs --history`（0 命中），未引入任何第三方依赖或密钥硬编码。
