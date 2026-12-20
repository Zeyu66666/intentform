import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { createLiveSource, generateForm, resolveLlmRuntimeConfig } from "@intentform/llm";
import { pilotSlots, pilotPlans } from "./review-pilot-plans.mjs";

const papers = readFileSync(new URL("../docs/prompt-log/P131/raw-20261218-cli.jsonl",import.meta.url),"utf8")
  .trim().split("\n").map(line=>JSON.parse(line));

async function run(paper, overrides={}, cut=0) {
  const {blueprint, requirement}=pilotPlans[pilotSlots[paper.n-1][0]];
  const lines=paper.calls.flatMap(c=>c.reply.trim().split(/\r?\n/));
  const config={...resolveLlmRuntimeConfig("mock",{}), apiKey:"test-only",
    model:"deepseek-flash", ...overrides};
  const requests=[], events=[], repairs=[];
  const source=createLiveSource(config,{fetchImpl:async(_,init)=>{
    const b=JSON.parse(init.body);
    const ids=JSON.parse(/<<<BATCH_SPECS\n([\s\S]*?)\nBATCH_SPECS>>>/u.exec(b.messages[1].content)[1]).map(q=>q.number);
    requests.push({ids,limit:b.max_tokens,effort:b.reasoning_effort,thinking:b.thinking});
    const exhaust=cut==="twice" && ids.includes(6);
    const boundary=cut==="complete" && ids[0]===8;
    const truncate=exhaust || boundary || (cut!==0 && ids[0]===cut);
    const content=boundary ? lines[7] : exhaust ? ids.slice(0,-1).map(id=>lines[id-1]+"\n").join("")+'{"id":"q06","type":"fill"}\n' :
      cut===8 && truncate ? '{"id":"q08","type":"short"}\n' :
      (truncate ? ids.slice(0,-1) : ids).map(id=>lines[id-1]+"\n").join("");
    const frames=[
      {choices:[{delta:{content}}]},
      ...(truncate?[{choices:[{delta:{},finish_reason:"length"}]}]:[]),
      {choices:[],usage:{prompt_tokens:100,completion_tokens:truncate?b.max_tokens:80}},
    ];
    return new Response(frames.map(frame=>"data: "+JSON.stringify(frame)+"\n\n").join("")+"data: [DONE]\n\n",
      {headers:{"content-type":"text/event-stream"}});
  }});
  for await(const e of generateForm({config,source,repair:async input=>{repairs.push(input);return [];}},
    {kind:"quiz",blueprint,requirement,verifyAnswers:false}))events.push(e);
  return {requests,repairs,events,questions:events.filter(e=>e.type==="field"&&e.node.type!=="section")};
}

it("四卷按三批请求，保留题序、压轴题和全部分值，首轮上限由 65536 降到 32768",async()=>{
  for(const paper of papers) {
    const old=await run(paper,{promptVersion:"generate.v14"});
    const {requests,events,questions}=await run(paper);
    expect(old.requests.map(b=>b.limit)).toEqual([16384,16384,16384,16384]);
    expect(requests.map(b=>b.ids)).toEqual([[1,2,3,4,5,6],[7],[8]]);
    expect(requests.map(b=>b.limit)).toEqual([8192,12288,12288]);
    expect(requests.map(b=>b.effort)).toEqual([undefined,"low","low"]);
    expect(requests.map(b=>b.thinking)).toEqual([{type:"disabled"},undefined,undefined]);
    expect(events.at(-1)?.type).toBe("done");
    expect(questions.reduce((s,e)=>s+e.node.score,0)).toBe(40);
    const ordered=items=>items.sort((a,b)=>a.index-b.index).map(e=>e.node);
    expect(ordered(questions)).toEqual(ordered(old.questions));
  }
});

it("第三方不发厂商开关，快速档和用户自设更低上限生效，完整档及默认推理保留",async()=>{
  const {requests}=await run(papers[0],{costMode:"quick",baseUrl:"https://proxy.invalid/v1"});
  expect(requests.map(b=>b.limit)).toEqual([6144,8192,8192]);
  expect(requests.every(b=>!b.thinking&&b.effort==="low")).toBe(true);
  const lower=await run(papers[0],{maxTokens:3000,generationCallLimit:3});
  expect(lower.requests.map(b=>b.limit)).toEqual([3000,3000,3000]);
  expect((await run(papers[0],{generationCallLimit:2})).requests).toHaveLength(0);
  for(const opts of [{costMode:"full"},{reasoningEffort:"default"},{reasoningEffort:"high"}]) {
    const before=await run(papers[0],{...opts,promptVersion:"generate.v14"});
    expect((await run(papers[0],opts)).requests).toEqual(before.requests);
  }
});

it("全空截断不再重复付费，部分截断只补缺失题号，保留真实用量",async()=>{
  const empty=await run(papers[0],{},7);
  expect(empty.requests).toHaveLength(3);
  expect(empty.questions).toHaveLength(7);
  expect(empty.events.at(-1)).toMatchObject({type:"error",message:expect.stringContaining("缺失第 7")});
  expect(empty.events.find(e=>e.type==="usage")).toMatchObject({completionTokens:12448,calls:3});
  const invalid=await run(papers[0],{},8);
  expect(invalid.events.find(e=>e.type==="usage")).toMatchObject({calls:3});
  expect(invalid.events.some(e=>e.type==="field_error"&&e.id==="q08")).toBe(true);
  expect(invalid.events.at(-1)?.type).toBe("error");
  const partial=await run(papers[1],{},1);
  expect(partial.requests).toHaveLength(4);
  expect(partial.requests[3]).toMatchObject({ids:[6],limit:4096,effort:"low"});
  expect(partial.events.at(-1)?.type).toBe("done");
});

it("部分截断后只补缺题，补题再次截断时不让公共修复隐式发起第五次调用", async()=>{
  const result=await run(papers[1],{},"twice");
  expect(result.requests).toHaveLength(4);
  expect(result.requests.at(-1)).toMatchObject({ids:[6],limit:4096});
  expect(result.repairs).toHaveLength(0);
  expect(result.questions).toHaveLength(7);
  expect(result.events.filter(e=>e.type==="field_error" && e.id==="q06")).toHaveLength(1);
  expect(result.events.find(e=>e.type==="usage")).toMatchObject({completionTokens:12448,calls:4});
  expect(result.events.at(-1)).toMatchObject({type:"error",message:expect.stringContaining("缺失第 6")});
});

it("最后一行完整闭合才触顶，保留用量与提示，全部题通过整卷校验后完成", async()=>{
  const result=await run(papers[3],{},"complete");
  expect(result.requests).toHaveLength(3);
  expect(result.repairs).toHaveLength(0);
  expect(result.questions).toHaveLength(8);
  expect(result.events.find(e=>e.type==="usage")).toMatchObject({completionTokens:12448,calls:3});
  expect(result.events.at(-1)).toMatchObject({type:"done"});
  expect(result.events.some(e=>e.type==="thinking"&&e.delta.includes("已完整落位"))).toBe(true);
});
