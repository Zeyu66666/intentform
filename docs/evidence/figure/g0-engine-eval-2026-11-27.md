# G0/G1 学科配图引擎评估与基线报告（2026-11-27）

- 对应规划：`d:\project1\图像计划.md`（N-22 · G 计划 v3，阶段 G0 + G1）
- 迭代归属：`P49`（提交范围 `e13e569`..`54d8a9d` 及本阶段夹具/证据提交）
- 测试环境：Windows 11 + Node.js `v24.20.0`（同时对齐仓内 `Dockerfile` Node 24 Linux 运行时）

---

## 1. G0 候选引擎审查：`node-tikzjax@1.0.5` vs 项目内无依赖确定性 SVG 引擎

按照 `AGENTS.md` §1.2（「严禁未经解释和人工确认引入任何第三方依赖」）与《图像计划》§3.3 G0 评估门槛，我们在不修改 `package.json` 的前提下对 `npm view node-tikzjax` 做了元信息与依赖审计：

| 评估维度 | 候选外部方案：`node-tikzjax@1.0.5` | 选用方案：仓内零依赖确定性 TypeScript SVG 引擎（`server/src/figure/`） |
|---|---|---|
| 版本与许可证 | `1.0.5` / `LPPL-1.3c` | 仓内自研源码，无新增许可证引入 |
| 传递依赖与体积 | 单包 unpacked `8.41 MB`（8,407,594 B），直接拉入 `@prinsss/dvi2html@^0.0.1`、`jsdom@^23.2.0`、`memfs@^4.6.0`、`svgo@^3.2.0`、`tar-fs@^3.0.4` | **0 新增第三方依赖**、`0 B` 外部镜像增量 |
| 上游测试保障 | `scripts.test = "echo \"Error: no test specified\" && exit 1"`（无上游自动化测试） | 31 项渲染/队列/安全单测 + 23 项 Schema 单测 + 16 项 LLM 提取/修复单测 + VC24 端到端闭环 |
| 冷/热启动延迟 | 需初始化 WASM TeX 引擎与 `memfs`/`jsdom`，冷启动百毫秒～秒级且存在 TeX 运行期内存与超时风险 | **冷渲染 0.73–1.66 ms，热渲染 0.025–0.17 ms**，无 TeX 编译超时风险 |
| Windows + Node 24 Linux 复现性 | 依赖底层 DVI/font 资源装载与外部 DOM 模拟 | **100% 纯数值几何计算 + UTF-8 SVG 字符串拼接，同参数逐字节一致** |
| 模型契约与中文打印链路 | 依赖模型直接写脆弱的 TikZ 代码（易出现语法错、坐标重叠） | 结构化参数契约（`figure.v1` + 学科规则校验 + 2 轮修复）+ 浏览器端白底 Canvas PNG 光栅化 + 底部中文图例（直通 `uploadAsset` → `setImage` → 学生端 → PDF/Word） |

**G0 结论**：依据《图像计划》§3.3 明确约定（「若引擎达不到目标环境的稳定与复现门槛，**先以项目内确定性图形模板交付首批类别，沿用同一模型契约、采用和打印链路**」）与 `AGENTS.md` §1.2 零依赖门禁，**选用项目内确定性 TypeScript SVG 模板引擎作为 G1–G3 渲染引擎**，并保持 `POST /api/forms/:id/figure` 契约与图例/PNG 采用链路完全正交可替换。

---

## 2. G1 四类首批（★）模板与实测性能/安全基线

首批实现并验证 4 类高频数理模板（画布统一 `560×340`，显式 `#ffffff` 白底与黑白打印高对比配色）：

