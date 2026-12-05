# P52 · G4 全科目 36 题基准、24 类画册、22 步真浏览器零 CSP 闭环与终版交付

- 迭代：G 计划 `G4`（36 题全科目配图基准与 DeepSeek Live 实测、24 类样张画册与 3 科打印样卷、22 步 Chrome 生产闭环 + `assetsInlineLimit: 0` CSP 修复、VC27 零 Key 回放、教师效率对照与赛事终版文档同步） · 日期：`2026-12-01`
- 涉及模块：`eval`、`web`、`fixtures`、`scripts`、`docs`、`deliverables`
- 上游环境：`https://api.deepseek.com` / `deepseek-chat`（密钥来自系统环境变量 `LLM_API_KEY`，零回显）
- 提交范围：`e5a3307`..`a843472` 及本轮终版文档/指标同步提交

## 开工前写清的四件事

| 项 | 内容 |
|---|---|
| 目标 | ① 冻结 36 题三科基准（覆盖全部 24 类 `M01–M08`/`P01–P09`/`C01–C07`，含 5 题防泄题/纠错）+ 4 条独立澄清/超范围探针并实跑 DeepSeek `figure.v3` Live；② 生成 24 类（48 正向 / 24 反例）+ 12 类 `CUSTOM` 静态审阅画册与 3 科打印样卷（`.docx`/`.pdf`）；③ 补齐 `VC27` 零 Key 回放与浏览器 Step 22 生产闭环（含 CSP 违规监听）；④ 完成教师效率实测对照、审阅边界说明、`README.md`、`build_intro_v2.py` 与 `P52` 归档 |
| 取舍 | ① 严格零第三方依赖：`eval/run-figure.mjs` 与 `scripts/export-figure-gallery.mjs` 基于 Node 24 `--experimental-strip-types` 与 `node:module` `registerHooks` 直接复用仓内 `.ts` 源码，不改 `package.json`；② 4 条 `clarify`/`unsupported` 探针与 36 题主测基准严格分表统计，不混入主分母；③ 如实保留演示卷 `q1-vertex` 无 `intent` 实录中 `showVertex: true` 的默认表现及教师端「隐藏顶点」重渲染路径，并诚实声明尚未引入外部一线教师签字复核；④ 发现 Vite `<4KB` KaTeX `.woff2` 内联触发 `font-src 'self'` CSP 违规时，通过 `web/vite.config.ts` `assetsInlineLimit: 0` 根治，严禁放宽生产 CSP |
| 验收案例 | ① `eval/run-figure.mjs --mode live` 36 题基准 **36/36（100.0%）**、首轮 26/36 → 自动修复 36/36、防泄题/纠错 **5/5**、探针 **4/4**；② `eval/run-figure.test.mjs` **14/14** passed、`check-fixtures.ts` **24/24** passed；③ `pnpm verify` **27/27**（含 **VC27** 无 Key `figure.v3` 命中、未命中显式报错与学生端零泄漏）；④ `scripts/browser-closed-loop.mjs` **22 步**生产构建 Chrome 闭环全绿且 Step 22 期间新增 CSP 违规 **0**；⑤ `export-figure-gallery.mjs` **48 正向 / 24 反例 / 12 CUSTOM** 全过并产出 HTML 画册与 3 科 PDF/DOCX 样卷 |
| 停止条件 | 放宽 `server/src/security.ts` 的 `font-src 'self'` CSP、在文档中编造手工双盲实验或外部教师签字、改动 `README.md` 受控块外同步机制或泄露 `LLM_API_KEY` |

## 真实问题与修复记录

1. **Vite `<4KB` KaTeX 字体内联触发生产 `font-src 'self'` CSP 违规（`cb6091e`）**：
   - **发现方式**：在 `scripts/browser-closed-loop.mjs` 新增 CDP `Runtime.consoleAPICalled` / `Runtime.exceptionThrown` / `Log.entryAdded` CSP 监听器跑生产构建 Step 22 时捕获；小于 4 KiB 的 KaTeX `.woff2` 被 Vite 默认内联为 `data:font/woff2;base64,...`，在 `font-src 'self'` 下触发 CSP 拒绝加载。
   - **修复**：在 `web/vite.config.ts` 的 `build` 中显式设置 `assetsInlineLimit: 0`，使所有字体保留为同源静态资源；重跑 Step 22 实测新增 CSP 违规降为 **0**。
