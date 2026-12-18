import {
  assertNever,
  isAutoGradedType,
  type DifficultyLevel,
  type LlmReasoningEffort,
} from "@intentform/schema";

import type { PlannedBatchItem } from "./generate-batches.ts";

type GenerationCostMode = "quick" | "standard" | "full";

const COMPRESSED_EXPLANATION_INSTRUCTION =
  "压缩解析要求：严格保留原字段协议、NDJSON 输出及先 explanation 后 answer 的顺序，不增删字段。" +
  "每题只给一种最直接解法，避免多解法；同批避免重复题干或只换数字。" +
  "仅压缩 explanation 的冗余铺陈与自检旁白，必须保留推导核验（关键推导、代回、边界、单位），不省略关键步骤。" +
  "比例明确化：涉及比例须写清对应量、顺序及最简或单位要求。" +
  "题干与选项须避免答案泄露，不得提示或代做。";

function allowsDifficulty(mode: GenerationCostMode, difficulty: DifficultyLevel): boolean {
  switch (mode) {
    case "quick":
      return difficulty === "basic" || difficulty === "standard";
    case "standard":
      return difficulty === "basic";
    case "full":
      return false;
    default:
      return assertNever(mode);
  }
}

export function batchPolicy(
  config: {
    readonly reasoningEffort: LlmReasoningEffort;
    readonly costMode?: "quick" | "standard" | "full";
  },
  entries: readonly PlannedBatchItem[],
  attempt: number,
): { reasoningEffort: LlmReasoningEffort; instruction: string } {
  const unchanged = {
    reasoningEffort: config.reasoningEffort,
    instruction: "",
  };
  const costMode = config.costMode ?? "standard";
  if (attempt !== 1 || costMode === "full" || entries.length === 0) return unchanged;

  const eligible = entries.every(
    ({ spec }) => isAutoGradedType(spec.type) && allowsDifficulty(costMode, spec.difficulty),
  );
  if (!eligible) return unchanged;

  return {
    reasoningEffort: config.reasoningEffort === "default" ? "default" : "low",
    instruction: COMPRESSED_EXPLANATION_INSTRUCTION,
  };
}