| 编号 | 类别名称 | 核心几何/物理计算 | 关键学科校验（`validateFigureSpec`） | 实测冷渲染 | 实测热平均 | SVG 体积 |
|---|---|---|---|---:|---:|---:|
| `M01` | 二次函数图像 | 160 点曲线裁剪采样、对称轴 `x=-b/2a`、顶点、实根、高亮点 | `\|a\| >= 0.05`、`xMin < xMax`、跨度 `>= 1`、顶点不过度偏离视窗 | 1.662 ms | 0.170 ms | 12,580 B |
| `M06` | 三角形与辅助线 | 外角平分线顶点避让标注、高（直角记号+垂足）、中线（等分记号）、角平分线、垂直平分线 | 三角形面积 `>= 0.25`、每边长 `>= 0.5` | 0.833 ms | 0.025 ms | 1,907 B |
| `P03` | 斜面与受力分析 | `10°–70°` 倾角斜面、贴合矩形物块、7 方向受力箭头与防重叠标签、摩擦表面纹、正交虚轴 | `custom` 角度必填、力标签不重名（保留大小写区分 `f`/`F`） | 0.733 ms | 0.067 ms | 7,489 B |
| `P05` | 薄透镜成像光路 | 凸/凹透镜符号、`1/v = 1/f - 1/u` 实像/虚像光路、虚像延长线、`u≈f` 平行出射光 | `convex` 且未禁用成像时拦截 `u≈f`（`E_FIG_OPTICS_AT_FOCUS`） | 1.175 ms | 0.057 ms | 4,909 B |

### 安全、CSP 与性能红线核验

1. **零答案泄漏**：`FigurePromptInput` 仅含 `stem`、`options`、`intent`；`figure-route.ts` 从草稿抽取题目时显式隔离 `answer`、`explanation` 与提交记录（已由单测间谍断言）。
2. **SVG 严格净室校验（`validateGeneratedSvg`）**：强制 `<svg` 根标签、`<= 131,072 B`、`<= 800` 元素，拦截 `<script>`、`<foreignObject>`、`<iframe>`、`<animate*>`、`on*=`、`javascript:`、`@import` 及任何外链 `href`/`url(...)`。
3. **生产 CSP 零放宽（`server/src/security.ts`）**：沿用既定 `img-src 'self' data:`，前端通过 `data:image/svg+xml;charset=utf-8,...` 加载 `<img />` 并绘制至白底 `<canvas>`（DPR `2 → 1.5 → 1` 自适应降级至 `<= 1 MiB` PNG）连同中文图例一起导出，不使用 `dangerouslySetInnerHTML`。
4. **有界并发队列与按 owner 隔离 LRU 缓存（`server/src/figure/queue.ts`）**：`maxRunning=1, maxWaiting=4` 队列满立刻回 `429 figure_busy`；LRU 缓存键含 `teacherId + sha256(canonicalSpec)`，杜绝跨教师串缓存。
5. **G1 历史资产可见性与跨表单隔离修复（`server/src/db/assets.ts`、`asset-route.ts`、`forms-route.ts`）**：
   - 修复前漏洞：`GET /api/assets/:id` 只要表单为 `published` 就放行该表单名下一切资产（含仅传到新草稿中的未发布图）。
   - 修复后门禁：匿名访问仅当 `form_status === "published"` **且** `assetId` 被当前 `published_version_id` 快照中的题目引用时返回 `200`，其余一律返回 `404`；`createForm` 与 `PATCH`（`setImage`/`addItem`）强制核对 `assetId` 属于当前 `formId`，跨表单引用回 `400`。

---

## 3. DeepSeek Real API 实录基线（`figure.v1`）

使用系统 `LLM_API_KEY` 连接 `https://api.deepseek.com` / `deepseek-chat`（`LLM_MODE=record`）完成 4 类首次无报错端到端提取，并落盘进 `fixtures/replays/`（均通过 `check-fixtures.ts` 17/17 校验）：

| 类别 | Replay Hash（前 12 位） | 上游提取耗时 | 状态 / 提取精度 | 产出 `alt` 摘要 |
|---|---|---:|---|---|
| `M01` | `12afd1c24a13...` | 1,170 ms | `ready`（100% 命中 `a=1, b=-2, c=-3`） | 顶点 `(1, -4)`、对称轴 `x=1`、交点 `(-1,0),(3,0)`（3 条图例） |
| `M06` | `ee25a77022e2...` | 1,211 ms | `ready`（自动构造 `△ABC` 与 `BC` 高 `AD`） | 垂足标 `D` 与直角记号（2 条图例） |
| `P03` | `b6d2f9a18ba3...` | 1,047 ms | `ready`（倾角 `30°`、准确标出 `G`/`N`/`f`） | 粗糙固定斜面受力分析（5 条图例） |
| `P05` | `0982f3c3b4b1...` | 1,355 ms | `ready`（按比例精确映射 `f=10, u=25 -> f=2, u=5`） | 凸透镜倒立缩小实像光路（4 条图例） |
