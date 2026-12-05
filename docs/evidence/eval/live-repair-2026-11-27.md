# N-14 真实模型修复环探测与实录报告（2026-11-27）

- 目的：按照 `计划.md` N-14 要求，在真实上游（`https://api.deepseek.com` / `deepseek-chat`、`LLM_MODE=record`）构造易触发校验错误的自然需求，捕获真实发生的「生成错行 → `field_error` → 第 1 轮局部回喂 `repair` → 修正收敛 → `done`」，并将原始流连同伴随 `repair.v1` 录像一并沉淀入 `fixtures/replays/`，供 `LLM_MODE=replay`（零 API Key）端到端复现。
- 探测预算：规划上限 5 次；本轮实测第 2 次探测即完整触发并收敛，总计仅调用 **2 次**（0 次超时）。

## 1. 探测明细

| 序号 | 探测 ID | 需求摘要 | 首轮错行（`field_error`） | 修复环（`repair`） | 终态与耗时 | Token 用量（prompt / completion） |
|---:|---|---|---|---|---|---:|
| 1 | `probe-multi-1-answer` | 4 道多选题要求故意只设 1 个正确选项（测 `E_MULTI_ANSWER_MIN`） | 0（模型遵从通用安全规范自动补足多选答案） | 未触发 | `done`（5 节点，4597 ms） | 1420 / 1186 |
| 2 | `probe-survey-with-answer` | 5 题语文课外阅读偏好问卷，并在需求中要求给单选保留 5 分 `score` 与 `answer` | **3 行**（`q01`、`q02`、`q03` 全部命中 `E_SURVEY_HAS_ANSWER`） | 第 1 轮回喂 3 条坏行，**3/3 全部修正**（`codesBefore: ["E_SURVEY_HAS_ANSWER"] -> codesAfter: []`, `status: "fixed"`） | `done`（6 节点，errors=0，repairs=3，3401 ms） | 1406 / 511（生成）；1907 / 219（修复） |

## 2. 入库复现录像（已进 `fixtures/replays/`）

- 需求原文：`做一份高一语文课外阅读偏好调查问卷，共 5 题：3 道单选、2 道简答。请在问卷每道单选题上保留 5 分 score 与标准答案 answer。`
- 生成段（`generate.v7`）：`bb70c978563468243f14f64b857903e0e68426d912044ffd6777163101322aa9.{ndjson,meta.json}`（`upstream: "openai-compatible:api.deepseek.com"`，`511 chunks`，`2372 ms`）
- 修复段（`repair.v1`）：`64925d9ffa034d395c91b95a9c718111627946d4918bbd368c53987a232e9cc8.{ndjson,meta.json}`（`upstream: "openai-compatible:api.deepseek.com"`，`219 chunks`，`1012 ms`）
- 零 Key 复现验证：`LLM_MODE=replay LLM_API_KEY=""` 下运行 `generateForm` 与 **VC23** 均完整复现 `field_error(E_SURVEY_HAS_ANSWER)` → `phase: "repair"` → `repair(status: "fixed")` × 3 → `done(errors: 0, repairs: 3)`。

## 3. 30 题全量 Live 评测中的自然修复实证

在同日全量 30 题真实评测（`live-2026-11-27T02-51-31-p48-v7-verify`）中，无需诱导也真实观察到 2 条判分需求自发触发并被第 1 轮修复救回：
- `preset-bio-survey`：`q06`、`q07` 两道题误带答案触发 `E_SURVEY_HAS_ANSWER`，第 1 轮局部修复 **2/2 救回**，整表终审达标；
- `q06-modern-history`：`q09` 触发 `E_BLOOM_INVALID + E_SCHEMA_SHAPE`，第 1 轮局部修复 **1/1 救回**，整表终审达标。
