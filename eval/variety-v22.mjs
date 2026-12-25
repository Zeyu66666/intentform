// 实际规划原稿与手工蓝图分开统计。供应商响应均取本地存档。只计算请求体和提示覆盖范围。
import assert from "node:assert/strict";
import { buildPlanMessages, paperProfile } from "@intentform/llm";
import { fixtures } from "./challenge-v17.mjs";
import { blueprint, questions, reproduce, request } from "./live-v18.mjs";
import { compareVariants } from "./variety-requests.mjs";

const previous=paperProfile(questions.map(q=>q.title));
const profile=variant=>({variant,profile:variant ? previous : [],finish:()=>[]});
const expected=[[[1,2,3,4,5,6],"disabled",8192],[[7],"low",12288],[[8],"low",12288]];

export async function compareRequests(plan,version) {
  const rounds=[];
  const slots=questions.map(()=>new Set());
  const rules=new Set();
  for(let i=0;i<4;i++) {
    const batches=await reproduce({promptVersion:version},blueprint,request.requirement,profile(i));
    assert.deepEqual(batches.map(b=>[b.ids,b.mode,b.limit]),expected);
    const current=new Set();
    for(const {ids,system} of batches) {
      const lines=system.split("\n").filter(l=>l.startsWith("同卷避重。")||/^第[\d、]+题：/u.test(l));
      for(const [,list,text] of lines.join("\n").matchAll(/第([\d、]+)题(?:可选)?：(.+?)(?=第[\d、]+题可选：|\n|$)/gu)) {
        const numbers=list.split("、").map(Number);
        assert(numbers.every(n=>ids.includes(n)));
        for(const n of numbers) slots[n-1].add(text);
        current.add(text);
        rules.add(text);
      }
    }
    const bytes=batches.map(b=>b.bytes);
    rounds.push({round:i+1,bytes,total:bytes.reduce((s,x)=>s+x,0),distinct:current.size});
  }
  return {plan,version,planMessageBytes:Buffer.byteLength(JSON.stringify(buildPlanMessages(request.requirement,{},plan))),
    rounds,totalBytes:rounds.reduce((n,row)=>n+row.total,0),distinct:rules.size,bySlot:slots.map(s=>s.size)};
}

export async function report() {
  const recordedPlan=[];
  for(const [plan,version] of [["plan.v6","generate.v21"],["plan.v7","generate.v22"]]) {
    recordedPlan.push(await compareRequests(plan,version));
  }
  const manualPlans=[];
  for(const f of fixtures) {
    for(const version of ["generate.v21","generate.v22"]) {
      const slots=await compareVariants(f,version);
      manualPlans.push({subject:f.subject,version,bySlot:slots.map(s=>s.distinct)});
    }
  }
  return {recordedPlan,manualPlans};
}

if(import.meta.main) {
  console.log(JSON.stringify(await report(),null,2));
  console.log("只重组四轮请求，回复为旧题。distinct 是不同建议文本数，字节数不等于模型用量或费用。");
}
