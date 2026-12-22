/**
 * 生成编排：需求 → 事件体序列（`SseEventBody`，未挂 `seq`）。
 *
 * 三条不变量：
 * 1. **事件只在这里构造**。server 层只做「挂 seq + 写帧 + 心跳」，前端拿不到 HTTP
 *    细节；换传输（WebSocket、IPC）时这一层不用改。
 * 2. **坏行不掐流**。逐行校验失败发 `field_error` 并继续读后面，只有「一个字段都
 *    没成功」时才终结为 `llm_invalid_output`。
 * 3. **修复必须单调**。每轮 `codesAfter ⊂ codesBefore` 才算前进，否则立即停止并
 *    如实发 `status: "failed"`——「越修越错」比不修更危险，因为它让人以为在收敛。
 */

import {
  FIELD_TYPE_LABELS,
  LIMITS,
  SCHEMA_VERSION,
  assertNever,
  compareWithBlueprint,
  formItemSchema,
  suggestLegacyFillModes,
  normalizeGeneratedFillModes,
  suggestFillModes,
  formatVerifySummary,
  inferFormKind,
  serializeDisputePayload,
  summarizeBlueprint,
  type BlueprintItemSpec,
  type FormBlueprint,
} from "@intentform/schema";
import type { ErrorCode, FormKind, SseEventBody } from "@intentform/schema";

import type { LlmRuntimeConfig } from "./config.ts";
import { LlmError, toErrorEventBody } from "./errors.ts";
import {
  AsyncEventQueue,
  buildBatchMessages,
  planBlueprintBatches,
  resolveBatchLineTarget,
  shouldUseParallelBatches,
  type BlueprintBatchPlan,
  type GenerationBatch,
  type PlannedBatchItem,
} from "./generate-batches.ts";
import { silentLogger } from "./logger.ts";
import type { LlmLogger } from "./logger.ts";
import { LineSplitter } from "./line-splitter.ts";
import {
  createMockRepairHook,
  createProviderRepairHook,
  createReplayRepairHook,
  noopRepairHook,
} from "./repair.ts";
import type { FailedLine, RepairHook } from "./repair.ts";
import { diversityInstruction, previousTopics } from "./paper-diversity.ts";
import { practiceScope } from "./item-variety.ts";
import { buildMessages, promptMajor } from "./prompt.ts";
import { replayKey } from "./replay-key.ts";
import {
  createLiveSource,
  createMockSource,
  createRecordSource,
  createReplaySource,
} from "./sources.ts";
import type { Clock, DeltaSource } from "./sources.ts";
import type { TokenUsage } from "./provider.ts";
import { runPublishGate } from "./publish-gate.ts";
import { batchBudget, groupBudgetBatches, usesBatchBudget } from "./generation-budget.ts";
import { optimizeBatches } from "./cost-batches.ts";
import { batchPolicy, isFinaleProofOnly, requiresFullReasoning } from "./generation-policy.ts";
import { normalizeTokenUsage, summarizeUsage } from "./usage.ts";
import { isStrictSubset, normalizeCodes, validateLine } from "./validate-line.ts";
import type { GeneratedNode } from "./validate-line.ts";
import {
  checkFillSelfConsistency,
  checkMultiSelfConsistency,
  checkNumberSelfConsistency,
  checkSingleSelfConsistency,
  createDefaultVerifier,
  stripAnswersForVerify,
  toDisputePayload,
  type AnswerVerifier,
  type VerifyFormResult,
} from "./verify.ts";

/** 生成结果的占位版本 id：I2 没有数据库，但契约要求非空字符串。 */
export function placeholderVersionId(requirement: string, model: string): string {
  const hash = replayKey({
    requirement,
    model,
    promptVersion: "version-id",
    schemaVersion: SCHEMA_VERSION,
  });
  return `gen_${hash.slice(0, 16)}`;
}

/**
 * 从需求猜表单类型。R-05 起实现搬进 `@intentform/schema`（澄清层要用同一套词表，
 * 两处各写一份必然漂移），这里保留同名 re-export，调用方不用改。
 */
export { inferFormKind };

export interface GenerateOptions {
  /** 服务端为当前教师建立的短期避重上下文，不接受客户端自填指令。 */
  readonly variation?: {
    readonly variant: number;
    readonly profile: readonly string[];
    readonly similar?: (titles: readonly string[]) => readonly {
      readonly number: number; readonly previous: number; readonly method: string;
    }[];
    readonly finish: (titles: readonly string[]) => readonly number[];
  };
  readonly requirement: string;
  readonly signal?: AbortSignal;
  readonly kind?: FormKind;
  /**
   * 已确认的蓝图（省赛 R-06）。有它才发 `plan` 阶段——蓝图是教师确认后才开始生成，
   * 这个阶段因此是**真实发生**的；没有蓝图时不许在时间线上演出（只发真实事件）。
   */
  readonly blueprint?: FormBlueprint;
  /**
   * 澄清说明（省赛 R-05）：教师补答了几项之后，路由把它压成一句人话传进来。
   * 有值才发那条 `thinking`——没澄清就不许在时间线上演出澄清（只发真实事件）。
   * 它**不影响回放键**：键只认 `requirement` 原文（补答已拼进那一串里）。
   */
  readonly clarifyNote?: string;
  /** P45 答案独立核对开关：仅 `quiz` 生效，通过整表门禁后执行二次盲做核对。 */
  readonly verifyAnswers?: boolean;
}

export interface GeneratorDeps {
  readonly config: LlmRuntimeConfig;
  /** 注入来源（测试用）。不传则按 `config.mode` 选择。 */
  readonly source?: DeltaSource;
  /** 修复实现。不传时 live/record 走真实上游，其余模式不修复。 */
  readonly repair?: RepairHook;
  /** P45 答案独立核对实现。不传时按 `config.mode` 选择默认核对器。 */
  readonly verify?: AnswerVerifier;
  readonly logger?: LlmLogger;
  readonly clock?: Clock;
}

/** 按模式挑来源。非法模式在 `resolveLlmMode()` 那一步就已经抛过了。 */
export function resolveSource(config: LlmRuntimeConfig, clock: Clock = Date.now): DeltaSource {
  switch (config.mode) {
    case "live":
      return createLiveSource(config, { clock });
    case "record":
      return createRecordSource(config, { clock });
    case "replay":
      return createReplaySource(config, { clock });
    case "mock":
      return createMockSource({ clock, chunkDelayMs: 0 });
  }
}

interface AcceptedField {
  readonly index: number;
  readonly node: GeneratedNode;
}

/** 一行校验后的归类结果。 */
type LineOutcome =
  | { readonly kind: "accepted"; readonly field: AcceptedField }
  | { readonly kind: "rejected"; readonly failure: FailedLine };

export interface GenerationSummary {
  readonly fields: number;
  readonly errors: number;
  readonly repairs: number;
  readonly ms: number;
}

