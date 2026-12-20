import { expect, it } from "vitest";
import { makeReviewTasks, resolveBlueprintItemBindings, reviewLocally } from "@intentform/schema";
import { judgeItem } from "../server/src/grading.ts";
import { selectReviewSample } from "../web/src/panels/review-sample.ts";
import { selectRiskTasks } from "../web/src/panels/paper-review-model.ts";
import { accounting, audit, blueprint, calls, items, questions } from "./live-v18.mjs";

it("重组在线蓝图和四批次请求，核对五个原始摘要、首次落位、总分与计费",async()=>{
  expect(await audit()).toEqual({hit:0,miss:15398,input:15398,output:27855,reasoning:22828,total:43253,yuan:0.126818});
  expect(accounting(calls.slice(1))).toMatchObject({reasoning:20368,total:37791,yuan:0.110238});
  expect(accounting(calls.slice(1,3))).toMatchObject({reasoning:7775,yuan:0.047910});
  expect(calls.map(c=>c.ids)).toEqual([[],[1,2],[3,4,5,6],[7],[8]]);
  expect(calls.map(c=>c.limit)).toEqual([8192,12288,12288,12288,12288]);
});

it("单选逐个验证，双空接受等值小数，反向电流的电荷量不能直接相加",()=>{
  const letters="BACB";
  for(const [i,q] of questions.slice(0,4).entries()){
    expect(q.options).toHaveLength(4);
    for(const [j,o] of q.options.entries()) expect(judgeItem(q,o.id)).toBe(letters.charCodeAt(i)-65===j);
  }
  expect(200*0.02*(0.5-0.1)/0.4).toBeCloseTo(4);
  const current=0.4*0.5*4/(0.2+0.6);
  expect(current).toBeCloseTo(1);
  expect(current*0.6).toBeCloseTo(0.6);
  const segments=(area,steps)=>steps.map(([change,time])=>100*area*change/time/10);
  const [a,b]=segments(0.05,[[0.4,0.2],[-0.3,0.3]]);
  expect(8*(a*a*0.2+b*b*0.3)).toBeCloseTo(2.2);
  expect(a*0.2+b*0.3).toBeCloseTo(0.05);
  const [c,d]=segments(0.02,[[0.4,0.1],[-0.3,0.2]]);
  expect(d).toBeCloseTo(-0.3);
  expect(c*0.1+d*0.2).toBeCloseTo(0.02);
  for(const [n,good,bad] of [[5,["2.20","0.050"],["2.2","0.35"]],[6,["0.3","0.02"],["0.3","0.14"]]]) {
    expect(judgeItem(questions[n-1],good)).toBe(true);
    expect(judgeItem(questions[n-1],bad)).toBe(false);
  }
});

it("独立核算渐近下界，复现末题只用两行就能排除线性阻力的捷径",()=>{
  const k=1**2*0.5**2/0.5;
  const equilibrium=(1-0.2*0.2*10)/k;
  expect(equilibrium).toBeCloseTo(1.2);
  expect(0.2/(2*k)).toBeCloseTo(0.2);
  const pairs=Array.from(questions[7].title.matchAll(/v=([\d.]+) m\/s 时 P=([\d.]+) W/gu),
    m=>[Number(m[1]),Number(m[2])]);
  expect(pairs).toHaveLength(5);
  const ratio=(i,power)=>pairs[i][1]/pairs[i][0]**power;
  expect(ratio(4,2)/ratio(0,2)).toBeGreaterThan(2.8);
  expect(pairs.every((_,i)=>Math.abs(ratio(i,3)/0.5-1)<0.026)).toBe(true);
  const tasks=makeReviewTasks(items,resolveBlueprintItemBindings(items,blueprint));
  const rows=reviewLocally(tasks);
  expect(selectReviewSample(selectRiskTasks(tasks,rows,{}),rows).map(t=>t.number)).toEqual([5,6,7,8]);
  expect(rows[7].level).toBeNull();
  expect(rows[7].findings).toMatchObject([{kind:"bypass",evidence:expect.stringMatching(/5 组.*P\/v³.*1\.04.*P\/v².*2\.87/u)},
    {kind:"uncertain",evidence:expect.stringContaining("基准")}]);
  expect(rows[5].findings).toMatchObject([{kind:"repeat",evidence:expect.stringMatching(/第 5 题.*净电荷量/u)}]);
  expect(rows.filter(row=>row.findings.length).map(row=>row.number)).toEqual([6,8]);
});
