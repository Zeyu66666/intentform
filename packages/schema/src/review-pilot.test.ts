import { expect, it } from "vitest";
import {
  checkIndependentAnswer, reviewQuizItems, stemReferencesFigure, type FormItem,
} from "./index.ts";
import { deriveSolutionPath } from "./solution-paths.ts";

const ratio = {id:"heat",type:"fill",required:true,title:"总焦耳热之比 $Q_1:Q_2=$ ____。",
  answer:["1:4"],fillModes:["simplestRatio"]} as const;
const section = {id:"sec",type:"section",title:"填空题",description:"各空均填写最简正整数比"} as const;
function issues(...items:FormItem[]) {
  return reviewQuizItems(items).get(ratio.id)?.filter(i=>i.kind==="formatConflict") ?? [];
}
it("题干未明确最简比时指出等值答案可能失分，保持原判分",()=>{
  expect(checkIndependentAnswer(ratio,["2:8"])).toBe("disagree");
  expect(issues(ratio)[0]?.evidence).toContain("最简");
  expect(issues({...ratio,title:ratio.title+"不要求最简整数比"})).toHaveLength(1);
  expect(issues({...ratio,title:ratio.title+"（请化为最简整数比）"})).toHaveLength(0);
  expect(issues({...ratio,fillModes:["ratio"]})).toHaveLength(0);
  expect(issues({...ratio,fillModes:["ratio"],title:"按最简比填写____"})).toHaveLength(1);
});
it("最简比要求区分分节与各空",()=>{
  expect(issues(section,ratio)).toHaveLength(0);
  expect(issues(section,{...section,id:"new_sec",description:""},ratio)).toHaveLength(1);
  const pair={...ratio,title:"速度之比____（最简整数比），热量之比____。",
    answer:["1:2","1:4"],fillModes:["simplestRatio","simplestRatio"]} as const;
  expect(issues(pair).map(i=>i.evidence)).toEqual([expect.stringContaining("第 2 空")]);
});
it("纯文字俯视方向与真正引用附图区分",()=>{
  expect(stemReferencesFigure("俯视图中北侧导轨在上方、南侧导轨在下方，导轨电阻不计。")).toBe(false);
  for (const q of ["如图，俯视图中上方为北侧。","根据俯视图中标记判断", "俯视图中 A 点的电流方向", "图中北侧导轨在上方"]) {
    expect(stemReferencesFigure(q)).toBe(true);
  }
});
it("开口决定只需比较端点时，不虚增一个顶点判断步骤",()=>{
  for (const [title,answer] of [
    ["已知二次函数 $y=x^2-4x+3$，当 $-1\\le x\\le 3$ 时，该函数的最大值是 ____。",8],
    ["已知二次函数 $y=-x^2+6x-4$，当 $2\\le x\\le 7$ 时，$y$ 的最小值是 ____。",-11],
  ] as const) {
    const path=deriveSolutionPath(title);
    expect(path).toMatchObject({answer,level:"basic"});
    expect(path?.basis).toContain("端点");
    expect(path?.solution).not.toMatch(/f\(2\) = -1|f\(3\) = 5/u);
  }
  expect(deriveSolutionPath("已知二次函数y=x²-4x+3，当0≤x≤3时，求最小值。")).toMatchObject({answer:-1,level:"standard"});
});
