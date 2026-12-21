// 仅用既有试题模拟响应。比较请求路由与命题建议，不把复放算作新出卷。
import assert from "node:assert/strict";
import { buildPlanMessages } from "@intentform/llm";
import { fixtures, replayChallenge } from "./challenge-v17.mjs";
import { reproduce, request } from "./live-v18.mjs";

export async function measureRequests() {
  const rows=[];
  for(const [plan,generation] of [["plan.v5","generate.v19"],["plan.v6","generate.v21"]]) {
    const batches=await reproduce({promptVersion:generation});
    const planBytes=Buffer.byteLength(JSON.stringify(buildPlanMessages(request.requirement,{},plan)));
    rows.push({plan,generation,planBytes,batchBytes:batches.map(b=>b.bytes),
      bytes:batches.reduce((total,b)=>total+b.bytes,0),
      calls:batches.map(({ids,limit,mode})=>({ids,limit,mode}))});
  }
  return rows;
}

export async function compareVariants(fixture,version="generate.v21") {
  const slots=Array.from({length:8},()=>new Set());
  const old=await replayChallenge(fixture,"standard","generate.v19");
  const budget=rows=>rows.map(r=>[r.ids,r.maxTokens,r.reasoningEffort]);
  for(const variant of [0,1,2,3]) {
    const {requests}=await replayChallenge({...fixture,variant},"standard",version);
    assert.deepEqual(budget(requests),budget(old.requests));
    for(const {ids,prompt} of requests) {
      const lines=prompt.split("\n");
      const suggestions=lines.filter(s=>s.startsWith("同卷避重。")||/^第\d+题：/u.test(s)).join("\n");
      const cues=[...suggestions.matchAll(/第(\d+)题(?:可选)?：([^第\n]+)/gu)];
      assert.deepEqual(cues.map(m=>Number(m[1])),ids);
      for(const [,id,cue] of cues) slots[Number(id)-1].add(cue);
    }
  }
  return slots.map((cues,i)=>({subject:fixture.subject,number:i+1,distinct:cues.size}));
}

if(import.meta.main) {
  console.log(JSON.stringify(await measureRequests(),null,2));
  console.table((await Promise.all(fixtures.map(f=>compareVariants(f)))).flat());
  console.log("distinct 是四个轮次中不同命题建议的数量。字节数不等于用量或账单。");
}
