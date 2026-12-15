import { expect, it } from "vitest";
import { checkSubjectData, quadraticInterval, reviewQuizItems } from "./index.ts";

const first = { type: "fill", id: "q05", required: true, answer: ["8"], fillModes: ["decimal"],
  title: "已知函数 $y=2x^2-8x+1$，当 $1\\le x\\le 4$ 时，该函数的最大值与最小值之差为 ____（只填数值）。" } as const;

it("从题干重新取数，改变答案或解析不会改变计算过程", () => {
  const good = checkSubjectData(first);
  const bad = { ...first, answer: ["7"], explanation: "最终答案为 7。" };
  expect(good?.facts.join(" ")).toContain("最小值 -7，最大值 1，差 8");
  expect(good?.discrepancy).toBeUndefined();
  expect(checkSubjectData(bad)?.facts).toEqual(good?.facts);
  expect(reviewQuizItems([bad]).get("q05")?.[0]?.kind).toBe("calculationConflict");
  expect(checkSubjectData({ ...first, answer: ["16/2"] })?.discrepancy).toBeUndefined();
});

it("端点、开口方向、无效范围和单点区间", () => {
  const q = { a:-1,b:2,c:3 };
  expect(quadraticInterval(q,2,4)).toMatchObject({ minimum:-5, maximum:3, samples:[[2,3],[4,-5]] });
  expect(quadraticInterval(q,-1,2)?.maximum).toBe(4);
  expect(quadraticInterval(q,1,1)?.samples).toEqual([[1,4]]);
  expect(quadraticInterval(q,1,-1)).toBeUndefined();
  expect(quadraticInterval({ ...q,a:0 },0,1)).toBeUndefined();
});

it.each(["x∈[0,2] 且 x 是正整数","0<x<2","0≤x≤2 或 3≤x≤4","0≤x≤2/3","x∈[0,2]，请保留小数"])(
  "有额外限制或精度约束时不比对 %s", range => {
    expect(checkSubjectData({ ...first, title:"$y=x^2$，"+range+"，最小值为____" })?.discrepancy).toBeUndefined();
  },
);

it("只对明确的分段直线计算速度时间图，不把坐标点当曲线或另一物体", () => {
  const title = "速度—时间图像由两段直线组成，连接 (0 s,4 m/s)、(2 s,12 m/s)、(6 s,-4 m/s)。";
  const result = checkSubjectData({ ...first, title });
  expect(result?.facts.join(" ")).toContain("5 s 反向");
  expect(result?.facts.at(-1)).toContain("位移 32 m，路程 36 m");
  for (const variation of [title.replace("直线","曲线"), title.replaceAll(" m/s","").replaceAll(" s",""), title.replace("12 m/s","12 m"), "甲和乙"+title]) {
    expect(checkSubjectData({ ...first, title:variation })).toBeUndefined();
  }
});
