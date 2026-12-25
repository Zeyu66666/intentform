# 意卷 IntentForm

> 教师粘贴课程大纲，流式生成可发布的测验或问卷；学生手机作答；客观题自动判分，教师看板与 CSV 一目了然。

教师端（生成、发布、看板）与学生端（`/f/:slug` 手机填写）在同一个前端里；服务端是零框架的 `node:http`，数据落在 SQLite，模型调用只发生在服务端。

## 目录

- [产品简介](#产品简介)
- [核心能力](#核心能力)
- [技术栈与架构](#技术栈与架构)
- [快速开始](#快速开始)
- [体验路径](#体验路径)
- [生成模式](#生成模式)
- [验证与质量](#验证与质量)
- [HTTP API](#http-api)
- [配置](#配置)
- [安全设计](#安全设计)
- [已知限制](#已知限制)
- [文档与留痕](#文档与留痕)

## 产品简介

教师先确认题型、分值和考点，生成过程中就能检查每道题。学生通过链接答题，教师可以在原卷上查错、批改和安排练习。

```
教师                          系统                          学生
────                          ────                          ────
粘贴课程大纲 / 一句话需求
   │
   ├─ 信息不足时先追问
   ├─ 确认出题计划，检查规划题量 / 题型 / 分值 / 知识点 / 难度四档与可选逐题规格（可参考教师试卷）
   ▼
流式生成（SSE 逐字段上屏）
   ├─ 逐行 NDJSON 校验（规则 R1–R8）
   ├─ 出错自动修复（最多 2 轮，错误集必须单调减少）
   ▼
全卷检查 → 保存为草稿 → 发布 ─────────────→ 手机打开 /f/:slug 作答
   ▼                                              │
客观题自动判分（单/多选、填空、数字题）             ▼
简答题教师人工批改 ←─────────────────────────── 提交
   ▼
看板：得分分布、每题正确率、覆盖缺口（知识点缺哪一层）、CSV 导出
```

出题质量的核查方法和样本边界见[在线出卷对照](docs/evidence/eval/quality-20261215.md)。14 次尝试中 13 份达到 8 题 40 分。新版提示词只做了离线测试，未据此推断真实课堂效果。

## 核心能力

| 能力 | 说明 |
|---|---|
| 逐题生成 | 逐题显示进度、修复状态和用量。缺题时可补题，教师可针对一道题换题或补写解析。当前使用 `plan.v4`、`generate.v11`、`repair.v3`、`regenerate.v4` 和 `explain.v2` |
| 题目配图 | 教师可为任意题目上传 PNG / JPEG / WebP（≤5 MiB）；学生页与打印卷都显示，Word 导出时会把 WebP 转成 PNG 后嵌入；版本只存资产 id，图片按表单归属鉴权 |
| AI 学科配图 | 数学、物理、化学共 24 类标准图和受约束的组合图。`figure.v4` 提取绘图条件，`svg-engine.v6` 生成 SVG。可修改坐标、光路与中文标注，再次绘制无需请求模型。每批最多 5 题 |
| 两阶段生成 | 先确认出题计划，再生成试题。可上传 Word 或 PDF 参考卷提取文本。题目与计划的分节、题型或主考点不一致时，停止自动沿用原材料和配图，提示教师核对 |
| 联网参考 | 只有 `live` 模式且教师勾选、且配置了搜索端点与 Key 时，蓝图阶段才调用搜索，结果只取标题/摘要作结构与风格参考；`mock`/`replay`/`record` 零外呼，搜索失败按不联网继续，不阻断规划 |
| 意图澄清 | 需求缺少信息（场景、题量、分值、题型、知识点）时先追问 1–3 条，补答并入同一条生成链路 |
| 结构强约束 | Zod Schema + 规则 R1–R8（id 唯一、答案须在选项内、分值合计、LaTeX 可解析、知识点须声明等） |
| 自动修复环 | 逐行校验出错时只回喂出错字段，最多 2 轮；错误集不减少即终止，不静默重试 |
| 发布快照 | 版本追加式写入、写后不改；发布 = 指向某个版本；改草稿不影响已发布卷子与历史提交 |
| 删除表单 | 逻辑删除（写 tombstone，不删版本与提交）：列表、详情、学生短链、提交统计同时下线，重复删除 404 |
| 受限修改 | 十二种操作（改题干/选项/分值/答案/解析/必答/教学标注/字数上限/配图，加、删、移题等）+ 通用 JSON Patch（落库前翻译回受限 op）+ 撤销/重做；一句话改题先给建议、确认后才落库 |
| 作答与收集 | 学生手机端零登录作答（页面明确标注匿名边界）；问卷（survey）走收集页闭环，测验（quiz）走自动判分 |
| 判分与统计 | 逐空设置等值分数、最简分数、比、根式、正负号和单位换算。简答题由教师确认分数。提交记录、统计和 CSV 分开列出当前得分与待批分值 |
| 出卷与回看 | 打印版考卷（可含答案，可切「当前草稿 / 已发布版」，并可下载 Word）；教师可开启「提交后展示答案解析」，答案只随那次提交返回 |
| 审题与编辑 | 核对评分小计、重复选项和填空格式。对条件明确的二次函数、运动、加权平均数和总体方差题，列出题面验算过程供教师核对。可先试判其他写法，再保存为新版本 |
| 模型设置 | 登录后可在网页切换 `live` / `record` / `replay` / `mock`、改 API 端点与模型名、填 API Key，并可配置联网参考的搜索端点与搜索 Key；只对当前进程生效，Key 不回显（只回 `hasApiKey` / `hasSearchKey`） |
| 可复现 | `live` / `record` / `replay` / `mock` 四种模式；默认回放，无需 API Key 即可跑通完整闭环 |

## 技术栈与架构

| 层 | 选型 |
|---|---|
| 运行时 | Node 24 LTS（`24.x`，直接运行 TypeScript）、pnpm 11.24.0 |
| 语言 | TypeScript 全栈，`strict` + `noUncheckedIndexedAccess` + `exactOptionalPropertyTypes` |
| 前端 | React 18 + Vite 5 + Tailwind 3 + KaTeX（系统字体栈，KaTeX 字体随包发布，不引外部 CDN）；生产构建把 KaTeX 拆成独立 chunk（主入口 426.78 kB，低于 500 kB 警告线） |
| 服务端 | 零框架 `node:http` + better-sqlite3（只用预编译语句）+ Zod + `@node-rs/argon2` |
| 模型 | OpenAI 兼容协议，上游 SSE 手写 `fetch` 流式读取，不引任何厂商 SDK |

pnpm workspace 四个包，依赖方向单向且被 `AGENTS.md` 钉死：

```
packages/schema   结构事实源：Zod 定义、规则 R1–R8、错误码、publicView、SSE 契约、HTTP 契约
packages/llm      上游 Provider、NDJSON 行切分、逐行校验、修复环、整表门禁、四种模式
server            node:http 服务：鉴权、CSRF、限流、发布快照、提交判分、看板与 CSV
web               React 18 + Vite：三栏生成页、字段渲染（edit/fill 两态）、时间线、看板、学生页
scripts           verify.mjs（HTTP 闭环）、browser-closed-loop.mjs（浏览器闭环）、secret-scan
fixtures/replays  回放录像（ndjson + meta.json）与格式约定
eval              整份需求达标率评测（30 条需求集：28 条可判定 + 2 条澄清探针；含判定器）
docs              证据、留痕、交付文档
```

- `@intentform/schema` 不依赖任何 Node / 浏览器 API；
- `@intentform/llm` 只依赖 schema 的类型；
- `@intentform/server` 可以依赖 schema、llm 与 Node 内置；
- `@intentform/web` 只能依赖 schema 的类型与纯函数，编译期拿不到 Node 类型，也拿不到任何密钥。

跨包 import 一律走包名，禁止相对穿透。

## 快速开始

### 前置要求

- Node 24 LTS（`.nvmrc` 固定为 `24`）
- pnpm 11.24.0（可选：使用一键启动时若未全局安装，将自动尝试 `corepack` / `npx` 兜底；手动开发运行建议 `npm install --global pnpm@11.24.0`）

### 一键启动（推荐，零密钥）

无需配置 `.env` 或 API Key，自动完成依赖安装、前端构建、首次演示数据初始化与单端口启动，就绪后自动打开浏览器：

- **Windows**：直接双击仓库根目录的 [`start.bat`](start.bat)
- **macOS / Linux**：终端运行 `./start.sh`
- **任意系统命令行**：

```bash
pnpm start
# 或直接运行：node scripts/start.mjs
```

启动后自动打开 **http://127.0.0.1:8787**（默认端口被占用时自动顺延），默认开启 `LLM_MODE=replay`（离线回放模式），使用以下演示账号即可登录体验（登录后可在顶栏「模型设置」切换联网模型）：

```
teacher@example.com / intentform-demo
```

常用参数：`--port 8788`（指定端口）、`--mode live`（切换模式）、`--rebuild`（强制重编前端）、`--no-open`（不自动打开浏览器）、`--help`（查看完整说明）。已有本地演示库 `data/intentform-demo.db` 会自动保留，不会覆盖。

### 手动分终端开发启动（热更新）

`pnpm seed` 在生产环境中禁用，其他环境只创建新的演示库，已有数据库或恢复日志会保留。用过的演示库可以直接启动服务。需要全新演示数据时换一个未使用的文件名。在后端终端指定独立的演示库。

```powershell
$env:DATABASE_PATH = "./data/intentform-demo.db"
$env:LLM_MODE = "replay"
```

在 Bash 中使用 `export DATABASE_PATH=./data/intentform-demo.db LLM_MODE=replay`。

```bash
pnpm install --frozen-lockfile
pnpm seed                     # 只在首次演示时运行，打印两个学生短链
pnpm dev:server               # http://127.0.0.1:8787

# 在第二个终端执行
pnpm dev:web                  # http://127.0.0.1:5173
```

四步就够，**不需要 `.env`**：默认 `LLM_MODE=replay`，一个 Key 都不用填。

浏览器打开 **http://127.0.0.1:5173**。服务端不自动读 `.env`；不设 `APP_ORIGIN` 时按请求 Host 推断同源，此时 `127.0.0.1` 与 `localhost` 都能过。若按 `.env.example` 显式加载（`--env-file`），模板把 `APP_ORIGIN` 定为 `http://127.0.0.1:5173`，那时必须用 `127.0.0.1` 打开。

独立演示库使用以下公开账号。

```
teacher@example.com / intentform-demo
```

`pnpm seed` 生成 1 份「初二数学 · 二次函数随堂测」、1 份「课程反馈 · 第 3 周」问卷与 30 条虚构提交（24 条测验 + 6 条问卷）。邮箱用 `example.com` 保留域，学生 IP 用 `192.0.2.0/24`（RFC 5737 文档专用段）。

### Docker 部署

需要一台装了 Docker 的机器；镜像固定 Node 24 + pnpm 11.24.0，Linux 原生依赖用预编译包。

```bash
export SESSION_SECRET="$(openssl rand -hex 32)"
export ADMIN_EMAIL='teacher@example.com' # 换成自己的邮箱
read -rsp '首位教师密码（至少 8 位）' INITIAL_TEACHER_PASSWORD
export INITIAL_TEACHER_PASSWORD
docker compose up -d --build
# http://<主机>:8787
```

生产空库首次启动用上述邮箱和密码登录。已有教师时不再初始化，不改密码。
确认登录后执行 `unset INITIAL_TEACHER_PASSWORD` 并运行 `docker compose up -d --force-recreate`。
请勿对生产库运行 `pnpm seed`。默认 `LLM_MODE=replay`，数据落在 `intentform-data` volume；
live 模式的 `LLM_API_KEY` 从宿主环境注入，不要写进 `compose.yaml` 或 `.env`。
完整边界（备份、HTTPS、单副本原因）见 [`docs/deploy-docker.md`](docs/deploy-docker.md)。

### 关于 `.env`

服务端**不会自动读取 `.env`**：仓库里没有 dotenv，`server/src/env.ts` 只认进程环境变量。`cp .env.example .env` 拷了也不生效。要使用配置文件请显式指定：

```bash
node --env-file=.env --experimental-strip-types server/src/main.ts
```

或直接把变量写在前缀上：

```bash
LLM_MODE=live LLM_API_KEY=sk-... pnpm dev:server
```

涉及 Key 的文件建议放在仓库外（例如 `D:/project1/.secrets/intentform.env`），不要提交。

## 体验路径

| 想干什么 | 怎么走 |
|---|---|
| 只看生成效果 | 先登录（未登录打开任何教师页都会先看到登录表单）→ 在首页点一个预置需求（初二数学 / 高一英语 / 高二生物）→ 开始生成。中栏逐字段出现，右栏时间线同步推进 |
| 改模型模式或填 Key | 登录后点顶栏「模型设置」→ 选模式、填端点/模型名/Key → 保存，下一条模型请求立即生效；重启后回到启动命令注入的配置 |
| 试联网参考（需要搜索端点 + Key） | 登录 →「模型设置」填搜索端点与搜索 Key → 模式切到 `live` → 生成页勾选「联网参考」→ 蓝图回执显示搜到几条；未配置或离线时回执明确写「未启用」 |
| 生成并发布测验 | 「生成表单」→ 核对出题计划 →「按这个结构生成」→「保存为草稿」→ 在编辑页点「发布」→ 学生通过链接提交 → 在看板核对统计并导出 CSV |
| 修改已发布的题目 | 在看板选「编辑题目」。手动修改后点「保存为新草稿」，或点「生成改动建议」查看差异，再点「采用并保存」。重新发布前，学生仍看到原版 |
| 看问卷收集页 | 首页把表单类型切到「问卷」→ 生成 → 发布 → 学生端填写 → 看板按字段回收统计（不出现平均分、满分；单选/多选/量表附各选项计数与占比） |
| 删掉一份表单 | `/dashboard` 选中表单 →「删除表单」→ 就地二次确认；列表、学生短链与提交统计一起下线，历史版本与提交仍保留（逻辑删除） |
| 只玩数据（不看生成） | `pnpm seed` 后登录 → `/dashboard`，已有 2 份表单与 30 条提交 |
| 10 分钟零 Key 体验 AI 配图 | `pnpm seed` 后启动并登录 → 打开「初二数学 · 二次函数随堂测」编辑页 → 选中第 1 题（`q1-vertex`），「AI 生成配图」命中 `figure.v3` 实录，求顶点题自动隐藏答案标注 → 采用、保存、发布 → 在学生端、打印页和 Word 中核对同一张图 |

前端路由共七条：`/`（生成页）、`/login`、`/dashboard`（可带表单 id）、`/forms/:id/edit`、`/forms/:id/print`（打印版考卷）、`/settings`（模型设置）、`/f/:slug`（学生收集页）。教师页统一先确认登录；`/f/:slug` 保持匿名可填。

## 生成模式

由服务端 `LLM_MODE` 决定，前端顶栏显示实际生效的那一种。

| 模式 | 行为 | 需要 Key |
|---|---|---|
| `replay`（默认） | 按「规范化需求 + 蓝图指纹 `bp:<16-hex>`（有蓝图时）+ 参考试卷 refHash（有参考卷时）+ 模型 + prompt 版本 + schema 版本」的哈希命中 `fixtures/replays/`，逐 chunk 重放；`plan.v4` / `generate.v11` 对无逐题规格请求受控只读兼容 `plan.v3` / `generate.v7`（带 `items` 时拒绝旧版并校验 `meta.promptVersion`） | 否 |
| `mock` | 内置确定性脚本，不出网；含一条故意写坏再被修复的题，用于演示修复环 | 否 |
| `live` | 真实调用上游模型 | 是（`LLM_API_KEY`） |
| `record` | 真实调用并把上游 chunk 录成新 fixture（唯一会写 `fixtures/replays/` 的模式） | 是 |

回放节奏由 `LLM_REPLAY_SPEED` 控制：`1x`（录制视频用）/ `2x` / `instant`（CI 与 `pnpm verify` 用）。

登录后可在网页「模型设置」里临时改模式、端点、模型名、模型 Key，以及联网参考的搜索端点与搜索 Key。这类修改**只存当前进程内存**，不写 `.env`、不落库：重启后回到启动配置，部署事实仍以环境变量为准。Key 只提交给服务端，任何响应只返回 `hasApiKey` / `hasSearchKey`；留空表示保持原 Key。

`replay` 模式下游输入**未命中**时明确报错，不回落 mock：服务端返回 `llm_config` 与 `REPLAY_MISS_HINT`，界面提示两条出路（切 `LLM_MODE=mock` 并标注「演示数据」，或切 `record` 录一条）。回放未命中静默降级成假数据是明确禁止的。

## 验证与质量

<!-- metrics:start -->
> 指标单一事实源：[`docs/evidence/metrics.json`](docs/evidence/metrics.json)（更新于 2026-12-25 · 232 个测试文件 / 2919 条用例 · HTTP 闭环 VC1–VC34，由 `node scripts/metrics.mjs --sync` 同步）。
<!-- metrics:end -->

> 自动化检查分为代码测试、服务接口和浏览器三部分。浏览器实测见[逐步记录](docs/evidence/browser-20261215.json)。

```bash
pnpm install --frozen-lockfile
pnpm check                      # = lint + typecheck + test
node scripts/secret-scan.mjs    # 工作区密钥扫描
node scripts/secret-scan.mjs --history   # 全历史扫描
pnpm verify                     # = node scripts/verify.mjs，VC1–VC34
pnpm replay:canonical           # 规范化回放一致性校验（同需求两次 replay SHA-256 一致）
node --experimental-strip-types packages/llm/src/check-fixtures.ts  # 24/24 实录回放夹具自检
node scripts/metrics.mjs --check         # 校验 metrics.json、两份 README 与作品介绍 DOCX/PDF 文本层指标一致
node scripts/browser-closed-loop.mjs     # 生产构建 + 真浏览器，最后验证零 Key 题图回放
node --experimental-strip-types eval/classroom-load.mjs  # 50 份批次和千份看板的单进程基准
pnpm eval                       # 整份需求达标率（模式随 LLM_MODE；未设置时为 mock，replay/mock 不用 Key）
node --experimental-strip-types eval/run-figure.mjs --mode mock      # 36 题全科目 AI 配图基准 + 4 探针（默认 mock）
```

| 命令 | 覆盖范围 |
|---|---|
| `pnpm typecheck` | 四个包全量类型检查 |
| `pnpm test` | 232 个测试文件 / 2919 条用例（Vitest） |
| `node scripts/verify.mjs` | HTTP 语义闭环 VC1–VC34；自起临时服务与临时库，不碰 `data/intentform.db` |
| `node scripts/replay-canonical.mjs --json` | 规范化回放一致性校验：独立起 `LLM_MODE=replay` 临时服务，两次生成同一预置需求并断言去挥发字段后的规范化 SSE 逐字节与 SHA-256 一致 |
| `node --experimental-strip-types packages/llm/src/check-fixtures.ts` | 24/24 条真实 `api.deepseek.com` 实录夹具协议与时长核验（覆盖 `plan.v3` / `generate.v7` / `verify.v1` / `patch.v2` / `repair.v1` / `figure.v1–v3`） |
| `node scripts/metrics.mjs --check` | 快速只读校验 `docs/evidence/metrics.json`、`README.md`、`docs/deliverables/README.md`，以及 `作品介绍-意卷IntentForm.{docx,pdf}` 的上下文指标文本、PDF 文件头/体积与时间戳鲜度（`--sync` 实跑采集并写回） |
| `node scripts/browser-closed-loop.mjs` | 先执行 `pnpm build:web`。在生产构建上检查 30 步操作，包括手机逐空填写、教师试判、补充光路条件、换版保留、巩固练习和 Word／PDF 导出。默认输出到 `.tmp/browser-evidence` |
| `node --experimental-strip-types eval/classroom-load.mjs` | 使用临时 SQLite 文件和应用路由，在单进程完成 50 份批次和 1,000 份累计写入，报告看板延迟 |
| `pnpm eval` | 30 条需求集（28 条可判定需求 + 2 条澄清探针）的整份达标率，报告写入 `eval/runs/<runId>/` 并更新 `eval/runs/latest.json`；`latest.json` 记录最近一次运行，任何模式都会覆盖它（可能指向 mock/replay，不保证是 live） |
| `node --experimental-strip-types eval/run-figure.mjs --mode mock` | 36 题全科目 AI 配图基准（覆盖全 24 类模板、5 题防泄题/纠错检查）+ 4 条独立澄清/超范围探针（实测 live 报告见 `docs/evidence/figure/g4-live-36-eval-2026-12-01.md`） |
| `node --experimental-strip-types scripts/export-figure-gallery.mjs` | 导出 24 类（48 正向 / 24 反例）+ 12 类 `CUSTOM` 静态白底审阅画册与三科打印样卷（`.docx`/`.pdf`） |

浏览器闭环需要本机 Chrome（`CHROME_PATH` 可指定；找不到会 `exit 2` 而不是静默跳过）。

`verify.mjs` 期望输出：

```
[verify] VC1 发布快照：改草稿不影响已发布版本的收集页 … 通过
[verify] VC2 判分与版本冲突：得分正确 / 旧版提交 409 … 通过
[verify] VC3 学生端零泄漏：响应体不含答案类键 … 通过
[verify] VC4 生成→发布→提交→看板：SSE 组装、得分对账、CSV 表头 … 通过
[verify] VC5 人工批改：简答录分、待批归零、看板与 CSV 同口径 … 通过
[verify] VC6 受限修改与撤销：PATCH 追加版本、旧 baseVersionId 409、undo 回退 … 通过
[verify] VC7 每题正确率：分母是提交份数、未作答按未答对计、零提交 rate 为 null … 通过
[verify] VC8 意图澄清：缺槽位追问 1–3 条、完整需求不问、补答在事件流里可定位 … 通过
[verify] VC9 两阶段蓝图：规划自洽、补答同源、plan 阶段只在有蓝图时出现 … 通过
[verify] VC10 覆盖矩阵：实际 Schema 的知识点 × 布鲁姆计数与空单元格 … 通过
[verify] VC11 收集页闭环：survey 填写、回收看板与 CSV … 通过
[verify] VC12 答案解析开关：默认关闭、开启后随提交返回、公开视图不变 … 通过
[verify] VC13 单题修改：建议作用域、答案改动进判分、越界 422 不写库 … 通过
[verify] VC14 通用 Patch 与重做：RFC 6902 翻译、越界不写库、撤销可重做 … 通过
[verify] VC15 覆盖矩阵补题：按知识点×层级回一题、不写库、越界 422 … 通过
[verify] VC16 AI 辅助评分：默认关闭、只回建议、不写人工分 … 通过
[verify] VC17 模型运行设置：登录后可改、立即生效、Key 只回 hasApiKey … 通过
[verify] VC18 删除表单：列表/详情/学生短链/提交统计同时下线，重复删除 404 … 通过
[verify] VC19 规范化回放一致性：同需求两次 replay SSE 规范化输出逐字节与 SHA-256 一致 … 通过
[verify] VC20 答案独立核对：verify 阶段、E_ANSWER_DISPUTED 争议载荷、非阻断 done 与学生端零泄漏 … 通过
[verify] VC21 错题巩固闭环：干扰项识别、巩固蓝图配额与隐私隔离、前后测掌握率正增益 … 通过
[verify] VC22 课堂交付闭环：提交令牌防重放、轻量名单与重交取最后一次、CSV 脱敏与收卷控制 … 通过
[verify] VC23 实录录像零 Key 复现：verify.v1 核对、patch.v2 改题与 N-14 修复环回放 … 通过
[verify] VC24 G1 资产安全边界与 4 类 AI 配图闭环：草稿/跨表隔离、四模板出图重绘、发布可见性 … 通过
[verify] VC25 G2 全 24 类数理化模板端到端生成与学科负向拦截 … 通过
[verify] VC26 G3 长尾原语 CUSTOM、独立重渲染、跨会话配方隔离与图内中文闭环 … 通过
[verify] VC27 无 Key figure.v3 回放命中、未命中显式报错与学生端零泄漏 … 通过
[verify] VC28 逐题蓝图与旧回放兼容：非法规格 400、逐题偏差定位到题、plan.v3/generate.v7 只读兼容 … 通过
[verify] VC29 逐空填分数与最简比、教师审题依据隔离和正确率 … 通过
[verify] VC30 更新答案和分值后按答卷原版本批改与统计 … 通过
[verify] VC31 中文教师表头、真实作答、待批分和原格式兼容 … 通过
[verify] VC32 保持题号、分值、考点的单题换题与指定位置补题 … 通过
[verify] VC33 配图与重绘均隐藏所求特征、图例和答案标注 … 通过
[verify] 全部通过（34/34）
```

`pnpm verify` 证明的是 HTTP 语义闭环，不是浏览器里的真实操作；后者归 `browser-closed-loop.mjs`。两条证据链互不替代。

## HTTP API

在 `live` 和 `record` 下，规划（含联网参考）和生成均要求有效的教师会话、允许的 Origin 和 `x-intentform-csrf: 1`。未授权的请求在访问上游和发送事件流之前被拒绝。评测脚本使用临时库中的独立教师登录。

服务端路由一览（详细契约见 `packages/schema/src/api.ts`）：

| 方法 | 路径 | 说明 |
|---|---|---|
| `POST` | `/api/auth/login` | 教师登录（argon2 校验，下发 session cookie） |
| `POST` | `/api/auth/logout` | 退出 |
| `GET` | `/api/auth/me` | 当前登录身份 |
| `GET` / `POST` | `/api/settings/llm` | 当前进程的模型模式/端点/模型名，以及联网参考的搜索端点；可提交模型 Key 与搜索 Key（只存内存、只回 `hasApiKey` / `hasSearchKey`）；`ADMIN_EMAIL` 限定可写人 |
| `POST` | `/api/generate` | 流式生成（SSE），支持逐题蓝图（`256 KiB` 上限）、显式品类冲突 `400 blueprint_kind_mismatch` 拦截与省略外层 `kind` 时继承 `blueprint.kind`，限流 |
| `POST` | `/api/clarify` | 意图澄清：只回追问，不调模型、不写库，限流 |
| `POST` | `/api/plan` | 两阶段蓝图：只回结构与可选逐题规格（可带参考试卷与联网参考，命中旧录像附 `legacyReplayNotice`），不写库，限流 |
| `POST` | `/api/reference/extract` | 参考试卷解析：base64 JSON 上传 DOCX / PDF（≤10 MiB），返回提取文本、字数与截断标记；不调模型、不落盘，限流 |
| `POST` | `/api/settings/llm/models` | 查询可用模型 |
| `POST` | `/api/items/rewrite-explanation` | 重写解析 |
| `POST` | `/api/items/regenerate` | 按指定位置换题或补题 |
| `POST` | `/api/figure/preview` | 生成配图预览 |
| `POST` | `/api/forms/:id/remedial-blueprint` | 根据已有测验准备巩固练习 |
| `POST` | `/api/forms` | 保存草稿（新建） |
| `GET` | `/api/forms` | 列出当前教师的表单 |
| `GET` | `/api/forms/:id` | 表单详情（含版本信息）；可带 `?versionId=` 读取指定版本（缺省为当前草稿，打印发布版走这条） |
| `POST` | `/api/forms/:id/assets` | 上传题目配图（PNG / JPEG / WebP，≤5 MiB），返回 assetId；限流 |
| `POST` | `/api/forms/:id/figure` | 生成配图或按参数重绘。`figure.v4` 最多修复两轮，`svg-engine.v6` 绘制，不传答案和解析 |
| `POST` | `/api/forms/:id/figure/render` | 独立确定性重渲染（纯 JSON 路由、不调模型，支持参数微调与图内中文标注合成） |
| `GET` / `PUT` / `DELETE` | `/api/forms/:id/figure/recipes`（`:itemId`） | 跨会话教师图形配方持久化（坏行安全跳过，学生端 `/f/:slug` 绝对隔离） |
| `GET` | `/api/assets/:id` | 读取题目配图：已发布表单匿名可读，草稿仅 owner（否则 404） |
| `DELETE` | `/api/forms/:id` | 逻辑删除表单：写 tombstone，版本与历史提交保留；列表、短链、提交统计同时下线 |
| `POST` | `/api/forms/:id/publish` | `versionId` 默认须为当前草稿。主动发布历史版须另传当前 `expectedDraftVersionId`，不回退草稿 |
| `GET` / `POST` | `/api/forms/:id/settings` | 表单设置（展示答案解析、AI 辅助评分、手动/定时收卷控制、名单重交策略） |
| `GET` / `POST` | `/api/forms/:id/roster` | 表单级轻量花名册：查询、粘贴导入、去重与清空（仅本地库，CSV 支持 `?redact=1` 脱敏） |
| `PATCH` | `/api/forms/:id` | 受限修改：十二种 op（含配图 `setImage`），或 RFC 6902 `jsonPatch`（翻译回受限 op 后落库）；追加草稿版本，旧 `baseVersionId` 返回 409 |
| `POST` | `/api/forms/:id/undo` | 撤销一步（当前版本压入重做栈，草稿指针退回父版本） |
| `POST` | `/api/forms/:id/redo` | 重做一步（按 LIFO 弹栈；撤销后又改则栈清空） |
| `POST` | `/api/forms/:id/suggest` | 一句话改题 → 操作集建议；可带 `targetItemId` 限定单题；不写库，限流 |
| `POST` | `/api/forms/:id/supplement` | 覆盖矩阵补题：按知识点 × 布鲁姆层级回一道候选题；不写库，限流 |
| `GET` | `/api/forms/:id/submissions` | 提交列表与统计（得分分布、每题正确率、覆盖矩阵） |
| `GET` | `/api/forms/:id/submissions.csv` | 导出 CSV |
| `POST` | `/api/forms/:id/submissions/:submissionId/grades` | 简答题人工批改 |
| `POST` | `/api/forms/:id/submissions/:submissionId/ai-grade` | AI 辅助评分：仅简答、仅开关开启时；只回建议分，不落库，限流 |
| `POST` | `/api/submissions` | 学生提交（带一次性 HMAC 提交令牌防重放，支持可选名单校重，限流） |
| `GET` | `/f/:slug` | 学生收集页（HTML 壳或公开视图 JSON） |
| `GET` | `/healthz` | 健康检查 |
| `OPTIONS` | `/api/*` | CORS 预检（204） |

学生端接口只经 `publicView(schema)` 输出：响应里不含 `answer`、`explanation` 等教师侧字段；提交响应默认只含得分；未发布的表单返回 404。唯一例外：教师在该表单上打开「提交后展示答案解析」后，`POST /api/submissions` 的**那一次成功响应**会带 `review`（对错、正确答案、解析）；`GET /f/:slug` 在任何情况下都不含答案。

AI 辅助评分（A-23）是**教师侧**的另一个数据出口：只有教师逐表单打开 `aiGradingEnabled`，且只把被批改的那一道简答原文发给模型；接口只回建议分/理由，不自动写分、不记录答案。默认关闭，关闭时整条路由 403。

## 配置

全部走环境变量，模板见 `.env.example`。`LLM_LOG_VERBOSE` 需要显式传入。

**运行与存储**

| 变量 | 默认 | 说明 |
|---|---|---|
| `LLM_MODE` | `replay` | `live` / `record` / `replay` / `mock` |
| `PORT` | `8787` | 服务端口 |
| `APP_ORIGIN` | 空 | 允许的跨站写来源（CORS + CSRF）；空 = 按请求 Host 推断同源（生产同源部署留空）。`.env.example` 模板里预填 `http://127.0.0.1:5173`，显式加载模板时按该值校验 |
| `DATABASE_PATH` | `./data/intentform.db` | SQLite 文件。`pnpm seed` 只创建新文件 |
| `WEB_INDEX_HTML` | 空 | 指向 `web/dist/index.html` 时由后端同源托管前端与 `/assets/*`；留空时 `/f/:slug` 的 HTML 请求仍会探测 `web/dist/index.html`，其余 SPA 路由（`/`、`/dashboard` 等）需要显式配置 |

**模型**

| 变量 | 默认 | 说明 |
|---|---|---|
| `LLM_BASE_URL` | `https://api.deepseek.com/v1` | OpenAI 兼容端点 |
| `LLM_API_KEY` | 空 | 仅服务端；`live` / `record` 缺 Key 启动即报错 |
| `LLM_CHAT_MODEL` | `deepseek-chat` | 生成模型，思考文本来自同一模型返回的 `reasoning_content` |
| `LLM_TIMEOUT_MS` | `360000` | 单次上游请求的总超时，单位为毫秒 |
| `LLM_IDLE_TIMEOUT_MS` | `120000` | 等待上游下一段数据的最长时间，单位为毫秒 |
| `LLM_MAX_TOKENS` | `16384` | 单次输出上限；达到上限会以 `llm_invalid_output` 明确报错，不静默落库 |
| `LLM_REASONING_EFFORT` | `medium` | 配置模型的推理强度。可用选项以服务商支持范围为准 |
| `LLM_COST_MODE` | `standard` | 出题成本档位，可设为 `quick`、`standard` 或 `full` |
| `LLM_GENERATION_CALL_LIMIT` | 不限 | `live`、`record` 下单次生成的出题请求上限为 1–100 次，整卷与分批均含自动补题、重试和结构修复。规划、审题、上游参数兼容重发和手动发起的新任务不计入本次上限 |
| `LLM_SEED` | 空 | 上游支持固定 seed 时填写 |
| `SEARCH_BASE_URL` | `https://api.deepseek.com/v1/tools/search` | 搜索服务地址。显式留空时关闭，仅在线生成、教师勾选且配置搜索密钥时请求 |
| `SEARCH_API_KEY` | 空 | 搜索 Key；只存服务端、响应只回 `hasSearchKey`，不进日志；离线模式零外呼 |
| `LLM_LOG_VERBOSE` | 空 | `1` 时打印上游事件日志（排查用；模板未列） |
| `LLM_REPLAY_SPEED` | `instant` | `1x` / `2x` / `instant` |

**鉴权与限流**

| 变量 | 默认 | 说明 |
|---|---|---|
| `SESSION_SECRET` | 空 | 空则每次启动随机（重启后会话失效）；`NODE_ENV=production` 下必须显式设置，否则启动即失败 |
| `SESSION_TTL_HOURS` | `72` | 会话有效期 |
| `COOKIE_SECURE` | `false` | 仅 HTTPS 部署开启；本地 `http://127.0.0.1` 必须关闭 |
| `ARGON2_MEMORY_KIB` | `65536` | argon2id 内存成本，下限 8192 |
| `ADMIN_EMAIL` | 空 | 允许修改全局模型配置的教师邮箱。留空时生产环境为只读，开发环境允许已登录教师修改。生产端点由部署配置指定 |
| `INITIAL_TEACHER_PASSWORD` | 空 | 仅生产空库首次启动需与 `ADMIN_EMAIL` 一起设置，使用后撤下 |
| `RATE_GENERATE_PER_MIN` | `10` | 生成 / 澄清 / 规划 / 参考试卷解析的每分钟配额（按来源 IP 哈希） |
| `RATE_SUBMIT_PER_MIN` | `30` | 名单卷按试卷和已验证成员计，匿名卷按试卷和来源 IP 计。另有读体前的来源流量保护 |
| `RATE_SUGGEST_PER_MIN` | `10` | 一句话改题 / 覆盖矩阵补题 / AI 辅助评分 / 配图上传的每分钟配额 |

输入上限由 `packages/schema` 的 `LIMITS` 固定。`pnpm eval` 默认写入 `eval/runs/`，用 `--out` 指定目录。系统未实施每日 token 或金额硬上限，请在模型供应商处另设消费额度。

## 安全设计

| 项 | 做法 |
|---|---|
| 密钥 | 启动时只从服务端环境变量读取；`.env` 永不入库，只提交 `.env.example`。网页「模型设置」可提交模型 Key（A-24）与搜索 Key（P24）：只存当前进程内存、不写盘、不进日志、响应只回 `hasApiKey` / `hasSearchKey`；`ADMIN_EMAIL` 限制可写人 |
| 密码 | `@node-rs/argon2`（预编译二进制，免 node-gyp），成本可配 |
| SQL | better-sqlite3 预编译语句，禁止字符串拼接 |
| XSS | 禁止 `dangerouslySetInnerHTML`；唯一例外是 KaTeX 输出（`trust:false`、`strict`） |
| Prompt 注入 | 用户输入放在定界数据块内；输出只接受 Schema；学生答案永不进入生成链路 |
| 答案泄露 | 学生端只经 `publicView(schema)` 输出；提交响应只含得分；未发布表单 404 |
| 归属 | 每个资源读写都校验 owner，越权返回 403 |
| 发布快照 | `form_versions` 追加式写入、写后不改；提交记录 `form_version_id`，历史判分不受后续修改影响 |
| CSRF | 修改类请求校验 `Origin` + 自定义头；`GET` 一律不拦 |
| 限流 | 生成、澄清、规划、参考试卷解析、提交、改题建议、补题、AI 辅助评分、配图上传分窗口计数；超限 429 + `Retry-After` |
| CSP | 只在生产构建下发：`script-src 'self'`；KaTeX 内联样式用 `style-src-attr 'unsafe-inline'` 单独放行 |
| 日志 | 不记录 Key、密码、`Authorization`、完整答卷 |
| 脱敏 | 仓库内不含真实姓名、手机号、学校名、邮箱；导出文件按占位符替换 |

服务端启动日志会打印生效的 `LLM_MODE`、数据库路径、允许来源，以及 `SESSION_SECRET` 是否使用一次性密钥，避免「登录莫名其妙失效」这类无报错故障。

## 已知限制

- 改表单支持十二种受限操作、通用 JSON Patch（落库前翻译回受限 op）与撤销/重做；「一句话改题」只给建议，落库仍走同一套操作集。
- 「一句话改题」的提示词覆盖 11 种 op（含增/删/移题，不含 `setImage`）；通用 JSON Patch 落库前只翻译 8 种字段类 op，结构变更仍必须走受限 op。
- Chrome 自动化测试通过另一次接口保存触发冲突，验证教师可保留手动修改、学生可查看原作答。尚未在多台真实设备上同时操作。
- 打印页的「当前草稿 / 已发布版」切换只有 HTTP 用例与组件代码证据，浏览器闭环尚未覆盖该步。
- 离线演示和回放用于检查流程。模型质量取决于在线生成结果，12 月的出卷对照和 12 月 1 日的配图评测使用不同版本。
- 浏览器闭环目前只在 Windows + Chrome 156 上验证过；其他平台未取得实测证据。
- 学生端支持匿名短链作答和名单收卷。开启名单后，请从教师看板逐人私发提交码。名单卷要求个人提交码和页面下发的一次性令牌。重新配置 `SESSION_SECRET` 后应重新发码，本地要跨重启使用同一批提交码时也须设置稳定的密钥。
- 已有答卷的名单成员须保留原标识，允许调整顺序。请用学号区分同名成员。过期的有效提交凭据可在原页续期，保留同一个防重编号，重复提交仍会被拦下。
- 「提交后展示答案解析」开启后，交过一次的学生可以把答案转给别人；这是该功能的固有代价，所以默认关闭、由教师逐表单开启。
- 打印版默认打当前草稿；表单已发布时可在打印页显式选择已发布版（未发布时该选项禁用）。
- 暗色模式会同步覆盖 KaTeX 公式与错误降级文本的颜色；复杂公式仍应在目标浏览器中目视复核。
- 联网参考需要可用的搜索服务和密钥。搜索失败时继续生成，不据此判断试题质量。
- AI 学科配图 24 类画册（48 正向 / 24 反例）与三科打印样卷已完成开发侧逐图与自动化校验，截至当前交付快照尚未引入外部在职中小学数理化教师签字复核，静态审阅材料已保留在 `docs/evidence/figure/` 供线下审阅（详见 [`g4-teacher-cost-and-review-2026-12-01.md`](docs/evidence/figure/g4-teacher-cost-and-review-2026-12-01.md)）。
- 完整缺口清单以本节为准；交付物、导出与复现说明见 `docs/deliverables/README.md`。

## 文档与留痕

- [12 月 15 日在线出卷记录](docs/evidence/eval/quality-20261215.md)与[复测索引](docs/evidence/README.md)

- `AGENTS.md` —— 模块边界、类型契约、提交纪律、安全红线（改代码前先读）
- `docs/evidence/README.md` —— 两种证据的边界、怎么重跑、最近一次运行的 commit 指针
- `docs/evidence/video-script.md` —— 七段演示视频的录制清单
- `docs/evidence/video.md` —— 已核验成片及国赛视频登记
- `docs/evidence/eval/live-quality-summary-2026-11-12.md` —— 历次 live 评测与对比索引（含 2026-10-28 基线与 2026-11-27 全量核对实测 `live-comparison-2026-11-27.md` / `live-repair-2026-11-27.md`）
- `docs/evidence/figure/` —— AI 学科配图全套实证（[`g4-live-36-eval-2026-12-01.md`](docs/evidence/figure/g4-live-36-eval-2026-12-01.md) 36 题 Live 36/36 + 探针 4/4、[`g3-longtail-eval-2026-11-27.md`](docs/evidence/figure/g3-longtail-eval-2026-11-27.md) 12 题长尾 12/12、[`g4-24-gallery-2026-12-01.html`](docs/evidence/figure/g4-24-gallery-2026-12-01.html) 与 [`g4-sample-gallery-2026-12-01.md`](docs/evidence/figure/g4-sample-gallery-2026-12-01.md) 24 类画册 48 正向 / 24 反例、[`g4-sample-exam-3subjects.pdf`](docs/evidence/figure/g4-sample-exam-3subjects.pdf) / [`.docx`](docs/evidence/figure/g4-sample-exam-3subjects.docx) 三科打印样卷、[`g4-teacher-cost-and-review-2026-12-01.md`](docs/evidence/figure/g4-teacher-cost-and-review-2026-12-01.md) 程序实测与手工估计对照与审阅边界）
- [开发记录](docs/prompt-log/INDEX.md)列出各轮提问、建议、失败与提交，区分回顾整理、对话节选和原始记录。
- `docs/deliverables/` —— 作品介绍文档（`作品介绍-意卷IntentForm.docx` / `.pdf`，由 `build_intro_v3.py` 读取 `docs/evidence/metrics.json` 动态生成）；PDF 导出与提交口径见该目录 `README.md`
- `fixtures/replays/README.md` —— 回放文件格式与录制约定