export type GeneratedConsistencyOutcome =
  | { readonly status: "consistent"; readonly node: GeneratedNode }
  | { readonly status: "corrected"; readonly node: GeneratedNode; readonly note: string }
  | { readonly status: "conflict"; readonly note: string };

/**
 * 出题阶段高置信自洽检查（#2）：
 * 当测验客观题的 `explanation` 末尾有明确选项或数值结论、却与 `answer` 冲突时，
 * 优先按高置信推导结论纠偏，无法安全纠偏时拦截交由修复环处理。
 */
export function reconcileGeneratedItemConsistency(
  node: GeneratedNode,
  kind: FormKind,
  version: string,
): GeneratedConsistencyOutcome {
  const result = checkGeneratedAnswer(node, kind);
  if (kind !== "quiz" || result.status === "conflict" || result.node.type !== "fill") return result;
  const item = result.node;
  // 纠偏后的答案也必须满足本题原有判分约束，不能把缺正号的答案放进带符号模式。
  if (result.status === "corrected" && item.fillModes && !formItemSchema.safeParse(item).success) {
    return { status: "conflict", note: "推导结论与逐空判分方式不符，请同时复查答案与格式" };
  }
  const major = promptMajor(version);
  if (major < 10 || !item.answer) return result;
  if (item.fillModes) {
    if (major < 11) return result;
    // 只在生成入口按题面校正，保存后的教师设置和既有版本不重算。
    const fillModes = normalizeGeneratedFillModes(item.title,item.answer,item.fillModes);
    if (fillModes.every((mode,i) => mode === item.fillModes?.[i])) return result;
    return { ...result, node:{ ...item, fillModes } };
  }
  const suggest = major >= 11 ? suggestFillModes : suggestLegacyFillModes;
  const fillModes = suggest(item.title, item.answer);
  if (fillModes.every(mode => mode === "text")) return result;
  return { ...result, node: { ...item, fillModes } };
}

function checkGeneratedAnswer(node: GeneratedNode, kind: FormKind): GeneratedConsistencyOutcome {
  if (kind !== "quiz") return { status: "consistent", node };
  switch (node.type) {
    case "single": {
      if (node.answer === undefined || node.explanation === undefined) {
        return { status: "consistent", node };
      }
      const checked = checkSingleSelfConsistency(node.options, node.answer, node.explanation, "generate");
      if (checked.status === "consistent") return { status: "consistent", node };
      if (checked.status === "corrected") {
        return {
          status: "corrected",
          node: { ...node, answer: checked.corrected },
          note: checked.note,
        };
      }
      return { status: "conflict", note: checked.note };
    }
    case "multi": {
      if (node.answer === undefined || node.explanation === undefined) {
        return { status: "consistent", node };
      }
      const checked = checkMultiSelfConsistency(node.options, node.answer, node.explanation, "generate");
      if (checked.status === "consistent") return { status: "consistent", node };
      if (checked.status === "corrected") {
        return {
          status: "corrected",
          node: { ...node, answer: [...checked.corrected] },
          note: checked.note,
        };
      }
      return { status: "conflict", note: checked.note };
    }
    case "fill": {
      if (node.answer === undefined || node.explanation === undefined) {
        return { status: "consistent", node };
      }
      const checked = checkFillSelfConsistency(node.answer, node.explanation, "generate");
      if (checked.status === "consistent") return { status: "consistent", node };
      if (checked.status === "corrected") {
        return {
          status: "corrected",
          node: { ...node, answer: [...checked.corrected] },
          note: checked.note,
        };
      }
      return { status: "conflict", note: checked.note };
    }
    case "number": {
      if (node.answer === undefined || node.explanation === undefined) {
        return { status: "consistent", node };
      }
      const checked = checkNumberSelfConsistency(
        node.answer.value,
        node.answer.tolerance,
        node.explanation,
        "generate",
        node.title,
      );
      if (checked.status === "consistent") return { status: "consistent", node };
      if (checked.status === "corrected") {
        return {
          status: "corrected",
          node: {
            ...node,
            answer: { value: checked.corrected, tolerance: node.answer.tolerance },
          },
          note: checked.note,
        };
      }
      return { status: "conflict", note: checked.note };
    }
    case "short":
    case "scale":
    case "section":
      return { status: "consistent", node };
    default:
      return assertNever(node);
  }
}

/**
 * 核心编排。产出 `SseEventBody`，**最后一个**一定是 `done` 或 `error`。
 *
 * 用异步生成器而不是回调：server 侧要按帧写、测试侧要按序列断言，两者都只需要
 * `for await` 一个循环，不需要自己维护状态机。
 */
