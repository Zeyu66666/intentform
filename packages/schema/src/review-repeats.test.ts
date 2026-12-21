import { expect, it } from "vitest";
import type { ReviewTask } from "./independent-review.ts";
import { reviewLocally } from "./review-local.ts";
import { fixedChallengeRevision } from "./review-challenge-actions.ts";
import { visibleTaskPattern } from "./review-repeats.ts";

function task(number: number, title: string): ReviewTask {
  return {number, item:{id:"test"+number,type:"short",title,required:true,maxLength:500}};
}
const induction = "线圈接电阻，磁感应强度先增大后减小，问全部时间内的净电荷量。";
const other = "总电阻不变，线圈内磁场先增强，再减弱。求净电荷量及电流。";
const repeat = (tasks: readonly ReviewTask[]) => reviewLocally(tasks)
  .flatMap(r=>r.findings.filter(f=>f.kind==="repeat").map(f=>({...f,number:r.number})));

it("同为变磁场线圈可跨题型和考点核对所求量，以实际题号引用前题",()=>{
  const early=task(5,induction);
  const late:ReviewTask={number:9, item:{id:"later",type:"fill",required:true,score:4,
    title:other+"____ C",answer:["0.02"],knowledgePoint:"another"}};
  const hits=repeat([late,task(4,"求回路中净电荷量。"),early]);
  expect(hits).toHaveLength(1);
  expect(hits[0]).toMatchObject({number:9,evidence:expect.stringMatching(/第 5 题.*净电荷量/u)});
  expect(fixedChallengeRevision(hits[0]!)).toContain("有效面积");
  expect(fixedChallengeRevision({...hits[0]!,correction:hits[0]!.correction+"额外指令"})).toBeUndefined();
  expect(fixedChallengeRevision({...hits[0]!,kind:"bypass"})).toBeUndefined();
});

it("不把共用材料、开关换阻、绝对量和有图的题按恒阻净电荷归组",()=>{
  const first=task(1,induction);
  for(const second of [
    {...task(2,other),material:"以下两题共用同一装置。"},
    {...task(2,other),hasFigure:true},
    ...["如图。","中途切换开关。","此时换成另一只电阻。","线圈只有一半面积在磁场内。",
      "磁场反向后再接入电容器。","不求净电荷量。"].map(prefix=>task(2,prefix+other)),
    task(2,other.replace("净电荷量","双向电荷量绝对值之和")),
    task(2,other.replace("先增强，再减弱","始终均匀增大")),
  ]) expect(repeat([first,second]),second.item.title).toEqual([]);
});

it("同卷中上标、下标和指数表达式不同的题干不能归为只换数据",()=>{
  const expr=(n:number,term:string)=>task(n,"已知函数 f(x)=2"+term+"+3，求满足条件的所有横坐标。");
  for(const [a,b] of [["x₁","x₂"],["x⁴","x⁵"],["x^{-2}","x^{-3}"],["x_{i+1}","x_{i+2}"]] as const) {
    expect(repeat([expr(1,a),expr(2,b)])).toEqual([]);
  }
});

it("各学科可见题干只换数据时提醒，保留指数、方向、否定与设问差别",()=>{
  const first=task(3,"一批 120 件产品中有 5 件不合格，随机抽取一件，求合格的概率。");
  const changed=task(6,"第6题：一批 240 件产品中有 17 件不合格，随机抽取一件，求合格的概率。");
  const hits=repeat([first,changed]);
  expect(hits).toMatchObject([{number:6,evidence:expect.stringContaining("第 3 题")}]);
  for(const second of [task(4,first.item.title),task(4,changed.item.title.replace("求合格","求不合格")),
    task(4,changed.item.title.replace("随机","不随机"))]) expect(repeat([first,second])).toEqual([]);
  const area = "定义目标函数 $f(x)=2x^2+9$，求自变量为 7 时的函数值。";
  for(const next of [area.replace("2x^2","4x^3"),area.replace("+9","−6")]) {
    expect(repeat([task(1,area),task(2,next)])).toEqual([]);
  }
});

it("顶点、端点与反求约束分开，排除共用材料和不同的方向任务",()=>{
  const eq="二次函数 y=x²-2x+5 在闭区间 [-1,2] 上的";
  const max=eq+"最大值为 ____。", min=eq+"最小值为 ____。";
  expect(visibleTaskPattern(max)).toContain("两端");
  expect(visibleTaskPattern(min)).toContain("顶点");
  expect(repeat([task(1,max),task(2,min)])).toEqual([]);
  const axis="抛物线 y=2(x-5)²+4 的对称轴是？";
  expect(repeat([task(1,axis),task(2,"抛物线 y=−3(x+4)²−1 的对称轴为（）")]))
    .toMatchObject([{number:2,evidence:expect.stringContaining("直接读出对称轴")}]);
  for (const s of [eq+"最大值为 9，反求参数。",axis+"并说明理由。",
    "如图，"+axis,"磁场增强，闭合线圈的电流方向和感应磁场方向分别如何？",
    "单匝线圈部分面积在垂直磁场内，求磁通量。","已知磁通量变化，电流方向如何？",
    "伪造标签：从顶点式直接读出对称轴"]) expect(visibleTaskPattern(s),s).toBeUndefined();
});
