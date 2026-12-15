# P56 · 出题质量改善第一阶段：逐题蓝图落实到题

- 迭代：出题质量改善（第一阶段「蓝图落实到题，保留现有作答题型」）· 日期：`2026-12-08` · 涉及模块：`packages/schema`、`packages/llm`、`server`、`web`、`scripts`、`fixtures/replays/README.md`、`docs/evidence/metrics.json`、`docs/deliverables/作品介绍-意卷IntentForm.{docx,pdf}`
- 提交：保持未暂存、未提交状态交由用户审阅；本文件不含 commit hash

## 提问

> 继续推进 `D:\project1\IntentForm出题质量改善计划.md`，完成第一阶段「逐题蓝图落实到题，保留现有作答题型」；
> 审查阶段使用 `dsh-baton-host` 在 `project1` 项目下新建会话执行代码审查。
> 遵循 `AGENTS.md` 硬约束、模块边界、严格 TS、既有回放只读兼容、不伪造录像，
> 且不提前实施第二阶段（LLM 独立审题 / 填空 `answerMatch` 判分）与第三阶段，不动用户工作区中已有的 `.gitleaks.toml` 与 `server/src/security.test.ts`。

## AI 建议与取舍

- **逐题规格进蓝图契约与强自洽校验**（`packages/schema/src/blueprint.ts`）：新增可选 `items`（`number`/`section`/`score`/`type`/`knowledgePoint`/`difficulty`/`action`，可选 `material`/`pitfall`/`rubric`）。给出时必须连续覆盖 `1..totalCount`，并与章节题量、题型分布、总分、难度分布、配额及分节标题题型约束逐项对账；`blueprintIssues()` 对已自带题号前缀的错误去重，避免「第 N 题：第 N 题…」重复提示。
- **材料需求识别与自动配图联动**（`packages/schema/src/blueprint.ts`、`web/src/figure/auto-preview.ts`）：新增纯函数 `materialRequiresFigure`（排除显式无图与纯数据表）与 `stemReferencesFigure`，扩展 `assessItemFigureEligibility` 接受可选第 3 参 `itemSpec`（仍严格尊重 `figurePlan` 手动关闭）；`selectAutoPreviewFigureItems` 按非分节题号传入对应逐题规格，使蓝图要求配图的题目进入生成后自动预览队列。
- **提示词升版与只读回放兼容链**（`packages/llm/src/config.ts`、`plan.ts`、`prompt.ts`、`sources.ts`、`generate.ts`）：规划与生成分别升级到 `plan.v4` 与 `generate.v8`；在 `config.ts` 提供 `replayPromptVersions` 与 `LEGACY_PROMPT_VERSIONS`（`plan.v4` → `plan.v3`、`generate.v8` → `generate.v7`），`replay` 先查当前版本，仅在 `isReplayMissError` 时只读命中旧录像并在生成时间线诚实声明「按旧录像原样回放，不含新提示词能力」；损坏录像不降级、未命中仍报 `llm_config` 禁回退 `mock`；`record` 始终按当前版本落盘，不伪造旧录像。同时修复 `plan.ts` `withKind` 切到 `survey` 时剥离 `items` 防止问卷带分值契约冲突。
- **可编辑蓝图与教师预览定位**（`web/src/panels/blueprint-edit.ts`、`BlueprintCard.tsx`、`blueprint-compare.ts`、`PreviewPanel.tsx`）：
  - `BlueprintCard` 支持摊开逐题骨架（关键动作留空强制教师填写）、逐题编辑、清空（解构删键），改章节/题型不静默重写规格；当逐题规格指向已删分节或已删考点时渲染禁用占位 `<option>`（不暴露内部 `kp_*` id）；`material`/`pitfall`/`rubric` 输入过程中保留空格（`{ trim: false }`），失焦统一 `trim` 并在全空时删键；切问卷时剥离 `items`；总分非有限值兜底为 `0`。
  - `compareWithBlueprint` 与 `summarizeBlueprintDiff` 新增 `itemMismatches` /「逐题兑现」行（按题号 + 字段 id 定位），`PreviewPanel` 仅在教师视角 (`mode === "edit"`) 逐题展示 `blueprint-item-mismatch-*` 与 `assessPreviewMaterialStatus` 材料状态（已配图/生成中/缺配图/待补配图+快捷生成按钮/纯数据材料要求）；学生视角 (`mode === "fill"`) 彻底隐藏且零泄漏。
