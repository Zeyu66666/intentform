import { expect, it } from "vitest";
import { auditChallenge, fixtures, replayChallenge } from "./challenge-v17.mjs";
import { usage } from "./physics-budget.mjs";

it("实际四个首稿保留原文和超限记录，按题对照旧样本，数学与物理的前版推理档不同",async()=>{
  const rows=await auditChallenge();
  expect(rows.map(r=>[r.beforeEffort,r.effort,r.beforeReasoning,r.reasoning,r.output,r.over])).toEqual([
    ["medium","low",17037,6127,6725,false],["medium","low",9675,6938,7561,false],
    ["low","low",7142,11993,12692,true],["low","low",21909,15351,16215,true],
  ]);
  expect(rows.map(r=>r.notes)).toEqual([["bypass","uncertain","uncertain"],[],[],["uncertain"]]);
  expect(usage(fixtures.flatMap(f=>f.after))).toEqual({
    calls:4,chars:9754,input:54142,cached:32896,output:43193,reasoning:40409,total:97335,
  });
});

it("按真实批次验收新压轴与复用的客观题，两档输出预算和请求数不变", async()=>{
  for(const f of fixtures) {
    for(const mode of ["quick","standard"]) {
      const {requests,graded,notes}=await replayChallenge(f,mode);
      expect(requests.map(r=>r.maxTokens)).toEqual(mode==="quick"?[6144,8192,8192]:[8192,12288,12288]);
      expect(requests.map(r=>r.reasoningEffort)).toEqual(["low","low","low"]);
      expect(graded).toBe(6);
      if(f.subject==="math") {
        expect(notes.get("q07")[0].evidence).toContain("自主建模");
        expect(notes.get("q07")[1].evidence).toMatch(/61 件.*60 件/u);
        expect(notes.get("q07")[2].evidence).toContain("1431−F");
      } else expect(notes.get("q08")[0].evidence).toContain("控制功耗");
    }
  }
});

it("数学经营题按全部可行正整数直接求最大值，核对并列与费用切换",()=>{
  const [q]=fixtures[0].after.map(c=>JSON.parse(c.reply));
  const records=[...q.title.matchAll(/p=(\d+)\$时\$x=(\d+)/gu)].map(m=>m.slice(1).map(Number));
  expect(records).toEqual([[30,61],[35,51],[40,41]]);
  const choices=[];
  for(const [c,n] of [[10,48],[7,60]]) {
    for(let x=1;x<=n;x++) {
      const p=(121-x)/2;
      choices.push({c,x,p,profit:x*(p-c)});
    }
  }
  for(const [fee,result] of [[0,[53,54]],[158.99,[53,54]],[159,[48,53,54]],[159.01,[48]],[300,[48]]]) {
    const profits=choices.map(a=>a.profit-(a.c===7?fee:0));
    const best=Math.max(...profits);
    expect(choices.filter((_,i)=>profits[i]===best).map(a=>a.x)).toEqual(result);
  }
  expect(choices.find(a=>a.x===48 && a.c===10)).toMatchObject({p:36.5,profit:1272});
  expect(choices.filter(a=>a.profit===1431).map(a=>a.p)).toEqual([34,33.5]);
  expect(q.explanation).toContain("F=159");
});

it("按不同根计数，遍历孤立解、分界值及两侧，保留切点与开闭区别",()=>{
  const q=JSON.parse(fixtures[0].after[1].reply);
  expect(q.title).toContain("[-\\frac12,2]");
  const a=1.5-Math.SQRT2,b=4-2*Math.sqrt(3),c=1.5+Math.SQRT2,d=4+2*Math.sqrt(3);
  const count=m=>m<0?0:new Set([m-2*Math.sqrt(m),m+2*Math.sqrt(m)]
    .filter(x=>x>=-0.5-1e-12 && x<=2+1e-12)).size;
  expect([0,a,b,c,d].map(count)).toEqual([1,2,1,1,1]);
  for(const m of [...[0,a,b,c,d].flatMap(x=>[x-1e-6,x,x+1e-6]),
      ...Array.from({length:1001},(_,i)=>i/100-1)]) {
    expect(count(m)===1).toBe(m===0 || (m>a&&m<=b) || (m>=c&&m<=d));
  }
  expect(q.explanation).toContain("\\{0\\}\\cup");
});

