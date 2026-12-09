# P57 · Live 出题规划纠错、逐题难度闭环、填空数学等价与简答卡片清理

- 迭代：出题质量改善（第一阶段 Live 实测缺陷收口）· 日期：`2026-12-09` · 涉及模块：`packages/llm`、`packages/schema`、`web`
- 会话记录：本次会话在 Antigravity 桌面端进行（非 Claude Code `.jsonl` 日志，`export-session.mjs` 不适用），本链如实按「仅 summary」归档，不伪造 `raw-*.md`。

## 提问

第一阶段（`P56`）在离线测试与回放门禁全绿后，切到真实 Live 模型实测 150 分高三数学综合卷暴露出两条连续链路阻塞与体验问题，用户先后给出真实日志与截图并提出四项要求：

1. **规划阶段完全生不出题**：粘贴服务端真实告警 `plan attempt 1/2 invalid: 逐题规格分值合计 118 ≠ 总分 150`（17 题）及改成 19 题后的 `逐题规格里「基础」4 道 ≠ 难度分布 5 道`，排查为何无法进入生成阶段并根治。
2. **蓝图编辑与难度兑现**：在蓝图确认卡中调整单题难度（如把第 8、11、14 题从「提升」调为「压轴」）时，若不手动改上方「难度分布」计数就被拦截无法生成；同时要求修改后的难度真正让生成出来的题目变难或变简单。
3. **填空题等价答案误报争议**：提供截图，原答案渲染为 `√6`（源码为 LaTeX `$\sqrt{6}$`），核对模型建议答案也为 `√6`（Unicode 文本），却被标红「待复核」。
4. **界面文案清理**：提供截图，要求删掉简答题卡片中过时的提示小字「简答题不自动判分，学生作答上限 800 字（人工/AI 评分在 I4 落地）。」。

硬约束：不放宽 `blueprintSchema` 严格契约、不破坏 `generate.v7` 系统提示 SHA-256 锁与既有 24 条回放夹具、不触动工作区既有的 `.gitleaks.toml` 与 `server/src/security.test.ts`。

## AI 修改建议

针对排查出的根因，AI 给出了分层修复方案，并就关键取舍向用户确认：

1. **`plan.v4` 规划解析与重试（`packages/llm/src/plan.ts`）**：
   - **采纳**：不放宽 `blueprintSchema`，在 `plan.ts` 新增 `reconcileDerivedFromItems`（仅当 `items` 完整覆盖 `1..totalCount` 且顶层 `difficultyMix` 不含未知键时，按 `items` 同步 `difficultyMix`）、`buildPlanRepairMessages`（第 2 次重试携带上次输出、含字段路径 `[path]` 的完整 `blueprintIssues()` 清单及逐题分值差额提示，打破 `temperature = 0` 盲重试复读）、以及经用户明确确认的兜底策略 `tryStripInvalidItemsFallback`（重试后若顶层蓝图合法、仅 `items` 仍未自洽，则剥离 `items` 保留合法顶层蓝图进确认卡，供教师直接生题或点「补全逐题规格」）。
   - **否决**：否决了「绝不剥离 `items`、扩充为 3 次尝试仍失败直接报错」以及「先不做兜底」两个备选方案（高题量卷子下极端算术偏差仍会卡死出题）；同时明确否决「静默把 `totalScore` 改成 `items` 合计分（如把 150 分改成 118 分）」与「放宽 `blueprintSchema` 校验」，确保教师总分意图不被篡改。
2. **蓝图单题难度编辑与生成兑现（`web/src/panels/blueprint-edit.ts`、`packages/llm/src/prompt.ts`）**：
   - **采纳**：在 `withItemDifficulty` 中自动同步顶层 `difficultyMix`（完整规格下按 `items` 重算，增删未完成时按旧/新档位 ±1 守恒，原蓝图无 `difficultyMix` 时不凭空补键）；在 `generate.v8` 的 `itemSpecLines` 中按四档难度列出精确题号、对应 `bloom` 与思维深度标准，并明确逐题 `difficulty` 优先级高于题号顺位与未同步改写的旧版 `action` 措辞。
   - **否决**：否决了改动 `buildSystemPrompt`（会破坏 `generate.v7` SHA-256 字节锁）以及在 `compareWithBlueprint` 中新增硬性 `bloom` 偏差报错（避免误伤既有 VC28 / 浏览器闭环断言与合法的跨层 `bloom` 标注）。