- **双学科覆盖与范围严控**：在 `packages/schema/src/blueprint.test.ts` 补齐「二次函数」与「电磁感应」双学科 8 题逐题规格与偏差定位回归；撤回并保持不纳入第二阶段与第三阶段改动。

## 问题、改动与验证

- **改动文件**：
  - `packages/schema/src/api.ts`、`packages/schema/src/blueprint.ts`、`packages/schema/src/blueprint.test.ts`
  - `packages/llm/src/config.ts`、`fixtures.ts`、`fixtures.test.ts`、`generate.ts`、`generate.test.ts`、`plan.ts`、`plan.test.ts`、`prompt.ts`、`prompt.test.ts`、`replay-key.ts`、`replay-key.test.ts`、`sources.ts`、`replay-legacy.test.ts`
  - `server/src/plan-route.ts`、`server/src/plan-route.test.ts`、`server/src/generate-route.ts`、`server/src/generate-route.test.ts`
  - `web/src/App.tsx`、`web/src/figure/auto-preview.ts`、`web/src/figure/auto-preview.test.ts`、`web/src/panels/blueprint-edit.ts`、`web/src/panels/blueprint-edit.test.ts`、`web/src/panels/BlueprintCard.tsx`、`web/src/panels/BlueprintCard.test.ts`、`web/src/panels/blueprint-compare.ts`、`web/src/panels/blueprint-compare.test.ts`、`web/src/panels/PreviewPanel.tsx`、`web/src/panels/PreviewPanel.test.ts`
  - `scripts/verify.mjs`（新增 `VC28`）、`scripts/browser-closed-loop.mjs`（修复 P55 `<details>` 折叠区点击前先展开，新增第 23 步「逐题蓝图」并显式断言全域 CSP 0 违规）、`scripts/metrics.mjs`（`--check` 使用纯 Node 内置 ZIP/XML 与 PDF `ToUnicode` 提取同时校验 `.docx`/`.pdf` 指标文本与鲜度）
  - `docs/prompt-log/INDEX.md`、`docs/prompt-log/README.md`、`docs/prompt-log/P56/summary.md`、`docs/evidence/README.md`、`fixtures/replays/README.md`、`docs/evidence/metrics.json`、`README.md`、`docs/deliverables/README.md`、`docs/deliverables/build_intro_v3.py`、`docs/deliverables/作品介绍-意卷IntentForm.{docx,pdf}`
  - 未修改用户工作区既有的 `.gitleaks.toml`、`server/src/security.test.ts` 与 `fixtures/replays/*.{ndjson,meta.json}`。
