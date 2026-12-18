// 仅复用四卷与已有判档结果。测算本地选择器与请求数量上限，不预测费用。
import {strict as assert} from "node:assert";
import {selectReviewSample} from "../web/src/panels/review-sample.ts";
import {records} from "./review-pilot-records.mjs";
import {makeReviewTasks, resolveBlueprintItemBindings} from "@intentform/schema";
import {buildReviewContext,cacheEntryFor,reviewCallsUpperBound,selectRiskTasks,validCacheEntries} from "../web/src/panels/paper-review-model.ts";
let sampleCount=0,sampleCalls=0,total=0,risks=0,fullCalls=0,riskCalls=0,changedCalls=0;
for(const {header,items,blueprint,slotIndices,numbers,rows} of records()){
  const tasks=makeReviewTasks(items,resolveBlueprintItemBindings(items,blueprint,{slotIndices}),undefined,numbers);
  if(header.n!==2) assert.ok(tasks.every(t=>t.target));
  else assert.deepEqual(tasks.map(t=>t.number),[1,2,3,4,5,6,8]);
  const context=buildReviewContext(tasks,"audit","initial");
  const selected=selectRiskTasks(tasks,context.local,{});
  const sample=selectReviewSample(selected,context.local);
  sampleCalls+=reviewCallsUpperBound(sample);
  sampleCount+=sample.length;
  assert.ok(reviewCallsUpperBound(sample)<=2);
  const cache=Object.fromEntries(rows.map(r=>[r.itemId,cacheEntryFor(r,context,tasks)]));
  const repeated=selectRiskTasks(tasks,context.local,validCacheEntries(cache,context));
  assert.equal(repeated.length,0);
  // 假设只调整最后一题的教师解析，复用原卷的其他审题记录。
  const last=tasks.at(-1);
  const changed=tasks.map(t=>t===last?{...t,item:{...t.item,explanation:t.item.explanation+"（复核）"}}:t);
  const next=buildReviewContext(changed,"audit","changed");
  const kept=validCacheEntries(cache,next);
  const expired=new Set(Object.keys(cache).filter(id=>!kept[id]));
  const retry=selectRiskTasks(changed,next.local,kept,expired);
  assert.ok(retry.includes(changed.at(-1)));
  total+=tasks.length;
  risks+=selected.length;
  fullCalls+=reviewCallsUpperBound(tasks);
  riskCalls+=reviewCallsUpperBound(selected);
  changedCalls+=reviewCallsUpperBound(retry);
  console.log(header.n,{sample:sample.map(t=>t.number),risks:selected.map(t=>t.number),retry:retry.map(t=>t.number)});
}
assert.equal(total,31);
assert.equal(fullCalls,16);
assert.equal(sampleCalls,8);
assert.equal(changedCalls,8);
console.log({total,risks,sampleCount,sampleCalls,fullCalls,riskCalls,changedCalls});
