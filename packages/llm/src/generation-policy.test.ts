import { describe, expect, it } from "vitest";

import { AUTO_GRADED_TYPES, type BlueprintItemSpec } from "@intentform/schema";

import type { PlannedBatchItem } from "./generate-batches.ts";
import { batchPolicy } from "./generation-policy.ts";

function plannedItem(
  type: BlueprintItemSpec["type"],
  difficulty: BlueprintItemSpec["difficulty"],
  number = 1,
): PlannedBatchItem {
  return {
    slotIndex: number,
    recommendedId: `q${String(number).padStart(2, "0")}`,
    sectionTitle: "基础",
    spec: {
      number,
      section: 1,
      score: 5,
      type,
      knowledgePoint: "kp_core",
      difficulty,
      action: "完成本题判断",
    },
  };
}

describe("batchPolicy", () => {
  it("缺省 costMode 按 standard：第 1 次尝试的全部基础客观题降为 low 并附指令", () => {
    const entries = AUTO_GRADED_TYPES.map((type, index) => plannedItem(type, "basic", index + 1));
    for (const config of [
      { reasoningEffort: "high" as const },
      { reasoningEffort: "medium" as const, costMode: "standard" as const },
    ]) {
      const result = batchPolicy(config, entries, 1);
      expect(result.reasoningEffort).toBe("low");
      expect(result.instruction.length).toBeGreaterThan(0);
    }
  });

  it("保留 default 推理值不被覆盖，满足条件时仍附压缩解析指令", () => {
    const result = batchPolicy(
      { reasoningEffort: "default", costMode: "standard" },
      [plannedItem("single", "basic")],
      1,
    );
    expect(result.reasoningEffort).toBe("default");
    expect(result.instruction).toContain("压缩解析");
  });

  it("low、medium、high 的合格批次统一返回 low 与相同指令", () => {
    const results = (["low", "medium", "high"] as const).map((reasoningEffort) =>
      batchPolicy({ reasoningEffort }, [plannedItem("number", "basic")], 1),
    );
    for (const result of results) {
      expect(result.reasoningEffort).toBe("low");
    }
    expect(new Set(results.map((result) => result.instruction)).size).toBe(1);
  });

  it("quick 允许基础与提升客观题混合", () => {
    const entries = [
      plannedItem("single", "basic", 1),
      plannedItem("multi", "standard", 2),
      plannedItem("fill", "standard", 3),
      plannedItem("number", "standard", 4),
    ];
    const result = batchPolicy({ reasoningEffort: "high", costMode: "quick" }, entries, 1);
    expect(result.reasoningEffort).toBe("low");
    expect(result.instruction).toContain("压缩解析");
  });

  it("混合批只压缩指定题，不降低整批强度",()=>{
    for(const mode of ["quick","standard"] as const){
      for(const other of [plannedItem("multi","comprehensive",2),plannedItem("short","basic",2),plannedItem("single","advanced",2)]){
        const result=batchPolicy({reasoningEffort:"high",costMode:mode},[plannedItem("fill","basic"),other],1);
        expect(result.reasoningEffort).toBe("high");
        expect(result.instruction).toContain("q01");
        expect(result.instruction).not.toContain("q02");
        expect(batchPolicy({reasoningEffort:"high",costMode:mode},[other],1).instruction).toBe("");
      }
    }
    expect(batchPolicy({reasoningEffort:"medium"},[plannedItem("single","standard")],1).instruction).toBe("");
  });

  it("仅第 1 次尝试生效，重试及其他尝试次数保留原推理且不附指令", () => {
    for (const attempt of [-1, 0, 1.5, 2, 3]) {
      expect(
        batchPolicy({ reasoningEffort: "high", costMode: "quick" }, [plannedItem("single", "basic")], attempt),
      ).toEqual({ reasoningEffort: "high", instruction: "" });
    }
  });

  it("full 保留全部原推理值且不附指令", () => {
    for (const reasoningEffort of ["default", "low", "medium", "high"] as const) {
      expect(
        batchPolicy({ reasoningEffort, costMode: "full" }, [plannedItem("single", "basic")], 1),
      ).toEqual({ reasoningEffort, instruction: "" });
    }
  });

  it("空批次不触发策略，也不修改入参", () => {
    for (const costMode of ["quick", "standard"] as const) {
      expect(batchPolicy({ reasoningEffort: "high", costMode }, [], 1)).toEqual({
        reasoningEffort: "high",
        instruction: "",
      });
    }
    const entries = [plannedItem("single", "basic")];
    const snapshot = structuredClone(entries);
    batchPolicy({ reasoningEffort: "high" }, entries, 1);
    expect(entries).toEqual(snapshot);
  });

  it("满足条件时返回简洁中文指令，保留推导核验与原字段协议并防泄题", () => {
    const { instruction } = batchPolicy({ reasoningEffort: "high" }, [plannedItem("single", "basic")], 1);
    expect(instruction.length).toBeLessThan(220);
    expect(instruction).toContain("压缩解析");
    expect(instruction).toContain("原字段协议");
    expect(instruction).toContain("NDJSON");
    expect(instruction).toContain("先 explanation 后 answer");
    expect(instruction.indexOf("explanation")).toBeLessThan(instruction.indexOf("answer"));
    for (const phrase of [
      "不增删字段",
      "推导核验",
      "代回",
      "边界",
      "单位",
      "一种最直接解法",
      "避免多解法",
      "避免重复题干",
      "比例明确化",
      "答案泄露",
    ]) {
      expect(instruction).toContain(phrase);
    }
  });
});
