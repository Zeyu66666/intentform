import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { generateForm, resolveLlmRuntimeConfig } from "@intentform/llm";
import { signSession, SESSION_COOKIE } from "../server/src/auth.ts";
import { createPaperHistory } from "../server/src/paper-history.ts";
import { pilotPlans } from "./review-pilot-plans.mjs";

const papers=id=>readFileSync(new URL("../docs/prompt-log/"+id+"/raw-20261218-cli.jsonl",
  import.meta.url),"utf8").trim().split(/\r?\n/u).map(line=>{
    const row=JSON.parse(line);
    return (row.calls??[row]).flatMap(c=>c.reply.trim().split(/\r?\n/u).map(JSON.parse));
  });
const titles=items=>items.map(q=>q.title);
const secret="test-scope";
const cookie=SESSION_COOKIE+"="+signSession("teacher",9999,secret);

it("历史四组 A、B 卷，区分原有的题干重复和基于设问的相似提示",()=>{
  for (const [id,expected] of [["P126",[[1,2,3,4,5,8],[1,2,3,5,8]]],["P131",[[1,2,3,4,5],[2,3]]]]) {
    const rows=papers(id);
    for (const i of [0,1]) {
      const history=createPaperHistory(secret,()=>20000);
      history(cookie,"测验").finish(titles(rows[i]));
      const next=history(cookie,"测验"), b=titles(rows[i+2]);
      expect(next.finish(b)).toEqual([]);
      const pairs=next.similar(b);
      expect(pairs.map(p=>p.number)).toEqual(expected[i]);
      expect(pairs.every(p=>p.previous===p.number)).toBe(true);
    }
  }
});

it("按实际题序提示教师，重复训练不额外提醒，跨卷分析不追加模型请求",async()=>{
  const rows=papers("P131");
  const {requirement,blueprint}=pilotPlans.math;
  for (const suffix of ["","安排重复训练。"]) {
    const history=createPaperHistory(secret,()=>20000);
    history(cookie,requirement,blueprint).finish(titles(rows[suffix?2:0]));
    const variation=history(cookie,requirement,blueprint), events=[];
    let calls=0;
    const source={label:"live",async *stream({messages}){
      calls++;
      const specs=JSON.parse(/<<<BATCH_SPECS\n(.+)\nBATCH_SPECS>>>/u.exec(messages[1].content)[1]);
      for (const s of specs) yield {kind:"content",tMs:0,delta:JSON.stringify(rows[2][s.number-1])+"\n"};
    }};
    for await (const e of generateForm({source,config:resolveLlmRuntimeConfig("mock",{})},
      {kind:"quiz",requirement:requirement+suffix,blueprint,variation,verifyAnswers:false})) events.push(e);
    expect(events.at(-1).type).toBe("done");
    expect(calls).toBe(3);
    const summary=events.filter(e=>e.type==="thinking" && e.delta.includes("设问相近"));
    if (suffix) {
      expect(summary).toEqual([]);
      expect(events.some(e=>e.type==="thinking" && e.delta.includes("仅数值不同"))).toBe(false);
    }
    else {
      expect(summary).toHaveLength(1);
      expect(summary[0].delta).toMatch(/第 1 题→第 1 题.*第 5 题→第 5 题/u);
      expect(summary[0].delta).not.toMatch(/第 6 题|x\^2|y=/u);
    }
  }
});
