# P43 · 知识点改中文名，覆盖缺口改成「一个增加题目 + 五档补题」

- 迭代：界面词表 · 日期：`2026-11-15` · 涉及模块：`web`、`packages/llm`、`scripts`
- 会话导出：本轮未导出原始会话；本文件按实际修改与命令结果整理
- 提交边界：代码与词表一条提交，蓝图录像重录一条提交，保存草稿修复一条提交

## 开工前写清的四件事（纪律 4.0 第 1 条）

| 项 | 内容 |
|---|---|
| 目标 | 负责人的原始诉求：「知识点改成中文 后面记忆 应用 分析这些改成人能一下子理解的简单的词语 你可以问我问题让你能95%理解我的需求」。追问后负责人选定：①知识点名改生成端 + 修好现有两份表单；②六层换成人话短词（背诵/解释/套用/拆解/判断/设计）；③看板每行只留一个「增加题目」，点开出现五档面板（基础识记与直接套用 / 理解与单一知识点变式 / 综合应用与多知识点整合 / 迁移探究与开放性题 / 竞赛、拔尖与深度洞察，用原话全文）；④点档位仍走现有补题流程；⑤行内缺口写「还缺 背诵、拆解」这种短词 |
| 取舍 | 六层 id（`remember`…`create`）**一个都不改**：它进 schema、进回放键、进统计口径，改了等于迁移数据。五档只是 `web` 层对六层的显示分组（记忆+应用→档1、理解→档2、分析→档3、评价→档4、创造→档5），`packages/schema` 与 `server` 不动。知识点名的问题不在界面，在生成端：模型把 id 抄进了 `meta.objectives[].name` |
| 验收案例 | ①看板覆盖缺口每行是中文知识点名 + 「还缺 …」+ 一个「增加题目」；②点开后只有还缺的档位，点档位进补题面板且面板写「集合与逻辑 · 背诵」而不是 `remember`；③编辑页下拉标签是「考什么」；④同一时刻只展开一行；⑤`pnpm check` 全绿；⑥库内 `f_43baf0dd0dc866c7`、`f_ed61ca9ae761c318` 两表的 `meta.objectives[].name` 已是中文，且 `items[].knowledgePoint` 仍是原 id |
| 停止条件 | 为了显示中文而改六层 id 或 schema；把五档写进 schema 变成第七个层级；用一张 id→中文的字典在界面层硬翻译（模型以后加新知识点就又缺词）；绕过 append-only 触发器直接改 `form_versions`；把「还缺」写成数字格或空 |

## 实现要点

| 层 | 落点 | 关键决定 |
|---|---|---|
| 词表 | `web/src/bloom.ts`（新） | 全站唯一出处：`BLOOM_LABELS` 六个人话短词、`BLOOM_TIERS` 五档（title 是负责人原话）、`bloomToAdd` / `tierIsMissing` / `missingBloomLabels` / `tierCount` 等纯函数。原来 `ItemEditor` / `GeneratedItemEditor` / `FieldRegistry` 各有一份 `BLOOM_LABELS`，全部改为从这里 import |
| 看板 | `web/src/dashboard/DashboardPage.tsx` 的 `CoverageCard` | 行 = 知识点名 + 短词缺口 + 「增加题目」（`coverage-add-*`，`aria-expanded`/`aria-controls`）；点开就地展开 `coverage-panel-*`，每档一个 `coverage-tier-<objectiveId>-<bloom>` 链接；`openId` 保证同时只开一行；无缺口整卡不出现 |
| 纯函数 | `web/src/dashboard/model.ts` | 新增 `coverageGapsOf(rows)`：把矩阵行换成「还缺哪几层 + 哪几档还缺」，档内两层只给一个入口（落在还缺的那层），六层齐了的行整个消失 |
| 补题面板 | `web/src/edit/SupplementBox.tsx` | 原来直接印 `bloom` 英文 id（`集合与逻辑 · remember`），改成 `bloomLabel(bloom)` |
| 标签 | `web/src/edit/ItemEditor.tsx`、`web/src/panels/GeneratedItemEditor.tsx` | 「认知层次」→「考什么」（老师读得懂的说法） |
| 生成端 | `packages/llm/src/plan.ts` | 规则 7 加硬约束：name 是教师会念出来的中文考点名（4–12 汉字），不得等于 id、不得写拼音或英文标识符、不得是「知识点1」这类占位名、同份不得重名；`PLAN_PROMPT_VERSION` 升 `plan.v3`（提示词进回放键，必须升版） |
| 闭环 | `scripts/browser-closed-loop.mjs` | 三处 coverage 断言改成「先点 `coverage-add-*` 再取 `coverage-tier-*`」，并断言档位文案长度 ≥ 8（档位是一句完整的话，不是标签）；第 16 步拆 testid 的 `prefix` 改成 `coverage-tier-` |
| 存量数据 | `data/repair-kp-names.ts`（一次性，`data/` 不入库） | 读发布版本 schema → 只换 `meta.objectives[].name` → 以 `source:"repair"` 追加版本 → 草稿/发布指针指过去。走的是产品自己的 `appendVersion`/`publishVersion`，不碰 append-only 触发器 |

