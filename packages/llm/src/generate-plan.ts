import type { BlueprintItemSpec, FormKind } from "@intentform/schema";
import type { LlmRuntimeConfig } from "./config.ts";
import {
  buildBatchMessages,
  planBlueprintBatches,
  shouldUseParallelBatches,
  type BlueprintBatchPlan,
  type PlannedBatchItem,
} from "./generate-batches.ts";
import { diversityInstruction, previousTopics } from "./paper-diversity.ts";
import { practiceScope } from "./item-variety.ts";
import { buildMessages, promptMajor } from "./prompt.ts";
import type { DeltaSource, StreamInput } from "./sources.ts";
import { batchBudget, groupBudgetBatches, usesBatchBudget } from "./generation-budget.ts";
import { optimizeBatches } from "./cost-batches.ts";
import { batchPolicy, isFinaleProofOnly, requiresFullReasoning } from "./generation-policy.ts";
import type { GenerateOptions } from "./generate.ts";

interface BatchRequestOptions {
  readonly parallelPlan: BlueprintBatchPlan;
  readonly remaining: readonly PlannedBatchItem[];
  readonly attempt: 1 | 2;
  readonly lengthLimited: boolean;
  readonly producedTitles: readonly string[];
  readonly retryFeedback: string | undefined;
  readonly batchIndex: number;
  readonly allEntries: readonly PlannedBatchItem[];
}

export function planGeneration(
  config: LlmRuntimeConfig,
  options: GenerateOptions,
  label: DeltaSource["label"],
  kind: FormKind,
) {
  const requirement = options.requirement;
  const basePlan: BlueprintBatchPlan | null = shouldUseParallelBatches(
    label,
    kind,
    options.blueprint,
  )
    ? planBlueprintBatches(options.blueprint)
    : null;

  const major = promptMajor(config.promptVersion);
  const v14 = major >= 14 && label === "live" && kind === "quiz";
  const variation = v14 ? options.variation : undefined;
  const practice = practiceScope(options.blueprint, requirement, major);
  const diversity = (targets?: readonly BlueprintItemSpec[]) => {
    if (practice.all || !variation || (!variation.variant && !variation.profile.length)) return "";
    if (major >= 21 && targets?.length) {
      return previousTopics(variation.profile, targets.filter(t => !practice.includes(t.number)));
    }
    if (practice.any) return "";
    return diversityInstruction(variation.profile, variation.variant, major >= 16);
  };
  const paperText = requirement + "\n" + (options.blueprint?.styleNotes ?? "");
  const protect = v14 && requiresFullReasoning(paperText);
  const scoped = protect && major >= 19 && basePlan !== null && usesBatchBudget(config) &&
    isFinaleProofOnly(paperText, basePlan);
  const allLow = v14 && basePlan?.batches.every(({entries}) =>
    batchPolicy(config, entries, 1, false, true).reducedBatch);
  const budgeted = v14 && major >= 15 && (!protect || scoped) && usesBatchBudget(config);
  const optimized = basePlan && major >= 13 && !allLow
    ? optimizeBatches(basePlan, config)
    : basePlan;
  const parallelPlan = budgeted && basePlan && optimized
    ? groupBudgetBatches(basePlan, optimized, config) : optimized;

  function singleRequest(streamInput: StreamInput): StreamInput {
    // 短卷只有在逐题规格齐全且全批安全时调整，未绑定题号不点名压缩。
    const bp = options.blueprint;
    const entries = v14 && !protect && bp?.items && bp.items.length === bp.totalCount
      ? bp.items.map((spec, i) => ({ spec, slotIndex: i,
        sectionTitle: bp.sections[spec.section - 1]?.title ?? "", recommendedId: String(spec.number),
      })) : undefined;
    const single = entries ? batchPolicy(config, entries, 1, false, true) : undefined;
    const budget = budgeted && entries ? batchBudget(config, entries, 1) : undefined;
    const instruction = [single?.reducedBatch ? single.instruction : "", diversity(bp?.items)].filter(Boolean).join("\n");
    return instruction || budget || (major >= 21 && variation?.variant) ? {
      ...streamInput,
      ...(single?.reducedBatch ? { reasoningEffort: single.reasoningEffort } : {}),
      ...(single?.disableThinking ? { disableThinking: true } : {}),
      ...budget,
      messages: buildMessages(requirement, config.promptVersion, bp, variation?.variant).map(message =>
        instruction && message.role === "system" ? { ...message, content: message.content + "\n" + instruction } : message),
    } : streamInput;
  }

  function batchRequest({
    parallelPlan, remaining, attempt, lengthLimited, producedTitles, retryFeedback, batchIndex, allEntries,
  }: BatchRequestOptions) {
    // 若仅压轴要求证明，只有整批都符合精简条件的客观题才改变档位。
    const keep = protect && (!scoped || !batchPolicy(config, remaining, 1, false, true).reducedBatch);
    const policy = batchPolicy(keep ? { ...config, costMode: "full" } : config,
      remaining, attempt, lengthLimited, v14);
    const budget = budgeted && !keep ? batchBudget(config, remaining, attempt, lengthLimited) : undefined;
    const batchMessages = buildBatchMessages({
      compactPrompt: major >= 16 && budget !== undefined,
      // 仅裁掉压轴首轮用不到的题型和例题。keep、policy 和 budget 照旧保护证明与重试。
      focusedProof: major >= 22 && scoped && keep && attempt === 1 &&
        config.costMode === "standard" && config.reasoningEffort === "low",
      variant: variation?.variant ?? 0,
      requirement,
      blueprint: parallelPlan.blueprint,
      entries: remaining,
      batchIndex,
      totalBatches: parallelPlan.batches.length,
      allEntries,
      promptVersion: config.promptVersion,
      ...(producedTitles.length === 0 ? {} : { existingTitles: producedTitles }),
      ...(retryFeedback === undefined ? {} : { retryFeedback }),
    });
    const instruction = [policy.instruction, diversity(remaining.map(e => e.spec))].filter(Boolean).join("\n");
    const messages = instruction
      ? batchMessages.map(message => message.role === "system"
        ? { ...message, content: message.content + "\n" + instruction }
        : message)
      : batchMessages;
    return { policy, budget, messages };
  }

  return { major, variation, practice, parallelPlan, budgeted, singleRequest, batchRequest };
}
