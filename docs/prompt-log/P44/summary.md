# P44 · 国赛 P0 工作区收口、证据脚本与体验硬伤修复

- 迭代：国赛 P0 闭环 · 日期：`2026-11-26` · 涉及模块：`scripts`、`docs`、`web`、`deliverables`
- 会话导出：已完成 `scripts/export-session.mjs` 脱敏导出工具；本轮使用 Swarm 并发交付，未产生独立 Claude Code 会话 jsonl，已对既有会话 `a0abb2e7-6948-4fba-8a2e-f06de10df059.jsonl` 执行导出至系统临时文件实测验证脱敏与 `secret-scan`（4 处 `[REDACTED-PATH]` 替换，0 敏感命中）
- 提交边界：按模块拆分为 `00c70c0` 至本轮提交（N-00、N-01、N-02、N-04、N-07、N-08、N-09、闭环断言更新、N-05 及指标同步），每笔均单独通过 `pnpm typecheck` 与 `secret-scan`

## 开工前写清的四件事

| 项 | 内容 |
|---|---|
| 目标 | 完成国赛改进计划 P0 项（N-00/01/02/04/05/07/08/09）：收口未提交工作区、落地脱敏会话导出与 P00–P43 证据索引、建立规范化 replay diff（VC19）与 `metrics.json` 单一数字来源、修复学生页主题按钮遮挡标题、清理教师端技术微文案、表单标题优先取生成首节 `section.title` |
| 取舍 | ① N-03（视频登记）与 N-06（`submission/00-开始读我.md` 目录缺失）按用户决策跳过，留待终版打包统一处理；② N-09 暂不修改 `packages/llm/src/prompt.ts`、不升版 `generate.v7`，以保住现有 6 条 `v7` 回放录像，待 S5 重录时再升 `generate.v8`；③ N-07 复用既有 `<ThemeToggle variant="inline" />` 放入 `StudentPage` 标题行 flex 布局 |
| 验收案例 | ① `pnpm check` 全绿（96 测试文件 / 1086 用例）；② `pnpm verify` VC1–VC19 全通过（含 VC19 规范化 replay sha256 一致）；③ `node scripts/metrics.mjs --check` 零偏差；④ `node scripts/secret-scan.mjs` 与 `--history` 均 0 命中；⑤ `scripts/browser-closed-loop.mjs` 在 390×844 下断言 `h1` 与 `[data-testid="theme-toggle"]` 包围盒不重叠 |
| 停止条件 | 修改 `packages/llm/src/prompt.ts` 导致既有 `generate.v7` 回放键失效；在 `web/` 新建重复主题切换组件；向学生端泄漏答案字段或引入第三方依赖 |

## 脱敏记录（export-session.mjs 实测）

- 实测样本：`a0abb2e7-6948-4fba-8a2e-f06de10df059.jsonl`（导出至系统临时目录后校验并清理）
- 替换类别：`[REDACTED-PATH]`（4 处本机路径占位替换），`[REDACTED-EMAIL]` / `[REDACTED-SECRET]` / `[REDACTED-PHONE]` / `[REDACTED-ID]` 规则就绪且 0 残留命中
