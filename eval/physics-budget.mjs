// 从原始 CLI 会话离线核对物理 A。故意不截掉超过应用上限的回执，也不模拟上游实际推理。
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { generateForm, paperProfile, resolveLlmRuntimeConfig, validateLine } from "@intentform/llm";
import { canonicalQuestionNumbers, compareWithBlueprint, resolveBlueprintItemBindings, reviewQuizItems } from "@intentform/schema";
import { judgeItem } from "../server/src/grading.ts";
import { pilotPlans } from "./review-pilot-plans.mjs";

const read = (id, day) => readFileSync(new URL("../docs/prompt-log/P"+id+"/raw-202612"+day+"-cli.jsonl",import.meta.url),"utf8")
  .trim().split("\n").map(line=>JSON.parse(line));
const previous = read(131,18);
const oldWhole = read(126,18)[3];
export const samples = [previous[3].calls, read(133,20), read(135,20)];
const linesOf = calls => calls.flatMap(c=>c.reply.trim().split(/\r?\n/u));
const profile = paperProfile(linesOf(previous[1].calls).map(l=>JSON.parse(l).title));
const {blueprint,requirement}=pilotPlans.physics;
const hash = s=>createHash("sha256").update(s).digest("hex");
const keys = [
  ["CBDB",["35"],["49:81"]],
  ["BBBB",["4"],["3:5"]],
  ["CBDA",["3.2","0.8"],["1:3","3:4"]],
];

export function usage(calls) {
  const sum=key=>calls.reduce((s,c)=>s+c.usage[key],0);
  const input=sum("input_tokens"), output=sum("output_tokens");
  return {calls:calls.length,chars:calls.reduce((s,c)=>s+c.prompt.length,0),input,cached:sum("cached_input_tokens"),
    output,reasoning:sum("reasoning_output_tokens"),total:input+output};
}

export function grade(questions, index) {
  const [choices, a, b]=keys[index];
  assert.equal(questions.length,8);
  for(const [i,q] of questions.slice(0,6).entries()) {
    const answer = i<4 ? q.options[choices.charCodeAt(i)-65].id : i===4?a:b;
    assert(judgeItem(q,answer), "incorrect q"+(i+1));
    if(i<4) {
      for(const other of q.options) if(other.id!==answer) assert(!judgeItem(q,other.id));
    } else {
      assert(!judgeItem(q,["0",...answer.slice(1)]));
      if(answer.length>1) assert(!judgeItem(q,answer.slice(0,1)));
    }
  }
  assert(judgeItem(questions[4],a.map(s=>s.includes(".")?s+"0":s+".00")));
  assert(!judgeItem(questions[5],b.map(s=>s.split(":").map(n=>2*Number(n)).join(":"))));
  return 6;
}

export async function replay(calls, version, options={}) {
  const data=linesOf(calls);
  const config={...resolveLlmRuntimeConfig("mock",{}),promptVersion:"generate.v"+version,...options};
  const requests=[],events=[],repairs=[];
  const source={label:"live",async *stream({messages,reasoningEffort,maxTokens}) {
    const specs=JSON.parse(/<<<BATCH_SPECS\n([\s\S]*?)\nBATCH_SPECS>>>/u.exec(messages[1].content)[1]);
    const ids=specs.map(q=>q.number);
    requests.push({ids,reasoningEffort,maxTokens:maxTokens??config.maxTokens,prompt:messages.map(m=>m.content).join("\n\n")});
    for(const id of ids) yield {kind:"content",delta:data[id-1]+"\n",tMs:0};
  }};
  const repair=async input=>{repairs.push(input.lines.map(l=>l.id));return [];};
  for await(const e of generateForm({config,source,repair},{
    kind:"quiz",blueprint,requirement,variation:{profile,variant:1,finish:()=>[]},verifyAnswers:false,
  })) events.push(e);
  const fields=events.filter(e=>e.type==="field").sort((a,b)=>a.index-b.index);
  const items=fields.map(f=>f.node),slotIndices=fields.map(f=>f.index);
  const totalScore=items.reduce((s,i)=>s+(i.score??0),0);
  const exact=compareWithBlueprint(blueprint,{items,slotIndices,totalScore,objectives:blueprint.knowledgePoints}).isExact;
  const bindings=resolveBlueprintItemBindings(items,blueprint,{slotIndices});
  const numbers=canonicalQuestionNumbers(blueprint,items,slotIndices);
  const notes=[...reviewQuizItems(items,{bindings,numbers})].map(([id,issues])=>[id,issues.map(i=>i.kind)]);
  return {requests,repairs,terminal:events.at(-1).type,questions:items.filter(i=>i.type!=="section"),totalScore,exact,notes};
}

