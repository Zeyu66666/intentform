import { describe, expect, it } from "vitest";
import {
  compareFillAnswer, fillInstructionsByBlank, reviewQuizItems, suggestFillModes, suggestLegacyFillModes,
  type FillMode,
} from "./index.ts";

describe("多空题的书写要求", () => {
  it.each([
    "速度为 ____（允许单位换算），位移为 ____（单位为 m）",
    "计算速度和位移。第一空允许单位换算，第二空单位为 m",
    "计算速度和位移。第 2 空单位为 m；第 1 空允许单位换算",
  ])("只对允许换算的空建议换算 · %s", title => {
    const expected = ["36 km/h", "5 m"];
    const modes = suggestFillModes(title, expected);
    expect(modes).toEqual(["quantity", "decimal"]);
    expect(compareFillAnswer(expected, ["10 m/s", "5.0 m"], modes)).toBe(true);
    expect(compareFillAnswer(expected, ["10 m/s", "500 cm"], modes)).toBe(false);
    expect(suggestLegacyFillModes(title, expected)).toEqual(["quantity", "quantity"]);
  });

  it("精度要求不影响其他空的最简比，也不误报正确的判分组合", () => {
    const title = "计算两数之比 ____，商为 ____。第一空用最简整数比，第二空保留两位小数";
    const answer = ["2:3", "0.67"];
    expect(suggestFillModes(title, answer)).toEqual(["simplestRatio", "text"]);
    const issues = (fillModes: readonly FillMode[]) => reviewQuizItems([
      { type: "fill", id: "ratio", title, required: true, answer, fillModes },
    ]).get("ratio")?.map(issue => issue.kind) ?? [];
    expect(issues(["simplestRatio", "text"])).toEqual([]);
    expect(issues(["simplestRatio", "decimal"])).toEqual(["precisionFormat"]);
  });

  it("要求只作用于紧邻的空，第一空的分数无需约分", () => {
    const title = "计算结果为 ____（可写小数或分数）和 ____（可写小数或最简分数）";
    const modes = suggestFillModes(title, ["0.5", "0.75"]);
    expect(modes).toEqual(["rational", "reducedRational"]);
    expect(compareFillAnswer(["0.5", "0.75"], ["2/4", "3/4"], modes)).toBe(true);
    expect(compareFillAnswer(["0.5", "0.75"], ["2/4", "6/8"], modes)).toBe(false);
  });

  it("不猜测共同要求、题空数量不符或范围有歧义的要求", () => {
    for (const title of [
      "计算长度 ____ 和 ____（两空均保留两位小数）", "计算长度，第一空和第二空允许单位换算",
      "计算长度 ____（允许单位换算）", "计算长度，第 3 空单位为米",
      "求速度 ____ 和 ____（用时分别是 3 秒和 4 秒）",
    ]) expect(fillInstructionsByBlank(title, 2)).toEqual([title, title]);
  });
});
