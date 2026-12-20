import { expect, it } from "vitest";
import type { ReviewTask } from "./independent-review.ts";
import { challengeFindings } from "./review-challenge.ts";
import { reviewLocally } from "./review-local.ts";

function task(title: string): ReviewTask {
  return {number:8, item:{id:"q08",type:"short",required:true,maxLength:500,title},
    target:{difficulty:"advanced",action:"自行设计判据"}};
}

const rail = "金属棒沿导轨进入磁场。（1）导出棒在磁场内运动时速率 $v$ 与 $x$ 的关系式。"+
  "（2）求临界初速度；（3）分别对几种初速判断能否在有限时间内穿出。";
const table = "两种解释，判断附加功率是否来自恒定附加阻力矩。"+
  "$v$（m/s）：0.5，1，1.5；$P_0$（W）：0.4，0.8，1.2；$P$（W）：0.8，2.4，4.8。";
const data = "测得机械损耗，每次误差 ±0.02 W。$R=4$ Ω 时，v=1 m/s 得 1.70 W，v=2 m/s 得 3.20 W；"+
  "$R=10$ Ω 时，以上两速度分别得 1.40 W、2.00 W。乙，单次耗能与回路电阻几乎无关，判断哪种解释成立。";

it("只提示关键路线被拆为小问，保留对端点证明的评价，不擅自定档",()=>{
  const row = reviewLocally([task(rail)])[0]!;
  expect(row.level).toBeNull();
  expect(row.findings).toHaveLength(1);
  expect(row.findings[0]).toMatchObject({kind:"bypass",evidence:expect.stringContaining("有限时间")});
  for(const s of [rail.split("（2）")[0]!,rail.replace("导出","不要求导出"),
    rail.replace("临界","指定"),rail.replace("分别","")]) {
    expect(challengeFindings(task(s))).toEqual([]);
  }
});

it("按照速度值对齐不同电阻的读数，只有误差区间严格分离才提示",()=>{
  const check = (s:string)=>challengeFindings(task(s))[0]?.evidence;
  expect(check(data)).toMatch(/1 m\/s.*0\.3 W.*0\.04 W.*容许差/u);
  const other = data.replace("以上两速度分别得 1.40 W、2.00 W","v=2 m/s 得 2 W，v=1 m/s 得 1.7 W");
  expect(check(other)).toMatch(/2 m\/s.*1\.2 W/u);
  expect(check(other.replace("2 W，","3.16 W，"))).toBeUndefined();
  for (const s of [data.replace("1.40","1.67").replace("2.00","3.21"),
    data.replace("与回路电阻几乎无关","可随回路电阻改变"), data.replace("误差","相对误差"),
    data.replace("10","4"), data.replace("以上","另取"), data.replace("±0.02 W","未知"),
    data.replace("±0.02 W","±0.02 kW"),data.replace("v=1","v=2"),
    data.replace("判断","求允许最小误差并判断"), other.replace("v=2 m/s 得 2","v=3 m/s 得 2")]) {
    expect(check(s),s).toBeUndefined();
  }
});

it("复算空载差值的平方关系，不把错行、混合单位及非恒定比值当捷径",()=>{
  expect(challengeFindings(task(table))[0]?.evidence).toMatch(/3 组.*1\.6/u);
  for(const s of [table.replace("4.8","4.9"),table.replace("0.5，",""),table.replace("0.5","1"),
    table.replace("0.5","0"),table.replace("m/s","km/h"),table.replace("P_0","P"),table.replace("W","kW")]) {
    expect(challengeFindings(task(s)),s).toEqual([]);
  }
});

it("匀速牵引辨模只提示读数中心值，兼容两种趋势，跳过缺行、不同单位或额外约束",()=>{
  const prompt="测量匀速牵引功率。数据为：v=1 m/s 时 P=2 W；v=2 m/s 时 P=16 W；v=3 m/s 时 P=54 W。"+
    "判断阻力与速度成正比还是与速度的平方成正比，说明模型适用范围。";
  const check=(s:string)=>challengeFindings(task(s));
  expect(check(prompt)[0]?.evidence).toMatch(/P\/v³.*1\.00.*P\/v².*3\.00/u);
  expect(check(prompt.replace("16 W","8 W").replace("54 W","18 W"))[0]?.evidence)
    .toMatch(/P\/v².*1\.00.*P\/v³.*3\.00/u);
  for(const s of [prompt.replace("16 W","12 W"),prompt.replace("1 m/s","0 m/s"),prompt.replace("16 W","16 kW"),
    prompt.replace("3 m/s","2 m/s"),prompt.replace("2 m/s","2 km/h"),prompt.replace("P=54","P=-54"),
    prompt.replace("牵引","制动"),prompt.replace("匀速","变速"),prompt+"另有固定功耗。",
    prompt+"求最小误差。",prompt+"说明如何补测。",prompt+"还有 v=4 m/s 时的数据缺失。",
    prompt.replace("与速度成正比","与速度无关")]) {
    expect(check(s),s).toEqual([]);
  }
  const t=task(prompt);
  expect(challengeFindings({...t,material:"存在未列出的控制误差"})).toEqual([]);
  expect(challengeFindings({...t,hasFigure:true})).toEqual([]);
});

it("限本题可见材料，缺蓝图、非压轴、缺图和共享条件不推断，忽略解析",()=>{
  const base=task("根据记录判断哪种解释成立。");
  expect(challengeFindings({...base,item:{...base.item,explanation:table}})).toEqual([]);
  for(const title of [data,table,rail]) {
    const t=task(title);
    for(const skip of [{number:t.number,item:t.item},{...t,hasFigure:true},{...t,material:"另有固定损耗"},
      {...t,target:{difficulty:"comprehensive",action:"比较"}},{...t,item:{title,type:"fill",id:"q08",required:true}}] as const) {
      expect(challengeFindings(skip)).toEqual([]);
    }
    expect(challengeFindings({...t,material:"本节共 2 题，共 16 分"})).toHaveLength(1);
  }
});

it("仅在压轴经营题连续指定两个建模步骤并据此求最优时提醒，不替教师定档",()=>{
  const market="商品日销量与单价满足一次函数。固定费为a元，只能选择一种生产方案，产量为整数。"+
    "（1）根据记录求销量与售价的函数关系；（2）写出两种方案的利润函数及自变量取值范围；"+
    "（3）随费用变化求所有最优生产方案，证明没有遗漏。";
  const row=reviewLocally([task(market)])[0]!;
  expect(row.level).toBeNull();
  expect(row.findings).toHaveLength(1);
  expect(row.findings[0]).toMatchObject({kind:"bypass",evidence:expect.stringContaining("自主建模")});
  for(const s of [market.split("（3）")[0]!,market.replace("根据记录求","不要求"),
    market.replace("写出","无需写出"),market.replace("固定费","总费用"),
    market.replace("随费用变化",""),market.replace("及自变量取值范围",""),market.replace("求所有最优生产方案","说明成本变化原因"),
    market.replace("（2）","（4）"),market.replace("（1）",""),"求最优方案并证明没有遗漏。"]) {
    expect(challengeFindings(task(s)),s).toEqual([]);
  }
  expect(challengeFindings({...task(market),target:{difficulty:"advanced",action:"分三问引导学生逐步建模"}})).toEqual([]);
  expect(challengeFindings({...task(market),material:"其他约束"})).toEqual([]);
  expect(challengeFindings({...task(market),hasFigure:true})).toEqual([]);
});
