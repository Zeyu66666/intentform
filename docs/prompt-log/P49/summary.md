# P49 · G0 引擎评估 + G1 安全边界修复与首批 4 类 AI 配图闭环

- 迭代：G 计划 `G0 + G1`（`N-22`：引擎决策评估、资产权限边界修复、首批 4 类数理图 `M01/M06/P03/P05` 全链路闭环） · 日期：`2026-11-27`
- 涉及模块：`schema`、`llm`、`server`、`web`、`fixtures`、`scripts`、`evidence`
- 上游环境：`https://api.deepseek.com` / `deepseek-chat`（密钥来自系统环境变量 `LLM_API_KEY`，零回显）
- 提交范围：`e13e569`..`54d8a9d` 及后续 G0 报告/fixture/文档同步提交

## 开工前写清的四件事

| 项 | 内容 |
|---|---|
| 目标 | ① 按《图像计划》G0 评估 `node-tikzjax` 与零依赖替代方案；② 修复 G1 已有资产公开读取过宽与跨表单窃用边界；③ 打通 `M01/M06/P03/P05` 四类 AI 配图的「题目识别 → 规则校验/2 轮修复 → 确定性 SVG → 前端白底+中文图例 PNG 光栅化 → 上传 `setImage` → 发布与学生端查看」全闭环 |
| 取舍 | ① `npm view node-tikzjax@1.0.5` 查实其为 `LPPL-1.3c` 许可、8.41 MB unpacked、含 `jsdom`/`memfs`/`svgo`/`tar-fs` 且上游无单测，依 `AGENTS.md` §1.2 与《图像计划》§3.3 选用**项目内零依赖确定性 TypeScript SVG 模板引擎**（冷渲染 < 2 ms，逐字节可复现），保留一致的模型契约与 PNG 采用链路；② `P03` 受力标签判重保留大小写以允许同时出现摩擦力 `f` 与外力 `F`；③ 沿用生产 CSP `img-src 'self' data:`，浏览器端通过 `data:image/svg+xml` 绘入 `#ffffff` Canvas 并以 DPR `2 → 1.5 → 1` 自适应压缩至 `<= 1 MiB` PNG |
| 验收案例 | ① `pnpm check` 113 文件 / 1318 用例全绿；② `pnpm verify` 24/24（新增 **VC24** 校验未引用草稿图匿名 404、跨表单 `setImage` 400、4 类 mock 生成、确定性 `specOverride` 重绘、过期版本 409、`clarify`/`unsupported` 及发布后仅已引用资产匿名可读 200）；③ `check-fixtures.ts` 17/17（含 DeepSeek 实录 `M01/M06/P03/P05` `figure.v1` 回放）；④ 零新增第三方依赖 |
| 停止条件 | 未经批准写入外部依赖、泄露 `answer`/`explanation` 至模型上下文、允许 SVG 内含脚本/外链、跨表单绑定 `assetId` 或向仓库/日志输出 `LLM_API_KEY` |

## 实测结果与核心产出

1. **G0 引擎与 `figure.v1` 实录报告**：见 [g0-engine-eval-2026-11-27.md](../../evidence/figure/g0-engine-eval-2026-11-27.md)。实录 4 条 DeepSeek `figure.v1`（`12afd1c2...`/`ee25a770...`/`b6d2f9a1...`/`0982f3c3...`）均首轮一次提取即通过 `parseFigureModelPayload` 与学科校验，冷 SVG 生成耗时 `0.73–1.66 ms`，热平均 `0.025–0.170 ms`。
2. **G1 资产访问精细隔离**：`server/src/db/assets.ts` + `asset-route.ts` 限制匿名 `GET /api/assets/:id` 仅放行 `published_version_id` 快照引用的资产；`forms-route.ts` 拦截跨表单 `setImage` / `addItem` 引用，6 项单测与 VC24 全部拦截到位。
3. **编辑页四态 UI 与竞态保护**：`web/src/edit/FigurePanel.tsx` 与 `web/src/figure/`（`figure-state.ts` + `rasterize.ts`）完整支持未生成/加载/报错回退/候选预览轻调与「采用配图」PNG 落库，切题/改题干通过单调 `requestId` 丢弃过期异步返回且采用失败不覆盖原图。
