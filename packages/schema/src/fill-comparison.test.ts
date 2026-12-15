import { describe, expect, it } from "vitest";
import { compareFillAnswer, compareNumberAnswer, formItemSchema, formSchema, publicView, applyPatch } from "./index.ts";

describe("逐空判分", () => {
  const field = {
    type: "fill", id: "q01", title: "电压和比值", required: true, score: 5,
    answer: ["0.40 V", "2:3"], fillModes: ["decimal", "ratio"],
  } as const;

  it("新题允许十进制末尾零与约比，未声明的旧题沿用原记法", () => {
    expect(compareFillAnswer(field.answer, "0.4 V／4:6", field.fillModes)).toBe(true);
    expect(compareFillAnswer(field.answer, ["0.4 V", "4:6"])).toBe(false);
    expect(compareFillAnswer(field.answer, ["0.4 V", "4:6"], ["decimal"])).toBe(false);
    expect(compareFillAnswer(field.answer, ["4:6", "0.4 V"], field.fillModes)).toBe(false);
    expect(compareFillAnswer(["1/2", "3/4"], "1/2／3/4")).toBe(true);
    expect(compareFillAnswer(["$A\\subset B$"], ["$A\\subseteq B$"])).toBe(false);
  });

  it.each(["0.40 V", "0.4V", "4e-1 V", "$0.4\\,\\mathrm{V}$", ".400 V"])("兼容 %s", (value) => {
    expect(compareFillAnswer(["0.4 V"], value, ["decimal"])).toBe(true);
  });

  it.each(["0.4 kV", "0.4 v", "0.4", "4 V", "0.40000000000000001 V", "NaN", "4e-999999 V"])("拒绝 %s", (value) => {
    expect(compareFillAnswer(["0.4 V"], value, ["decimal"])).toBe(false);
  });

  it("最简比、非法比和超过浮点安全整数的近似比不能混淆", () => {
    expect(compareFillAnswer(["2:3"], "4：6", ["ratio"])).toBe(true);
    expect(compareFillAnswer(["2:3"], "4：6", ["simplestRatio"])).toBe(false);
    expect(compareFillAnswer(["2:3"], "2∶3", ["simplestRatio"])).toBe(true);
    expect(compareFillAnswer(["1:1"], "9".repeat(17) + ":1" + "0".repeat(17), ["ratio"])).toBe(false);
    for (const invalid of ["1:0", "4:6", "-2:3", "1.0:3"]) {
      expect(formItemSchema.safeParse({ ...field, answer: [invalid], fillModes: ["simplestRatio"] }).success).toBe(false);
    }
    expect(formItemSchema.safeParse({ ...field, fillModes: ["ratio"] }).success).toBe(false);
  });

  it("私有规则通过 setAnswer 单独改动，不能污染历史或出现在学生端", () => {
    const original = formSchema.parse({
      meta: { version: 1, kind: "quiz", title: "测验", objectives: [], totalScore: 5 },
      items: [field],
    });
    const result = applyPatch(original, [{ op: "setAnswer", itemId: field.id,
      answer: { type: "fill", answer: [...field.answer], fillModes: ["decimal", "simplestRatio"] } }]);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.changes).toHaveLength(1);
    expect(result.changes[0]?.after).toContain("最简整数比");
    expect(result.schema.items[0]).toMatchObject({ fillModes: ["decimal", "simplestRatio"] });
    expect(original.items[0]).toMatchObject({ fillModes: ["decimal", "ratio"] });
    expect(publicView(result.schema).items[0]).not.toHaveProperty("fillModes");
    expect(publicView(result.schema).items[0]).not.toHaveProperty("answer");
  });

  it("十进制闭区间两侧都精确，拒绝非十进制和越界微小量", () => {
    const rule = { value: 0.3, tolerance: 0.1 };
    for (const valid of ["0.2", 0.4, "+4e-1", ".30"]) {
      expect(compareNumberAnswer(rule, valid)).toBe(true);
    }
    for (const invalid of ["0.1999999999999999999999", "0.40000000000000000001", "0.3m"]) {
      expect(compareNumberAnswer(rule, invalid)).toBe(false);
    }
    expect(compareNumberAnswer({ value: 16, tolerance: 0 }, "0x10")).toBe(false);
    expect(compareNumberAnswer({ value: 0, tolerance: 0 }, "1e-350")).toBe(false);
    expect(compareNumberAnswer({ value: 0.0000001, tolerance: 0 }, "1e-7")).toBe(true);
  });
});