## 两处必须交代的代价

1. **三条 `plan.v2` 蓝图录像因升版作废**，用负责人系统变量里的 `LLM_API_KEY` 以 `plan.v3` 重录，旧的 `plan.v2` 三条已删。只跑蓝图、不动 `generate.v7` 那三条，用 `packages/llm/src/testing/record-plan-only.ts`（`record-fixtures.ts` 会把六条一起重录，而这次生成提示词一个字没改）。录出来的知识点名恰好证明了提示词改动生效：`kp_open_direction→开口方向`、`kp_vertex→顶点坐标`、`kp_axis→对称轴`、`kp_verb_phrase→动词短语搭配`、`kp_confusion→学习困惑点`、`kp_experiment→实验探究兴趣`。
2. **两份被修表单各有一条历史提交挂在 v1**：看板只统计「发布版本」，UI 没有版本切换器，所以它们的提交数从 1 变 0。这不是丢数据，是既定语义「发布后再改 Schema 不影响历史提交，历史提交留在旧版本」的直接结果；备份留在 `data/intentform.db.bak`。

## 命令与结果

- `pnpm check`：oxlint 0 warning、typecheck 通过、vitest `93 files / 1076 tests` 全绿（新增 20 个：`web/src/bloom.test.ts` 11 个、`model.test.ts` 覆盖缺口 4 个、`plan.test.ts` 提示词 1 个）
- `node packages/llm/src/check-fixtures.ts`：`全部通过（6 条 fixture）`（3 条 `plan.v3` + 3 条 `generate.v7`，`mode=record`、`upstream=openai-compatible:api.deepseek.com`）
- `node scripts/secret-scan.mjs`、`node scripts/secret-scan.mjs --history`：0 命中
- `node --check scripts/browser-closed-loop.mjs`：通过（该脚本不在 CI，未跑真 Chrome 全流程）

## 追加：蓝图 name 出英文代号时的点名修复

升版后的提示词只是「提高概率」——实测仍有需求（如「出一份高二数学试卷 难度中等偏上」）会让模型把 `kp_line_slope` 这种自造 id 原样写进 `name`，看板照样整列英文。所以补一步**点名修复**（`packages/llm/src/plan.ts` 的 `withChineseNames`）：

- 触发条件：`name` 等于 `id`，或整串只有 ASCII 标识符字符（`needsChineseName`）；名字已含汉字就不发第二次请求。
- 做法：用一张只做 `id → 中文名` 的小提示再问一次（`REPAIR_NAMES_PROMPT`，不驮 11 条结构规则），把返回的 JSON 映射合并回蓝图；返回里仍不是中文就保留原样。
- 边界：`replay` 模式直接跳过（录像逐字一致，绝不追加请求）；请求失败或返回不是 JSON 对象一律吞掉、不做出题失败——名字只是显示，题型/题量/判分全靠 id。
- 测试：`plan.test.ts` 新增 4 个（代号 → 修复成中文、修复也只回代号 → 保留且不再重试、已是中文不多发请求、`needsChineseName` 两种代号形态）。

## 追加：保存草稿时丢失中文点名与简答解析

负责人实测「生成时看着正常，保存草稿后知识点又变英文、简答解析消失」。根因不在模型，而在 `web/src/publish/build-draft.ts` 的序列化：`collectObjectives` 把每个知识点写成 `{ id, name: id }`，覆盖了蓝图中文名；`toWireItem` 的 `short` 分支只保留 `score/maxLength`，把 `bloom/knowledgePoint/explanation` 丢在 `POST /api/forms` 之前。

- `buildPublishDraft` 新增 `plannedObjectives` 参数，`SaveDraftPanel` 从 `App` 接收教师确认过的蓝图知识点并传入；保存时按 id 沿用蓝图 name，跳过蓝图时才退回 id。
- `short` 与其他判分题一样走 `scoredExtras`：quiz 保留分值、考什么、知识点与解析，survey 仍按 R6 剥掉分值。
- 回归测试：`build-draft.test.ts` 新增「简答的 bloom、知识点与解析一起保存，知识点名沿用蓝图中文名」。
- 真 Chrome + live 端到端：生成 2 题小卷（1 单选 + 1 简答），蓝图显示「开口方向」；保存得到 `f_1d6d1bd168399fb0`，`POST /api/forms` 201。数据库 v1 的 objectives 为 `{ id: "kp_open_direction", name: "开口方向" }`，简答 `q02` 的 `bloom:"understand"`、`knowledgePoint:"kp_open_direction"` 与完整参考答案均在；编辑页 `edit-explanation-q02` 实际显示该解析，知识点下拉显示「开口方向」。
- 存量表 `f_759f3cfdd4d9f1af`、`f_53823258b070d39c` 已用一次性脚本追加 repair 版本，把 name 改回中文；它们保存时已经丢掉的简答解析不在任何旧版本中，无法凭空恢复，需重新生成或手补。
- 本轮校验：`pnpm check` 为 `93 files / 1077 tests` 全绿；`node scripts/secret-scan.mjs` 与 `--history` 均 0 命中。
