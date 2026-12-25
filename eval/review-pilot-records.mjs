// 只读四份自拟试卷。离线审计、盲评资料与判分测试共用相同的题号映射。
import {strict as assert} from "node:assert";
import {createHash} from "node:crypto";
import {existsSync,readFileSync,writeFileSync} from "node:fs";
import {planBlueprintBatches} from "@intentform/llm";
import {canonicalQuestionNumbers,formItemSchema,onlineReviewRowSchema} from "@intentform/schema";
import {pilotPlans,pilotSlots} from "./review-pilot-plans.mjs";
import {pathToFileURL} from "node:url";

export const archive=new URL("../docs/evidence/eval/quality-20261218.jsonl",import.meta.url);
const sha=raw=>createHash("sha256").update(raw).digest("hex");
const digest=value=>sha(JSON.stringify(value));

// 第 2 份保留了错误槽位但落盘时没有为每一题写 index。按计划、结构错误和实际 ID 三方核对。
// 这里的 ID 检查仅用于固定样本，不作为产品推测题号的办法。
export function locate(n,items,errors){
  const [subject]=pilotSlots[n-1];
  const {blueprint}=pilotPlans[subject];
  const plan=planBlueprintBatches(blueprint);
  const slots=[...plan.sections.map(s=>({index:s.slotIndex,id:s.node.id})),
    ...plan.batches.flatMap(b=>b.entries.map(s=>({index:s.slotIndex,id:s.recommendedId})))].sort((a,b)=>a.index-b.index);
  if(n===2) {
    assert.deepEqual(errors,[{index:9,id:"q07",codes:["E_SCHEMA_SHAPE"]}]);
    assert.equal(slots[9].id,errors[0].id);
    slots.splice(9,1);
  }
  assert.deepEqual(items.map(i=>i.id),slots.map(s=>s.id));
  const slotIndices=slots.map(s=>s.index);
  const numbers=canonicalQuestionNumbers(blueprint,items,slotIndices);
  assert.ok(numbers);
  return {numbers,slotIndices,blueprint};
}

function extract(n){
  const raw=k=>readFileSync(new URL("../.tmp/review-pilot-20261218/"+n+"-"+k+".json",import.meta.url));
  const paper=JSON.parse(raw("paper")), review=JSON.parse(raw("review")), started=JSON.parse(raw("started"));
  const [subject,version]=pilotSlots[n-1];
  const {blueprint,requirement}=pilotPlans[subject];
  assert.equal(review.paperHash,digest(paper));
  assert.equal(started.info.blueprintHash,digest(blueprint));
  assert.equal(started.info.requirementHash,digest(requirement));
  assert.equal(started.info.promptVersion,version);
  assert.equal(started.info.subject,subject);
  assert.equal(started.model,"deepseek-flash");
  const {model,maxTokens,reasoningEffort,seed}=started.settings;
  const {calls,usage,promptVersion,rows}=review.report;
  assert.equal(promptVersion,"review.v1");
  const header={n,subject,version,model,maxTokens,reasoningEffort,seed,blueprintHash:digest(blueprint),
    originalPaperSha256:sha(raw("paper")),originalReviewSha256:sha(raw("review")),
    generation:{ms:paper.ms,status:paper.terminal.type,error:paper.terminal.code,errors:paper.errors,
      reported:paper.calls.map(c=>c.usage??null),initialMismatches:paper.deviation.itemMismatches},
    review:{ms:review.ms,promptVersion,calls,usage}};
  if(n===2){
    assert.equal(JSON.parse(raw("failed")).stage,"generation");
    assert.equal(JSON.parse(raw("review-started")).fingerprint,header.originalPaperSha256);
  }
  return [header,...paper.items.map(item=>({n,item,review:rows.find(r=>r.itemId===item.id)}))];
}

export function records(data=readFileSync(archive,"utf8")){
  const lines=data.trim().split(/\r?\n/u).map(line=>JSON.parse(line));
  const papers=pilotSlots.map(([subject,version],i)=>{
    const n=i+1;
    const [header,...entries]=lines.filter(x=>x.n===n);
    assert.equal(header.subject,subject);
    assert.equal(header.version,version);
    assert.equal(header.model,"deepseek-flash");
    assert.equal(header.review.promptVersion,"review.v1");
    assert.equal(header.generation.status,n===2?"error":"done");
    const items=entries.map(e=>formItemSchema.parse(e.item));
    const {numbers,slotIndices,blueprint}=locate(n,items,header.generation.errors);
    assert.equal(header.blueprintHash,digest(blueprint));
    const rows=entries.flatMap(({item,review})=>{
      if(item.type==="section"){assert.equal(review,undefined);return [];}
      const row=onlineReviewRowSchema.parse(review);
      assert.equal(row.itemId,item.id);
      assert.equal(row.number,numbers.get(item.id));
      assert.equal(row.target,blueprint.items.find(s=>s.number===row.number).difficulty);
      return [row];
    });
    assert.equal(header.contentHash,digest(entries));
    return {header,items,rows,numbers,slotIndices,blueprint};
  });
  assert.equal(lines.length,papers.reduce((s,p)=>s+p.items.length+1,0));
  return papers;
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
  if(process.argv.length===3 && process.argv[2]==="--archive"){
    const data=[1,2,3,4].flatMap(n=>{
      const [header,...rows]=extract(n);
      return [{...header,contentHash:digest(rows)},...rows];
    }).map(line=>JSON.stringify(line)).join("\n")+"\n";
    records(data);
    if(existsSync(archive)) assert.equal(readFileSync(archive,"utf8").replaceAll("\r\n","\n"),data);
    else writeFileSync(archive,data,{flag:"wx"});
  }
  for(const {header,rows} of records()) console.log(header.n,header.subject,header.version,rows.length,header.generation.status);
}
