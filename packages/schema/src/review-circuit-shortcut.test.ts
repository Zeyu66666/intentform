import { expect, it } from "vitest";
import type { DifficultyLevel } from "./constants.ts";
import type { ReviewTask } from "./independent-review.ts";
import { circuitShortcutFindings } from "./review-circuit-shortcut.ts";

const second = String.raw`一个单匝线圈（电阻 $r=1\,\Omega$）与两个定值电阻 $R_1=3\,\Omega$、$R_2=6\,\Omega$ 组成闭合回路，其中 $R_1$ 与 $R_2$ 并联后再与线圈串联，导线电阻不计。线圈平面与磁场垂直，取线圈平面法线方向为磁场正方向。穿过单匝线圈的磁通量 $\Phi$ 随时间变化为：$0\le t\le 2.0\,\mathrm{s}$ 内，$\Phi$ 从 $0.20\,\mathrm{Wb}$ 均匀增加到 $0.60\,\mathrm{Wb}$；$2.0\,\mathrm{s}\le t\le 6.0\,\mathrm{s}$ 内，$\Phi$ 从 $0.60\,\mathrm{Wb}$ 均匀减小到 $0.20\,\mathrm{Wb}$。求 $0\sim2.0\,\mathrm{s}$ 内与 $2.0\sim6.0\,\mathrm{s}$ 内电阻 $R_1$ 中产生的焦耳热之比 $Q_1:Q_2=$ ____（填最简正整数比）。`;
const fourth = String.raw`一个匝数 $N=100$、面积 $S=0.040\ \mathrm{m^2}$ 的线圈，与阻值 $R_1=6\ \Omega$、$R_2=2\ \Omega$ 的两个电阻串联成闭合回路，线圈电阻不计，线圈平面与磁场垂直。磁场垂直穿过线圈平面，其大小随时间分段均匀变化：$0\sim0.50\ \mathrm{s}$ 内由 $0.20\ \mathrm{T}$ 均匀增大到 $0.30\ \mathrm{T}$；$0.50\ \mathrm{s}\sim1.00\ \mathrm{s}$ 内由 $0.30\ \mathrm{T}$ 均匀减小到 $0.15\ \mathrm{T}$。则第一段时间内 $R_1$ 上产生的焦耳热与第二段时间内 $R_2$ 上产生的焦耳热之比为 ____（填最简整数比）。`;

function make(title: string, difficulty: DifficultyLevel | null = "comprehensive",
  action = "计算两段时间内同一电阻的焦耳热之比"): ReviewTask {
  const target = difficulty ? { difficulty, action } : undefined;
  return { number: 6, item: { id: "q06", type: "fill", title, required: true }, ...(target ? { target } : {}) };
}

it("第二卷 q06：同一电阻的焦耳热比可直接比较电动势平方与时间", () => {
  for (const difficulty of ["comprehensive", "advanced"] as const) {
    const found = circuitShortcutFindings(make(second, difficulty));
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ kind: "bypass" });
    expect(found[0]?.evidence).toMatch(/R1.*分流.*约去/u);
    expect(found[0]?.correction).toMatch(/不同.*焦耳热.*J/u);
  }
});

it("第四卷 q06：两段分别测 R1、R2，不报条件冗余", () => {
  expect(circuitShortcutFindings(make(fourth, "advanced"))).toEqual([]);
});

it("只检查综合或压轴目标", () => {
  for (const difficulty of ["basic", "standard", null] as const) {
    expect(circuitShortcutFindings(make(second, difficulty))).toEqual([]);
  }
});

it("开关、变阻器或线圈变化时保守排除", () => {
  const changed = [
    second.replace("导线电阻不计。", "电路还串联一只二极管。"),
    second.replace("导线电阻不计。", "导线电阻不计，电路中有可切换的开关。"),
    second.replace("导线电阻不计。", "导线电阻不计，$R_1$ 为滑动变阻器且滑片可调。"),
    second.replace("一个单匝线圈", "一个匝数可变的线圈"),
  ];
  for (const title of changed) {
    expect(title).not.toBe(second);
    expect(circuitShortcutFindings(make(title, "advanced"))).toEqual([]);
  }
});

it("求绝对焦耳热或要求解释电路时保守排除", () => {
  const absolute = second.replace("焦耳热之比 $Q_1:Q_2=$ ____（填最简正整数比）",
    "焦耳热 $Q_1=$ ____ $\\mathrm{J}$");
  const combined = second.replace("（填最简正整数比）。",
    "（填最简正整数比），并求第一段时间内 $R_1$ 的焦耳热（单位：$\\mathrm{J}$）。");
  const explained = second.replace("（填最简正整数比）。", "（填最简正整数比），并说明理由。");
  for (const title of [absolute, combined, explained]) {
    expect(title).not.toBe(second);
    expect(circuitShortcutFindings(make(title, "advanced"))).toEqual([]);
  }
  expect(circuitShortcutFindings(make(second, "advanced", "解释电路并求两段焦耳热之比"))).toEqual([]);
});