2. **浏览器闭环第 16 步 `coverage-gap` 历史错断言（P43 遗留，`a843472`）**：
   - **发现方式**：全流程重跑 22 步真浏览器闭环时，第 16 步等待 `document.querySelectorAll('[data-testid^=coverage-gap-]').length > 1` 超时；核查 P43 起演示流程当前仅存在 1 个覆盖缺口知识点。
   - **修复**：将第 16 步等待断言修正为 `.length > 0`（`覆盖缺口渲染出知识点`），22 步闭环全绿通过。
3. **`F-M01` 防泄题规则与演示卷 `q1-vertex` 无 `intent` 实录差异验证**：
   - **观察**：在 `eval/run-figure.mjs --mode mock` 下，`buildMockM01` 固定 `showVertex: true` 被 `hide_vertex` 断言准确捕获（`antiSpoiler=4/5`）；在 `q1-vertex` 无 `intent` 实录（`a1b29895...`）中模型亦默认设置 `showVertex: true`；而在 36 题 Live 中传入显式防泄题 `intent` 后，`F-M01` 首轮即满足 `hide_vertex` 约束（防泄题总计 **5/5**）。

## 实测指标与交付摘要

- **36 题全科目 Live 评测（[g4-live-36-eval-2026-12-01.md](../../evidence/figure/g4-live-36-eval-2026-12-01.md)）**：选型准确 **36/36（100.0%）**，首轮通过 **26/36（72.2%）**，最多 2 轮自动修复后通过 **36/36（100.0%）**（其中 10 题 1 轮修复救回，0 题退化），SVG 净室与双跑确定性 **36/36**，防泄题/纠错 **5/5**，独立探针 **4/4**（`clarify` 2 + `unsupported` 2）；延迟 P50 = **1,625 ms**、P95 = **3,097 ms**、均值 = **1,823 ms**，总计 **200,090 tokens**。
- **长尾 12 题基准（[g3-longtail-eval-2026-11-27.md](../../evidence/figure/g3-longtail-eval-2026-11-27.md)）**：模板外 `CUSTOM` 长尾 **12/12（100.0%）**（数学 4/4、物理 4/4、化学 4/4）。
- **24/24 实录夹具与 `VC27`（`55ca2de`）**：新增 3 条 `figure.v3` 零 Key 实录，`packages/llm/src/check-fixtures.ts` **24/24** 全部通过；`scripts/verify.mjs` **27/27**（含 **VC27** 无 Key 命中 `q1-vertex` 逐字节一致、未命中显式报错及学生端零泄漏）。
- **22 步真 Chrome 生产闭环（`a843472`）**：Step 1–22 全绿，产出含 `36-ai-figure-editor.png` 与 `37-ai-figure-student-mobile.png` 的完整截图与双图嵌入 `.docx`，零新增 CSP 违规。
- **24 类画册、三科样卷与教师效率对照**：[g4-sample-gallery-2026-12-01.md](../../evidence/figure/g4-sample-gallery-2026-12-01.md)（48/48 正向、24/24 反例、12/12 `CUSTOM`、冷渲染均值 **0.54 ms**）、[g4-24-gallery-2026-12-01.html](../../evidence/figure/g4-24-gallery-2026-12-01.html)、[g4-sample-exam-3subjects.pdf](../../evidence/figure/g4-sample-exam-3subjects.pdf) / `.docx` 与 [g4-teacher-cost-and-review-2026-12-01.md](../../evidence/figure/g4-teacher-cost-and-review-2026-12-01.md)；全仓已过 `secret-scan` 与 `eval/run-figure.test.mjs`（14/14），无任何 `LLM_API_KEY` 落盘或回显。
