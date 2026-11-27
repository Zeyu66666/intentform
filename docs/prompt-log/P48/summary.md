# P48 · 国赛 S5：真实模型录制（`verify.v1` / `patch.v2` / `repair.v1`）与全量 30 题 Live 评测

- 迭代：国赛 S5（N-14 真实修复环录像 + N-15 30 题全量 `live` 评测对比 + N-16 `patch.v2` 回放 + `verify.v1` 实录） · 日期：`2026-11-27`
- 涉及模块：`schema`、`llm`、`server`、`web`、`fixtures`、`eval`、`scripts`、`deliverables`
- 上游环境：`https://api.deepseek.com` / `deepseek-chat`（密钥来自系统环境变量 `LLM_API_KEY`，零回显）
- 提交范围：`8ea547c`..`bcb67e1` 及后续证据/文档同步提交

## 开工前写清的四件事

| 项 | 内容 |
|---|---|
| 目标 | 补全零 Key 可复现的 `verify.v1`、`patch.v2`（N-16）与真实 live `repair.v1` 修复环录像（N-14），并重跑 30 题全量 `live` + 答案独立核对评测（N-15），产出与 `2026-10-28` 历史基线及人工全量抽检对比报告 |
| 取舍 | ① 保留既有 6 条预置回放（3 `plan.v3` + 3 `generate.v7`）及 `DEFAULT_PROMPT_VERSION="generate.v7"` 不变，保住 VC19 规范化 SHA-256 确定性；② `createReplayRepairHook` 未命中伴随 `repair.v1` 时退回 `[]`，不破坏只有单段 `generate` 的旧回放行为；③ `docs/evidence/eval/live-2026-11-27.json` 中 3 项小数比值保留 4 位小数（`0.9431`、`0.0407`、`0.0163`），避免原始 18 位小数小数位恰好撞中 `secret-scan` `cn-id-card` 规则误报，同时整数计数原样保留；④ `MAX_FIXTURES` 升至 `16`（实存 13 条）并在 `check-fixtures.ts` 按五类 `promptVersion` 协议校验 |
| 验收案例 | ① `pnpm check` 全绿（107 文件 / 1226 用例）；② `pnpm verify` 23/23（新增 VC23 在断网 `LLM_MODE=replay` 且 `LLM_API_KEY=""` 下一次性复现 `verify.v1` 核对、`patch.v2` 三条改题与 N-14 真实修复环收敛）；③ `check-fixtures.ts` 13/13 全绿；④ 30 题全量 live 实测真实计入 `preset-english-vocab` 未达标（27/28 = 96.4%），123 题独立核对一致率 94.3%（5 题 `E_ANSWER_DISPUTED` 全量人工验算抓出 2 题真错 + 3 题填空格式分歧） |
| 停止条件 | 向仓库或日志泄露 `LLM_API_KEY`；伪造/手改 `.meta.json` `upstream` 或 `usage`；破坏既有 VC1–VC22 或 VC19 SHA-256；剔除未达标样本美化 `96.4%` 分母 |

## 实测亮点与边界

1. **N-14 真实修复环捕获（预算 ≤ 5 次，第 2 次即触发）**：见 [live-repair-2026-11-27.md](../../evidence/eval/live-repair-2026-11-27.md)。`probe-survey-with-answer` 真实诱导上游写出 3 道带 `score`/`answer` 的问卷选择题，首轮被 R3 拦下 `E_SURVEY_HAS_ANSWER`，第 1 轮局部修复 3/3 修正收敛，已连同 `repair.v1` 录像落盘并进 VC23。
2. **N-15 + P45 30 题 Live + 独立核对实测**：见 [live-comparison-2026-11-27.md](../../evidence/eval/live-comparison-2026-11-27.md)。
   - 判分需求 **27/28（96.4%）**，澄清探针 **2/2（100.0%）**；全量 30 条中共尝试修复 8 次、救回 3 次（另外 5 次来自非判分澄清探针 `c02-vague-survey` 自由生成分支），其中判分需求自发触发的 3 行错行（`preset-bio-survey` × 2、`q06-modern-history` × 1）均被第 1 轮修复 3/3 救回。
   - `verify.v1` 覆盖 23 份测验 123 道客观题，检出 5 题存疑（4.1%）与 2 题不确定（1.6%）；全量人工验算确认抓出 `q13-induction q03`（楞次定律方向错误）与 `q07-fraction-add q02`（一题双解废题）2 道真错题，以及 3 题填空写法分歧。
3. **N-16 `patch.v2` 三条「一句话改题」回放**：基于种子表单 `demoQuizSchema`（整表 / 单题 `q1-vertex`）与 `demoSurveySchema` 实录 3 条 `patch.v2` 录像并经 VC23 断网验证命中。
