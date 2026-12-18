import { expect, it } from "vitest";
import { deriveSolutionPath as solve } from "./solution-paths.ts";

it("代点捷径和顶点在区间外的最值都按题面验算",()=>{
  const problem = "已知抛物线 $y=x^2+bx+c$ 经过点 $(1,0)$，且它与 $x$ 轴的两个交点之间的距离为 $4$，则 $b+c=$ ______。";
  expect(solve(problem)).toMatchObject({answer:-1,level:"basic",shortcut:expect.stringContaining("代入")});
  expect(solve("抛物线 y=-3x²+mx+n 过点 (1,-4)，求 n+m 的值。")?.answer).toBe(-1);
  expect(solve("已知二次函数y=x²-4x+3，当0≤x≤1时，求最小值。")?.answer).toBe(0);
  expect(solve("已知二次函数y=x²-4x+3，当0≤x≤3时，求最小值。")?.answer).toBe(-1);
  for(const p of [problem.replace("1,0","-1,0"),problem.replace("b+c","b-c"),
    problem.replace("经过","不经过"),problem.replace("b+c","(b+c)²"),problem.replace("x^2","x2"),
    "已知二次函数y=x²-4x+3，当0≤x≤3且x为整数时，求最小值。"]) expect(solve(p)).toBeUndefined();
});
it("导轨是否接通和小问是否铺好步骤分开判断",()=>{
  const question="金属棒垂直搁在导轨上，在匀强磁场中匀速运动。求(1)感应电动势与感应电流；(2)安培力；(3)功和热。";
  expect(solve(question)?.problem).toContain("接通");
  expect(solve("回路闭合。"+question)).toMatchObject({level:"standard",shortcut:expect.stringContaining("顺序")});
  expect(solve("回路闭合。"+question+"比较两种方案。")).toBeUndefined();
  expect(solve("如图。"+question)).toBeUndefined();
  expect(solve("回路断开。"+question)).toBeUndefined();
});
it("换数字但同一步骤可以比对，不同四则运算保持独立",()=>{
  expect(solve("2+2等于几？")?.method).toBe(solve("3+7=____")?.method);
  expect(solve("2+2等于几？")?.method).not.toBe(solve("3×7=____")?.method);
  expect(solve("2+2=____，并证明")?.answer).toBeUndefined();
});
