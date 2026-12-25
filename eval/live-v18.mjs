/** 只读应用接收的蓝图、试题及计数。用注入的本地响应重建请求，绝不连接外部模型。 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import {
  buildChatRequestBody, buildPlanMessages, createLiveSource, generateForm, resolveLlmRuntimeConfig,
} from "@intentform/llm";
import { compareWithBlueprint, formSchema, parseBlueprint } from "@intentform/schema";

const data = readFileSync(new URL("../docs/evidence/eval/live-v18-20261220.jsonl",import.meta.url),"utf8")
  .trim().split(/\r?\n/u).map(JSON.parse);
const record = kind => data.find(r=>r.kind===kind);
export const request = record("request");
export const {blueprint} = record("plan");
export const generation = record("generation");
export const calls = data.filter(r=>r.kind==="call");
export const items = data.filter(r=>r.kind==="field").map(r=>r.node);
export const questions = items.filter(q=>q.type!=="section");
export const original = formSchema.parse({meta:{version:1,kind:"quiz",title:blueprint.title,totalScore:40,
  objectives:blueprint.knowledgePoints,reviewPlan:questions.map((q,i)=>({itemId:q.id,spec:blueprint.items[i]}))},items});
const hash = body => createHash("sha256").update(body).digest("hex");
const base = {...resolveLlmRuntimeConfig("mock",{}),apiKey:"test-only",baseUrl:"https://api.deepseek.com/v1",
  model:request.model,costMode:request.costMode,maxTokens:12288,reasoningEffort:"low",generationCallLimit:4};

export function accounting(rows=calls) {
  const totals = {input:0,hit:0,miss:0,output:0,reasoning:0,total:0};
  for(const {usage:u,status,finish,limit} of rows) {
    assert.equal(status,200);
    assert.equal(finish,"stop");
    assert.equal(u.input,u.hit+u.miss);
    assert.equal(u.total,u.input+u.output);
    assert(u.reasoning<=u.output && u.output<=limit);
    for (const key of Object.keys(totals)) {
      assert(Number.isSafeInteger(u[key]) && u[key]>=0);
      totals[key]+=u[key];
    }
  }
  // 当日周日空闲时段，人民币/百万 token。推理已在输出内。
  const yuan = (totals.miss + 0.02*totals.hit + 4*totals.output)/1e6;
  return {...totals,yuan};
}

export async function reproduce(overrides={}, plan=blueprint, requirement=request.requirement, variation) {
  const config = {...base,promptVersion:request.version,...overrides};
  const requests=[],events=[];
  const source = createLiveSource(config,{fetchImpl:async(_,init)=>{
    const b=JSON.parse(init.body);
    const specs=JSON.parse(/<<<BATCH_SPECS\n(.+)\nBATCH_SPECS>>>/u.exec(b.messages[1].content)[1]);
    const ids=specs.map(q=>q.number);
    requests.push({ids,limit:b.max_tokens,mode:b.reasoning_effort??b.thinking?.type,
      bytes:Buffer.byteLength(init.body),requestHash:hash(init.body),system:b.messages[0].content});
    const content=ids.map(id=>JSON.stringify(questions[id-1])+"\n").join("");
    const frames=[{choices:[{delta:{content}}]},{choices:[{delta:{},finish_reason:"stop"}]}];
    return new Response(frames.map(x=>"data: "+JSON.stringify(x)+"\n\n").join("")+"data: [DONE]\n\n",
      {headers:{"content-type":"text/event-stream"}});
  }});
  for await (const e of generateForm({config,source,repair:async()=>assert.fail("不应修复")},
    {kind:"quiz",blueprint:plan,requirement,verifyAnswers:false,...(variation ? {variation} : {})})) events.push(e);
  assert.equal(events.at(-1).type,"done");
  const fields=events.filter(e=>e.type==="field").sort((a,b)=>a.index-b.index);
  assert.deepEqual(fields.map(e=>e.node),items);
  assert(compareWithBlueprint(plan,{items,slotIndices:fields.map(e=>e.index),objectives:plan.knowledgePoints,
    totalScore:questions.reduce((n,q)=>n+q.score,0)}).isExact);
  return requests;
}

export async function audit() {
  assert(parseBlueprint(blueprint).ok);
  assert.equal(calls.length,5);
  const plan=JSON.stringify(buildChatRequestBody({...base,maxTokens:8192},
    buildPlanMessages(request.requirement,{},request.planVersion)));
  const bodies=[{ids:[],limit:8192,mode:"low",bytes:Buffer.byteLength(plan),requestHash:hash(plan)},...await reproduce()];
  for(const [index,body] of bodies.entries()) {
    const {num,stage,model,ids,mode,limit,bytes,requestHash}=calls[index];
    assert.equal(num,index+1);
    assert.equal(stage,index?"generate":"plan");
    assert.equal(model,request.model);
    assert.deepEqual({ids,mode,limit,bytes,requestHash},{ids:body.ids,mode:body.mode,limit:body.limit,
      bytes:body.bytes,requestHash:body.requestHash});
  }
  const generated=accounting(calls.slice(1)), u=generation.usage;
  assert.deepEqual([u.calls,u.reportedCalls,u.estimated,u.promptTokens,u.cachedTokens,u.completionTokens,u.reasoningTokens],
    [4,4,false,generated.input,generated.hit,generated.output,generated.reasoning]);
  assert.equal(generation.terminal.type,"done");
  assert.deepEqual([generation.terminal.stats.fields,generation.terminal.stats.errors,generation.terminal.stats.repairs],[11,0,0]);
  return accounting();
}

if(import.meta.main) {
  const total=await audit();
  console.table(calls.map(c=>({batch:c.ids.join(",")||"plan",ms:c.ms,...accounting([c])})));
  console.log("合计",total);
  console.log("5 个请求体摘要一致。仅离线复核已接收的试题和用量，未再次请求模型。");
}
