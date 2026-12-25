// 固定 P126 的原始行，替换传输层。只测请求体、分批、验收和本地风险，不作在线难度/费用结论。
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { createLiveSource,generateForm,resolveLlmRuntimeConfig } from "@intentform/llm";
import { canonicalQuestionNumbers,makeReviewTasks,resolveBlueprintItemBindings,reviewLocally } from "@intentform/schema";
import { judgeItem } from "../server/src/grading.ts";
import { createPaperHistory } from "../server/src/paper-history.ts";
import { signSession,SESSION_COOKIE } from "../server/src/auth.ts";
import { pilotSlots,pilotPlans } from "./review-pilot-plans.mjs";

const papers=readFileSync(new URL("../docs/prompt-log/P126/raw-20261218-cli.jsonl",import.meta.url),"utf8")
  .trim().split("\n").map(line=>JSON.parse(line));
const secret="test-only";
const cookie=SESSION_COOKIE+"="+signSession("one",10000,secret);

async function run(paper,history,promptVersion="generate.v14",mutate=line=>line) {
  const {blueprint,requirement}=pilotPlans[pilotSlots[paper.n-1][0]];
  const lines=paper.reply.trim().split("\n");
  const config={...resolveLlmRuntimeConfig("mock",{}),apiKey:"test-only",
    promptVersion,costMode:"standard",reasoningEffort:"medium"};
  const requests=[],events=[],items=[];
  const source=createLiveSource(config,{fetchImpl:async(_,init)=>{
    const body=JSON.parse(init.body);
    const [system,user]=body.messages;
    const specs=JSON.parse(/<<<BATCH_SPECS\n([\s\S]*?)\nBATCH_SPECS>>>/u.exec(user.content)[1]);
    const ids=specs.map(q=>q.number);
    requests.push({ids,effort:body.reasoning_effort,system:system.content,user:user.content});
    const content=ids.map(n=>mutate(lines[n-1],n)+"\n").join("");
    const payload={choices:[{delta:{content}}]};
    return new Response("data: "+JSON.stringify(payload)+"\n\ndata: [DONE]\n\n",
      {headers:{"content-type":"text/event-stream"}});
  }});
  const variation=history?.(cookie,requirement,blueprint);
  for await(const e of generateForm({config,source,repair:async()=>[]},
    {kind:"quiz",blueprint,requirement,variation,verifyAnswers:false})){
    events.push(e);
    if(e.type==="field")items[e.index]=e.node;
  }
  return {events,requests,items,blueprint,variation};
}

it("四卷原始行按 v14 生成链验证，客观低档、压轴原档，定向处理空白后无补题",async()=>{
  const history=createPaperHistory(secret,()=>100);
  for(const paper of papers){
    const {events,requests,items,blueprint,variation}=await run(paper,history);
    expect(events.at(-1)?.type).toBe("done");
    expect(requests.map(r=>r.effort)).toEqual(["low","low","medium","medium"]);
    expect(requests.map(r=>r.ids)).toEqual([[1,2],[3,4,5,6],[7],[8]]);
    expect(items.reduce((sum,item)=>sum+(item.score??0),0)).toBe(40);
    const questions=items.filter(i=>i.type!=="section");
    const raw=paper.reply.trim().split("\n").map(l=>JSON.parse(l));
    expect(questions.map(q=>q.title)).toEqual(raw.map(q=>q.title));
    const [opts,a,b]=paper.key;
    [...opts,[a],[b]].forEach((answer,i)=>{
      const q=questions[i];
      expect(judgeItem(q,i<4?q.options[answer.charCodeAt(0)-65].id:answer)).toBe(true);
    });
    if(paper.n<=2)expect(variation.profile).toEqual([]);
    if(paper.n>=3){
      const tag=paper.n===3?"经营整数最优":"单匝垂直磁通";
      expect(variation.profile).toContain(tag);
      expect(requests.every(r=>r.system.includes(tag))).toBe(true);
      expect(requests[0].system).not.toContain(JSON.parse(papers[paper.n-3].reply.split("\n")[0]).title);
    }
    if(paper.n===4){
      const slotIndices=items.map((_,i)=>i);
      const bindings=resolveBlueprintItemBindings(items,blueprint,{slotIndices});
      const numbers=canonicalQuestionNumbers(blueprint,items,slotIndices);
      const rows=reviewLocally(makeReviewTasks(items,bindings,undefined,numbers));
      expect(rows[7].findings.some(f=>f.kind==="bypass"&&f.evidence.includes("闭合电路欧姆定律"))).toBe(true);
    }
  }
  const second=await run(papers[0],history,"generate.v14",(line,n)=>n===1?line.replace("x+3","x+6"):line);
  expect(second.events.some(e=>e.type==="thinking"&&e.delta.includes("上一份同考点"))).toBe(false);
  const third=await run(papers[0],history);
  expect(third.events.some(e=>e.type==="thinking"&&e.delta.includes("第 1、")&&e.delta.includes("上一份同考点"))).toBe(true);
});

it("v13 保留两条超长失败，v14 无法靠排版缩短时只定向重试原题",async()=>{
  const old=await run(papers[3],undefined,"generate.v13");
  expect(old.events.at(-1)?.type).toBe("error");
  expect(old.requests).toHaveLength(6);
  expect(old.items.filter(i=>i.type!=="section")).toHaveLength(6);
  const tooLong=await run(papers[3],undefined,"generate.v14",(line,n)=>n===7?
    JSON.stringify({...JSON.parse(line),explanation:"不能删除的步骤".repeat(210)}):line);
  expect(tooLong.events.at(-1)?.type).toBe("error");
  expect(tooLong.requests).toHaveLength(5);
  expect(tooLong.requests[4].ids).toEqual([7]);
  expect(tooLong.requests[4].user).toContain("保留全部小问");
  expect(tooLong.items.filter(i=>i.type!=="section")).toHaveLength(7);
});
