import { expect,it } from "vitest";
import { reviewGeometry } from "./review-geometry.ts";

const conflict = String.raw`在 $\mathrm{Rt}\triangle ABC$ 中，$\angle C=90^\circ$，$\angle A=50^\circ$，$AB=10$，$AC=6$，$BC=8$；在 $\mathrm{Rt}\triangle DEF$ 中，$\angle F=90^\circ$，$\angle E=50^\circ$，$DE=15$，$EF=9$。则下列结论正确的是（　）`;
const tangent = String.raw`在直角三角形 $ABC$ 中，$\angle ACB=90^\circ$，$AC=6$，$BC=8$，$AB=10$。点 $P$ 在边 $AB$ 上（可与 $A$ 或 $B$ 重合），且同时满足：① $\triangle ACP$ 与 $\triangle ABC$ 相似；② 过 $A,C,P$ 三点的圆与直线 $BC$ 相切。求点 $P$ 在 $AB$ 上的所有可能位置（用 $AP$ 的长表示），并说明理由。`;

it("从两组条件独立复算锐角，不看教师答案",()=>{
  const row = reviewGeometry(conflict);
  expect(row?.problem).toContain("53.13°");
  expect(row?.problem).toContain("50°");
  expect(row?.problem).toContain("∠E");
});
it("用切线反推垂足，缩短题目预期的分类路径",()=>{
  const row = reviewGeometry(tangent);
  expect(row?.solution).toContain("AC 为直径");
  expect(row?.solution).toContain("AP = 3.6");
  expect(row?.level).toBe("comprehensive");
  expect(row?.shortcut).toContain("分类");
});
it("换点名、换数据、调换边与字母顺序仍可验算",()=>{
  expect(reviewGeometry("∠XYZ=90°，ZY=12，XZ=13，XY=5，∠YXZ=30°，求面积")?.problem).toContain("67.38°");
  expect(reviewGeometry("∠H=90°，DF=10，HF=7，DH=6，求面积")?.problem).toContain("勾股");
  expect(reviewGeometry("∠R=90°，TR=3，RS=4，TS=5，点 Q 在线段 ST 上，△TRQ 与 △TSR 相似，过 Q、R、T 三点的圆与 SR 相切，求 TQ 的长")?.solution).toContain("TQ = 1.8");
});
it.each([
  "∠C=90°，AC=6，BC=8，AB=10，∠A≈53°",
  "∠C=90°，AC=6，BC=8，AB=10，∠A=53°（精确到度）",
  "∠C=90°，AC=6，BC=8，AB=10，∠A=50°，判断该三角形是否存在",
  "∠C=90°，AC=6，BC=8，AB=10，∠DEF=50°",
  "∠C=90°，AC=6，BC=8，AB=10，∠DAB=50°",
  "∠C=90°，AC=3，AB=6，∠A=60°",
  "∠C=90°，AC=6x，AB=10，∠A=50°",
  "∠C=90°，AC=6/7，AB=10，∠A=50°",
  "∠C=90°，AC=6，AB=10√2，∠A=50°",
])("不误判近似量、反例、外角或不完整数据 %#",stem=>{
  expect(reviewGeometry(stem)?.problem).toBeUndefined();
});
it("不能仅因出现切线、相似、动点就降档",()=>{
  for (const stem of [tangent.replace("BC$ 相切","AB$ 相切"),tangent.replace("在边","在射线"),tangent.replace("相切","相交")]) {
    expect(reviewGeometry(stem)?.shortcut).toBeUndefined();
  }
});
