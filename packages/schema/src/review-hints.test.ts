import { expect, it } from "vitest";
import type { DifficultyLevel } from "./constants.ts";
import type { ReviewTask } from "./independent-review.ts";
import { advancedHintFindings } from "./review-hints.ts";

function task(title: string, difficulty: DifficultyLevel | null = "advanced"): ReviewTask {
  return {
    number: 8,
    item: { id: "q08", type: "fill", title, required: true },
    ...(difficulty ? { target: { difficulty, action:"独立分析" } } : {}),
  };
}

it("识别按多条规律给路线的压轴题提示", () => {
  const found = advancedHintFindings(task("某制动装置中，请根据感应电动势、闭合电路欧姆定律和能量关系，求制动产生的热量。"));
  expect(found).toHaveLength(1);
  expect(found[0]).toMatchObject({ kind: "bypass" });
  expect(found[0]?.evidence).toContain("请根据感应电动势、闭合电路欧姆定律和能量关系");
  expect(found[0]?.correction).toMatch(/删除.*路线|删除.*清单/u);
});

it("识别指定辅助函数与步骤顺序", () => {
  const aux = advancedHintFindings(task("已知函数 f(x)，请先构造辅助函数，再证明不等式成立。"));
  expect(aux[0]).toMatchObject({ kind: "bypass" });
  expect(aux[0]?.evidence).toContain("构造辅助函数");
  expect(aux[0]?.correction).toContain("辅助函数");
  const steps = advancedHintFindings(task("解决本题时，先求导，再求单调区间，最后求最值。"));
  expect(steps[0]?.evidence).toMatch(/先求导[,，]再求单调区间/u);
  expect(steps[0]?.correction).toMatch(/分步|步骤/u);
});

it("识别明示关键分界和显式分类区间", () => {
  for (const [title, phrase] of [
    ["讨论方程根的情况时，以 $x=1$ 为分界分类讨论。", "为分界"],
    ["以 x=1 为界，分两类讨论函数的零点。", "为界"],
    ["分界点为 x=1，请据此求解。", "分界点"],
    ["分别就 x<0、x=0、x>0 讨论函数的单调性。", "分别就"],
    ["当 x<0、x=0、x>0 时分别讨论函数的性质。", "分别讨论"],
    ["请在 x=1 两侧分类讨论函数的性质。", "两侧"],
  ] as const) {
    const found = advancedHintFindings(task(title));
    expect(found[0]?.kind, title).toBe("bypass");
    expect(found[0]?.evidence, title).toContain(phrase);
    expect(found[0]?.correction, title).toMatch(/分界|分类|区间/u);
  }
});

it("只认压轴目标并忽略题号、答案、解析与命题字段", () => {
  const title = "请根据感应电动势、闭合电路欧姆定律和能量关系，求制动产生的热量。";
  for (const level of ["basic", "standard", "comprehensive", null] as const) {
    expect(advancedHintFindings(task(title, level))).toEqual([]);
  }
  const clean: ReviewTask = {
    number: 8,
    item: { id: "q08", type: "fill", title: "求制动产生的热量。", required: true,
      explanation: "先构造辅助函数，以 x=1 为分界分类讨论。",
      answer: ["请根据感应电动势、闭合电路欧姆定律和能量关系"] },
    material: "请先构造辅助函数。", hasFigure: true,
    target: { difficulty: "advanced", action: "先构造辅助函数", rubric: "分界点为 x=1" },
  };
  expect(advancedHintFindings(clean)).toEqual([]);
  const a = task(title);
  const b: ReviewTask = { ...a, number: 99, item: { id: "q99", type: "fill", title, required: true,
    explanation: "请先构造辅助函数。", answer: ["x=0"] } };
  expect(advancedHintFindings(b)).toEqual(advancedHintFindings(a));
  expect(advancedHintFindings(b)[0]?.evidence).not.toMatch(/第\s*\d+\s*题/u);
});

it("不误报合理要求、已知公式、学科名与普通分问", () => {
  for (const title of [
    "证明不等式成立，要求写出完整证明过程，并说明等号成立的条件。",
    "根据下表中的质量数据反算反应物纯度，写出完整计算过程。",
    "已知感应电动势满足 $E=BLv$，闭合电路欧姆定律成立，求电流。",
    "使用欧姆定律求通过电阻的电流。",
    "请从动量定理和动能定理中任选一个说明理由。",
    "分类分界点是 多少？说明依据。",
    "由动能定理求物块滑到底端的速度大小。",
    "求实数 a 的取值范围，并说明理由。",
    "求函数的单调区间，必要时分类讨论。",
    "（1）求函数 f(x) 的导数；（2）判断其单调性；（3）求最值。",
    "已知分段函数当 x≤0 时...；当 x>0 时...，求其最大值。",
    "以原点为界的两条曲线分别位于第一、第三象限，求交点。",
    "区域分界线为 y=x，求该区域绕直线旋转所得几何体的体积。",
    "已知用作辅助函数的 g(x)=x^2，证明原不等式成立。",
  ]) expect(advancedHintFindings(task(title)), title).toEqual([]);
});

it("保守排除明确否定提示的表述", () => {
  for (const title of [
    "证明时无需构造辅助函数，直接使用已知结论。",
    "本题不要求先构造辅助函数，证明完整即可。",
    "不要把 x=1 作为分界来分类讨论，只需说明依据。",
    "证明过程不要使用动能定理和动量定理，只可使用已知恒等式。",
  ]) expect(advancedHintFindings(task(title)), title).toEqual([]);
  const resumed = advancedHintFindings(task("无需证明，请根据感应电动势、闭合电路欧姆定律和能量关系求热量。"));
  expect(resumed).toHaveLength(1);
});

it("已有解题路径捷径时不重复报警", () => {
  const title = "回路闭合。金属棒垂直搁在导轨上，在匀强磁场中匀速运动。请根据感应电动势、闭合电路欧姆定律和能量关系，求(1)感应电动势与感应电流；(2)安培力；(3)功和热。";
  expect(advancedHintFindings(task(title))).toEqual([]);
});
