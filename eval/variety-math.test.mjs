import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { validateForm, reviewQuizSchema, rubricPoints } from "@intentform/schema";
import { judgeItem } from "../server/src/grading.ts";

const paper=JSON.parse(readFileSync(new URL("../docs/evidence/eval/variety-math.json",import.meta.url),"utf8"));
const questions=paper.items.filter(item=>item.type!=="section");

it("数学示范卷保留直接判断、数据推断、区间筛选、反推及建模，校验每题判分",()=>{
  expect(validateForm(paper).ok).toBe(true);
  expect(reviewQuizSchema(paper).size).toBe(0);
  const keys="cadb";
  for (const [i,item] of questions.slice(0,4).entries()) {
    for(const o of item.options) expect(judgeItem(item,o.id)).toBe(keys[i]===o.id);
  }
  expect([-1,0,1].map(x=>-2*(x+1)**2+3)).toEqual([3,1,-5]);
  expect((2*0.5-1)**2).toBe(0);
  expect([0,1,2,3].map(x=>-x*x+4*x+2)).toEqual([2,5,6,5]);
  expect([0,4].filter(x=>x>=0&&x<4&&x*x-2*x-3===2*x-3)).toEqual([0]);
  const shifted=x=>-((x-2)**2)-2*(x-2)+2-3;
  expect(shifted(-1)).toBe(shifted(3));
  expect(shifted(1)).toBe(0);
  expect(judgeItem(questions[4],["-6/2"])).toBe(true);
  expect(judgeItem(questions[4],["3"])).toBe(false);
  const arch=x=>4.5-x*x/2;
  expect([arch(3),arch(2)]).toEqual([0,2.5]);
  expect(arch(2.001)).toBeLessThan(2.5);
  expect(judgeItem(questions[5],["1/2"])).toBe(true);
  expect(judgeItem(questions[5],["2"])).toBe(false);
  for (const q of questions.slice(6)) expect(rubricPoints(q.explanation)).toEqual([2,2,2,2]);
});

it("枚举 19 个整数售价和 4001 档服务费，核对两个并列点及左右边界",()=>{
  const q=questions[6];
  expect(q.title).toMatch(/18 元和 26 元.*48 本和 32 本.*54 本和 30 本/u);
  const demand=(p,s,t)=>s+(p-18)*(t-s)/8;
  const prices=Array.from({length:19},(_,i)=>12+i);
  for(let fee=0;fee<=4000;fee++) {
    const amounts=prices.map(p=>Math.min((p-8)*demand(p,48,32)*100,(p-8)*demand(p,54,30)*100-fee));
    const max=Math.max(...amounts);
    const winners=prices.filter((_,i)=>amounts[i]===max);
    expect(winners).toEqual(fee<600?[24]:fee===600?[23,24]:fee<2500?[23]:fee===2500?[22,23]:[22]);
  }
  expect(q.explanation).toMatch(/F=6.*23、24 并列.*F=25.*22、23 并列/u);
});

it("直接求根检验相切、开闭端点及两侧，任何一端改变开闭都会使记录不符",()=>{
  const q=questions[7];
  expect(q.title).toContain("t<-\\frac54");
  expect(q.title).toContain("t\\ge\\frac53");
  expect(q.explanation).toContain("[-2,3)");
  const count=(t,left=true,right=false)=>{
    if (Math.abs(t)<1) return 0;
    const d=Math.sqrt(t*t-1);
    const inside=x=>(left?x>=-2-1e-12:x>-2+1e-12)&&(right?x<=3+1e-12:x<3-1e-12);
    return new Set([t-d,t+d].filter(inside)).size;
  };
  const boundaries=[-5/4,-1,1,5/3];
  expect(boundaries.map(t=>count(t))).toEqual([2,1,1,1]);
  expect(count(-5/4,false)).toBe(1);
  expect(count(5/3,true,true)).toBe(2);
  for(const t of [...boundaries.flatMap(x=>[x-1e-6,x,x+1e-6]),...Array.from({length:2001},(_,i)=>i/100-10)])
    expect(count(t)===1).toBe(t< -5/4 || Math.abs(t)===1 || t>=5/3);
});
