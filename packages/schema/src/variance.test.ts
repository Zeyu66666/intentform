import { describe, expect, it } from "vitest";
import { checkSubjectData, publicView, reviewQuizItems, type FormItem } from "./index.ts";

const data = "甲、乙两组数据（单位：次）分别为：甲组 $1,3,5,7,9$；乙组 $3,5,6,7,9$。";
const task = "分别求出两组的平均数与方差，则甲组数据的方差为 ____（只填数值），甲、乙两组数据的方差之比为 ____（用最简整数比表示，如 $a:b$）。";
const fill = (title:string,answer:string[]):FormItem=>({type:"fill",id:"stats",title,answer,required:true,score:6});

describe("按总体方差验算两组数据",()=>{
  it("读题取数，按题目顺序核对每空，改答案不影响验算且学生看不到过程",()=>{
    const good = checkSubjectData(fill(data+task,["8","2:1"]));
    expect(good?.facts.join(" ")).toContain("甲组平均数 5，方差 8");
    expect(good?.facts.join(" ")).toContain("乙组平均数 6，方差 4");
    expect(good?.facts.at(-1)).toContain("2:1");
    expect(good?.discrepancy).toBeUndefined();
    const bad = fill(data+task,["8","1:2"]);
    expect(checkSubjectData(bad)?.facts).toEqual(good?.facts);
    expect(checkSubjectData(bad)?.discrepancy).toContain("第 2 空");
    const issue = reviewQuizItems([bad]).get("stats")?.[0];
    expect(issue?.kind).toBe("calculationConflict");
    expect(issue?.correction).toContain("方差");
    expect(issue?.correction).not.toContain("2:1");
    expect(JSON.stringify(publicView({meta:{version:1,title:"统计",kind:"quiz",totalScore:6,objectives:[]},
      items:[bad]}))).not.toMatch(/平均数 5|方差 8|2:1|1:2|验算/u);
  });
  it("数据可有小数、负数和不等的组长，保留精确分数结果",()=>{
    const stem = "甲组数据为 -0.1,0.1；乙组数据为 1,2,3。甲组平均数____，乙组平均数____，甲组方差____，乙组方差____，甲组方差与乙组方差之比____。";
    const result = checkSubjectData(fill(stem,["0","2","0.01","2/3","3:200"]));
    expect(result?.facts.at(-1)).toContain("3:200");
    expect(result?.discrepancy).toBeUndefined();
    expect(checkSubjectData(fill(stem,["0","2","0.01","1","3:200"]))?.discrepancy).toContain("第 4 空");
  });
  it("作为比的后项的方差为零时不做除法",()=>{
    expect(checkSubjectData(fill(data.replace("3,5,6,7,9","4,4,4,4,4")+task,["8","2:1"]))?.discrepancy).toContain("方差为 0");
  });
  it.each(["剔除最大值后，","以下为样本方差，","先把甲组每项乘2，","按n-1计算，","交换两个最小值后，","另有丙组。"])(
    "额外条件不推断 · %s",condition=>{
      expect(checkSubjectData(fill(data+condition+task,["0","1:2"]))).toBeUndefined();
    });
  it.each(["1,2,x","1,2,3/4","1,2,3,","1,2 3","1,2,3+1","1,2,3%","1,2,3…","1,2,3，丙组 3,4"])(
    "残缺或混杂数据不验算 · %s",row=>{
      expect(checkSubjectData(fill(data.replace("1,3,5,7,9",row)+task,["9","3:1"]))).toBeUndefined();
    });
});

it("题面列出除以 n 的计算式时保留五空顺序，换为 n-1 时停止验算",()=>{
  const title = "甲组数据为1,3,5,7,9；乙组数据为3,5,6,7,9。请先求两组数据的平均数，再按"+
    "$s^{2}=\\frac{1}{n}\\left[(x_1-\\bar x)^{2}+(x_2-\\bar x)^{2}+\\cdots +(x_n-\\bar x)^{2}\\right]$ 求方差，最后求甲组方差与乙组方差之比的最简整数比。"+
    "甲组平均数 ____，乙组平均数 ____，甲组方差 ____，乙组方差 ____，甲组方差与乙组方差之比（写成 $a:b$ 的最简整数比）____。";
  const answer = ["5","6","8","4","2:1"];
  expect(checkSubjectData(fill(title,answer))?.facts.at(-1)).toContain("2:1");
  expect(checkSubjectData(fill(title.replace("{n}","{n-1}"),answer))).toBeUndefined();
});
