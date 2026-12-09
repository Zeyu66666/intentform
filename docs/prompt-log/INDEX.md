# Prompt 链证据总索引（P00–P58）

> 本文档如实盘点 `docs/prompt-log/` 全部迭代链的提交范围、`summary.md`、`raw-*.md` 存在性与真实证据强度。
> **真实性原则**：不倒填历史、不补造缺失会话；`git` 提交数按对应 `[Pxx]` 标签统计（部分归档 `docs` 提交未带标签时在备注中另行说明）。

## 1. 证据强度分级与总表

| 证据强度 | 定义 | 链数 | 覆盖范围 |
|---|---|---:|---|
| 原始导出（JSONL 导出） | 使用 `scripts/export-session.mjs` 从本地 Claude Code `.jsonl` 原始会话导出并脱敏 | 0（历史）；P44 起强制 | `P44+`（国赛阶段） |
| 整理稿（提问原文+动作整理） | 存在 `raw-*.md`，但文件头明确说明工具无 `/export` 或不使用对话导出功能，属提问原文与交付动作整理 | 9 | `P00`–`P05`、`P09`–`P11` |
| 仅 summary | 仅有 `summary.md` 与 Git 提交/产物证据，无 `raw-*.md`（含明确缺口） | 34 | `P07`、`P08`、`P12`–`P43` |
| 缺失 / 未开链 | 目录与文档均未建立 | 1 | `P06`（原规划 I6 Prompt v1→v3） |

> 注：`P00`–`P43` 共 44 个编号中，实际存在目录 43 个（缺 `P06`）；另设 `P44` 为国赛改进首链。

## 2. 逐链清点（P00–P58）

