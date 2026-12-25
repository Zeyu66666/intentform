// 不需要上游凭据。结构和目标来自试验前锁定的蓝图，在线判断取自原件。
import {strict as assert} from "node:assert";
import {records} from "./review-pilot-records.mjs";
import {
  compareWithBlueprint,checkIndependentAnswer,reviewQuizItems,DIFFICULTY_LABELS,blindReviewBatches,makeReviewTasks,
} from "@intentform/schema";

const papers=records();
const levels=rows=>rows.map(r=>r.level?DIFFICULTY_LABELS[r.level]:"待判断").join("、");
let expected=0,complete=0,reviewed=0,hit=0,unknown=0,accepted=0,manual=0;
for(const {header:h,rows,items,numbers,slotIndices,blueprint} of papers) {
  const totalScore=items.reduce((sum,item)=>sum+(item.score??0),0);
  const diff=compareWithBlueprint(blueprint,{items,totalScore,slotIndices,objectives:blueprint.knowledgePoints});
  const missing=diff.itemMismatches.filter(m=>m.missing).map(m=>m.number);
  assert.deepEqual(missing,h.n===2?[7]:[]);
  assert.equal(diff.isExact,h.n!==2);
  assert.equal(rows.length,h.n===2?7:8);
  expected+=blueprint.totalCount;
  complete+=Number(diff.isExact&&h.generation.status==="done");
  const answers=rows.map(r=>checkIndependentAnswer(items.find(i=>i.id===r.itemId),r.answers));
  const matches=rows.filter(r=>r.level===r.target).length;
  const unresolved=rows.filter(r=>r.level===null).length;
  hit+=matches;
  unknown+=unresolved;
  accepted+=answers.filter(x=>x==="agree").length;
  manual+=answers.filter(x=>x==="manual").length;
  reviewed+=rows.filter(r=>r.source==="model").length;
  const calls=h.generation.reported;
  const input=calls.reduce((sum,c)=>sum+(c?.promptTokens??0),0);
  const output=calls.reduce((sum,c)=>sum+(c?.completionTokens??0),0);
  console.log(h.n,h.subject,h.version,h.generation.status,rows.length+"题",totalScore+"分",
    "结构符合",diff.isExact,"缺题",missing.join("、")||"无","命中",matches,"待判断",unresolved);
  console.log("  出卷",h.generation.ms,"ms",input,output,"报告用量",calls.filter(Boolean).length+"/"+calls.length,
    "审题",h.review.ms,"ms",h.review.usage.promptTokens,h.review.usage.completionTokens);
  console.log("  原始在线判档",levels(rows));
  const issues=reviewQuizItems(items,{numbers});
  const labels=[...issues].map(([id,findings])=>numbers.get(id)+"="+findings.map(f=>f.kind).join(","));
  const batches=blindReviewBatches(makeReviewTasks(items,undefined,undefined,numbers));
  console.log("  当前离线提示（不加载目标）",labels.join(" "),"盲解分批",batches.map(b=>b.map(t=>t.number)));
}
console.log({expected,complete,reviewed,hit,mismatch:reviewed-hit-unknown,unknown,accepted,manual});
assert.deepEqual([expected,complete,reviewed,hit,unknown,accepted,manual],[32,3,31,12,5,24,7]);

// 固定题面的可复算数值，覆盖两套卷中关键约束。题意相容性与评分合理性仍需人判断。
const best=choices=>choices.reduce((a,b)=>a.profit>b.profit?a:b);
const prices=(low,high)=>Array.from({length:high-low+1},(_,i)=>i+low);
const baseline=prices(21,32).map(x=>({x,profit:(x-20)*(150-4*x)-40}));
const newer=prices(1,48).filter(x=>Number.isInteger(160-2.5*x)&&160-2.5*x<=50)
  .map(x=>({x,profit:(x-25)*(160-2.5*x)}));
assert.deepEqual(best(baseline),{x:29,profit:266});
assert.deepEqual(newer.map(p=>p.profit),[950,945,920]);
assert.deepEqual(best(newer),{x:44,profit:950});
console.log("两份数学卷第 7 题最优解",best(baseline),best(newer));
for(const [center,lo,hi] of [[1,-1,2],[-1,-3,0]]) {
  // 闭区间两侧半径为 2、1，切点在内部。按端点及分界之间的参数取样。
  for(const m of [-4,-3,-2,-0.001,0,0.5,1,1.01]){
    const d=Math.sqrt(1-m);
    const count=new Set([center-d,center+d].filter(x=>x>=lo&&x<=hi)).size;
    assert.equal(count===1,(m>=-3&&m<0)||m===1);
  }
}
const rmax=1.2*(2*0.5)**2/(0.3*2)-0.5;
const heat=(v,t,R)=>(0.4*0.5*v)**2*t/R;
const current1=10*(0.012-0.010)/0.1/(1+2+3);
const current2=10*(0.015-0.012)/0.3/(1+2);
const measured=[0.049,0.203,0.447,0.802,2.72].map((p,i)=>+(p/[0.5,1,1.5,2,4][i]**2).toFixed(5));
assert.equal(rmax,1.5);
assert.equal(heat(2,2,4)/heat(4,1,2),0.25);
assert.ok(Math.abs(current1**2*0.1/(current2**2*0.3)-1/3)<1e-10);
assert.deepEqual(measured,[0.196,0.203,0.19867,0.2005,0.17]);
console.log("物理基线临界电阻",rmax,"Ω，每组 P/v²",measured,"kg/s");
