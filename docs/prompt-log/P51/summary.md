# P51 · G3 受约束长尾原语、独立重渲染、跨会话配方、图内中文与缺图批量

- 迭代：G 计划 `G3`（模板外 12 道长尾组合图、独立 `/figure/render`、跨会话配方 `form_figure_recipes`、图内坐标中文标注与缺图批量候选） · 日期：`2026-11-27`
- 涉及模块：`schema`、`llm`、`server`、`web`、`fixtures`、`scripts`、`evidence`、`deliverables`
- 上游环境：`https://api.deepseek.com` / `deepseek-chat`（密钥来自系统环境变量 `LLM_API_KEY`，零回显）
- 提交范围：`af5ab1a`..`a1022a0` 及本阶段实测报告/夹具/指标同步提交

## 开工前写清的四件事

| 项 | 内容 |
|---|---|
| 目标 | ① 为《图像计划》G3 引入受约束长尾 `CUSTOM` 原语（10 原语 × 18 部件）并通过 12 道模板外三科样题验证；② 交付独立确定性重渲染 `/figure/render`；③ 落库教师侧图形配方 `form_figure_recipes` 支持跨会话恢复；④ 补齐图内坐标中文标注与当前草稿缺图有限批量（上限 5 题） |
| 取舍 | ① 不开放无约束任意 TikZ/原始 SVG 写入，全部长尾图走有界 `customPrimitiveSchema` + 确定性引擎 + 净室校验，彻底杜绝服务端脚本执行或越界爆炸；② `web/src/api/http.ts` 最小扩展 `"PUT"` 以支持 RESTful `PUT /recipes/:itemId`，复用 `isMutatingMethod` 的既有 CSRF 保护；③ 配方表采用 `CREATE TABLE IF NOT EXISTS` 独立建表且读取遇到坏行优雅跳过，配方不可用时不阻断既有图片展示与导出；④ 图内中文在预览层用纯 HTML `<span>` 叠显、采用时绘制白底 Canvas 圆角胶囊合成进 `<= 1 MiB` PNG，严守生产 CSP `img-src 'self' data:` |
| 验收案例 | ① 全仓 `pnpm check` **118 文件 / 1500 用例**全绿；② `pnpm verify` **26/26**（新增 **VC26** 验证 `CUSTOM` 生成、`/figure/render` 409/422、`/recipes` 跨会话保存/读回/删、跨表单资产 400、匿名 401 及学生端 `/f/:slug` 零泄漏）；③ DeepSeek `figure.v3` 12 道模板外长尾 Live 实测 **12/12（100%，数 4/4 · 物 4/4 · 化 4/4）**；④ `check-fixtures.ts` **21/21**（含 `LT-P1` 实录） |
| 停止条件 | 使用 `ALTER TABLE` 破坏幂等迁移、向学生端 `/f/:slug` 泄漏教师配方/标注、允许 `CUSTOM` 跳过 `validateGeneratedSvg`、批处理不设上限或泄露 `LLM_API_KEY` |

## 实测结果摘要

- **长尾 12 题实测 12/12 全过**：见 [g3-longtail-eval-2026-11-27.md](../../evidence/figure/g3-longtail-eval-2026-11-27.md) 与 [g3-longtail-eval-2026-11-27.json](../../evidence/figure/g3-longtail-eval-2026-11-27.json)。12 题全部准确产出 `CUSTOM` 多原语组合图与中文 `annotations`，零失败、零修复超限，SVG 100% 通过净室与双跑确定性校验。
- **`VC26` 端到端闭环全绿**：26/26 验证项一次性全过，配方删库不影响已发布学生图片读取。
- **审查 Round 1 边界加固**：补齐 `CUSTOM` 极小跨度（`>= 0.5`）与 `fmt`/`sanitize.ts` 溢出及 `NaN`/`Infinity` 属性token 拦截；将 `render-custom.ts` 多段 `curve` 合并编码为单个 `<path>` 防止 40 条曲线超限 500；修复 `runFigureBatch` 与 `MissingFigureBatchPanel` 并发在途取消与切表单写回竞态。