| 链 | 阶段 / 主题 | 日期 | Git 提交范围（`[Pxx]` 计数） | summary | raw 文件 | 证据强度 | 备注与缺口 |
|---|---|---|---|---|---|---|---|
| `P00` | I0 · 架构约束注入 | 2026-10-26 | `50fdeb5`..`0b45b50`（6） | [summary.md](./P00/summary.md) | [raw-20261026-i0-bootstrap.md](./P00/raw-20261026-i0-bootstrap.md) | 整理稿（提问原文+动作整理） | 文件头注明 DSH 无 `/export` |
| `P01` | I1 · Schema DSL v1 | 2026-10-26 | `9028407`..`6315c9f`（7） | [summary.md](./P01/summary.md) | [raw-20261026-i1-schema.md](./P01/raw-20261026-i1-schema.md) | 整理稿（提问原文+动作整理） | 核心保底链之一；DSH 无 `/export` |
| `P02` | I2 · 流式生成管线 | 2026-10-26 ~ 27 | `f6d36a0`..`8a8b7bd`（15） | [summary.md](./P02/summary.md) | [raw-20261026-i2-llm.md](./P02/raw-20261026-i2-llm.md) | 整理稿（提问原文+动作整理） | 核心保底链之一；★录屏；DSH 无 `/export` |
| `P03` | I3 · 生成式 UI | 2026-10-26 | `04c0e6f`..`8368bc8`（8） | [summary.md](./P03/summary.md) | [raw-20261026-i3-web.md](./P03/raw-20261026-i3-web.md) | 整理稿（提问原文+动作整理） | DSH 无 `/export` |
| `P04` | I4 · 闭环数据层与看板 | 2026-10-26 ~ 27 | `c496e4e`..`9fa7475`（24） | [summary.md](./P04/summary.md) | [raw-20261026-i4-server.md](./P04/raw-20261026-i4-server.md) | 整理稿（提问原文+动作整理） | 核心保底链之一；DSH 无 `/export` |
| `P05` | I6 · 修复环与意图控制量化 | 2026-10-27 | `3cebf94`（`[AI-TEST]`，0 条 `[P05]`） | [summary.md](./P05/summary.md) | [raw-20261027-i6-eval.md](./P05/raw-20261027-i6-eval.md) | 整理稿（提问原文+动作整理） | 提交使用 `[AI-TEST]` 标签；DSH 无 `/export` |
| `P06` | I6 · Prompt v1→v3 | — | —（0） | 缺失 | 缺失 | 缺失 / 未开链 | 目录与文件均未建立（`README.md` 标为未开始） |
| `P07` | R-01/R-02 · 简答分值与人工批改 | 2026-10-27 | `c5c9b88`..`35da74b`（4） | [summary.md](./P07/summary.md) | 缺失 | **仅 summary** | **缺口**：`summary.md` 第 4 行引用 `raw-20261027-p07-short-score.md`，但该文件未落盘 |
| `P08` | R-03（I7 顺延）· 受限 Patch + 撤销 | 2026-10-28 | `d9eb110`..`f519e33`（6） | [summary.md](./P08/summary.md) | 缺失 | **仅 summary** | **显式缺口**：`summary.md` 引用 `raw-20261028-i7-patch.md` 且 `README.md` 标为 ★录屏，但目录内无 `raw-*.md` |
| `P09` | R-04 · 每题正确率 | 2026-10-28 | `d69730b`..`5a23c7e`（5） | [summary.md](./P09/summary.md) | [raw-20261028-r04-item-stats.md](./P09/raw-20261028-r04-item-stats.md) | 整理稿（提问原文+动作整理） | 另有无标签归档提交 `bf10d96`；文件头注明不使用对话导出 |
| `P10` | R-05 · 意图澄清 | 2026-10-28 | `68c84fa`..`0b308be`（8） | [summary.md](./P10/summary.md) | [raw-20261028-r05-clarify.md](./P10/raw-20261028-r05-clarify.md) | 整理稿（提问原文+动作整理） | 另有无标签归档提交 `012c2ca`；文件头注明不使用对话导出 |
| `P11` | R-06 · 两阶段蓝图 | 2026-10-28 | `4e7e9bd`..`e3d512d`（8） | [summary.md](./P11/summary.md) | [raw-20261028-r06-blueprint.md](./P11/raw-20261028-r06-blueprint.md) | 整理稿（提问原文+动作整理） | 另有无标签归档提交 `45addef`、`e9bfeab`；文件头注明不使用对话导出 |
| `P12` | R-07 · 知识点 × 布鲁姆覆盖矩阵 | 2026-10-30 | `312cfb9`（1） | [summary.md](./P12/summary.md) | 无 | 仅 summary | 另有无标签重写提交 `6688451` 与共用闭环提交 `782ba70` |
| `P13` | R-08 · 生产构建 CSP 与生产闭环 | 2026-10-30 | `2cd234c`..`782ba70`（2） | [summary.md](./P13/summary.md) | 无 | 仅 summary | 另有无标签文档提交 `6688451`、`5054c9a` |
| `P14` | R-09 · 收集页真实闭环 | 2026-10-30 | `964f70e`..`5dee21f`（9） | [summary.md](./P14/summary.md) | 无 | 仅 summary | — |
| `P15` | A-17/A-18/A-19 · 打印/答案解析/暗色 | 2026-11-01 ~ 02 | `ae6f0bc`..`2a012a3`（6） | [summary.md](./P15/summary.md) | 无 | 仅 summary | — |
| `P16` | A-01–A-04 核对 · 先看蓝图开关 | 2026-11-02 | `b9ba028`..`d1a16f3`（3） | [summary.md](./P16/summary.md) | 无 | 仅 summary | — |
| `P17` | A-05–A-09 核对 · 各选项分布 | 2026-11-02 | `855c9e6`..`c9ef358`（4） | [summary.md](./P17/summary.md) | 无 | 仅 summary | — |
| `P18` | A-20 · 单题精细修改 | 2026-11-02 | `a276909`..`95fc179`（7） | [summary.md](./P18/summary.md) | 无 | 仅 summary | — |
| `P19` | A-21 · 通用 JSON Patch + 重做栈 | 2026-11-02 | `be8e111`..`a9c09a7`（6） | [summary.md](./P19/summary.md) | 无 | 仅 summary | — |
| `P20` | A-22 · 覆盖矩阵点击补题 | 2026-11-03 | `c927f73`..`af1de9f`（6） | [summary.md](./P20/summary.md) | 无 | 仅 summary | — |
| `P21` | A-23 · 主观题 AI 辅助评分 | 2026-11-03 | `48308e5`..`2fde459`（6） | [summary.md](./P21/summary.md) | 无 | 仅 summary | — |
| `P22` | A-24 · UI 重写与网页模型设置 | 2026-11-03 | `3f4ebec`..`d3d7d22`（7） | [summary.md](./P22/summary.md) | 无 | 仅 summary | — |
| `P23` | 蓝图「知识点 × 题型」配额 | 2026-11-04 | `b9ada97`..`fd92286`（9） | [summary.md](./P23/summary.md) | 无 | 仅 summary | — |
| `P24` | 生成深度 · 难度/参考卷/联网开关 | 2026-11-04 ~ 05 | `d383423`..`a8cad3f`（18） | [summary.md](./P24/summary.md) | 无 | 仅 summary | — |
| `P25` | 编辑题目界面重排 | 2026-11-05 | `309efeb`..`c24646b`（3） | [summary.md](./P25/summary.md) | 无 | 仅 summary | — |
| `P26` | 分节与配额逐节兑现 | 2026-11-05 | `8b94361`..`ea5928c`（4） | [summary.md](./P26/summary.md) | 无 | 仅 summary | — |
| `P27` | 先保存草稿，再在编辑器发布 | 2026-11-05 | `9287f2c`..`9d27b04`（3） | [summary.md](./P27/summary.md) | 无 | 仅 summary | — |
| `P28` | 教师看板改版 | 2026-11-05 | `77ea183`..`4613177`（3） | [summary.md](./P28/summary.md) | 无 | 仅 summary | — |
| `P29` | 看板去冗余、公式与逻辑删除 | 2026-11-05 | `38ecfd7`..`a32139b`（4） | [summary.md](./P29/summary.md) | 无 | 仅 summary | — |
| `P30` | 打印换行、去横线与 Word 导出 | 2026-11-05 | `2d31c82`..`5137366`（3） | [summary.md](./P30/summary.md) | 无 | 仅 summary | — |
| `P31` | 参考试卷上传 Word / PDF | 2026-11-05 | `6a39b85`..`dd937ca`（4） | [summary.md](./P31/summary.md) | 无 | 仅 summary | — |
| `P32` | 删除按钮卡在「删除中…」修复 | 2026-11-05 | `5c59967`..`c1fa94a`（3） | [summary.md](./P32/summary.md) | 无 | 仅 summary | — |
| `P33` | 填空公式误报与答案渲染修复 | 2026-11-08 | `6dd18b8`..`c247faf`（3） | [summary.md](./P33/summary.md) | 无 | 仅 summary | — |
| `P34` | 题目配图上传与展示 | 2026-11-08 | `c1be5e2`..`30c0637`（3） | [summary.md](./P34/summary.md) | 无 | 仅 summary | — |
| `P35` | Docker 单实例部署配置 | 2026-11-12 | `a753519`..`b5cc208`（2） | [summary.md](./P35/summary.md) | 无 | 仅 summary | — |
| `P36` | 评审严重问题修复（replay / 打印版） | 2026-11-12 | `1527f5e`（1） | [summary.md](./P36/summary.md) | 无 | 仅 summary | — |
| `P37` | 评审严重问题 #6 · live 质量摘要 | 2026-11-12 | `a7e2772`（1） | [summary.md](./P37/summary.md) | 无 | 仅 summary | — |
| `P38` | 体验精修与暗色公式状态 | 2026-11-12 | `e2b162d`..`15a30fa`（2） | [summary.md](./P38/summary.md) | 无 | 仅 summary | — |
| `P39` | 前端 bundle 拆包 | 2026-11-12 | `a365ca0`（1） | [summary.md](./P39/summary.md) | 无 | 仅 summary | — |
| `P40` | 统一交付文档数字口径 | 2026-11-12 | `3654be5`（1） | [summary.md](./P40/summary.md) | 无 | 仅 summary | — |
| `P41` | 作品介绍文档 v2 | 2026-11-13 | `7f5ecb1`（1） | [summary.md](./P41/summary.md) | 无 | 仅 summary | — |
| `P42` | 批改一次保存与覆盖缺口 | 2026-11-15 | `9981fc4`..`1fa3231`（3） | [summary.md](./P42/summary.md) | 无 | 仅 summary | — |
| `P43` | 中文知识点与五档补题面板 | 2026-11-15 | `017ac85`..`6776b12`（5） | [summary.md](./P43/summary.md) | 无 | 仅 summary | — |
| `P44` | 国赛阶段 · P0 收口、证据基础设施与体验修复 | 2026-11-26 | `00c70c0`..`fe97c63`（14） | [summary.md](./P44/summary.md) | 已完成 `export-session.mjs`（示例 `.jsonl` 脱敏实测通过） | P0 闭环（Swarm 交付） | 跳过 N-03/N-06（终版打包补）；自本链起启用 `export-session.mjs` 规范 |
| `P45` | 国赛 S2 · 意图控制第五层「答案独立核对」 | 2026-11-26 ~ 27 | `a057c09`..`df98fe2`（10） | [summary.md](./P45/summary.md) | Swarm 并发交付（待 S5 补录 `verify.v1` live 录像） | 闭环完成（含 VC20 / 单测） | 四模式路径与 `eval --verify` 就绪，真实 API 录像留待 S5 |
| `P46` | 国赛 S3 · 学情掌握矩阵、补救卷闭环与 N-13 蓝图对照 | 2026-11-27 | `c8de9d5`..`50b5678`（7） | [summary.md](./P46/summary.md) | Swarm 并发交付（含金丝雀零泄漏测试与 VC21） | 闭环完成（含 VC21 / 单测） | 学生答案隔离红线已由类型、单测与 VC21 三重锁死 |
| `P47` | 国赛 S4 · 轻量名单、一次性令牌防重放与收卷控制 | 2026-11-27 | `38dc3f0`..`b43f536`（7） | [summary.md](./P47/summary.md) | Swarm 并发交付（含 VC22 与 CSV `?redact=1` 脱敏验收） | 闭环完成（含 VC22 / 单测） | 匿名表单零破坏兼容；实名与令牌防重放通过 VC22 验证 |
| `P48` | 国赛 S5 · 真实 `verify.v1`/`patch.v2`/`repair.v1` 录制与全量 Live 评测 | 2026-11-27 | `8ea547c`..`81ee2f7`（8） | [summary.md](./P48/summary.md) | Swarm + 真实 DeepSeek 实录（13 条 fixture、VC23、30 题核对实测） | 闭环完成（含 VC23 / 实测对比） | 抓获 2 题真错与 3 题格式分歧，真实记入 27/28 分母不剔除 |
| `P49` | G0 引擎评估 + G1 资产隔离修复与 `M01/M06/P03/P05` AI 配图闭环 | 2026-11-27 | `e13e569`..`e0245db`（7） | [summary.md](./P49/summary.md) | Swarm + 真实 DeepSeek `figure.v1` 实录（17 条 fixture、VC24） | 闭环完成（含 G0/G1 / VC24） | 零依赖确定性 SVG 引擎（<2 ms）+ CSP 白底中文图例 PNG 光栅化 + 资产快照引用隔离 |
| `P50` | G2 全 24 类数理化标准模板扩容 + 词法级 SVG 安全加固 + VC25 | 2026-11-27 | `17c46ea`..`591be74`（10） | [summary.md](./P50/summary.md) | Swarm + 真实 DeepSeek `figure.v2` 三科实录（20 条 fixture、VC25） | 闭环完成（含 G2 24 类 / VC25） | 覆盖 M01–M08 / P01–P09 / C01–C07；95 项 Schema 正反例 + P08 防泄题 + 词法净室加固 |
| `P51` | G3 长尾 `CUSTOM` 原语、独立重渲染、配方恢复、图内中文与缺图批量 | 2026-11-28 | `af5ab1a`..`ef1e461`（10） | [summary.md](./P51/summary.md) | Swarm + 12 题 Live 长尾评测 + `figure.v3` 实录（21 条 fixture、VC26） | 闭环完成（含 G3 能力 / VC26） | 模板外 12 题 12/12（100%）；含 Round 1 边界返修与 `ef1e461` 指标同步 |
| `P52` | G4 全科目 36 题基准、24 类画册、22 步真浏览器零 CSP 闭环与终版交付 | 2026-12-01 | `e5a3307`..`a36d303`（5） | [summary.md](./P52/summary.md) | Swarm + 36 题 DeepSeek Live + `figure.v3` 实录（24 条 fixture、VC27、22 步闭环） | 闭环完成（含 G4 全量交付 / VC27） | 36 题 Live 36/36（首轮 26→修复 36）、防泄题 5/5、探针 4/4、画册 48/24/12、Chrome 22 步零 CSP 违规 |
| `P53` | 终版 20 页通俗可读版作品介绍与技术说明（`build_intro_v3.py`） | 2026-12-01 | `c228143` + 本轮精修 | [summary.md](./P53/summary.md) | 初版重写并按用户审阅全面去黑话/防断表精修 | 文档重写收口 | 由 `metrics.json` 与实测 JSON 动态生成 **20 页**通俗可读 PDF（13 张表零跨页、黑名单 0 命中、零新增依赖） |
| `P54` | 国赛项目审查修复 | 2026-12-02 ~ 07 | `8ae4116`..`70134d9`（5） | [summary.md](./P54/summary.md) | 仅 summary（含工具环境限制真实说明） | 审查返修闭环 | Node 24/pnpm 11.24 对齐、VC27 防泄题 5/5、WebP→PNG、Word 与 PDF 勘误同步 |
| `P55` | 出题自洽、解析重写与自动配图同步 | 2026-12-07 | `376eaee`（1，仅 Git 提交） | 缺失 | 无（未单建 `P55/` 目录） | 仅 Git 提交 | 按行自洽校验、`explain.v1`、`FigurePanel` `<details>` 折叠与生成后自动配图 |
| `P56` | 出题质量改善第一阶段 · 逐题蓝图落实到题 | 2026-12-08 | `7a5ea63`..`af6c278`（2） | [summary.md](./P56/summary.md) | 仅 summary（含 `dsh-baton-host` 四轮 + GPT 两轮对抗审查全量修复） | 阶段闭环 | `items` 逐题规格、`plan.v4`/`generate.v8` 与蓝图指纹绑定、`VC28`、24 步真 Chrome 闭环（125 文件 / 1687 用例） |
| `P57` | Live 出题规划纠错、逐题难度闭环、填空数学等价与简答清理 | 2026-12-09 | `749d241`..`144e2be`（3） | [summary.md](./P57/summary.md) | 仅 summary（Antigravity 会话，无 Claude Code `.jsonl`） | Live 缺陷闭环 | `plan.v4` 派生难度同步+带错因重试+顶层兜底、`withItemDifficulty` 联动、`generate.v8` 逐题难度硬约束、`canonicalizeFillMath`（`$\sqrt{6}$`↔`√6`）、删除简答过时提示（125 文件 / 1696 用例） |
| `P58` | 试卷自动命名修复、模型自动拉取、DeepSeek 搜索与推理强度治理 | 2026-12-09 | `a4a66b3`..`0b03dfd`（2，另含归档提交） | [summary.md](./P58/summary.md) | 仅 summary（Antigravity 会话，无 Claude Code `.jsonl`） | Live 体验与参数闭环 | 优先 `blueprint.title` + 过滤泛化分节名、`/api/settings/llm/models` 自动拉取下拉、默认 DeepSeek 搜索端点、全链路移除 `temperature` 并接入 `reasoning_effort`（126 文件 / 1711 用例、VC1–VC28 28/28） |

