import { describe, expect, it } from "vitest";
import { compareExplicitFill, compareFillAnswer, normalizeGeneratedFillModes } from "./index.ts";

describe("新生成题目的等价比例规范化", () => {
  it("明确求比且未要求最简时将 simplestRatio 放宽为 ratio，并验证实际等值与错误比例", () => {
    for (const title of [
      "甲、乙两数的质量之比为____。",
      "甲、乙两数的比为____。",
      "甲、乙两数的比是____。",
      "甲、乙两数的比例为____。",
      "求两数比值：____。",
      "求甲与乙的速度比：____。",
      "图中 $AB:CD=$ ____。",
      "图中 $AB\\colon CD=$ ____。",
      "把结果写成 $a:b$ 的形式：____。",
      "结果请用整数比表示：____。",
    ]) {
      expect(normalizeGeneratedFillModes(title, ["6:4"], ["simplestRatio"])).toEqual(["ratio"]);
    }
    const modes = normalizeGeneratedFillModes("甲、乙的质量之比为____。", ["3:2"], ["simplestRatio"]);
    expect(modes).toEqual(["ratio"]);
    expect(compareExplicitFill("3:2", "6:4", "ratio")).toBe(true);
    expect(compareFillAnswer(["3:2"], ["6:4"], modes)).toBe(true);
    expect(compareFillAnswer(["3:2"], ["12：8"], modes)).toBe(true);
    expect(compareFillAnswer(["3:2"], ["2:3"], modes)).toBe(false);
    expect(compareFillAnswer(["3:2"], ["9:7"], modes)).toBe(false);
    expect(compareFillAnswer(["3:2"], ["6:0"], modes)).toBe(false);
    expect(compareFillAnswer(["3:2"], ["3/2"], modes)).toBe(false);
    expect(compareFillAnswer(["3:2"], ["6:4"], ["simplestRatio"])).toBe(false);

    const unreduced = normalizeGeneratedFillModes("求两数之比：____。", ["6:4"], ["simplestRatio"]);
    expect(unreduced).toEqual(["ratio"]);
    expect(compareFillAnswer(["6:4"], ["3:2"], unreduced)).toBe(true);
    expect(compareFillAnswer(["6:4"], ["5:3"], unreduced)).toBe(false);
  });

  it("保留明确的最简要求，不放宽未化简答案，也拒绝错误比例", () => {
    for (const title of [
      "甲、乙的质量之比为____（用最简整数比表示）。",
      "把下面各比化成最简整数比：____。",
      "请写出甲、乙两数的最简比：____。",
      "求两数之比（结果化为最简形式）____。",
      "甲、乙两数之比为____，结果要约分后再填。",
      "先化简再求两数之比：____。",
      "先化简可得甲、乙两数之比：____。",
    ]) {
      const modes = normalizeGeneratedFillModes(title, ["3:2"], ["simplestRatio"]);
      expect(modes).toEqual(["simplestRatio"]);
      expect(compareFillAnswer(["3:2"], ["6:4"], modes)).toBe(false);
      expect(compareFillAnswer(["3:2"], ["3:2"], modes)).toBe(true);
      expect(compareFillAnswer(["3:2"], ["2:3"], modes)).toBe(false);
    }
  });

  it("混合多空按空处理，且双向定位最简要求", () => {
    const first = normalizeGeneratedFillModes(
      "速度之比____（最简整数比），热量之比____。",
      ["1:2", "1:4"],
      ["simplestRatio", "simplestRatio"],
    );
    expect(first).toEqual(["simplestRatio", "ratio"]);
    expect(compareFillAnswer(["1:2", "1:4"], ["1:2", "2:8"], first)).toBe(true);
    expect(compareFillAnswer(["1:2", "1:4"], ["2:4", "1:4"], first)).toBe(false);
    expect(compareFillAnswer(["1:2", "1:4"], ["1:2", "1:3"], first)).toBe(false);

    const second = normalizeGeneratedFillModes(
      "速度之比____，热量之比____（请用最简整数比表示）。",
      ["1:2", "1:4"],
      ["simplestRatio", "simplestRatio"],
    );
    expect(second).toEqual(["ratio", "simplestRatio"]);
    expect(compareFillAnswer(["1:2", "1:4"], ["3:6", "1:4"], second)).toBe(true);
    expect(compareFillAnswer(["1:2", "1:4"], ["1:2", "2:8"], second)).toBe(false);
    expect(compareFillAnswer(["1:2", "1:4"], ["1:3", "1:4"], second)).toBe(false);

    expect(normalizeGeneratedFillModes(
      "第一空用最简整数比，第二空用等值整数比：____、____。",
      ["1:2", "3:4"],
      ["simplestRatio", "simplestRatio"],
    )).toEqual(["simplestRatio", "ratio"]);
  });

  it("明确不要求最简时放宽，但仍尊重同时出现的其他格式限制", () => {
    for (const title of [
      "求两数之比，不要求最简整数比：____。",
      "求两数之比，无须约分：____。",
      "求两数之比，不必化成最简形式：____。",
      "求两数之比，最简与否均可：____。",
      "求两数之比，最简或等值均可：____。",
      "求两数之比，最简整数比或等值整数比均可：____。",
      "求两数之比，最简不限：____。",
      "求两数之比，不要写成小数：____。",
    ]) {
      expect(normalizeGeneratedFillModes(title, ["3:2"], ["simplestRatio"])).toEqual(["ratio"]);
    }
    for (const title of [
      "求两数之比，结果保留两位小数：____。",
      "求两数之比，结果用小数表示：____。",
      "求两数之比，只填数值：____。",
    ]) {
      expect(normalizeGeneratedFillModes(title, ["3:2"], ["simplestRatio"])).toEqual(["simplestRatio"]);
    }
  });

  it("对共同要求、歧义上下文、非比例答案与非目标模式保持原判分", () => {
    for (const [title, answers] of [
      ["两空均用最简整数比表示：____、____。", ["1:2", "3:4"]],
      ["第一空和第二空用最简整数比表示：____、____。", ["1:2", "3:4"]],
      ["比较甲、乙两组数据后填写：____。", ["3:2"]],
      ["两个量成正比例，填写相应的数值：____。", ["3:2"]],
      ["正比例函数的比例系数为____。", ["3:2"]],
      ["甲、乙两数之比为____。", ["3/2"]],
      ["甲、乙两数之比为____。", ["0:0"]],
    ] as const) {
      const modes = answers.map(() => "simplestRatio" as const);
      expect(normalizeGeneratedFillModes(title, answers, modes)).toEqual(modes);
    }
    for (const mode of ["ratio", "decimal", "text"] as const) {
      expect(normalizeGeneratedFillModes("甲、乙的质量之比为____。", ["3:2"], [mode])).toEqual([mode]);
    }
    expect(normalizeGeneratedFillModes(
      "位移与路程的单位均为 m，位移必须带正负号",
      ["-2 m"],
      ["quantity"],
    )).toEqual(["signedDecimal"]);
  });
});
