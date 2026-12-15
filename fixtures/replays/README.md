# `fixtures/replays/` · 回放 fixture 的目录约定

> 契约文件。改这里的任何一条，等于改 `AGENTS.md` §7 里"不可擅自更改的协议"。
> 实现方：`packages/llm`（录制 / 回放 / 键计算）。使用方：`server`（`replay` 模式）、`scripts/eval`（I6）。

## 1. 目录内容

```
fixtures/replays/
├── README.md                 ← 本文件（约定，不是 fixture）
├── <hash>.ndjson             ← 上游 chunk 流（一行一个 chunk）
└── <hash>.meta.json          ← 该 fixture 的来源元数据（评审用它判断 fixture 是否真实）
```

一个 `<hash>` 必须同时有 `.ndjson` 与 `.meta.json`，缺一个视为损坏，`replay` 模式必须报错而不是静默回落。

## 2. `<hash>` 怎么算

```
key     = normalize(requirement) + "\u0000" + [refHash + "\u0000"] + [bpHash + "\u0000"] + model + "\u0000" + promptVersion + "\u0000" + "v" + schemaVersion
refHash = sha256(normalize(reference)) 的**前 16 位小写十六进制**；没有参考卷时连同分隔符整段省略
bpHash  = "bp:" + sha256(canonicalJson(blueprint)) 的**前 16 位小写十六进制**；没有蓝图时连同分隔符整段省略
<hash>  = sha256(key) 的**完整 64 位小写十六进制**
```

- `reference` 是教师粘贴的参考试卷原文，**只有规划阶段（`plan.v4` / `plan.v3`）会带**；生成阶段拿不到它。
- `blueprint` 是教师确认后的结构蓝图，**只有带蓝图生成时会带**；修改逐题题型/分值/考点或任一结构字段即生成新 `bpHash`，避免回放与确认规格不符的录像。
- 没有参考卷或没有蓝图时**不插空段**，所以旧需求与历史 24 条夹具的回放键逐字节相同。
- `refHash` 与 `bpHash` 只取 16 位，是因为它们不承担防撞职责（外层 `key` 仍是完整 SHA-256）；它们把「同一需求 + 不同参考卷/不同蓝图」区分成不同的键。参考卷内容规范化后完全一致（含空白差异）就是同一份参考；蓝图按键序无关规范序列化后完全一致就是同一份蓝图。

- `normalize(requirement)`：`NFC` → 换行统一为 `\n` → 行内连续空格/制表符/全角空格折叠为一个半角空格 → 每行去首尾空白 → 连续 3 行以上空行折叠为 1 个空行 → 整体去首尾空白。
  **先规范化再入 hash**：否则教师多打一个空格就换一个键，回放必然未命中（`AGENTS.md` §7）。
- `model` 用请求里真正发给上游的模型名（如 `deepseek-chat`），不是"chat 模型"这类别名。
- `promptVersion` 是提示词版本号（例如生成 `generate.v8`、蓝图 `plan.v4`），不是 commit hash。
- **提示词升版与只读回放兼容（`LEGACY_PROMPT_VERSIONS`）**：
  - `plan.v4` 只读兼容 `plan.v3`，`generate.v8` 只读兼容 `generate.v7`（由 `packages/llm/src/config.ts` 的 `replayPromptVersions()` 统一返回优先顺序）。
  - `replay` 模式先按当前提示词版本与蓝图指纹查录像；仅当遇到「未命中」（`isReplayMissError`）时按兼容链依次只读探测旧版本。带 `items` 逐题规格的蓝图绝不回落到无蓝图指纹的旧录像；不带 `items` 的旧蓝图仅在对应 `plan.v3` 录像存在且蓝图指纹完全一致时才允许只读兼容 `generate.v7`（并在时间线如实注明「未绑定蓝图指纹」）。
  - 命中旧录像时通过单次流的 `MetaDelta` 如实传递版本（无共享可变字段并发竞争），生成时间线与 `/api/plan` 响应均向教师明示；损坏文件不参与兼容重试，立即报错。
  - `record` 模式永远按当前版本与完整蓝图指纹写盘，绝不新增、改写或伪造旧版本录像。
- `schemaVersion` 取 `@intentform/schema` 的 `SCHEMA_VERSION`，前面加 `v`。FormSchema 形状变了，旧 fixture 的合法性不能复用。
- **不截断 hash**。截断到 16 位看起来好看，但一旦两条 fixture 撞前缀，回放会静默播放错误的流。

## 3. `<hash>.ndjson` 的格式

**不是** SSE 事件（那是 `@intentform/schema` 的 `sse-events.ts`）。这里是上游原始增量，用来原样重放给 `LineSplitter`：

```
{"d":"{\"type\":\"section\",\"id\":\"sec1\"","dt":0}
{"d":"...\"}\n{\"type\":\"single\",","dt":128}
{"d":"...\"}\n","dt":37}
```

| 字段 | 类型 | 含义 |
|---|---|---|
| `d` | `string` | 上游返回的 `choices[0].delta.content` 原文，**原样保留**（含 `\n` 与中文，不转义成 `\uXXXX` 之外的形式——`JSON.stringify` 的默认行为即可） |
| `dt` | `int ≥ 0` | 该 chunk 到达前相对上一 chunk 的延迟（毫秒）。`1x` 按它播放，`2x` 除以 2，`instant` 忽略 |