// 与上轮相同的题干筛查，只衡量字面相似，不替代解法复核。
export function compareStems(calls) {
  const norm=s=>s.normalize("NFKC").replace(/[$\s]/gu,"").replace(/\d+(?:\.\d+)?/gu,"#");
  const titles=group=>linesOf(group).map(l=>norm(JSON.parse(l).title));
  const other=titles(previous[1].calls);
  const grams=s=>{
    const m=new Map();
    for(let i=0;i<s.length-1;i++) {
      const gram=s.slice(i,i+2);
      m.set(gram,(m.get(gram)??0)+1);
    }
    return m;
  };
  return titles(calls).map((s,i)=>{
    const a=grams(s), b=grams(other[i]);
    const shared=[...a].reduce((n,[g,v])=>n+Math.min(v,b.get(g)??0),0);
    return {number:i+1,exact:other.includes(s),dice:2*shared/(s.length+other[i].length-2)};
  });
}

export async function audit() {
  assert.equal(hash(oldWhole.prompt),oldWhole.promptHash);
  assert.equal(hash(oldWhole.reply),oldWhole.hash);
  assert.equal(oldWhole.model,"deepseek-v4.1-flash-1214");
  const sessions=new Set([oldWhole.session]),rows=[];
  for(const [i,calls] of samples.entries()) {
    for(const c of calls) {
      assert(c.session && !sessions.has(c.session));
      sessions.add(c.session);
      assert.equal(c.model,"deepseek-v4.1-flash-1214");
      assert.equal(hash(c.prompt),c.promptHash);
      assert.equal(hash(c.reply),c.hash);
      assert(c.usage.input_tokens>=c.usage.cached_input_tokens);
      assert(c.usage.output_tokens>=c.usage.reasoning_output_tokens);
    }
    const lines=linesOf(calls);
    const valid=lines.filter(l=>validateLine(l,{kind:"quiz",compactExplanation:true,compactTitle:i===2}).ok).length;
    const result=await replay(calls,14+i);
    // v15 的第 8 题超长。只比较当时实际发出的首轮消息，不把离线失败重试加进原始账。
    for(const [j,c] of calls.entries()) {
      const request=result.requests[j];
      if(i>0) {
        assert.deepEqual(request.ids,c.ids);
        assert.equal(request.reasoningEffort,c.effort);
        assert.equal(request.prompt,c.prompt.slice(c.prompt.indexOf("\n\n")+2));
      }
    }
    const current=i===2?result:await replay(calls,16);
    assert.equal(current.terminal,"done");
    assert.equal(current.exact,true);
    assert.equal(current.totalScore,40);
    const over=calls.flatMap((c,j)=>c.usage.output_tokens>result.requests[j].maxTokens?[j+1]:[]);
    rows.push({version:14+i,...usage(calls),valid,over,graded:grade(current.questions,i),v16Notes:current.notes});
  }
  return rows;
}

if(import.meta.main) {
  const rows=await audit();
  console.log("v13 物理 A",usage([oldWhole]));
  console.table(rows.map(({v16Notes,...row})=>({...row,v16Notes:JSON.stringify(v16Notes)})));
  for(const [i,calls] of samples.entries()) {
    const stems=compareStems(calls);
    console.log("v"+(14+i),"与固定 B 卷题干全同数",stems.filter(s=>s.exact).length,
      "Dice ≥ 0.70",stems.filter(s=>s.dice>=0.70).map(s=>[s.number,s.dice.toFixed(3)]));
  }
  console.log("本轮六次 CLI",usage(samples.slice(1).flat()));
  console.log("离线运行，无网络请求。over 仅比较历史输出与配置上限，不等同于实测截断。");
}
