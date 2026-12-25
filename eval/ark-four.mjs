// 用本地测试夹具复查结构、判分和用量。没有 API、密钥或自动修复。
import { readFileSync } from "node:fs";
import { strict as assert } from "node:assert";
import { createHash } from "node:crypto";
import { validateLine } from "@intentform/llm";
import { judgeItem } from "../server/src/grading.ts";
import { pilotSlots, pilotPlans } from "./review-pilot-plans.mjs";

const file = new URL("../docs/prompt-log/P126/raw-20261218-cli.jsonl",import.meta.url);
const rows = readFileSync(file,"utf8").trim().split("\n").map(x=>JSON.parse(x));
assert.equal(rows.length,4);
assert.equal(new Set(rows.map(row=>row.session)).size,4);
const sha = text => createHash("sha256").update(text).digest("hex");
let passed=0, correct=0;
for(const row of rows){
  const {n,prompt,reply,key,hash,promptHash}=row;
  assert.equal(sha(prompt),promptHash);
  assert.equal(sha(reply),hash);
  const {blueprint}=pilotPlans[pilotSlots[n-1][0]];
  const lines=reply.trim().split(/\r?\n/u);
  assert.equal(lines.length,blueprint.totalCount);
  const [opts,a,b,ax,bx]=key;
  const answers=[...opts,[a],[b]];
  const issues=[], alternatives=[];
  for(const [i,line] of lines.entries()){
    const v=validateLine(line,{kind:"quiz"});
    if(!v.ok){
      issues.push([i+1,v.detail]);
      continue;
    }
    passed++;
    const q=v.node, spec=blueprint.items[i];
    for(const name of ["type","score","knowledgePoint"]) assert.equal(q[name],spec[name]);
    if(i>=answers.length)continue;
    const response=i<4?q.options[answers[i].charCodeAt(0)-65].id:answers[i];
    if(judgeItem(q,response))correct++;
    if(i>=4)alternatives.push(judgeItem(q,[i===4?ax:bx]));
  }
  console.log({n,issues,alternatives});
}
const sum=name=>rows.reduce((total,r)=>total+r.usage[name],0);
console.log({passed,correct,input:sum("input_tokens"),cached:sum("cached_input_tokens"),
  output:sum("output_tokens"),reasoning:sum("reasoning_output_tokens")});