- **验证过程与首轮独立审查修复**：
  1. `fixtures.test.ts` 原按单一 `DEFAULT_PROMPT_VERSION` 查找录像导致失败，已改为复用 `replayPromptVersions` 对齐版本兼容链；
  2. `verify.mjs` 共享服务连续生成触发每分钟 10 次限流（429），已在 VC28 内自起独立 `mock` 与 `replay` 服务（`RATE_GENERATE_PER_MIN: "200"`）隔离验证；
  3. 真实 Chrome 闭环中捕获并修复 P55 将图内标注折叠进 `<details>` 后脚本未先点 `<summary>` 展开的问题（并在后续第三轮审查修复中进一步把修复环改为保留原槽位下标，使 `q_repair_demo` 回归第 2 题、`q_short` 回归第 5 题）；
  4. 按首轮 `dsh-baton-host` 严格代码审查清单补齐全部 4 项 P1 与 11 项 P2：
     - `replayKey` 新增 `bp:<16-hex>` 规范 JSON 蓝图指纹；移除 `DeltaSource` 共享可变状态 `lastPromptVersion` 改由单次流 `MetaDelta` 传递（含 `legacyUnblueprinted`）；有蓝图时仅当 `items` 为空且蓝图与 `plan.v3` 录像完全一致才允许只读兼容 `generate.v7`；`planFormWithMeta` / `PlanResponse.legacyReplayNotice` 透传旧规划提示；`createFixtureMeta` / `createRecordSource` 同步透传 `reference` 与 `blueprint` 防录制 hash 不一致；锁定 `buildSystemPrompt("generate.v7")` SHA-256 逐字节相等回归测试；
     - `blueprint.ts` 配额改精确相等校验、补 `formatItemNumbers` 题号定位、`defaultItemSpecs` 非配额槽位优先避开配额考点、`MATERIAL_FIGURE_PATTERN` 扩充图表/曲线词（避开`圆锥曲线`/`纯数据表`）；
     - `blueprint-edit.ts` `removeSection` 删除分节标 `section: 0`（「已删分节（请重选）」）并前移后续分节；`BlueprintCard` 补多考点骨架提示与 >6 条校验错误展开/收起按钮；
     - `PreviewPanel`「生成配图」按钮仅在 `status === "done"` 渲染，`App.tsx` 自动配图批次递增并校验 `singleFigureTokenRef` 防手动重绘/不配图被晚到批量回调覆盖；
     - `build_intro_v3.py` 动态读取 `{TESTS}`/`{VC_COUNT}` 并更新 24 步表述，同步重编 `作品介绍-意卷IntentForm.docx` 与 Word COM 安全导出 `.pdf`；`scripts/metrics.mjs --check` 使用纯 Node 内置（`node:zlib`）ZIP/XML 与 PDF `ToUnicode` CMap 抽取分别核对 `.docx`/`.pdf` 上下文指标，不跨越 `AGENTS.md` 脚本模块边界；
  5. 按第二轮 `dsh-baton-host` 审查（85/100，0 P0 / 0 P1 / 4 P2）与第三轮复核（82/100，修正 `metrics.mjs` 不引入 `server` 及 README 描述同步）补齐全部返修：
     - `materialRequiresFigure()` 改用显式禁图指令 `MATERIAL_EXPLICIT_NO_FIGURE_PATTERN` 先行，混合「纯文字 + 折线图/函数图像」按图识别，补充混合措辞回归测试；
     - `defaultItemSpecs()` 在单考点配额已满、非配额候选池为空时直接返回 `[]`（`canAddItemSpecs` 为 `false`），杜绝顶超精确配额生成无法确认的骨架；
     - `scripts/metrics.mjs --check` 使用自包含 Node 内置实现解析 `.pdf` 与 `.docx` 文本层并收紧 1s 时间戳阈值，双向实证 `.docx` 与 `.pdf` 与 `metrics.json` 内容一致；
     - 同步更新 `README.md`、`docs/deliverables/README.md`、`docs/prompt-log/INDEX.md`（升至 P00–P56）、`docs/prompt-log/README.md` 与 `docs/evidence/README.md`（对齐 VC1–VC28 与 24 步闭环）。
  6. 按 GPT 独立对抗式审查（74/100，0 P0 / 4 P1 / 6 P2）完成全部修复：
     - `server/src/generate-route.ts` 将 `MAX_REQUEST_BYTES` 从 `64 KiB` 提升至 `256 KiB` 覆盖 40 题满配中文逐题蓝图，并新增外层 `kind` 与 `blueprint.kind` 冲突 `400 blueprint_kind_mismatch` 拦截；
     - `packages/schema/src/blueprint.ts` 新增逐题 `number` 与分节累计区间（`start..end`）严格对账，去掉 `knowledgePoint` 校验文案中的内部 `kp_*` id（改报「主考点已删除，请重新选择」），`defaultItemSpecs()` 改用「先受限分节、再自由分节」两遍分配，扩展 `MATERIAL_EXPLICIT_NO_FIGURE_PATTERN` 覆盖「不要画电路图」「不需要图表」等拒图措辞；`packages/llm/src/prompt.ts` 在序列进 user prompt 前按 `number` 升序规范化 `items`；
     - `web/src/App.tsx` 与 `web/src/panels/blueprint-edit.ts`：切换品类 `handleKindChange` 时失效旧澄清/规划并用 `withKind` 同步转换就绪蓝图；`withItemNote` 在 `trim: false` 时保留全空格输入；
     - `web/src/figure/auto-preview.ts` 与 `web/src/App.tsx`：新增 `findItemSpecById`，`buildPreviewFigureRequest`、自动配图与教师手动重绘统一透传 `itemSpec.material` 为 `intent`（仍严格零答案/解析）；
     - `scripts/metrics.mjs` 读盘前校验 `.pdf` 体积上限并追加 `MAX_TOTAL_INFLATED_BYTES = 32 MiB` 累计解压流预算，校验 `build_intro_v3.py` 全部 6 处动态/步数正文（`BROWSER_STEPS = 24` 统一替换 `22 个连贯步骤`），并在 `README.md` 补齐 `VC19`/`VC28` 期望输出示例。
  7. 按 GPT 第二轮对抗式审查（81/100，0 P0 / 3 P1 / 4 P2）完成全部修复：
     - `packages/schema/src/blueprint.ts` 新增并共用 `resolveBlueprintItemBindings` 校对分节/题型/主考点一致性；`web/src/figure/auto-preview.ts`、`web/src/panels/blueprint-compare.ts`、`web/src/panels/PreviewPanel.tsx` 与 `scripts/browser-closed-loop.mjs` 在题号对应题目偏离蓝图时停止继承该题 `material` 并于教师视角展示「材料未继承……请教师复核」（学生视角零泄漏）；
     - `server/src/generate-route.ts` 与 `packages/llm/src/generate.ts` 统一按 `kind ?? blueprint?.kind ?? inferFormKind(requirement)` 解析品类并同步透传 `streamInput.kind` 与逐行校验（保留显式品类冲突 `400 blueprint_kind_mismatch`）；
     - `packages/llm/src/sources.ts` 在 `(input.blueprint?.items?.length ?? 0) > 0` 时先凭 `hasItemSpecSupport` 排除不支持规格的旧版本（如带指纹的 `generate.v7` 夹具）再读盘查找；`replay-key.ts` 与 `prompt.ts` 共用 `normalizeBlueprintItems` 升序规范 `items` 而不改动其他顺序语义数组；
     - `web/src/panels/blueprint-edit.ts`、`BlueprintCard.tsx` 与 `App.tsx` 新增 `transitionBlueprintKind`（`quiz → survey → quiz` 保留并恢复原测验总分与规格，独立问卷切测验回 `null` 触发重规划）及「新增一题」「删题」增量编辑入口（保留既有题目内容，新题 `action` 留空过门禁）；
     - `scripts/metrics.mjs` 拒绝 `/Type /ObjStm` 空流、缺失或损坏 `/N`/`/First` 及非纯整数索引令牌与长度不匹配。
  8. 按 GPT 第三轮对抗式审查（73/100，0 P0 / 5 P1 / 2 P2）完成全部代码与脚本修复（按用户要求本轮跳过重新编译 `.docx`/`.pdf` 与 `metrics.json`）：
     - **P1-1（配图签名绑定主考点与蓝图材料并全链路复核）**：`web/src/figure/auto-preview.ts` 扩展 `figureContentSignatureOf(item, itemSpec?)` 纳入 `type`/`knowledgePoint` 与对齐后的蓝图规格/材料（仅改分值/答案/解析保持签名不变）；`App.tsx` 在回调与 `onFieldChange` 同步重算 `latestItemSpecsByIdRef` 并作废旧图；`PreviewPanel.tsx` 隐藏签名失效的预览图并提示材料未继承；`SaveDraftPanel.tsx` 在 `persistPreviewFigures`、`saveDraftWithFigures` 及 `409 version_conflict` 刷新重试（`syncLateReadyPreviewFigures` 核对远端 `detail.data.schema.items`）中全部按蓝图绑定与新签名复核，阻断改主考点后的旧图落盘；
     - **P1-2（修复环保序不互换材料与题位不可靠全卷 fail-closed）**：`packages/llm/src/generate.ts` 首发与修复环分别保留原始 `slot` / `failure.index`，并在 `runPublishGate`、`compareWithBlueprint` 与 `verify` 之前按 `field.index` 升序重排；`packages/llm/src/publish-gate.ts` 按 `fields[itemPos]` 映射并回写 `field.index`（兼容稀疏槽位）；`packages/schema/src/blueprint.ts` 的 `resolveBlueprintItemBindings` 新增 `"position"` 冲突及 `hasUnresolvedPositionGap` 选项，当存在未修复逐行缺口、分节数/总题数不一致或任一分节题量漂移时全卷 fail-closed 全部记入 `position` 冲突并停止继承材料；`selectAutoPreviewFigureItems` 在存在逐题蓝图时同时跳过 `binding === undefined || !binding.matched` 的题目（含超编多余题）；同步更新 `generate.test.ts`、`verify.mjs`（VC28(2)）与 `browser-closed-loop.mjs`（第 23 步）断言为修复后归位的 `第 5 题（q_short）`；
     - **P1-3（跨品类重试区分复跑/恢复/重规划）**：`web/src/panels/blueprint-edit.ts` 新增 `GenerationRetryRecord` 与 `resolveRetryAction`，`App.tsx` 确认生成时保留 `savedQuizBlueprint` 与 `confirmedKind`，时间线「重试」显式区分同品类 `rerun`、跨品类 `restore_plan`（恢复测验/问卷蓝图回到确认卡）与无暂存草稿且开启 `planFirst` 时的 `replan`（按当前品类重新规划），`TimelinePanel.tsx` 同步渲染动态 `retryLabel`，杜绝问卷确认失败切回测验后绕过蓝图裸发 `kind: "quiz"`；
     - **P1-4（显式旧版与伪造 `meta.promptVersion` 录像拦截）**：`packages/llm/src/sources.ts` 在 `hasItemSpecs` 为真时先拒绝显式传入的不支持版本（如 `promptVersion: "generate.v7"`），并对每次 `tryReadFixture` 命中强制校验 `candidate.meta.promptVersion === version`（含无指纹兜底与 `matchesLegacyPlanBlueprint`），阻断篡改元数据的旧录像绕过；
     - **P1-5（测验蓝图至少含 1 道可自动判分题）**：`packages/schema/src/blueprint.ts` 复用 `constants.ts` 的 `AUTO_GRADED_TYPES` / `isAutoGradedType`（`publish-gate.ts` 同步复用唯一真相源），在 `blueprintSchema.superRefine` 拒绝 0 道可自动判分题的测验蓝图（含纯简答带 `items`），防止确认后必死于整表发布门禁；
     - **P2-1（多节安全插题与禁用原因说明）**：`web/src/panels/blueprint-edit.ts` 新增 `appendItemSpecBlockReason`（阻断 `survey`、空列表、`scale > 0`、无考点、章节题量失衡、已达上限或无缺口分节），`appendItemSpec` 改为插入第一个存在缺口的分节末尾并连续重排 `1..N`（完整保留既有题目的动作/材料/错因/给分点）；`BlueprintCard.tsx` 为「新增一题」绑定 `title` 与 `data-testid="plan-items-append-reason"` 可读提示；
     - **P2-2（PDF `/ObjStm` 顶层字典剥离与严格递增非空切片）**：`scripts/metrics.mjs` 新增 `extractTopLevelPdfDict` 剥离嵌套 `<< ... >>`、PDF 字面/十六进制串与 `%` 注释后再解析 `/Type /ObjStm`、`/N`、`/First`（要求唯一匹配），并强制 `0 <= offset < bodyText.length`、偏移严格递增及条目切片 `trim() !== ""`。
