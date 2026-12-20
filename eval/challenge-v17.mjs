// 本地验收原稿。只有四道压轴题来自 P141，前六题复用历史样本以检验整卷集成。
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { generateForm, paperProfile, resolveLlmRuntimeConfig, validateLine } from "@intentform/llm";
import {
  canonicalQuestionNumbers, compareWithBlueprint, resolveBlueprintItemBindings, reviewQuizItems,
} from "@intentform/schema";
import { judgeItem } from "../server/src/grading.ts";
import { grade, samples, usage } from "./physics-budget.mjs";
import { pilotPlans } from "./review-pilot-plans.mjs";

const read=(id,day)=>readFileSync(new URL("../docs/prompt-log/P"+id+"/raw-202612"+day+"-cli.jsonl",
  import.meta.url),"utf8").trim().split("\n").map(JSON.parse);
const earlier=read(131,18);
const current=read(141,20);
const lines=calls=>calls.flatMap(c=>c.reply.trim().split(/\r?\n/u));
const hash=s=>createHash("sha256").update(s).digest("hex");
const lastPhysics=paperProfile(lines(earlier[1].calls).map(l=>JSON.parse(l).title));

export const fixtures = [
  {subject:"math",paper:"数学 A",before:earlier[0].calls,after:current.slice(0,2),variant:0,profile:[]},
  {subject:"physics",paper:"物理 A",before:samples[2],after:current.slice(2),variant:1,profile:lastPhysics},
];

function gradeMath(questions) {
  const [letters,a,b,c,d]=earlier[0].key;
  for(const [i,q] of questions.slice(0,4).entries()) {
    const correct=letters.charCodeAt(i)-65;
    q.options.forEach((o,index)=>assert.equal(judgeItem(q,o.id),index===correct));
  }
  for(const [i,answers] of [[4,[a,c]],[5,[b,d]]]) {
    for(const answer of answers) assert(judgeItem(questions[i],[answer]));
    assert(!judgeItem(questions[i],["0"]));
  }
  return 6;
}

export async function replayChallenge(fixture, costMode="standard", version="generate.v17") {
  const {subject,profile,variant,before,after}=fixture;
  const {blueprint,requirement}=pilotPlans[subject];
  const config={...resolveLlmRuntimeConfig("mock",{}),promptVersion:version,costMode};
  const data=[...lines(before).slice(0,6),...lines(after)];
  const requests=[],events=[];
  const source={label:"live",async *stream({messages,maxTokens,reasoningEffort}){
    const specs=JSON.parse(/<<<BATCH_SPECS\n([\s\S]*?)\nBATCH_SPECS>>>/u.exec(messages[1].content)[1]);
    const ids=specs.map(s=>s.number);
    requests.push({ids,maxTokens,reasoningEffort,prompt:messages.map(m=>m.content).join("\n\n")});
    for(const id of ids) yield {kind:"content",delta:data[id-1]+"\n",tMs:0};
  }};
  for await (const event of generateForm({config,source,repair:async()=>assert.fail("意外修复")},{
    kind:"quiz",blueprint,requirement,variation:{profile,variant,finish:()=>[]},verifyAnswers:false,
  })) events.push(event);
  assert.equal(events.at(-1).type,"done");
  assert.deepEqual(requests.map(r=>r.ids),[[1,2,3,4,5,6],[7],[8]]);
  const fields=events.filter(e=>e.type==="field").sort((a,b)=>a.index-b.index);
  const items=fields.map(f=>f.node),slotIndices=fields.map(f=>f.index);
  const totalScore=items.reduce((a,i)=>a+(i.score??0),0);
  assert.equal(totalScore,40);
  assert(compareWithBlueprint(blueprint,{items,slotIndices,totalScore,objectives:blueprint.knowledgePoints}).isExact);
  const bindings=resolveBlueprintItemBindings(items,blueprint,{slotIndices});
  const numbers=canonicalQuestionNumbers(blueprint,items,slotIndices);
  const notes=reviewQuizItems(items,{bindings,numbers});
  const questions=items.filter(item=>item.type!=="section");
  const graded=subject==="physics"?grade(questions,2):gradeMath(questions);
  for (const [i,c] of after.entries()) {
    const record=validateLine(c.reply.trim(),{kind:"quiz",compactExplanation:true,compactTitle:true});
    assert(record.ok);
    assert.deepEqual(record.node,questions[6+i]);
    assert.equal(c.version,"generate.v17");
    assert.equal(c.paper,fixture.paper);
    assert.deepEqual(requests[i+1].ids,c.ids);
    if(costMode==="standard") {
      assert.equal(requests[i+1].reasoningEffort,c.effort);
      if(version===c.version) assert.equal(requests[i+1].prompt,c.prompt.slice(c.prompt.indexOf("\n\n")+2));
    }
  }
  return {requests,notes,questions,graded};
}

export async function auditChallenge() {
  const sessions=new Set(),rows=[];
  assert.equal(current.length,4);
  for(const f of fixtures) {
    const old=f.before.slice(-2);
    const {requests,notes}=await replayChallenge(f);
    for(const c of [...old,...f.after]) {
      assert(c.session && !sessions.has(c.session));
      sessions.add(c.session);
      assert.equal(c.model,"deepseek-v4.1-flash-1214");
      assert.equal(hash(c.prompt),c.promptHash);
      assert.equal(hash(c.reply),c.hash);
      assert(c.usage.input_tokens>=c.usage.cached_input_tokens);
      assert(c.usage.output_tokens>=c.usage.reasoning_output_tokens);
    }
    for(const [i,c] of f.after.entries()) {
      const oldCall=old[i],max=requests[i+1].maxTokens;
      const previous=usage([oldCall]),now=usage([c]);
      const raw=JSON.parse(c.reply);
      assert.equal(JSON.parse(oldCall.reply).id,raw.id);
      rows.push({paper:f.paper,number:c.ids[0],beforeEffort:oldCall.effort,effort:c.effort,
        beforeReasoning:previous.reasoning,reasoning:now.reasoning,beforeTotal:previous.total,total:now.total,
        output:now.output,max,over:now.output>max,notes:notes.get(raw.id)?.map(n=>n.kind)??[]});
    }
  }
  return rows;
}

if(import.meta.main) {
  console.table(await auditChallenge());
  for(const f of fixtures) console.log(f.paper,usage(f.before.slice(-2)),usage(f.after));
  console.log("仅本轮四个独立 CLI 会话",usage(current));
  console.log("离线复放未调用模型。over 比较 CLI 输出与产品标准档首轮上限，不能证明限额内的完成率。");
}
