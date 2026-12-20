// 离线核对 v13 整卷与 v14 分批生成的原始 CLI 回执和客观题。推理已包含在输出内。
import {readFileSync as read} from "node:fs";
import {createHash} from "node:crypto";
import assert from "node:assert/strict";
import {validateLine} from "@intentform/llm";
import {judgeItem} from "../server/src/grading.ts";
const sha=s=>createHash('sha256').update(s).digest('hex');
const files=["P126","P131"].map(id=>new URL("../docs/prompt-log/"+id+"/raw-20261218-cli.jsonl",import.meta.url));
const groups=files.map(f=>read(f,"utf8").trim().split('\n').map(l=>JSON.parse(l)));
const norm=s=>s.normalize("NFKC").replace(/[$\s]/gu,"").replace(/\d+(?:\.\d+)?/gu,"#");
function similarity(a,b){
  const grams=s=>{
    const m=new Map();
    for(let i=0;i<s.length-1;i++)m.set(s.slice(i,i+2),1+(m.get(s.slice(i,i+2))??0));
    return m;
  };
  const A=grams(a),B=grams(b);
  return [...A].reduce((s,[g,n])=>s+2*Math.min(n,B.get(g)??0),0)/(a.length+b.length-2);
}
function summary(calls){
  const sum=k=>calls.reduce((s,row)=>s+row.usage[k],0);
  const input=sum('input_tokens'),output=sum('output_tokens'),reasoning=sum('reasoning_output_tokens');
  return {calls:calls.length,input,cached:sum('cached_input_tokens'),output,reasoning,total:input+output};
}
for(const [version,rows] of groups.entries()){
  const calls=rows.flatMap(row=>row.calls??[row]);
  assert.equal(calls.length,version?16:4);
  assert.equal(new Set(calls.map(c=>c.session)).size,calls.length);
  for(const c of calls){
    assert.equal(sha(c.prompt),c.promptHash);
    assert.equal(sha(c.reply),c.hash);
    assert.equal(c.model,"deepseek-v4.1-flash-1214");
  }
  console.log("v"+(13+version),summary(calls));
  if(version)for(const effort of ["low","medium"])console.log(effort,summary(calls.filter(c=>c.effort===effort)));
  const papers=[];
  for(const row of rows){
    const parts=row.calls??[row];
    if(version)assert.deepEqual(parts.map(c=>c.effort),["low","low","medium","medium"]);
    const lines=parts.flatMap(c=>c.reply.trim().split(/\r?\n/));
    assert.equal(lines.length,8);
    let valid=0,right=0;
    const [opt,a,b]=row.key;
    const answers=[...opt,[a],[b]];
    papers.push(lines.map((l,i)=>{
      const r=validateLine(l,{kind:"quiz",compactExplanation:!!version});
      if(r.ok){
        valid++;
        const q=r.node;
        if(i<6&&judgeItem(q,i<4?q.options[answers[i].charCodeAt(0)-65].id:answers[i]))right++;
      }
      return norm(JSON.parse(l).title);
    }));
    console.log(row.n,valid,right,summary(parts).reasoning);
  }
  for(const i of [0,1]){
    const a=papers[i],b=papers[i+2];
    console.log(i?"physics":"math","same shape",b.flatMap((q,j)=>q.length>=8&&a.includes(q)?[j+1]:[]),
      "Dice",b.map((q,j)=>similarity(q,a[j]).toFixed(3)));
  }
}
const [old,now]=groups.map(g=>summary(g.flatMap(row=>row.calls??[row])));
for(const k of ["input","cached","output","reasoning","total"])console.log(k,now[k]-old[k],((now[k]/old[k]-1)*100).toFixed(2)+"%");
