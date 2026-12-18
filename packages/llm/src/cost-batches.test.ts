import { describe, expect, it } from "vitest";

import type { BlueprintItemSpec, FormBlueprint } from "@intentform/schema";

import { optimizeBatches } from "./cost-batches.ts";
import { planBlueprintBatches, type BlueprintBatchPlan } from "./generate-batches.ts";
import { batchPolicy } from "./generation-policy.ts";

function realEightBlueprint(): FormBlueprint {
  const shapes = [
    ["single", "basic"],
    ["single", "basic"],
    ["single", "standard"],
    ["single", "comprehensive"],
    ["fill", "standard"],
    ["fill", "comprehensive"],
    ["short", "advanced"],
    ["short", "advanced"],
  ] as const;
  const items = shapes.map(
    ([type, difficulty], index): BlueprintItemSpec => ({
      number: index + 1,
      section: 1,
      score: 4,
      type,
      knowledgePoint: "kp_core",
      difficulty,
      action: "完成本题推导",
    }),
  );
  return {
    title: "八题实卷",
    kind: "quiz",
    sections: [{ title: "全卷", count: 8 }],
    totalCount: 8,
    totalScore: 32,
    typeMix: { single: 4, fill: 2, short: 2 },
    difficultyMix: { basic: 2, standard: 2, comprehensive: 2, advanced: 2 },
    knowledgePoints: [{ id: "kp_core", name: "核心知识" }],
    items,
  };
}

const numbers = (plan: BlueprintBatchPlan): number[][] =>
  plan.batches.map((batch) => batch.entries.map((entry) => entry.spec.number));

describe("optimizeBatches", () => {
  it("八题实卷独立可降推理首段，快速档扩到前三题，并保护长解答、槽位与入参", () => {
    const plan = planBlueprintBatches(realEightBlueprint())!;
    const before = structuredClone(plan);
    expect(numbers(plan)).toEqual([[1, 2, 3, 4], [5, 6, 7], [8]]);
    expect(
      plan.batches.map(
        (batch) => batchPolicy({ costMode: "standard", reasoningEffort: "high" }, batch.entries, 1).reasoningEffort,
      ),
    ).toEqual(["high", "high", "high"]);

    const standard = optimizeBatches(plan, { reasoningEffort: "high" });
    expect(numbers(standard)).toEqual([[1, 2], [3, 4, 5, 6], [7], [8]]);
    expect(
      batchPolicy({ costMode: "standard", reasoningEffort: "high" }, standard.batches[0]!.entries, 1).reasoningEffort,
    ).toBe("low");
    expect(
      standard.batches.slice(1).map(
        (batch) => batchPolicy({ costMode: "standard", reasoningEffort: "high" }, batch.entries, 1).reasoningEffort,
      ),
    ).toEqual(["high", "high", "high"]);

    const quick = optimizeBatches(plan, { costMode: "quick", reasoningEffort: "high" });
    expect(numbers(quick)).toEqual([[1, 2, 3], [4, 5, 6], [7], [8]]);
    expect(
      batchPolicy({ costMode: "quick", reasoningEffort: "high" }, quick.batches[0]!.entries, 1).reasoningEffort,
    ).toBe("low");

    expect(plan).toEqual(before);
    expect(standard.blueprint).toBe(plan.blueprint);
    expect(standard.sections).toBe(plan.sections);
    expect(standard.totalSlots).toBe(plan.totalSlots);
    expect(standard.batches.flatMap((batch) => batch.entries.map((entry) => entry.slotIndex))).toEqual(
      plan.batches.flatMap((batch) => batch.entries.map((entry) => entry.slotIndex)),
    );
    expect(standard.batches.every((batch) => batch.entries.length <= 4)).toBe(true);
    expect(
      standard.batches.every(
        (batch) => !batch.entries.some((entry) => entry.spec.type === "short") || batch.entries.length === 1,
      ),
    ).toBe(true);
  });

  it("完整档、default 推理、无新收益和预算不足时保守返回原计划", () => {
    const plan = planBlueprintBatches(realEightBlueprint())!;
    expect(optimizeBatches(plan, { costMode: "full", reasoningEffort: "high" })).toBe(plan);
    expect(optimizeBatches(plan, { costMode: "standard", reasoningEffort: "default" })).toBe(plan);
    expect(optimizeBatches(plan, { costMode: "quick", reasoningEffort: "default" })).toBe(plan);

    const config = { costMode: "standard" as const, reasoningEffort: "high" as const };
    const optimized = optimizeBatches(plan, config);
    expect(optimizeBatches(optimized, config)).toBe(optimized);
    expect(optimizeBatches(plan, { ...config, generationCallLimit: 3 })).toBe(plan);
    expect(optimizeBatches(plan, { ...config, generationCallLimit: 4 })).toEqual(optimized);
  });
});
