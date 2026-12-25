import { isAutoGradedType, type DifficultyLevel } from "@intentform/schema";

import type { LlmRuntimeConfig } from "./config.ts";
import {
  MAX_PARALLEL_BATCHES,
  type BlueprintBatchPlan,
  type PlannedBatchItem,
} from "./generate-batches.ts";

function allowsDifficulty(mode: "quick" | "standard", difficulty: DifficultyLevel): boolean {
  return difficulty === "basic" || (mode === "quick" && difficulty === "standard");
}

function splitEven(entries: readonly PlannedBatchItem[], maxSize: number): PlannedBatchItem[][] {
  const count = Math.ceil(entries.length / maxSize);
  const base = Math.floor(entries.length / count);
  const extra = entries.length % count;
  const chunks: PlannedBatchItem[][] = [];
  let start = 0;
  for (let index = 0; index < count; index += 1) {
    const size = base + (index < extra ? 1 : 0);
    chunks.push(entries.slice(start, start + size));
    start += size;
  }
  return chunks;
}

function samePartition(
  batches: BlueprintBatchPlan["batches"],
  chunks: readonly (readonly PlannedBatchItem[])[],
): boolean {
  return (
    batches.length === chunks.length &&
    batches.every((batch, index) => {
      const next = chunks[index];
      return (
        next !== undefined &&
        batch.entries.length === next.length &&
        batch.entries.every((entry, entryIndex) => entry === next[entryIndex])
      );
    })
  );
}

export function optimizeBatches(
  plan: BlueprintBatchPlan,
  config: Pick<LlmRuntimeConfig, "costMode" | "generationCallLimit" | "reasoningEffort">,
): BlueprintBatchPlan {
  const mode = config.costMode ?? "standard";
  if (mode === "full" || config.reasoningEffort === "default" || plan.batches.length === 0) return plan;

  const entries = plan.batches.flatMap((batch) => batch.entries);
  if (entries.length === 0) return plan;
  const isEligible = (entry: PlannedBatchItem): boolean =>
    isAutoGradedType(entry.spec.type) && allowsDifficulty(mode, entry.spec.difficulty);

  let prefixEnd = 0;
  while (prefixEnd < entries.length && isEligible(entries[prefixEnd]!)) prefixEnd += 1;
  if (prefixEnd === 0 || prefixEnd === entries.length) return plan;

  let policyGain = false;
  let protectionGain = false;
  let offset = 0;
  for (const batch of plan.batches) {
    if (batch.entries.length > 1 && batch.entries.some((entry) => entry.spec.type === "short")) {
      protectionGain = true;
    }
    if (
      !batch.entries.every(isEligible) &&
      batch.entries.some((_, index) => offset + index < prefixEnd)
    ) {
      policyGain = true;
    }
    offset += batch.entries.length;
  }
  if (!policyGain && !protectionGain) return plan;
  // 已经是低推理的普通客观卷无需额外拆批。
  if (config.reasoningEffort === "low" && !protectionGain) return plan;

  const maxSize = Math.max(...plan.batches.map((batch) => batch.entries.length));
  const chunks = splitEven(entries.slice(0, prefixEnd), maxSize);
  for (let start = prefixEnd; start < entries.length;) {
    const entry = entries[start]!;
    if (entry.spec.type === "short") {
      chunks.push([entry]);
      start += 1;
      continue;
    }
    let end = start + 1;
    while (end < entries.length && entries[end]!.spec.type !== "short") end += 1;
    chunks.push(...splitEven(entries.slice(start, end), maxSize));
    start = end;
  }

  const originalCount = plan.batches.length;
  const limit = config.generationCallLimit;
  const cap =
    limit === undefined
      ? MAX_PARALLEL_BATCHES
      : Number.isFinite(limit)
        ? Math.min(MAX_PARALLEL_BATCHES, Math.max(0, Math.floor(limit)))
        : 0;
  if (
    originalCount > MAX_PARALLEL_BATCHES ||
    originalCount > cap ||
    chunks.length > cap ||
    chunks.length > originalCount + 1 ||
    samePartition(plan.batches, chunks)
  ) {
    return plan;
  }

  return {
    ...plan,
    batches: chunks.map((batchEntries, batchIndex) => ({ batchIndex, entries: batchEntries })),
  };
}