## 3. 已核实的历史缺口说明

1. **`P08`（重点缺口）**：`P08/summary.md` 声明「会话导出：`raw-20261028-i7-patch.md`」，且 `docs/prompt-log/README.md` 将其标为 `★录屏`，但 `docs/prompt-log/P08/` 目录下实际只有 `summary.md`，不存在 `raw-20261028-i7-patch.md`。此处如实标为「仅 summary」，不补造历史文件。
2. **`P07`**：`P07/summary.md` 第 4 行引用 `raw-20261027-p07-short-score.md`，但该文件同样未落盘，实际证据强度为「仅 summary」。
3. **`P00`–`P05`、`P09`–`P11`**：虽有 `raw-*.md`，但文件头均如实声明工具无 `/export` 或不使用对话导出功能，属于当日整理的「提问原文 + 动作整理」，证据强度低于工具原始 JSONL 导出。
4. **`P06`**：原计划分配给 I6 Prompt v1→v3，实际未单独开链（I6 量化归于 `P05`），目录缺失。

## 4. `P44+` 国赛阶段原始会话导出硬规则

自 `P44` 起，每一轮国赛迭代结束前必须执行以下流程，严禁「先写 summary、后补/不补 raw」：

1. **原始会话导出**：运行以下命令，从本地 Claude Code `.jsonl` 原始日志直接生成 `raw-<YYYYMMDD>-<主题>.md`（严禁手工编造或提交原始 `.jsonl`）：
   ```bash
   node scripts/export-session.mjs \
     --output docs/prompt-log/Pxx/raw-YYYYMMDD-topic.md \
     --title "<本轮主题>"
   ```
2. **安全复核**：确认导出文件末尾包含完整的 `## 脱敏记录`（列明本机路径、邮箱、密钥、手机号、身份证号替换次数），并运行：
   ```bash
   node scripts/secret-scan.mjs
   ```
3. **四段式归档**：在 `docs/prompt-log/Pxx/summary.md` 中完整填写「提问 / AI 修改建议（含取舍） / 我如何引导 AI 修复 Bug / 结果」，核对真实 `git log` commit hash，并在末尾记录与 `raw-*.md` 一致的脱敏说明。
4. **索引同步**：更新本文件（`docs/prompt-log/INDEX.md`）对应行的 commit 范围、`summary`、`raw` 链接与「原始导出（JSONL 导出）」状态。
