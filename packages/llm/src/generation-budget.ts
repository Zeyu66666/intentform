import type { LlmRuntimeConfig } from "./config.ts";
import { MAX_PARALLEL_BATCHES, type BlueprintBatchPlan, type PlannedBatchItem } from "./generate-batches.ts";
import { batchPolicy } from "./generation-policy.ts";

// 只对有完整规格的实时测验启用。完整档、显式高推理及上游默认沿用既有策略。
export function usesBatchBudget(config: LlmRuntimeConfig): boolean {
  return config.costMode !== "full" &&
    (config.reasoningEffort === "medium" || config.reasoningEffort === "low");
}

const MAX_OBJECTIVES = 6;

// 连续的普通客观题共享一次上下文。不得为合并把两道长题挤到一起或增加调用次数。
export function groupBudgetBatches(
  base: BlueprintBatchPlan, fallback: BlueprintBatchPlan, config: LlmRuntimeConfig,
): BlueprintBatchPlan {
  const chunks: PlannedBatchItem[][] = [];
  let objectives: PlannedBatchItem[] = [];
  for (const item of base.batches.flatMap(b => b.entries)) {
    if (batchPolicy(config, [item], 1, false, true).reducedBatch) {
      if (objectives.length === 0 || objectives.length === MAX_OBJECTIVES) {
        objectives = [];
        chunks.push(objectives);
      }
      objectives.push(item);
    } else {
      objectives = [];
      chunks.push([item]);
    }
  }
  // 批数相同且原来已将简答单列时，保留原有均衡分配。
  if (chunks.length === fallback.batches.length &&
    !fallback.batches.some(b => b.entries.length > 1 && b.entries.some(e => e.spec.type === "short"))) return fallback;
  if (chunks.length > Math.min(fallback.batches.length, MAX_PARALLEL_BATCHES,
    config.generationCallLimit ?? MAX_PARALLEL_BATCHES)) return fallback;
  return { ...base, batches: chunks.map((entries, batchIndex) => ({ batchIndex, entries })) };
}

export function batchBudget(
  config: LlmRuntimeConfig, entries: readonly PlannedBatchItem[], attempt: number, lengthLimited = false,
): { maxTokens: number; reasoningEffort?: "low"; disableThinking?: true } | undefined {
  const objective = entries.length <= MAX_OBJECTIVES && batchPolicy(config, entries, 1, false, true).reducedBatch;
  const long = entries.length === 1 && entries[0]?.spec.type === "short";
  if (!objective && !long) return undefined;
  const quick = config.costMode === "quick";
  const limit = attempt > 1 ? 4096 : long ? (quick ? 8192 : 12288) : (quick ? 6144 : 8192);
  return {
    maxTokens: Math.min(config.maxTokens, limit),
    // 格式错误允许恢复原强度，但仅重试缺题且缩小预算。
    ...(attempt === 1 || lengthLimited ? { reasoningEffort: "low" as const } : {}),
    // provider.ts 还会严格检查官方域名及精确模型名。长题始终保留思考。
    ...(objective && attempt === 1 ? { disableThinking: true as const } : {}),
  };
}