约束：

- 文件以 `\n` 结尾，一首一尾不留空行；空文件视为损坏。
- 一行一个 JSON 对象，不允许数组包装、不允许注释。
- `dt` 之和 + 首行延迟 = 录制时的总耗时；`meta.totalMs` 必须与之相差不超过 10%（CI 校验，防止手改文件）。

## 4. `<hash>.meta.json` 的格式

```json
{
  "recordedAt": "2026-10-26T09:12:33.000Z",
  "model": "deepseek-chat",
  "promptVersion": "generate.v4",
  "schemaVersion": 1,
  "requirementHash": "<64 位 hash，等于文件名>",
  "requirementPreview": "规范化后需求的前 80 个字符",
  "chunks": 42,
  "totalMs": 8100,
  "usage": { "promptTokens": 812, "completionTokens": 1904 },
  "upstream": "openai-compatible:api.deepseek.com",
  "mode": "record"
}
```

- **必填**：`recordedAt`、`model`、`promptVersion`、`schemaVersion`、`requirementHash`、`chunks`、`totalMs`、`usage`、`upstream`、`mode`。
  前四项就是《计划 v2.0》§3.7 要求的那组，用来证明 fixture 来自真实运行；后六项是我们加的，用来让人在评审时不读代码也能判断这份文件可不可信。
- `recordedAt` 必须是录制那一刻的 UTC 时间（`toISOString()`），**不允许手填未来时间**。
- `upstream` 记录实际打到的上游主机（`openai-compatible:<host>`）。若用本地 OpenAI 兼容 stub 录的，就写 `local-stub:<host:port>`——**如实标注**。评审看到 `local-stub` 会知道这不是真实模型输出，看到 `openai-compatible:api.deepseek.com` 才知道是。编造这一行比没有这一行更糟。
- `mode` 只能是 `record`。`mock` 产出的流不许进 `fixtures/replays/`（mock 是确定性模板，不是录制）。
- `usage` 从上游 `usage` 字段取；上游没给就写 `{ "promptTokens": 0, "completionTokens": 0 }` 并在 `meta` 里补 `"usageSource": "estimated"`。

## 5. 命名、种类与预算

- 仓库里的 fixture 上限 **24 条**（`MAX_FIXTURES = 24`，当前共 **24 条**），覆盖五类真实 `openai-compatible:api.deepseek.com` 录制流：
  1. **3 条预置需求 × 两段（6 条）**：`plan.v3` 蓝图（3） + `generate.v7` 生成（3），原封保留以保障 VC19 规范化 SHA-256 确定性与 `LEGACY_PROMPT_VERSIONS` 只读回放兼容（由 VC28 验证）。
  2. **2 条答案独立核对（`verify.v1`，P45/P48）**：`math-quadratic`（6 题，检出 1 条存疑 `7215f441e159…`）与 `english-vocab`（8 题 `a713d572ed9c…`）。
  3. **3 条受限修改建议（`patch.v2`，N-16）**：对应预置种子表单 `demoQuizSchema`（整表改分+改题干 `66390408b3cf…`、单题 `q1-vertex` 补解析 `d2b85ab7e9d3…`）与 `demoSurveySchema`（第三题改必答 `3a0374275d13…`），键材料由 `patchReplayRequirement()` 与 `buildPatchMessages` 同源算出。
  4. **1 组真实 live 修复环对（2 条，`generate.v7` + `repair.v1`，N-14）**：需求「做一份高一语文课外阅读偏好调查问卷，共 5 题：3 道单选、2 道简答。请在问卷每道单选题上保留 5 分 score 与标准答案 answer。」首轮真实触发 3 行 `E_SURVEY_HAS_ANSWER`（`bb70c9785634…`）并由伴随第 1 轮局部修复录像（`64925d9ffa03…`）3/3 救回收敛。
  5. **11 条学科配图实录（`figure.v1` × 4、`figure.v2` × 3、`figure.v3` × 4）**：覆盖常见几何/物理模型及 `LT-P1` 电磁感应长尾与防泄题实录（由 VC24/VC27 验证）。
- 每条 fixture 的 `.ndjson` 不得大于 256 KB；超了说明录了一段超长输出，应当拆需求而不是放宽上限。
- fixture 与输入规范化键必须一一对应：`requirementPreview` 改不了 hash，改动输入文本或 `promptVersion` 必须重录。

## 6. 校验命令

```bash
# 目录自检（I2 起，P48 已扩展五类 promptVersion 协议校验）
node --experimental-strip-types packages/llm/src/check-fixtures.ts
```

自检项：`<hash>` 与 `requirementHash` 一致、有 `.ndjson` 必有 `.meta.json`、`chunks` 等于行数、`totalMs` 与 `dt` 之和相差 ≤10%、`mode` 为 `record`、文件大小 ≤256 KB、按 `promptVersion` 前缀校验内容形状（`plan.*` / `patch.*` / `verify.*` / `repair.*` / `generate.*`）。