export async function* generateForm(
  deps: GeneratorDeps,
  options: GenerateOptions,
): AsyncGenerator<SseEventBody, void, undefined> {
  const logger = deps.logger ?? silentLogger;
  const requirement = options.requirement;
  const kind = options.kind ?? options.blueprint?.kind ?? inferFormKind(requirement);
  const wallClock = deps.clock ?? Date.now;
  // Replay is a recorded artifact, not a live stopwatch. Keep its absolute and
  // aggregate timing fields deterministic so a reviewer can diff two runs
  // directly; the recorded chunk delays still drive the visible field tMs.
  const source = deps.source ?? resolveSource(deps.config, wallClock);
  const clock = source.label === "replay" ? (): number => 0 : wallClock;
  const startedAt = clock();
  let effectiveVersion = deps.config.promptVersion;

  const streamInput: {
    readonly requirement: string;
    readonly startedAt: number;
    readonly signal?: AbortSignal;
    readonly blueprint?: FormBlueprint;
    readonly kind: FormKind;
    readonly verifyAnswers?: boolean;
  } = {
    requirement,
    startedAt,
    ...(options.signal === undefined ? {} : { signal: options.signal }),
    ...(options.blueprint === undefined ? {} : { blueprint: options.blueprint }),
    kind,
    ...(options.verifyAnswers === true ? { verifyAnswers: true } : {}),
  };

  yield { type: "phase", phase: "understand", ts: clock() };
  yield {
    type: "thinking",
    kind: "summary",
    delta: `读取需求：${String(requirement.length)} 字，判定为 ${kind === "quiz" ? "考卷" : "问卷"}`,
  };
  if (options.clarifyNote !== undefined && options.clarifyNote !== "") {
    // 真实发生过：教师在生成前补答了这些槽位。事件类型不新增，仍走 thinking。
    yield { type: "thinking", kind: "summary", delta: options.clarifyNote };
  }
  if (options.blueprint !== undefined) {
    yield { type: "phase", phase: "plan", ts: clock() };
    yield {
      type: "thinking",
      kind: "summary",
      delta: `蓝图已确认：${summarizeBlueprint(options.blueprint)}`,
    };
  }
  yield { type: "thinking", kind: "summary", delta: `按 ${source.label} 模式开始生成` };
  yield { type: "phase", phase: "generate", ts: clock() };

  const fields: AcceptedField[] = [];
  const failures: FailedLine[] = [];
  const seenIds = new Set<string>();
  const splitter = new LineSplitter();
  const usageCalls: (TokenUsage | undefined)[] = [];
  let slot = 0;
  let repairs = 0;

  const acceptLine = (raw: string, explicitSlot?: number): LineOutcome => {
    const targetIndex = explicitSlot ?? slot;
    if (fields.length >= LIMITS.fieldsMax) {
      return {
        kind: "rejected",
        failure: {
          index: targetIndex,
          id: "",
          raw: raw.slice(0, LIMITS.rawLineMax),
          codes: normalizeCodes(["E_SCHEMA_SHAPE"]),
          detail: `超过单表单节点上限 ${String(LIMITS.fieldsMax)}`,
        },
      };
    }
    const outcome = validateLine(raw, { seenIds, kind, compactExplanation: promptMajor(effectiveVersion) >= 14, compactTitle: promptMajor(effectiveVersion) >= 16 });
    if (outcome.ok) {
      // live / record / replay / mock 四模式执行完全一致的自洽规则，杜绝 record 与 replay 结果分叉（#3）。
      const reconciled = reconcileGeneratedItemConsistency(outcome.node, kind, effectiveVersion);
      if (reconciled.status === "corrected") {
        logger("info", "reconciled generated answer with explanation", `${outcome.id}: ${reconciled.note}`);
      } else if (reconciled.status === "conflict") {
        logger("warn", "rejected self-contradictory generated item", `${outcome.id}: ${reconciled.note}`);
        const failure: FailedLine = {
          index: targetIndex,
          id: outcome.id,
          raw: raw.slice(0, LIMITS.rawLineMax),
          codes: normalizeCodes(["E_ANSWER_NOT_IN_OPTIONS"]),
          detail: reconciled.note,
        };
        failures.push(failure);
        if (explicitSlot === undefined) slot += 1;
        return { kind: "rejected", failure };
      }
      seenIds.add(outcome.id);
      const field: AcceptedField = { index: targetIndex, node: reconciled.node };
      fields.push(field);
      if (explicitSlot === undefined) slot += 1;
      return { kind: "accepted", field };
    }
    const failure: FailedLine = {
      index: targetIndex,
      id: outcome.id,
      raw: outcome.raw,
      codes: outcome.codes,
      detail: outcome.detail,
    };
    failures.push(failure);
    if (explicitSlot === undefined) slot += 1;
    return { kind: "rejected", failure };
  };

  const basePlan: BlueprintBatchPlan | null = shouldUseParallelBatches(
    source.label,
    kind,
    options.blueprint,
  )
    ? planBlueprintBatches(options.blueprint)
    : null;

  const major = promptMajor(deps.config.promptVersion);
  const v14 = major >= 14 && source.label === "live" && kind === "quiz";
  const variation = v14 ? options.variation : undefined;
  const practice = practiceScope(options.blueprint,requirement,major);
  const diversity = (targets?: readonly BlueprintItemSpec[]) => {
    if (practice.all || !variation || (!variation.variant && !variation.profile.length)) return "";
    if (major>=21 && targets?.length) return previousTopics(variation.profile,targets.filter(t=>!practice.includes(t.number)));
    if (practice.any) return "";
    return diversityInstruction(variation.profile,variation.variant,major>=16);
  };
  const paperText = requirement + "\n" + (options.blueprint?.styleNotes ?? "");
  const protect = v14 && requiresFullReasoning(paperText);
  const scoped = protect && major >= 19 && basePlan !== null && usesBatchBudget(deps.config) &&
    isFinaleProofOnly(paperText,basePlan);
  const allLow = v14 && basePlan?.batches.every(({entries}) =>
    batchPolicy(deps.config, entries, 1, false, true).reducedBatch);
  const budgeted = v14 && major >= 15 && (!protect || scoped) && usesBatchBudget(deps.config);
  const optimized = basePlan && major >= 13 && !allLow
    ? optimizeBatches(basePlan, deps.config)
    : basePlan;
  const parallelPlan = budgeted && basePlan && optimized
    ? groupBudgetBatches(basePlan, optimized, deps.config) : optimized;
  // 每次付费生成共享一个计数。发起请求前占位，上游不回 usage 也会消耗一次。
  const paid = source.label === "live" || source.label === "record";
  const callLimit = paid ? deps.config.generationCallLimit : undefined;
  const outOfBudget = () => callLimit !== undefined && usageCalls.length >= callLimit;
  const parallelBatchFailures: { readonly batchIndex: number; readonly error: unknown }[] = [];
  let parallelAllEntries: readonly PlannedBatchItem[] = [];
  let parallelEntryBySlot = new Map<number, PlannedBatchItem>();

  const checkBatchSpecCompliance = (
    node: GeneratedNode,
    spec: BlueprintItemSpec,
  ): { readonly codes: readonly ErrorCode[]; readonly details: readonly string[] } => {
    const codes: ErrorCode[] = [];
    const details: string[] = [];
    if (node.type !== spec.type) {
      codes.push("E_SCHEMA_SHAPE");
      details.push(`题型应为 ${spec.type}，实际返回 ${node.type}`);
    }
    if (node.type !== "section" && node.type !== "scale") {
      if (node.score !== spec.score) {
        codes.push("E_SCORE_SUM");
        details.push(`分值应为 ${String(spec.score)}，实际返回 ${String(node.score ?? 0)}`);
      }
      if (node.knowledgePoint !== spec.knowledgePoint) {
        codes.push("E_KP_UNKNOWN");
        details.push(
          `主考点 knowledgePoint 应为 "${spec.knowledgePoint}"，实际返回 "${node.knowledgePoint ?? "(空)"}"`,
        );
      }
    }
    return { codes: normalizeCodes(codes), details };
  };

  try {
    if (parallelPlan !== null) {
      if (callLimit!==undefined && parallelPlan.batches.length>callLimit) {
        throw new LlmError("llm_config","首轮至少需要 "+parallelPlan.batches.length+" 次分批请求，超过设置的上限 "+callLimit+" 次，尚未调用出题模型。");
      }
      // B1：live 模式下长卷按蓝图拆成 2–4 批并行生成；分节头由编排器按蓝图确定性落位，
      // 各批次题目按服务端指定的唯一目标 ID 精确回槽，严格共享最多 2 次尝试预算。
      yield {
        type: "thinking",
        kind: "summary",
        delta: `蓝图共 ${String(parallelPlan.blueprint.totalCount)} 题，已按 ${String(parallelPlan.batches.length)} 批并行生成以缩短耗时`,
      };
      for (const section of parallelPlan.sections) {
        seenIds.add(section.node.id);
        fields.push({ index: section.slotIndex, node: section.node });
        yield {
          type: "field",
          index: section.slotIndex,
          node: section.node,
          tMs: Math.max(0, clock() - startedAt),
        };
      }
      slot = parallelPlan.totalSlots;

      const allEntries = parallelPlan.batches.flatMap((batch) => batch.entries);
      parallelAllEntries = allEntries;
      parallelEntryBySlot = new Map(allEntries.map((entry) => [entry.slotIndex, entry] as const));
      const allReservedIds = new Set(allEntries.map((entry) => entry.recommendedId));
      const queue = new AsyncEventQueue<SseEventBody>();

      const batchController = new AbortController();
      const onOuterAbort = (): void => {
        batchController.abort();
      };
      if (options.signal?.aborted === true) {
        batchController.abort();
      } else {
        options.signal?.addEventListener("abort", onOuterAbort, { once: true });
      }

      const validateBatchTargetLine = (
        raw: string,
        entry: PlannedBatchItem,
      ):
        | { readonly kind: "accepted"; readonly field: AcceptedField }
        | { readonly kind: "rejected"; readonly failure: FailedLine } => {
        if (fields.length >= LIMITS.fieldsMax) {
          return {
            kind: "rejected",
            failure: {
              index: entry.slotIndex,
              id: entry.recommendedId,
              raw: raw.slice(0, LIMITS.rawLineMax),
              codes: normalizeCodes(["E_SCHEMA_SHAPE"]),
              detail: `超过单表单节点上限 ${String(LIMITS.fieldsMax)}`,
            },
          };
        }
        const outcome = validateLine(raw, { seenIds, kind, compactExplanation: promptMajor(effectiveVersion) >= 14, compactTitle: promptMajor(effectiveVersion) >= 16 });
        if (!outcome.ok) {
          return {
            kind: "rejected",
            failure: {
              index: entry.slotIndex,
              id: entry.recommendedId,
              raw: outcome.raw,
              codes: outcome.codes,
              detail: outcome.detail,
            },
          };
        }
        const specCompliance = checkBatchSpecCompliance(outcome.node, entry.spec);
        if (specCompliance.codes.length > 0) {
          return {
            kind: "rejected",
            failure: {
              index: entry.slotIndex,
              id: entry.recommendedId,
              raw: raw.slice(0, LIMITS.rawLineMax),
              codes: specCompliance.codes,
              detail: specCompliance.details.join("；"),
            },
          };
        }
        const reconciled = reconcileGeneratedItemConsistency(outcome.node, kind, effectiveVersion);
        if (reconciled.status === "conflict") {
          logger("warn", "rejected self-contradictory generated item", `${outcome.id}: ${reconciled.note}`);
          return {
            kind: "rejected",
            failure: {
              index: entry.slotIndex,
              id: entry.recommendedId,
              raw: raw.slice(0, LIMITS.rawLineMax),
              codes: normalizeCodes(["E_ANSWER_NOT_IN_OPTIONS"]),
              detail: reconciled.note,
            },
          };
        }
        if (reconciled.status === "corrected") {
          logger("info", "reconciled generated answer with explanation", `${outcome.id}: ${reconciled.note}`);
        }
        seenIds.add(reconciled.node.id);
        const field: AcceptedField = { index: entry.slotIndex, node: reconciled.node };
        fields.push(field);
        return { kind: "accepted", field };
      };

      const runSingleBatch = async (batch: GenerationBatch): Promise<void> => {
        const batchEntryById = new Map<string, PlannedBatchItem>(
          batch.entries.map((entry) => [entry.recommendedId, entry] as const),
        );
        const filledSlots = new Set<number>();
        const lastFailureBySlot = new Map<number, FailedLine>();
        const producedTitles: string[] = [];
        let retryFeedback: string | undefined;
        let lengthLimited = false;

        for (const attempt of [1, 2] as const) {
          const remaining = batch.entries.filter((entry) => !filledSlots.has(entry.slotIndex));
          if (remaining.length === 0) break;
          if (batchController.signal.aborted) break;

          if (outOfBudget()) break;
          // 若仅压轴要求证明，只有整批都符合精简条件的客观题才改变档位。
          const keep = protect && (!scoped || !batchPolicy(deps.config,remaining,1,false,true).reducedBatch);
          const policy = batchPolicy(keep ? { ...deps.config, costMode: "full" } : deps.config,
            remaining, attempt, lengthLimited, v14);
          const budget = budgeted && !keep ? batchBudget(deps.config, remaining, attempt, lengthLimited) : undefined;
          const batchMessages = buildBatchMessages({
            compactPrompt: major >= 16 && budget !== undefined,
            // 仅裁掉压轴首轮用不到的题型和例题。keep、policy 和 budget 照旧保护证明与重试。
            focusedProof: major>=22 && scoped && keep && attempt===1 &&
              deps.config.costMode==="standard" && deps.config.reasoningEffort==="low",
            variant: variation?.variant ?? 0,
            requirement,
            blueprint: parallelPlan.blueprint,
            entries: remaining,
            batchIndex: batch.batchIndex,
            totalBatches: parallelPlan.batches.length,
            allEntries,
            promptVersion: deps.config.promptVersion,
            ...(producedTitles.length === 0 ? {} : { existingTitles: producedTitles }),
            ...(retryFeedback === undefined ? {} : { retryFeedback }),
          });
          const instruction = [policy.instruction, diversity(remaining.map(e=>e.spec))].filter(Boolean).join("\n");
          const batchSplitter = new LineSplitter();
          const attemptIssues: string[] = [];

          const handleRawLine = (rawLine: string, tMs: number): void => {
            if (rawLine.trim() === "") return;
            const currentRemaining = batch.entries.filter(
              (entry) => !filledSlots.has(entry.slotIndex),
            );
            if (currentRemaining.length === 0) return;

            const routed = resolveBatchLineTarget(rawLine, {
              remainingEntries: currentRemaining,
              batchEntryById,
              filledSlots,
              allReservedIds,
            });
            if (routed.kind === "skip_section") return;
            if (routed.kind === "rejected") {
              attemptIssues.push(routed.reason);
              if (routed.entry !== undefined) {
                lastFailureBySlot.set(routed.entry.slotIndex, {
                  index: routed.entry.slotIndex,
                  id: routed.entry.recommendedId,
                  raw: rawLine.slice(0, LIMITS.rawLineMax),
                  codes: normalizeCodes(["E_SCHEMA_SHAPE"]),
                  detail: routed.reason,
                });
              }
              return;
            }

            const outcome = validateBatchTargetLine(routed.raw, routed.entry);
            if (outcome.kind === "accepted") {
              filledSlots.add(routed.entry.slotIndex);
              lastFailureBySlot.delete(routed.entry.slotIndex);
              producedTitles.push(outcome.field.node.title.slice(0, 80));
              queue.push({
                type: "field",
                index: outcome.field.index,
                node: outcome.field.node,
                tMs,
              });
            } else {
              lastFailureBySlot.set(routed.entry.slotIndex, outcome.failure);
              attemptIssues.push(`${routed.entry.recommendedId}: ${outcome.failure.detail}`);
            }
          };

          let attemptError: unknown;
          let attemptUsage: TokenUsage | undefined;
          const usageSlot = usageCalls.length;
          usageCalls.push(undefined);
          try {
            for await (const delta of source.stream({
              ...streamInput,
              reasoningEffort: policy.reasoningEffort,
              ...(policy.disableThinking ? { disableThinking: true } : {}),
              ...budget,
              messages: instruction ? batchMessages.map(message=>message.role==="system"
                ? {...message,content:message.content+"\n"+instruction} : message) : batchMessages,
              signal: batchController.signal,
            })) {
              if (delta.kind === "meta") continue;
              if (delta.kind === "usage") {
                const validUsage = normalizeTokenUsage(delta.usage);
                if (validUsage !== undefined) attemptUsage = validUsage;
                continue;
              }
              for (const line of batchSplitter.push(delta.delta)) {
                handleRawLine(line, delta.tMs);
              }
            }
            for (const line of batchSplitter.flush()) {
              handleRawLine(line, Math.max(0, clock() - startedAt));
            }
          } catch (error) {
            attemptError = error;
          }
          usageCalls[usageSlot] = attemptUsage;

          if (attemptError !== undefined) {
            if (
              options.signal?.aborted === true ||
              (attemptError instanceof LlmError &&
                (attemptError.code === "llm_cancelled" || attemptError.code === "llm_config"))
            ) {
              parallelBatchFailures.push({ batchIndex: batch.batchIndex, error: attemptError });
              batchController.abort();
              return;
            }
            // 流可能在完整 JSON 的末尾、下一次换行前断开。只处理已闭合的对象，
            // 半行不可送入修复环，更不能在槽位上盖过已接收的题。
            for (const tail of batchSplitter.flush()) {
              if (tail.trimEnd().endsWith("}") && validateLine(tail, { kind, compactExplanation: major >= 14, compactTitle: major >= 16 }).ok) {
                handleRawLine(tail, Math.max(0, clock() - startedAt));
              }
            }
            const stillMissing = batch.entries.filter((entry) => !filledSlots.has(entry.slotIndex));
            lengthLimited = attemptError instanceof LlmError && attemptError.detail?.includes("finish_reason=length") === true;
            if (lengthLimited && budget && major >= 16 && stillMissing.length === 0) {
              // 所有目标均已逐行校验。只消除末尾触顶的误报，后续照常执行整卷门禁。
              queue.push({ type: "thinking", kind: "summary",
                delta: "第 " + String(batch.batchIndex + 1) + " 批达到输出上限，所有目标题已完整落位，继续整卷校验。" });
              break;
            }
            if (lengthLimited && budget && stillMissing.length > 0 && (filledSlots.size === 0 || attempt === 2)) {
              // 首轮全空或补题仍截断时，保留坏行反馈，但不再把它交给公共修复链付费重做。
              for (const failure of lastFailureBySlot.values()) queue.push(fieldErrorEvent(failure));
              lastFailureBySlot.clear();
              queue.push({ type: "thinking", kind: "summary",
                delta: "第 " + String(batch.batchIndex + 1) + " 批已用完输出预算，仍缺 " +
                  String(stillMissing.length) + " 题，停止自动重试，可单独补题。" });
              parallelBatchFailures.push({ batchIndex: batch.batchIndex, error: attemptError });
              break;
            }
            if (!outOfBudget() && attempt === 1 && stillMissing.length > 0 && !batchController.signal.aborted) {
              const reason = lengthLimited ? "模型达到长度上限，请缩短推导，保留关键检验与完整评分点" : "请求中断";
              retryFeedback = `上一轮请求中断（${reason}），请仅补齐：${stillMissing.map((entry) => `第 ${String(entry.spec.number)} 题→${entry.recommendedId}`).join("、")}`;
              queue.push({
                type: "thinking",
                kind: "summary",
                delta: `第 ${String(batch.batchIndex + 1)} 批${lengthLimited ? "输出被截断" : "请求波动"}，正在单独重试剩余 ${String(stillMissing.length)} 题…`,
              });
              continue;
            }
            parallelBatchFailures.push({ batchIndex: batch.batchIndex, error: attemptError });
            break;
          }

          const stillMissing = batch.entries.filter((entry) => !filledSlots.has(entry.slotIndex));
          if (stillMissing.length === 0) break;

          if (!outOfBudget() && attempt === 1 && !batchController.signal.aborted) {
            retryFeedback =
              attemptIssues.length > 0
                ? `${attemptIssues.slice(0, 4).join("；")}；请仅补齐：${stillMissing.map((entry) => `第 ${String(entry.spec.number)} 题→${entry.recommendedId}`).join("、")}`
                : `仍有 ${String(stillMissing.length)} 题未产出，请严格按指定 id 补齐：${stillMissing.map((entry) => `第 ${String(entry.spec.number)} 题→${entry.recommendedId}`).join("、")}`;
            queue.push({
              type: "thinking",
              kind: "summary",
              delta: `第 ${String(batch.batchIndex + 1)} 批尚有 ${String(stillMissing.length)} 题未落位，正在单独补齐该批剩余题目…`,
            });
            continue;
          }
          break;
        }

        // 两轮尝试结束后，把仍未落位但有明确坏行记录的目标交给公共 repair 阶段做最后修复。
        for (const entry of batch.entries) {
          if (filledSlots.has(entry.slotIndex)) continue;
          const failure = lastFailureBySlot.get(entry.slotIndex);
          if (failure !== undefined) {
            failures.push(failure);
            queue.push(fieldErrorEvent(failure));
          }
        }
      };

      const workersDone = Promise.all(
        parallelPlan.batches.map((batch) => runSingleBatch(batch)),
      ).finally(() => {
        options.signal?.removeEventListener("abort", onOuterAbort);
        queue.close();
      });

      try {
        for await (const event of queue) {
          yield event;
        }
      } finally {
        batchController.abort();
        queue.close();
        await workersDone;
      }

      if (options.signal?.aborted === true) {
        throw new LlmError("llm_cancelled", "生成已被取消");
      }
      const fatalFailure = parallelBatchFailures.find(
        (entry) =>
          entry.error instanceof LlmError &&
          (entry.error.code === "llm_cancelled" || entry.error.code === "llm_config"),
      );
      if (fatalFailure !== undefined) {
        throw fatalFailure.error;
      }
      const generatedQuestionsBeforeRepair = fields.filter(
        (field) => field.node.type !== "section",
      ).length;
      if (
        parallelBatchFailures.length > 0 &&
        generatedQuestionsBeforeRepair === 0 &&
        failures.length === 0
      ) {
        throw parallelBatchFailures[0]?.error;
      }
    } else {
      let callUsage: TokenUsage | undefined;
      const usageSlot = usageCalls.length;
      usageCalls.push(undefined);
      try {
        // 短卷只有在逐题规格齐全且全批安全时调整，未绑定题号不点名压缩。
        const bp = options.blueprint;
        const entries = v14 && !protect && bp?.items && bp.items.length === bp.totalCount
          ? bp.items.map((spec, i) => ({ spec, slotIndex: i,
            sectionTitle: bp.sections[spec.section - 1]?.title ?? "", recommendedId: String(spec.number),
          })) : undefined;
        const single = entries ? batchPolicy(deps.config, entries, 1, false, true) : undefined;
        const budget = budgeted && entries ? batchBudget(deps.config, entries, 1) : undefined;
        const instruction = [single?.reducedBatch ? single.instruction : "", diversity(bp?.items)].filter(Boolean).join("\n");
        const request = instruction || budget || (major>=21 && variation?.variant) ? {
          ...streamInput,
          ...(single?.reducedBatch ? { reasoningEffort: single.reasoningEffort } : {}),
          ...(single?.disableThinking ? { disableThinking: true } : {}),
          ...budget,
          messages: buildMessages(requirement, deps.config.promptVersion, bp, variation?.variant).map(message =>
            instruction && message.role === "system" ? { ...message, content: message.content + "\n" + instruction } : message),
        } : streamInput;
        for await (const delta of source.stream(request)) {
          if (delta.kind === "meta") {
            effectiveVersion = delta.promptVersion;
            // 旧版本录像被兼容读取时如实说明：这次是旧提示词的输出，不含新能力。
            if (delta.promptVersion !== deps.config.promptVersion) {
              logger(
                "warn",
                "replay hit a legacy prompt version",
                `${delta.promptVersion} -> ${deps.config.promptVersion}`,
              );
              const scopeNote =
                delta.legacyUnblueprinted === true ? "（未绑定蓝图指纹）" : "";
              yield {
                type: "thinking",
                kind: "summary",
                delta: `回放说明：本机录制的是 ${delta.promptVersion}${scopeNote}，当前提示词是 ${deps.config.promptVersion}；本次按旧录像原样回放，不含新提示词的能力`,
              };
            }
            continue;
          }
          if (delta.kind === "usage") {
            const validUsage = normalizeTokenUsage(delta.usage);
            if (validUsage !== undefined) callUsage = validUsage;
            continue;
          }
          for (const line of splitter.push(delta.delta)) {
            if (line.trim() === "") continue;
            const outcome = acceptLine(line);
            if (outcome.kind === "accepted") {
              yield {
                type: "field",
                index: outcome.field.index,
                node: outcome.field.node,
                tMs: delta.tMs,
              };
            } else {
              yield fieldErrorEvent(outcome.failure);
            }
          }
        }
        for (const line of splitter.flush()) {
          if (line.trim() === "") continue;
          const outcome = acceptLine(line);
          if (outcome.kind === "accepted") {
            yield { type: "field", index: outcome.field.index, node: outcome.field.node, tMs: clock() - startedAt };
          } else {
            yield fieldErrorEvent(outcome.failure);
          }
        }
      } finally {
        usageCalls[usageSlot] = callUsage;
      }
    }

    yield { type: "phase", phase: "validate", ts: clock() };
    yield {
      type: "thinking",
      kind: "summary",
      delta: `校验完成：${String(fields.length)} 个节点通过，${String(failures.length)} 行失败`,
    };

    if (failures.length > 0) {
      yield { type: "phase", phase: "repair", ts: clock() };
      const repair = deps.repair ?? defaultRepairFor({
        ...deps.config, promptVersion: effectiveVersion,
        ...(budgeted && parallelPlan && failures.length <= 2
          ? { maxTokens: Math.min(deps.config.maxTokens, 4096), reasoningEffort: "low" as const } : {}),
      });
      let pending = failures.slice();
      for (const round of [1, 2] as const) {
        if (pending.length === 0 || outOfBudget()) break;
        let replacements: readonly string[];
        try {
          options.signal?.throwIfAborted();
          const slotIndex=usageCalls.length;
          if (paid) usageCalls.push(undefined);
          replacements = await repair({
            ...(paid ? {onUsage:(usage:TokenUsage)=>{ usageCalls[slotIndex]=usage; }} : {}),
            requirement, round, lines: pending,
            ...(options.signal === undefined ? {} : { signal: options.signal }),
          });
          options.signal?.throwIfAborted();
        } catch (error) {
          if (options.signal?.aborted || (error instanceof LlmError && error.code === "llm_cancelled")) {
            throw new LlmError("llm_cancelled", "生成已被取消");
          }
          logger("warn", "repair hook failed", error instanceof Error ? error.message : String(error));
          break;
        }
        if (replacements.length === 0) break;

        // 只重试本轮错误集合严格收缩的行。按原槽位记账，不用重复或空 id 删除其他行。
        const retry: FailedLine[] = [];
        const candidates = new Map<string, string>();
        for (const line of replacements) {
          const { id } = validateLine(line);
          if (id && !candidates.has(id)) candidates.set(id, line);
        }
        for (const failure of pending) {
          const replacement = fields.length < LIMITS.fieldsMax ? candidates.get(failure.id) : undefined;
          candidates.delete(failure.id);
          const replacementOutcome =
            replacement === undefined ? undefined : validateLine(replacement, { seenIds, kind, compactExplanation: promptMajor(effectiveVersion) >= 14, compactTitle: promptMajor(effectiveVersion) >= 16 });
          const replacementReconciled =
            replacementOutcome !== undefined && replacementOutcome.ok
              ? reconcileGeneratedItemConsistency(replacementOutcome.node, kind, effectiveVersion)
              : undefined;
          const parallelTarget = parallelEntryBySlot.get(failure.index);
          const replacementSpecCompliance =
            parallelTarget !== undefined &&
            replacementOutcome !== undefined &&
            replacementOutcome.ok &&
            replacementReconciled !== undefined &&
            replacementReconciled.status !== "conflict"
              ? checkBatchSpecCompliance(replacementReconciled.node, parallelTarget.spec)
              : undefined;
          const afterCodes: readonly ErrorCode[] =
            replacementOutcome === undefined
              ? failure.codes
              : !replacementOutcome.ok
                ? replacementOutcome.codes
                : replacementReconciled?.status === "conflict"
                  ? normalizeCodes(["E_ANSWER_NOT_IN_OPTIONS"])
                  : replacementSpecCompliance !== undefined && replacementSpecCompliance.codes.length > 0
                    ? replacementSpecCompliance.codes
                    : [];
          const reduced = isStrictSubset(afterCodes, failure.codes);
          const fixed = reduced && afterCodes.length === 0;
          const slotIndex = failures.indexOf(failure);
          if (fixed && replacementOutcome?.ok && replacementReconciled && replacementReconciled.status !== "conflict") {
            seenIds.add(replacementOutcome.id);
            const field: AcceptedField = { index: failure.index, node: replacementReconciled.node };
            fields.push(field);
            repairs += 1;
            failures.splice(slotIndex, 1);
            yield { type: "field", index: field.index, node: field.node, tMs: clock() - startedAt };
          } else if (reduced && replacement && replacementOutcome) {
            const partial: FailedLine = {
              ...failure, codes: normalizeCodes(afterCodes), raw: replacement.slice(0, LIMITS.rawLineMax),
              detail: !replacementOutcome.ok ? replacementOutcome.detail
                : replacementReconciled?.status === "conflict" ? replacementReconciled.note
                : (replacementSpecCompliance?.details ?? []).join("；"),
            };
            failures[slotIndex] = partial;
            retry.push(partial);
          }
          yield {
            type: "repair",
            id: failure.id === "" ? `line_${String(failure.index)}` : failure.id,
            round,
            codesBefore: [...failure.codes],
            codesAfter: [...normalizeCodes(afterCodes)],
            status: fixed ? "fixed" : "failed",
          };
        }
        pending = retry;
      }
    }

    // 恢复原始槽位顺序：修复环补回的题必须回到失败前的原位，绝不追加到卷尾导致同考点题目互换规格。
    fields.sort((left, right) => left.index - right.index);

    if (parallelPlan === null && failures.length > 0 && outOfBudget()) {
      const kept = fields.filter(field => field.node.type !== "section").length;
      throw new LlmError("llm_invalid_output",
        `已达到本次出题请求上限，仍有 ${failures.length} 行未通过校验，已保留 ${kept} 道题。`);
    }

    // B1 完整性门禁（P1-1）：并发拆批在公共修复环结束后，必须核对所有预分配槽位全部落位；
    // 仍有缺失槽位或批次失败时绝不发 done，而是明确报错并保留已流出的全部题目供一键补齐。
    if (parallelPlan !== null) {
      const filledSlotIndices = new Set(fields.map((field) => field.index));
      const missingEntries = parallelAllEntries.filter(
        (entry) => !filledSlotIndices.has(entry.slotIndex),
      );
      if (missingEntries.length > 0 || parallelBatchFailures.length > 0) {
        const generatedQuestions = fields.filter((field) => field.node.type !== "section").length;
        const firstFailure = parallelBatchFailures[0]?.error;
        if (generatedQuestions === 0 && firstFailure !== undefined) {
          throw firstFailure;
        }
        const missingLabel =
          missingEntries.length > 0
            ? `缺失第 ${missingEntries.map((entry) => String(entry.spec.number)).join("、")} 题`
            : "部分批次返回异常";
        const reasonSuffix = outOfBudget() && missingEntries.length ? "，已达到分批出题请求上限" :
          firstFailure instanceof Error ? `：${firstFailure.message}` : "";
        throw new LlmError(
          firstFailure instanceof LlmError ? firstFailure.code : "llm_invalid_output",
          `部分批次未完全生成（已保留 ${String(generatedQuestions)}/${String(parallelPlan.blueprint.totalCount)} 题，${missingLabel}，可点击「补齐缺题」单独补全）${reasonSuffix}`,
          {
            detail: `missing=[${missingEntries.map((entry) => entry.recommendedId).join(",")}] failedBatches=[${parallelBatchFailures.map((entry) => String(entry.batchIndex + 1)).join(",")}]`,
            ...(firstFailure === undefined ? {} : { cause: firstFailure }),
          },
        );
      }
    }

    // 整表门禁（《计划 v3.0》§2.5）：逐行合法的节点拼起来未必是一份能发的表。
    // 不通过就**不发 `done`**（§3.6）——发布一个带错答案的整表，比报错更伤用户。
    const gate = runPublishGate(fields, kind);
    if (!gate.ok) {
      for (const itemError of gate.itemErrors) {
        yield {
          type: "field_error",
          index: itemError.index,
          id: itemError.id,
          codes: [...itemError.codes],
          raw: itemError.raw,
        };
      }
      const problems = [
        ...gate.itemErrors.map(
          (itemError) => `${itemError.id}: ${itemError.codes.join("/")}`,
        ),
        ...gate.formErrors.map((error) => `${error.path}: ${error.code}`),
      ];
      throw new LlmError("llm_invalid_output", "整表校验未通过，已停止发布；请按提示修正后重试", {
        detail: `rejected ${String(failures.length)} lines; gate: ${problems.join(" | ")}`,
      });
    }

    if (options.blueprint !== undefined) {
      // 蓝图 vs 成品：真实发生的偏差，写进时间线。数与判定都在 schema 的纯函数里，
      // eval 报告用的是同一份口径。
      // 题量按**题目**算（分节不算），与蓝图的 totalCount 同一口径。
      const itemCount = fields.filter((field) => field.node.type !== "section").length;
      const deviation = compareWithBlueprint(options.blueprint, {
        items: fields.map((field) => field.node),
        totalScore: fields.reduce(
          (sum, field) => sum + ("score" in field.node ? (field.node.score ?? 0) : 0),
          0,
        ),
        objectives: options.blueprint.knowledgePoints.map((point) => ({ id: point.id, name: point.name })),
      });
      // 偏差不能只说「有偏差」：分节错位（解答题里混进填空题）与配额缺失要指名到题，
      // 否则教师只能从头翻整份卷子。
      const notes: string[] = [];
      if (deviation.sectionMismatches.length > 0) {
        notes.push(
          `分节题量：${deviation.sectionMismatches
            .slice(0, 4)
            .map((item) => `「${item.title}」计划 ${String(item.planned)} 题、实际 ${String(item.actual)} 题`)
            .join("；")}`,
        );
      }
      if (deviation.sectionTypeMismatches.length > 0) {
        notes.push(
          `分节题型：${deviation.sectionTypeMismatches
            .slice(0, 4)
            .map(
              (item) =>
                `「${item.section}」里的 ${item.itemId} 是${FIELD_TYPE_LABELS[item.type]}，该节应为${item.expected
                  .map((type) => FIELD_TYPE_LABELS[type])
                  .join("/")}`,
            )
            .join("；")}`,
        );
      }
      if (deviation.quotaMismatches.length > 0) {
        notes.push(
          `配额：${deviation.quotaMismatches
            .slice(0, 4)
            .map(
              (item) =>
                `${item.knowledgePoint} · ${FIELD_TYPE_LABELS[item.type]} 计划 ${String(item.planned)} 道、实际 ${String(item.actual)} 道`,
            )
            .join("；")}`,
        );
      }
      // 逐题规格：按题号 + 字段 id 点名，教师据此直接改那一题，而不是通读整卷。
      if (deviation.itemMismatches.length > 0) {
        notes.push(
          `逐题：${deviation.itemMismatches
            .slice(0, 4)
            .map(
              (item) =>
                `第 ${String(item.number)} 题${item.missing ? "（缺）" : `（${item.itemId}）`}${item.reasons.join("、")}`,
            )
            .join("；")}${deviation.itemMismatches.length > 4 ? ` 等 ${String(deviation.itemMismatches.length)} 题` : ""}`,
        );
      }
      yield {
        type: "thinking",
        kind: "summary",
        delta: `蓝图对照：题量 ${String(options.blueprint.totalCount)} → ${String(itemCount)}（差 ${String(deviation.countDelta)}）；总分差 ${String(deviation.scoreDelta)}${notes.length === 0 ? "" : `；${notes.join("；")}`}；${deviation.isExact ? "题型、知识点与分节完全对上" : "结构与蓝图有偏差"}`,
      };
    }

    if (options.verifyAnswers === true && kind === "quiz") {
      yield { type: "phase", phase: "verify", ts: clock() };
      const items = fields.map((field) => field.node);
      const verifySlot=usageCalls.length;
      const verifier =
        deps.verify ??
        createDefaultVerifier(deps.config, {
          clock: wallClock,
          ...(source.label==="live" ? {onUsage:(usage:TokenUsage|undefined)=>{usageCalls[verifySlot]=usage;}} : {}),
          logger,
        });

      let verification: VerifyFormResult;
      try {
        verification = await verifier(
          items,
          options.signal === undefined ? undefined : { signal: options.signal },
        );
      } catch (error) {
        // replay 未命中/配置错误与用户取消必须显式外抛，绝不静默伪造核对通过或回落 mock。
        if (
          (error instanceof LlmError &&
            (error.code === "llm_config" || error.code === "llm_cancelled")) ||
          options.signal?.aborted === true
        ) {
          throw error;
        }
        logger(
          "warn",
          "answer verification failed",
          error instanceof Error ? error.message : String(error),
        );
        const blindItems = stripAnswersForVerify(items);
        verification = {
          results: blindItems.map((item) => ({
            id: item.id,
            itemType: item.type,
            verdict: "unsure" as const,
          })),
          summary: {
            total: blindItems.length,
            agree: 0,
            disagree: 0,
            unsure: blindItems.length,
          },
        };
      }

      const fieldById = new Map<string, AcceptedField>(
        fields.map((field) => [field.node.id, field]),
      );
      for (const result of verification.results) {
        if (result.verdict !== "disagree") continue;
        const field = fieldById.get(result.id);
        if (field === undefined) continue;
        const payload = toDisputePayload(result);
        yield {
          type: "field_error",
          index: field.index,
          id: field.node.id,
          codes: ["E_ANSWER_DISPUTED"],
          raw: serializeDisputePayload(payload),
        };
      }
      yield {
        type: "thinking",
        kind: "summary",
        delta: formatVerifySummary(verification.summary),
      };
    }

    if (variation && !options.signal?.aborted && failures.length === 0) {
      const titles = fields.filter(field=>field.node.type!=="section").map(field=>field.node.title);
      if (titles.length && (!options.blueprint || titles.length === options.blueprint.totalCount)) {
        const repeated = variation.finish(titles).filter(number=>!practice.includes(number));
        if (repeated.length) yield { type:"thinking", kind:"summary",
          delta:"第 "+repeated.join("、")+" 题与上一份同考点试卷的题干相同或仅数值不同，请核对是否需要换题。" };
        if (major>=21 && !practice.all && variation.similar) {
          const pairs=variation.similar(titles).filter(p=>!practice.includes(p.number)&&!repeated.includes(p.number));
          if (pairs.length) yield { type:"thinking", kind:"summary",
            delta:"与上一份同考点试卷的设问相近（本卷→上卷）"+pairs.map(p=>
              "第 "+p.number+" 题→第 "+p.previous+" 题，"+p.method).join("。")+"。请核对是否需要调整考法。" };
        }
      }
    }
    const totalMs = clock() - startedAt;
    yield usageEvent(totalMs);
    yield { type: "phase", phase: "done", ts: clock() };
    yield {
      type: "done",
      versionId: placeholderVersionId(requirement, deps.config.model),
      stats: {fields:fields.length,errors:failures.length,repairs,ms:totalMs},
    };
  } catch (error) {
    if (paid && usageCalls.length && !options.signal?.aborted) yield usageEvent(clock()-startedAt);
    if (options.signal?.aborted === true && !(error instanceof LlmError)) {
      yield toErrorEventBody(new LlmError("llm_cancelled", "生成已被取消"));
      return;
    }
    logger("warn", "generation failed", error instanceof Error ? error.message : String(error));
    yield toErrorEventBody(error);
  }

  function usageEvent(totalMs:number):SseEventBody {
    const usageSummary = summarizeUsage(usageCalls);
    const estimated = usageSummary.reportedCalls === 0;
    const fallbackUsage = estimated ? estimateUsage(requirement, fields) : undefined;
    return {
      type: "usage",
      promptTokens: fallbackUsage?.promptTokens ?? usageSummary.promptTokens,
      completionTokens: fallbackUsage?.completionTokens ?? usageSummary.completionTokens,
      ...(usageSummary.reasoningTokens === undefined
        ? {}
        : { reasoningTokens: usageSummary.reasoningTokens }),
      ...(usageSummary.cachedTokens === undefined ? {} : { cachedTokens: usageSummary.cachedTokens }),
      calls: usageSummary.calls,
      reportedCalls: usageSummary.reportedCalls,
      estimated,
      ms: totalMs,
    };
  }
}

function fieldErrorEvent(failure: FailedLine): SseEventBody {
  return {
    type: "field_error",
    index: failure.index,
    id: failure.id,
    codes: [...failure.codes],
    raw: failure.raw.slice(0, LIMITS.rawLineMax),
  };
}

/** 上游没给 usage 时的粗略估算：中文约 2 字符/token。只用于看板，不参与计费。 */
function estimateUsage(requirement: string, fields: readonly AcceptedField[]): TokenUsage {
  const completion = Math.ceil(JSON.stringify(fields.map((field) => field.node)).length / 2);
  return { promptTokens: Math.ceil(requirement.length / 2) + 240, completionTokens: completion };
}

function defaultRepairFor(config: LlmRuntimeConfig): RepairHook {
  if (config.mode === "live" || config.mode === "record") return createProviderRepairHook(config);
  if (config.mode === "replay") return createReplayRepairHook(config);
  if (config.mode === "mock") return createMockRepairHook();
  return noopRepairHook;
}
