import { describe, expect, it } from "vitest";

import type { BlueprintItemSpec } from "@intentform/schema";

import type { PlannedBatchItem } from "./generate-batches.ts";
import { batchPolicy } from "./generation-policy.ts";

function item(
  type: BlueprintItemSpec["type"],
  difficulty: BlueprintItemSpec["difficulty"],
  number = 1,
  action = "完成本题判断",
  material?: string,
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
      action,
      ...(material === undefined ? {} : { material }),
    },
  };
}

describe("batchPolicy v14", () => {
  it("缺省与显式 false 保持旧行为，full/default/截断重试不受开关影响", () => {
    const standard = [item("single", "standard")];
    expect(batchPolicy({ reasoningEffort: "high" }, standard, 1)).toEqual({
      reasoningEffort: "high",
      instruction: "",
    });
    expect(batchPolicy({ reasoningEffort: "high", costMode: "standard" }, standard, 1, false, false))
      .toEqual(batchPolicy({ reasoningEffort: "high", costMode: "standard" }, standard, 1));
    expect(batchPolicy({ reasoningEffort: "high", costMode: "standard" }, standard, 1, false, true).reasoningEffort)
      .toBe("low");

    const legacyBasic = [item("single", "basic", 1, "证明结论")];
    expect(batchPolicy({ reasoningEffort: "high", costMode: "standard" }, legacyBasic, 1).reasoningEffort)
      .toBe("low");
    expect(batchPolicy({ reasoningEffort: "high", costMode: "full" }, standard, 1, false, true))
      .toEqual({ reasoningEffort: "high", instruction: "" });

    const quickBasic = [item("single", "basic")];
    const defaultQuick = batchPolicy({ reasoningEffort: "default", costMode: "quick" }, quickBasic, 1, false, true);
    expect(defaultQuick).toEqual(
      batchPolicy({ reasoningEffort: "default", costMode: "quick" }, quickBasic, 1, false, false),
    );
    expect(defaultQuick.reasoningEffort).toBe("default");

    const retryEntries = [item("short", "advanced")];
    const retry = batchPolicy({ reasoningEffort: "high", costMode: "standard" }, retryEntries, 2, true, true);
    expect(retry).toEqual(
      batchPolicy({ reasoningEffort: "high", costMode: "standard" }, retryEntries, 2, true, false),
    );
    expect(retry.reasoningEffort).toBe("low");
    expect(retry.instruction.length).toBeLessThan(100);
    expect(batchPolicy({ reasoningEffort: "high", costMode: "standard" }, standard, 2, false, true))
      .toEqual({ reasoningEffort: "high", instruction: "" });
  });

  it.each(["standard", "quick"] as const)(
    "%s 安全全客观混合难度首轮降为 low 且保持思考，指令简短",
    (costMode) => {
      const mixed = [
        item("single", "basic", 1),
        item("multi", "standard", 2),
        item("fill", "comprehensive", 3),
        item("number", "standard", 4),
      ];
      for (const reasoningEffort of ["low", "medium", "high"] as const) {
        const result = batchPolicy({ costMode, reasoningEffort }, mixed, 1, false, true);
        expect(result.reasoningEffort).toBe("low");
        expect("disableThinking" in result).toBe(false);
        expect(result.instruction.length).toBeLessThan(120);
        for (const phrase of [
          "原字段协议",
          "NDJSON",
          "先 explanation 后 answer",
          "最直接解法",
          "关键推导",
          "必要验算",
          "不增删字段",
        ]) {
          expect(result.instruction).toContain(phrase);
        }
      }

      const basic = [item("single", "basic")];
      const basicResult = batchPolicy({ costMode, reasoningEffort: "high" }, basic, 1, false, true);
      expect(basicResult.reasoningEffort).toBe("low");
      if (costMode === "quick") expect(basicResult.disableThinking).toBe(true);
      else expect("disableThinking" in basicResult).toBe(false);

      const defaultResult = batchPolicy({ costMode, reasoningEffort: "default" }, mixed, 1, false, true);
      expect(defaultResult).toEqual(
        batchPolicy({ costMode, reasoningEffort: "default" }, mixed, 1, false, false),
      );
    },
  );

  it.each(["standard", "quick"] as const)(
    "%s 含 advanced、short 或高风险保持原强度，混合时只点名安全题",
    (costMode) => {
      const blocked = [
        [item("single", "advanced")],
        [item("single", "basic", 1, "无需配图但要证明结论")],
        [item("single", "standard", 1, "根据实验装置图判断电流方向")],
        [item("fill", "comprehensive", 1, "证明结论并求出数值")],
        [item("single", "standard", 1, "围绕现象开放讨论并选择观点")],
        [item("single", "standard", 1, "完成判断", "给出电路图")],
        [item("single", "standard", 1, "谈谈你的看法并选择")],
        [item("single", "basic", 1, "完成实验设计并选择")],
      ];
      for (const entries of blocked) {
        expect(batchPolicy({ costMode, reasoningEffort: "high" }, entries, 1, false, true))
          .toEqual({ reasoningEffort: "high", instruction: "" });
      }

      const shortMix = [item("single", "basic", 1), item("short", "basic", 2)];
      const shortResult = batchPolicy({ costMode, reasoningEffort: "high" }, shortMix, 1, false, true);
      expect(shortResult.reasoningEffort).toBe("high");
      expect(shortResult.instruction).toContain("q01");
      expect(shortResult.instruction).not.toContain("q02");

      const mixed = [
        item("single", "basic", 1),
        item("multi", "advanced", 2),
        item("fill", "comprehensive", 3, "证明结论"),
      ];
      const result = batchPolicy({ costMode, reasoningEffort: "high" }, mixed, 1, false, true);
      expect(result.reasoningEffort).toBe("high");
      expect(result.instruction).toContain("q01");
      expect(result.instruction).toContain("必要验算");
      expect(result.instruction).not.toContain("q02");
      expect(result.instruction).not.toContain("q03");
    },
  );

  it("数学“图像/图象”和普通讨论不算高风险，显式否定也不误伤", () => {
    const entries = [
      item("single", "standard", 1, "根据解析式直接判断图像是否经过指定点"),
      item("fill", "comprehensive", 2, "比较函数图象在区间内的最值", "给出完整解析式与定义域"),
      item("single", "standard", 3, "讨论函数图像与直线的交点个数"),
      item("number", "basic", 4, "直接求值，无需证明", "纯文字，无需配图"),
    ];
    for (const costMode of ["standard", "quick"] as const) {
      const result = batchPolicy({ costMode, reasoningEffort: "high" }, entries, 1, false, true);
      expect(result.reasoningEffort).toBe("low");
      expect(result.disableThinking).toBeUndefined();
      expect(result.instruction).toContain("必要验算");
    }
  });

});