- **全量 DoD 实测结果**：
  - `pnpm install --frozen-lockfile`：通过
  - `pnpm check`（`oxlint` 0 warning/0 error、`pnpm -r typecheck` 全过、`vitest` **125 文件 / 1687 用例**全过）
  - `pnpm verify`：**28/28**（`VC1–VC28` 全过）
  - `pnpm replay:canonical`：PASS（`events=19 bytes=6010`）
  - `node --experimental-strip-types packages/llm/src/check-fixtures.ts`：**24/24** 夹具通过
  - `node scripts/browser-closed-loop.mjs`（独立临时 `EVIDENCE_DIR`）：`"ok": true`（含 `itemBlueprint` 偏离材料停用守卫与 `第 5 题（q_short）` 全 24 步通过，`cspViolations === 0`）
  - `node scripts/metrics.mjs --check`：`[metrics] OK`（未触动 `.docx`/`.pdf` 与 `metrics.json`）
  - `node scripts/secret-scan.mjs` 与 `node scripts/secret-scan.mjs --history`：均 **0 命中**

## 脱敏说明

本文件、测试数据与验证样本仅使用通用数学（二次函数）与物理（电磁感应）占位题干，不含真实姓名、手机号、学校名、邮箱或学生答卷，未产生 `raw-*.md` 导出。
