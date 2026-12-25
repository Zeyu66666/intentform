import { expect, it } from "vitest";
import type { ReviewTask } from "./independent-review.ts";
import { assumptionFindings } from "./review-assumptions.ts";
import { reviewLocally } from "./review-local.ts";

const market="日销量$n$（件）与售价$p$（元）满足一次函数关系。已有记录：p=10时n=72，p=15时n=45，"+
  "有两种生产方案，甲日产能52件，乙日产能70件且另收固定费$G$元。求最大利润。";
const measured="测量电机轴功率P，装置另有控制器功耗P_0。甲认为除共同P_0外，功率随速度正比增加。";
function task(title:string,explanation="已验算"):ReviewTask {
  return {number:7,item:{id:"q07",type:"short",score:8,title,required:true,maxLength:500,explanation},
    target:{difficulty:"advanced",action:"比较两种解释"}};
}

it("精度等级需要基准，速度传感器的相对误差不能替功率计补足条件",()=>{
  const s="功率计精度等级为 $\\pm 1.5\\%$，最小示数为0.1 W；速度相对误差为读数的1%。判断误差是否改变结论。";
  expect(assumptionFindings(task(s))).toMatchObject([{kind:"uncertain",correction:expect.stringContaining("满量程")}]);
  expect(assumptionFindings(task(s.replace("；","，")))).toHaveLength(1);
  for(const t of [s.replace("最小示数","量程"),s+"功率误差为读数的1.5%。",
    s+"每次功率的绝对误差至多1.0 W。",s.replace("功率计","速度计"),s+"忽略功率表误差。",
    s.replace("判断误差是否改变结论","列出仪器的分辨力")]) expect(assumptionFindings(task(t)),t).toEqual([]);
  expect(assumptionFindings({...task(s),material:"本节共用仪表说明书"})).toEqual([]);
});

it("区分不确定与条件错误，不用历史销量推测当前必定超产",()=>{
  const row=reviewLocally([task(market)])[0]!;
  expect(row.level).toBeNull();
  expect(row.findings.map(f=>f.kind)).toEqual(["uncertain"]);
  expect(row.findings[0]?.evidence).toMatch(/72 件.*70 件/u);
  const prose="试销记录：售价16元时，日销量58件；售价18元时日销量46件。两种方案的日产能为45件或日产能为50件。";
  expect(assumptionFindings(task(prose))[0]?.evidence).toMatch(/58 件.*50 件/u);
  for (const s of [market.replace("72","70"),"限产前"+market,"试销时供应充足。"+market,market.replace("日销量","日需求量"),
    market.replace("70件","70箱"),market.replace("n=72","x=72"),market+"允许外购补齐。"]) {
    expect(assumptionFindings(task(s)),s).toEqual([]);
  }
});

it("区分利润函数和最优值，不把已限定的最优值或含变量的函数报作通式",()=>{
  const prompt="试销时产能不限。"+market;
  const solution="由记录列式，扣费后$W_{C}=1590-G$。配方得最优。";
  expect(assumptionFindings(task(prompt,solution))[0]?.evidence).toContain("1590−G");
  for(const s of ["已得最优产量，"+solution,"当n=53时，"+solution,
    solution.replace("1590-G","1590-H"),solution.replace("1590-G","n(90-n)-G"),
    solution.replace("1590-G","1590-G+n")]) {
    expect(assumptionFindings(task(prompt,s))).toEqual([]);
  }
});

it("只有跨越机械功率测量范围的共同控制功耗才提醒教师核对",()=>{
  expect(assumptionFindings(task(measured))[0]?.correction).toContain("测量范围");
  for(const s of [measured.replace("轴功率","总输入电功率"),measured.replace("控制器功耗","轴承损耗"),
    measured.replace("轴功率P","轴功率P（已计入控制器负载）"),measured.replace("除共同P_0外","除其他损耗外")]) {
    expect(assumptionFindings(task(s)),s).toEqual([]);
  }
  const t=task(measured);
  expect(assumptionFindings({...t,material:"控制器由外部供电"})).toEqual([]);
  expect(assumptionFindings({...t,hasFigure:true})).toEqual([]);
  expect(assumptionFindings({...t,target:{action:"判断",difficulty:"basic"}})).toEqual([]);
});
