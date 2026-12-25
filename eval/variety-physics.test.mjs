import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { validateForm, reviewQuizSchema, rubricPoints } from "@intentform/schema";
import { judgeItem } from "../server/src/grading.ts";

const paper=JSON.parse(readFileSync(new URL("../docs/evidence/eval/variety-physics.json",import.meta.url),"utf8"));
const questions=paper.items.filter(item=>item.type!=="section");

it("物理示范卷区分面积变化、反接、内阻、插值和等长导线，复核客观题判分与全部评分点",()=>{
  expect(validateForm(paper).ok).toBe(true);
  expect(reviewQuizSchema(paper).size).toBe(0);
  const letters="bdac";
  for(const [i,q] of questions.slice(0,4).entries())
    for(const opt of q.options) expect(judgeItem(q,opt.id)).toBe(letters[i]===opt.id);
  expect(0.04*0.5*Math.sin(Math.PI/6)).toBeCloseTo(0.01);
  expect(questions[1].options[3].text).toBe("顺时针");
  expect((100-40)*0.02/3).toBeCloseTo(0.4);
  expect(0.8*0.5*5/(1.5/3)-3).toBeCloseTo(1);
  const start=6+(-2-6)*0.10/0.2,end=-2+(10+2)*(0.70-0.50)/0.30;
  expect(90*(end-start)/600).toBeCloseTo(0.60);
  expect(judgeItem(questions[4],["0.6"])).toBe(true);
  expect(judgeItem(questions[4],["1.8"])).toBe(false);
  const one=(12/4/2)**2,three=3*(12/3/4)**2;
  expect((one/three)**2).toBe(9/16);
  expect(judgeItem(questions[5],["9:16"])).toBe(true);
  expect(judgeItem(questions[5],["18:32"])).toBe(false);
  expect(judgeItem(questions[5],["3:4"])).toBe(false);
  expect(questions.slice(-2).map(q=>rubricPoints(q.explanation))).toEqual([[2,1,1,2,2],[1,2,2,2,1]]);
});

it("把两段速度损失和换接后的能量分开算，严查穿出条件、限热等号与误差区间",()=>{
  const q=questions[6];
  expect(q.title).toMatch(/0\.20 kg.*1\.0 T.*3\.0 m\/s/su);
  expect(q.explanation).toContain("1/2+d\\le a<2/3-d");
  const loss=(r,x)=>x/(0.2*r);
  const check=s=>{
    const first=3-loss(2,s), end=first-loss(5,2-s);
    return first>0 && end>1e-12 && 0.1*(first*first-end*end)<=0.3+1e-12;
  };
  for(const s of [0.5-1e-6,0.5,0.5+1e-6,2/3-1e-6,2/3,2/3+1e-6,
    ...Array.from({length:2001},(_,i)=>i/1000)]) expect(check(s)).toBe(s>=0.5 && s<2/3);
  for(const d of [0,0.01,1/12-1e-6,1/12,0.2]) {
    for(const a of [0.5+d,2/3-d,7/12]) {
      const robust=check(a-d)&&check(a+d);
      expect(robust).toBe(d<1/12 && a>=0.5+d && a<2/3-d);
    }
  }
  for(const r of [1,0.1,1/4096]) expect((r/2)/loss(5,r)).toBeCloseTo(0.5);
});

// 在 (k,c) 平面枚举各误差条边界的交点，与参考解的左右斜率反证独立。
function vertices(speed,power,n,omit) {
  const rows=speed.flatMap((v,i)=>i===omit ? [] : [[v**n,power[i]]]);
  const lines=rows.flatMap(([z,p])=>[[z,p-1],[z,p+1]]);
  const result=[];
  // 每对保留点的功率差大于两倍单次误差，所有可行斜率均为正。
  for(const [z,p] of lines) for(const [x,y] of lines) {
    if (z>=x) continue;
    const k=(y-p)/(x-z), c=p-k*z;
    if (rows.every(([v,w])=>Math.abs(c+k*v-w)<=1+1e-10)) {
      expect(k).toBeGreaterThan(0);
      expect(c).toBeGreaterThan(0);
      result.push({k,c});
    }
  }
  return result;
}

it("两种模型乘以五种错项及无错情形，独立求所有可行域顶点与补正真值的紧界",()=>{
  const q=questions[7];
  const [speed,power]=q.title.split("\n")[2].split("，").map(s=>s.split("依次为 ")[1].replace("。","").split("、").map(Number));
  expect(speed).toEqual([1,2,3,4,5]);
  expect(power).toEqual([21,25,32,36,44]);
  const feasible=[];
  for(const n of [2,3]) for(let omit=-1;omit<5;omit++){
    const points=vertices(speed,power,n,omit);
    if (points.length) feasible.push({n,omit,points});
  }
  expect(feasible).toMatchObject([{n:2,omit:2}]);
  const readings=feasible[0].points.map(({k,c})=>c+k*speed[2]**2);
  expect(Math.min(...readings)).toBeCloseTo(343/12,10);
  expect(Math.max(...readings)).toBeCloseTo(89/3,10);
  expect(Math.max(...readings)).toBeLessThan(power[2]-1);
  expect(q.explanation).toContain("[343/12,89/3]");
});
