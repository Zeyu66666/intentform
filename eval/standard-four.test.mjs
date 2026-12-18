// 上轮标准档四卷的离线回归。只喂入存档题目与模拟流，不调用网络或打分模型。
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import {
  canonicalQuestionNumbers, makeReviewTasks, resolveBlueprintItemBindings, reviewQuizItems,
} from "@intentform/schema";
import { createLiveSource, generateForm, resolveLlmRuntimeConfig } from "@intentform/llm";
import { buildReviewContext, selectRiskTasks } from "../web/src/panels/paper-review-model.ts";
import { selectReviewSample } from "../web/src/panels/review-sample.ts";
import { targetHardeningInstruction } from "../web/src/panels/target-hardening.ts";
import { pilotPlans, pilotSlots } from "./review-pilot-plans.mjs";

const archive = readFileSync(new URL("./standard-four-20261218.jsonl", import.meta.url),"utf8")
  .trim().split("\n").map(line=>JSON.parse(line));

it("上轮结算包含截断消耗，推理量包含在输出内",()=>{
  expect(archive.map(p=>[p.subject,p.promptVersion])).toEqual(pilotSlots);
  const calls = archive.flatMap(p=>p.calls);
  expect(calls).toHaveLength(23);
  expect(calls.every(c=>c.effort==="medium")).toBe(true);
  const sum = (key,rows=calls)=>rows.reduce((acc,c)=>acc+c.usage[key],0);
  expect(sum("input")+sum("output")).toBe(299885);
  expect(sum("reasoning")).toBe(209061);
  const truncated = calls.filter(c=>c.finish==="length");
  expect(truncated).toHaveLength(2);
  expect(sum("output",truncated)).toBe(32767);
  expect(sum("reasoning",truncated)).toBe(32767);
});

for(const {n,subject,items} of archive) {
  const {blueprint,requirement}=pilotPlans[subject];
  it("卷 "+n+" 从原始分节、题号和蓝图恢复捷径证据及教师加难入口",()=>{
    const slotIndices=items.map((_,i)=>i);
    const bindings=resolveBlueprintItemBindings(items,blueprint,{slotIndices});
    const numbers=canonicalQuestionNumbers(blueprint,items,slotIndices);
    const tasks=makeReviewTasks(items,bindings,undefined,numbers);
    const ctx=buildReviewContext(tasks,"audit","now");
    const sample=selectReviewSample(selectRiskTasks(tasks,ctx.local,{}),ctx.local);
    const results=reviewQuizItems(items,{bindings,numbers});
    expect(tasks).toHaveLength(8);
    const shortcuts=ctx.local.filter(row=>results.get(row.itemId)?.some(f=>f.kind==="bypass"));
    expect(shortcuts.map(r=>r.number)).toEqual([[6],[6],[7],[]][n-1]);
    for(const row of shortcuts) {
      expect(sample.map(t=>t.number)).toContain(row.number);
      const issues=results.get(row.itemId);
      const instruction=targetHardeningInstruction({target:row.target,estimated:row.level,issues});
      expect(instruction).toContain(["跳过条件","公共因子","枚举"][n-1]);
    }
  });
  it("卷 "+n+" 逐批验证 v13 和 v14 标准档和完整档的实际请求体、题序与分值",async()=>{
    const questions=items.filter(q=>q.type!=="section");
    for(const [promptVersion,costMode] of [["generate.v13","standard"],["generate.v14","standard"],["generate.v14","full"]]) {
      const config={...resolveLlmRuntimeConfig("mock",{}),promptVersion,costMode,reasoningEffort:"medium",
        model:"deepseek-flash",apiKey:"test-only"};
      const requests=[];
      const source=createLiveSource(config,{fetchImpl:async(_,init)=>{
        const {messages,reasoning_effort,thinking}=JSON.parse(init.body);
        const specs=JSON.parse(/<<<BATCH_SPECS\n([\s\S]*?)\nBATCH_SPECS>>>/u.exec(messages[1].content)[1]);
        const ids=specs.map(q=>q.number);
        requests.push({ids,reasoning_effort,thinking,system:messages[0].content});
        const content=ids.map(i=>JSON.stringify(questions[i-1])+"\n").join("");
        const payload={choices:[{delta:{content}}],usage:{prompt_tokens:10,completion_tokens:20}};
        return new Response("data: "+JSON.stringify(payload)+"\n\ndata: [DONE]\n\n",
          {headers:{"content-type":"text/event-stream"}});
      }});
      const fields=[],events=[];
      for await(const event of generateForm({config,source,repair:async()=>[]},
        {kind:"quiz",blueprint,requirement,verifyAnswers:false})){
        if(event.type==="field") fields[event.index]=event.node;
        events.push(event);
      }
      expect(events.at(-1)?.type).toBe("done");
      expect(fields.map(q=>q.id)).toEqual(items.map(q=>q.id));
      expect(fields.reduce((acc,q)=>acc+(q.score??0),0)).toBe(40);
      expect(requests.map(r=>r.ids)).toEqual(costMode==="standard"
        ? [[1,2],[3,4,5,6],[7],[8]] : [[1,2,3,4],[5,6,7],[8]]);
      expect(requests.map(r=>r.reasoning_effort)).toEqual(costMode==="standard"
        ? ["low",promptVersion==="generate.v14"?"low":"medium","medium","medium"] : ["medium","medium","medium"]);
      expect(requests.every(r=>!r.thinking && r.system.includes("最短合法路径"))).toBe(true);
    }
  });
}
