import { describe, expect, it } from "vitest";
import { motionPlot, parseQuadratic, plotMismatch, quadraticPlot } from "./index.ts";

describe("用题面确定函数", () => {
  it.each([
    ["$y=x^{2}-4x+3$", 1, -4, 3],
    [String.raw`\(f(x)=-\frac{1}{2}\left(x+2\right)^2+3\)`, -0.5, -2, 1],
    [String.raw`y={\frac12x^2-2x+1}`, 0.5, -2, 1],
    ["二次函数 y=1/2 x²-3/4 x+5，画图", 0.5, -0.75, 5],
    ["y=−（x−1）²+4", -1, 2, 3],
    ["已知 f(x)=x^2-2x+1，与直线 y=2x 有交点", 1, -2, 1],
  ])("还原 %s", (input, a, b, c) => {
    expect(parseQuadratic(input)).toEqual({ a, b, c });
  });
  it.each(["y=x²+mx", "y=x²-2x+c", "y=x²/2", "y=0x²+3", "y=1/0x²", "y=x²，y=x²+1"])(
    "条件不足或不支持的表达式不截断 %s", (input) => {
      expect(parseQuadratic(input)).toBeUndefined();
      expect(quadraticPlot(input, "画出 y=x²")).toBeUndefined();
    });
  it("要求澄清矛盾的补充意图，模型给错系数时转入修复", () => {
    expect(quadraticPlot("y=x²", "y=x²-2x")).toBeUndefined();
    const spec = quadraticPlot("y=(x-2)^2-1", "");
    if (!spec) throw new Error("应解析顶点式");
    expect(plotMismatch("y=x²-4x+3", spec)).toBeUndefined();
    expect(plotMismatch("y=x²-4x+2", spec)?.path).toBe("spec");
  });
});

describe("运动图的单位与折点", () => {
  it("整串复述折点与相邻重复不增加段数", () => {
    const paper = "速度—时间图像从 (0 s, 4 m/s) 到 (4 s, 12 m/s)，再从 (4 s, 12 m/s) 到 (10 s, -6 m/s)。";
    const result = motionPlot(paper + paper, "");
    expect(result?.points).toEqual([[0,4],[4,12],[10,-6]]);
    if (!result) throw new Error("必须生成");
    expect(plotMismatch(paper, { ...result, graphType: "x-t" })?.path).toBe("spec.graphType");
    expect(plotMismatch(paper, { ...result, valueUnit: "km/h" })?.path).toBe("spec.valueUnit");
    expect(plotMismatch(paper, { ...result, points: [[0,4],[10,-6]] })?.path).toBe("spec.points");
  });
  it("保留时间、距离和速度的题面单位", () => {
    expect(motionPlot("x-t 图上（0分钟，0千米），（10分钟，3千米）", "")).toMatchObject({
      graphType: "x-t", timeUnit: "min", valueUnit: "km", points: [[0,0],[10,3]],
    });
    expect(motionPlot("速度时间图，速度单位 km/h，时间单位 h，(0,80)、(1,60)", "")).toMatchObject({
      graphType: "v-t", timeUnit: "h", valueUnit: "km/h",
    });
  });
  it.each(["v-t (0,0),(1,2),(1,3)", "v-t (0,0),(3,1),(2,2)", "v-t (0s,0m),(2s,3m)",
    "v-t (0s,0m/s),(1h,10km/h)", "x-t (0,1),(2,3m/s)", "加速度时间图(0,1),(2,2)",
    "运动图像 (0,1),(2,2)", "v-t (0,2),(2,1ft/s)"])("不臆造 %s", (input) => {
      expect(motionPlot(input, "")).toBeUndefined();
    });
  it("不同来源冲突不拼接", () => {
    expect(motionPlot("v-t (0,0),(2,2)", "(0,0),(4,3)")).toBeUndefined();
    expect(motionPlot("v-t (0,0),(2,2)", "x-t")).toBeUndefined();
  });
});