it("导轨临界按剩余距离减半验算；热量上限可达，与穿出下限分别约束一端",()=>{
  const q=JSON.parse(fixtures[1].after[0].reply);
  expect(q.title).toContain("3.2");
  const k=(1*0.4)**2/(0.20*0.40),d=1;
  const heat=v=>0.5*0.20*(v*v-(v-k*d)**2);
  expect(k*d).toBeCloseTo(2);
  for(const s of [1,0.25,1/64,1/65536]) expect(s/2/(k*s)).toBeCloseTo(0.25);
  expect(heat(9)).toBeCloseTo(3.2);
  expect(heat(9.01)).toBeGreaterThan(3.2);
  expect(heat(2.01)).toBeLessThan(3.2);
  expect(q.explanation).not.toMatch(/\\int|微积分|微分方程/u);
});

it("实验题逐档均可拟合，公共截距差给出下界，直接代回四个读数证明可达",()=>{
  const q=JSON.parse(fixtures[1].after[1].reply);
  const p=[...q.title.matchAll(/P=(\d+) W/gu)].map(m=>Number(m[1]));
  expect(p).toEqual([240,360,280,520]);
  expect((p[3]-p[1])/(p[2]-p[0])).toBe(4);
  const offsets=[];
  for(const [i,k] of [[0,10],[2,20]]) {
    expect(p[i]-4*k).toBe(200);
    expect(p[i+1]-16*k).toBe(200);
    offsets.push(2*p[i]-p[i+1]);
  }
  expect(offsets).toEqual([120,40]);
  const lower=(offsets[0]-offsets[1])/6;
  expect(lower).toBeCloseTo(40/3);
  const predicted=[220/3,320/3].flatMap(force=>[2,4].map(v=>80+force*v));
  predicted.forEach((w,i)=>expect(Math.abs(w-p[i])).toBeCloseTo(lower));
  expect(q.explanation).toContain("40/3");
});

it("v18 用 v17 首稿离线复放，两档均按题限定材料，保留客观题、预算与落位",async()=>{
  for(const f of fixtures) {
    for(const mode of ["quick","standard"]) {
      const old=await replayChallenge(f,mode);
      const {requests,questions,notes,graded}=await replayChallenge(f,mode,"generate.v18");
      expect(questions).toEqual(old.questions);
      expect(notes).toEqual(old.notes);
      expect(graded).toBe(6);
      expect(requests.map(r=>r.maxTokens)).toEqual(mode==="quick"?[6144,8192,8192]:[8192,12288,12288]);
      expect(requests.map(r=>r.reasoningEffort)).toEqual(["low","low","low"]);
      expect(requests[0].prompt).toBe(old.requests[0].prompt.replace("generate.v17","generate.v18"));
      const size=rs=>rs.reduce((n,r)=>n+r.prompt.length,0);
      expect(size(requests)).toBeLessThanOrEqual(size(old.requests));
      const [,a,b]=requests.map(r=>r.prompt.split("<<<REQUIREMENT")[0]);
      if(f.subject==="math") {
        expect(a).toMatch(/供应充足.*利润通式.*整数并列/u);
        expect(b).toContain("一根折返");
        expect(a+b).not.toMatch(/y=4m|总电功率|磁区/u);
      } else {
        expect(a).toContain("热量上限");
        expect(a).not.toContain("总电功率");
        expect(b).toMatch(/线速度.*总电功率.*最小误差界.*证可达/u);
        expect(a+b).not.toMatch(/利润通式|一根折返/u);
      }
    }
  }
});
