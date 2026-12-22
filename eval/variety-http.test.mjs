import { createServer } from "node:http";
import { expect, it, vi } from "vitest";
import { buildMessages, resolveLlmRuntimeConfig } from "@intentform/llm";
import { parseSseEvent } from "@intentform/schema";
import { signSession, SESSION_COOKIE } from "../server/src/auth.ts";
import { createTestEnv, seedTeacher } from "../server/src/testing/harness.ts";
import { openDatabase } from "../server/src/db/index.ts";
import { createGenerateHandler, GENERATE_PATH } from "../server/src/generate-route.ts";
import { blueprint, items, questions, request } from "./live-v18.mjs";

const key="local-test-only";
const cookie=teacher=>SESSION_COOKIE+"="+signSession(teacher,Math.floor(Date.now()/1000)+300,key);
const frames=text=>text.split("\n").filter(s=>s.startsWith("data: ")).map(s=>parseSseEvent(JSON.parse(s.slice(6))));
const cues=system=>system.split("\n").flatMap(line=>{
  if (line.startsWith("同卷避重。")) return [...line.matchAll(/第(\d+)题可选：([^。]+)/gu)].map(m=>[Number(m[1]),m[2]]);
  const m=/^第(\d+)题：(.*)$/u.exec(line);
  return m ? [[Number(m[1]),m[2]]] : [];
}).sort((a,b)=>a[0]-b[0]);

// 只允许原生 fetch 访问下面创建的环回端口。供应商的 fetch 全部由内存函数接管，无网络回退。
async function offline(run) {
  const local=globalThis.fetch;
  const calls=[];
  const config={...resolveLlmRuntimeConfig("mock",{}),mode:"live",apiKey:"test-only",
    baseUrl:"https://api.deepseek.com/v1",model:request.model,costMode:"standard",maxTokens:12288,
    reasoningEffort:"low",generationCallLimit:4};
  let answers=questions;
  vi.stubGlobal("fetch",async(url,init)=>{
    if (String(url)!==config.baseUrl+"/chat/completions" || init.method!=="POST") throw new Error("意外请求");
    const body=JSON.parse(init.body);
    const [system,user]=body.messages.map(m=>m.content);
    const ids=JSON.parse(/<<<BATCH_SPECS\n(.+)\nBATCH_SPECS>>>/u.exec(user)[1]).map(s=>s.number);
    calls.push({ids,limit:body.max_tokens,mode:body.reasoning_effort??body.thinking?.type,
      bytes:Buffer.byteLength(init.body),system,user});
    const content=ids.map(id=>JSON.stringify(answers[id-1])+"\n").join("");
    const reply=[{delta:{content}},{delta:{},finish_reason:"stop"}];
    return new Response(reply.map(choice=>"data: "+JSON.stringify({choices:[choice]})+"\n\n").join("")+"data: [DONE]\n\n",
      {headers:{"content-type":"text/event-stream"}});
  });
  const env=createTestEnv({SESSION_SECRET:key});
  const db=openDatabase(env.databasePath);
  const ids={a:seedTeacher(db).id,b:seedTeacher(db,"second@example.org").id};
  const handler=createGenerateHandler({config,heartbeatMs:0,paidAccess:{env,db}});
  const server=createServer((req,res)=>{
    if(req.url===GENERATE_PATH) void handler.handle(req,res);
    else res.writeHead(404).end();
  });
  try {
    await new Promise((resolve,reject)=>server.once("error",reject).listen(0,"127.0.0.1",resolve));
    const url="http://127.0.0.1:"+server.address().port+GENERATE_PATH;
    await run(async(teacher,extra="",nodes=questions)=>{
      calls.length=0;
      answers=nodes;
      const res=await local(url,{method:"POST",redirect:"error",
        headers:{"content-type":"application/json",origin:env.appOrigin,"x-intentform-csrf":"1",
          ...(teacher ? {cookie:cookie(ids[teacher])} : {})},
        body:JSON.stringify({kind:"quiz",blueprint,requirement:request.requirement+extra,verifyAnswers:false})});
      if(!teacher) {
        expect(res.status).toBe(401);
        expect((await res.json()).error).toBe("unauthorized");
        expect(calls).toHaveLength(0);
        return;
      }
      expect(res.status).toBe(200);
      const events=frames(await res.text());
      expect(events.at(-1)?.type).toBe("done");
      const received=events.filter(e=>e.type==="field").sort((a,b)=>a.index-b.index).map(e=>e.node);
      if(nodes===questions) expect(received).toEqual(items);
      expect(received.filter(i=>i.type!=="section")).toEqual(nodes);
      return {batches:[...calls].sort((a,b)=>a.ids[0]-b.ids[0]),
        notes:events.filter(e=>e.type==="thinking").map(e=>e.delta).join("\n")};
    });
  } finally {
    vi.unstubAllGlobals();
    await new Promise(resolve=>{server.close(resolve);server.closeAllConnections();});
    db.close();
  }
}

it("同一教师四轮的 12 批逐题轮换，不串批，另一教师从头开始，匿名不能调用",async()=>{
  await offline(async generate=>{
    const slots=questions.map(()=>new Set());
    for(const v of [0,1,2,3]) {
      const {batches,notes}=await generate("a");
      expect(batches.map(b=>[b.ids,b.limit,b.mode])).toEqual([
        [[1,2,3,4,5,6],8192,"disabled"],[[7],12288,"low"],[[8],12288,"low"],
      ]);
      if(v===0) expect(notes).not.toContain("与上一份同考点");
      else expect(notes).toContain("第 1、2、3、4、5、6、7、8 题与上一份同考点");
      const expected=cues(buildMessages(request.requirement,"generate.v22",blueprint,v)[0].content);
      for(const {ids,system,user} of batches) {
        const actual=cues(system);
        expect(actual.map(pair=>pair[0])).toEqual(ids);
        expect(actual).toEqual(expected.filter(([n])=>ids.includes(n)));
        for(const [n,rule] of actual) slots[n-1].add(rule);
        for(const q of questions) expect(system+user).not.toContain(q.title);
      }
    }
    expect(slots.map(s=>s.size)).toEqual(Array(8).fill(4));
    await generate(undefined);
    const {batches,notes}=await generate("b");
    expect(notes).not.toContain("与上一份同考点");
    expect(batches.flatMap(b=>cues(b.system))).toEqual(cues(buildMessages(request.requirement,"generate.v22",blueprint,0)[0].content));
  });
});

it("跨卷提醒区分同题和同方法，指定重复的题位单独豁免",async()=>{
  await offline(async generate=>{
    await generate("a");
    const sameMethod=questions.map((q,i)=>i===5 ? {...q,title:"在下述条件下作答。"+q.title} : q);
    const next=await generate("a","",sameMethod);
    expect(next.notes).toContain("第 6 题→第 5 题，分段变磁场求净电荷量");
    const partial=await generate("a","第5、6题只换数字。");
    expect(partial.notes).toContain("第 1、2、3、4、7、8 题与上一份同考点");
    expect(partial.notes).not.toContain("第 6 题→");
    expect(partial.batches.flatMap(b=>cues(b.system).map(c=>c[0]))).toEqual([1,2,3,4,7,8]);
    const all=await generate("a","请按同一题型重复训练。");
    expect(all.notes).not.toContain("与上一份同考点");
    expect(all.batches.flatMap(b=>cues(b.system))).toEqual([]);
  });
});