3. **填空题数学记法等价（`packages/schema/src/verify.ts`）**：
   - **采纳**：保留 `normalizeFillText` 原口径不变，新增严格记法层的 `canonicalizeFillMath`（支持 `$...$`/`\(...\)`、`\sqrt`/`√`/`∛`、`\frac`/`\dfrac`/`\tfrac`、`\pi`/`π`、`\infty`/`∞`、区间、幂次花括号、集合 `\{...\}`、角度 `^{\circ}`/`°` 与运算符周围空格），接入唯一事实源 `compareFillAnswer`（同步修复答案独立核对与在线判分）。
   - **否决**：否决了引入模糊浮点相等（如 `2.0 === 2`、`1/2 === 0.5`）、代数化简或把单空全角斜杠 `／` 归一成 `/`（违背既有 `verify.test.ts` 与 `grading.test.ts` 的反模糊判分红线）。
4. **简答题提示文案清理（`web/src/render/FieldRegistry.tsx`）**：
   - **采纳**：将 `EDIT_REGISTRY.short` 改为返回 `null`，彻底移除过时的 `I4 落地` 提示行。

## 我如何引导 AI 修复 Bug

1. **第一轮定位（17 题分值合计 `118 ≠ 150`）**：用户贴出 3 组连续 6 条 `[llm][warn] plan attempt 1/2 invalid` 日志。AI 结合代码算清了新高考配分账（`8×5 + 3×6 + 3×5 + 3×15 = 118`），定位到 `plan.v4` 强制单行 JSON 写满 17 道 `items`、第 2 次重试原样盲发且 `DEFAULT_TEMPERATURE = 0`、仓库回放夹具仅有 `plan.v3` 导致离线测试未覆盖真实大卷规划。
2. **第二轮追击（改 19 题后仍卡在 `基础 4 ≠ 5`）**：用户实测把需求改成 19 题后立即反馈新报错 `逐题规格里「基础」4 道 ≠ 难度分布 5 道`，证明问题不仅在分值，而是单行 JSON 先写 5 组汇总再写 19 道逐题规格的天然计数漂移；据此补齐「`difficultyMix` 从 `items` 反推对齐 + 带错因反馈重试 + 顶层合法剥离 `items` 兜底」三层方案并由用户拍板兜底策略。
3. **第三轮真机实测与截图闭环**：修复规划链路成功出题后，用户继续做蓝图改难度与真题生成实测，带报错文本与 2 张截图指出 4 个残留体验缺陷：改单题难度未同步上方 `difficultyMix`、改难度后需确保题目深度真正变化、`$\sqrt{6}$` 与 `√6` 渲染一致却报「待复核」、简答题仍残留 `I4 落地` 小字。AI 逐一核对源码后在同批次完成四项修复与回归单测。
4. **自检插曲**：在 `packages/llm/src/plan.test.ts` 中，小写盘符 `d:/` 运行 `vitest` 时因 Windows ESM 模块路径大小写差异出现一次 `LlmError` `instanceof` 误报，切回规范盘符 `D:\project1\intentform` 跑通全量验证。

## 结果

### 提交清单

| commit | message | 说明 |
|---|---|---|
| `749d241` | `fix(blueprint): repair plan items and sync item difficulty [P57]` | `plan.ts` 派生难度同步、带错因与分值差额纠错重试及合法顶层兜底；`blueprint-edit.ts` 单题难度联动 `difficultyMix`；`prompt.ts` `generate.v8` 逐题难度硬约束与对应单测 |
| `602e466` | `fix(verify): match fill math notation and clean short note [P57]` | `schema/verify.ts` 新增 `canonicalizeFillMath` 接入 `compareFillAnswer`（消除 `$\sqrt{6}$` vs `√6` 误报）并补齐 `schema`/`llm` 回归测试；移除 `FieldRegistry.tsx` 简答题 `I4 落地` 过时文案 |

### 实测验证结果（`D:\project1\intentform`）

- `pnpm lint`：350 个文件 **0 warning / 0 error**
- `pnpm typecheck`：`schema` / `llm` / `web` / `server` 4 包全过
- `pnpm test`：**125 个测试文件 / 1696 条用例**全部通过（较 P56 新增 9 条回归用例）
- `pnpm build:web`：构建通过
- `pnpm replay:canonical`：`PASS sha256=4b79ed69262b32475b18074477e7673d2112478abf3c944ef0ff1e7375b31cd1 events=19 bytes=6010`
- `node --experimental-strip-types packages/llm/src/check-fixtures.ts`：24 条夹具全部通过
- `node scripts/secret-scan.mjs --staged`（两次提交 pre-commit 实跑）：均为 **0 命中**
- 未触动工作区既有的 `.gitleaks.toml`、`server/src/security.test.ts`、`fixtures/replays/*.{ndjson,meta.json}` 及二进制交付件。

## 脱敏说明

本文件与新增测试仅包含通用高中数学题干与日志摘要，无真实姓名、手机号、学校名、邮箱、密钥或本机用户路径；无需替换敏感信息。
