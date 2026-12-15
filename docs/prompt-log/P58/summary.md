# P58 · 试卷自动命名修复、模型列表自动拉取、DeepSeek 默认搜索与推理强度配置

- 迭代：出题质量改善（Live 实测可用性与模型参数治理）· 日期：`2026-12-09` · 涉及模块：`packages/schema`、`packages/llm`、`server`、`web`、`scripts`、`.env.example`
- 会话记录：本次会话在 Antigravity 桌面端进行（非 Claude Code `.jsonl` 日志，`export-session.mjs` 不适用），本链按「仅 summary」如实归档，不伪造 `raw-*.md`。

## 提问

用户继续在真实 Live 环境下使用 `deepseek` 与 `gpt-6.2-sol` 实测出题与设置页，先后给出 3 组截图与反馈：

1. **草稿自动命名异常**：新建试卷保存后列表里名字全部变成「选择题（单选）」「一、单项选择题」「一、单选题」，要求修复自动命名逻辑。
2. **设置页体验升级**：要求模型名改为自动拉取可用模型列表供下拉选择，同时将默认搜索端点改为 DeepSeek 官方搜索接口 `https://api.deepseek.com/v1/tools/search`。
3. **模型参数治理（先讨论再实施）**：使用 `gpt-6.2-sol` 生成高三数学卷时中转后台显示「推理强度：-」，且全链路写死 `temperature: 0`；客观分析后用户确认先落地第 1 项——全链路不再传递 `temperature`，并配置默认推理强度与设置页切换入口。

## AI 修改建议

1. **自动命名优先级（`web/src/publish/build-draft.ts`、`SaveDraftPanel.tsx`）**：
   - **采纳**：将 `SaveDraftPanel` 已持有的 `blueprint?.title` 透传给 `buildPublishDraft(..., preferredTitle)`；新增 `isGenericSectionTitle()` 跳过「选择题（单选）」「一、单项选择题」「一、单选题」「二、多选题」「三、填空题」「四、解答题」「全部题目」「基础」等纯题型/泛化分节名，无蓝图时回退到有主题含义的分节或需求文本首行。
   - **否决**：否决了直接在 `SaveDraftPanel` 额外叠加一个重复标题输入框（蓝图卡已有 `plan-title` 编辑框，避免违反 `AGENTS.md §9` 极简 UI 准则）。
2. **模型列表自动拉取与 DeepSeek 默认搜索（`packages/schema`、`packages/llm`、`server`、`web`）**：
   - **采纳**：新增受登录 + 编辑权限 + 限流保护的 `POST /api/settings/llm/models`（`mock`/`replay` 零外呼返回离线候选；`live`/`record` 才调 `${baseUrl}/models`，更换端点绝不泄漏旧 Key，生产环境锁定部署端点）；前端采用 `<input data-testid="llm-model">` + 下拉面板组合框（避免原生 `<datalist>` 过滤掉同前缀其它模型，也 100% 兼容 `browser-closed-loop.mjs` 的 `setValue` 输入）；默认搜索端点改为 `https://api.deepseek.com/v1/tools/search`，`server/src/search.ts` 查证 DeepSeek 官方契约后为该端点发送 `{ query, count }` 并兼容 `summary` 摘要回退。
   - **否决**：否决了前端浏览器直连 `${baseUrl}/models`（会把 API Key 暴露到前端或受 CORS 阻塞）、否决了无条件把 `<input>` 替换成纯 `<select>`（会阻断无 `/models` 端点的手动输入并破坏浏览器闭环测试）、否决了隐式把 `LLM_API_KEY` 跨端点复用到 `SEARCH_API_KEY`（严格遵守 `AGENTS.md §5` 凭据隔离）。
3. **移除 `temperature` 与接入 `reasoning_effort`（`packages/schema`、`packages/llm`、`server`、`web`）**：
   - **采纳**：`buildChatRequestBody()` 全链路不再传递 `temperature`；新增 `LLM_REASONING_EFFORTS = ["default", "low", "medium", "high"]`（默认 `medium`），`streamChatCompletion()` 在上游返回 HTTP 400 且明确提及 `reasoning_effort` 时自动省略该字段重试一次，兼顾新推理模型与传统网关兼容；设置页新增「推理强度」下拉框并同步 `.env.example`。
   - **否决**：否决了强制提高 `DEFAULT_MAX_TOKENS` 到 32K（部分上游如 16K 上限模型可能直接 400 拒收，保留 `16384` 默认值与 `LLM_MAX_TOKENS` 上限 `65536` 可配）。

## 我如何引导 AI 修复 Bug

1. **泛化分节正则漏匹配「单选题」**：首次自测中 `build-draft.test.ts` 立即抓出 `单项?选择(?:题)?` 漏匹配不含「择」字的「一、单选题 / 二、多选题」，修正为 `(?:单项?|多项?|不定项)选(?:择)?(?:题)?` 后全过。
2. **`pnpm verify` 抓出 `VC23(a)` 回归**：跑 HTTP 闭环验证时 `VC23(a)` 报 `SSE 缺少 E_ANSWER_DISPUTED 事件`。核查 `fixtures/replays/` 原始录像确认：该录像 `q06` 的原争议仅为 `"( -1 , -3 )"` 与 `"(-1,-3)"` 纯空格差异，在 `P57` 接入 `canonicalizeFillMath` 后被正确判为 6 题全一致；在不改写任何历史录像的前提下，更新 `VC23(a)` 断言为实际摘要「共 6 题，一致 6、存疑 0、不确定 0」（真实争议载荷仍由 `VC20` 覆盖），同时在 `VC17` 补入 `POST /api/settings/llm/models` 离线验收，`pnpm verify` 恢复 28/28 全绿。
3. **模型参数对比验证**：用户贴出 `gpt-6.2-sol` 未开推理时生成假命题（椭圆切线 `|OA|·|OB|=4` 恒成立）与评分错账（`12+3+4+3=22 ≠ 14`）以及后台「推理强度 `-`」截图，推动先落盘推理强度与去 `temperature` 改造，实测开启后大题质量跃升至标准新高考多小问水平。

## 结果

### 提交清单

| commit | message | 说明 |
|---|---|---|
| `a4a66b3` | `fix(publish): prefer blueprint title and skip generic sections [P58]` | 草稿命名优先采用 `blueprint.title` 并过滤纯题型/泛化分节名 + 单测 |
| `0b03dfd` | `feat(settings): auto-fetch models, deepseek search, reasoning effort [P58]` | 新增 `/api/settings/llm/models` 与前端自动拉取下拉框、默认 DeepSeek 搜索端点与 `{query,count}` 适配、全链路移除 `temperature` 并接入 `reasoning_effort`（默认 `medium` + 400 兼容回退）、同步 `VC17`/`VC23(a)` 与 `.env.example` |

### 实测验证结果（`D:\project1\intentform`）

- `pnpm lint`：351 个文件 **0 warning / 0 error**
- `pnpm typecheck`：4 包全部通过
- `pnpm test`：**126 个测试文件 / 1711 条用例**全部通过
- `pnpm build:web`：构建通过
- `pnpm verify`：**28/28** 全过（含 `VC17` 离线拉取模型与 `VC23(a)`）
- `pnpm replay:canonical`：PASS（`events=19 bytes=6010`）
- `node scripts/secret-scan.mjs`：0 命中；未触动 `.gitleaks.toml`、`server/src/security.test.ts` 与既有回放录像。

## 脱敏说明

本文件与新增测试均仅使用占位测试串与通用数学题干，不含真实 API Key、姓名、手机号、邮箱或本机用户路径；无需替换敏感信息。
