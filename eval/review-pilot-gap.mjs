/**
 * 只审第 2 份原件中实际落盘的 7 题。默认只读，失败不重发，不补题。
 * 本次离线对照单独持有确定性分批计划及错误记录。不得按数字 ID 推断一般残卷的规格。
 */
import {strict as assert} from "node:assert";
import {createHash} from "node:crypto";
import {existsSync,readFileSync,writeFileSync} from "node:fs";
import {independentReviewRequestSchema,makeReviewTasks} from "@intentform/schema";
import {independentlyReview,planBlueprintBatches,resolveLlmRuntimeConfig,REVIEW_PROMPT_VERSION} from "@intentform/llm";
import {pilotPlans,pilotSlots} from "./review-pilot-plans.mjs";

const file=kind=>new URL("../.tmp/review-pilot-20261218/2-"+kind+".json",import.meta.url);
const read=kind=>JSON.parse(readFileSync(file(kind),"utf8"));
const save=(kind,data)=>writeFileSync(file(kind),JSON.stringify(data,null,2)+"\n",{flag:"wx"});
const hash=bytes=>createHash("sha256").update(bytes).digest("hex");
const digest=value=>hash(JSON.stringify(value));
const fingerprint="5246d145d7e68581d28de8a15e03737f7587aae29141ee187da6685ac8f29daf";

function recover(){
  const raw=readFileSync(file("paper"));
  assert.equal(hash(raw),fingerprint);
  const paper=JSON.parse(raw.toString("utf8"));
  const record=read("started");
  const {requirement,blueprint}=pilotPlans.physics;
  assert.deepEqual(pilotSlots[1],["physics","generate.v12"]);
  assert.equal(record.n,2);
  assert.equal(record.model,"deepseek-flash");
  assert.deepEqual(record.info,{subject:"physics",promptVersion:"generate.v12",blueprintHash:digest(blueprint),
    requirementHash:digest(requirement),reviewVersion:"review.v1"});
  assert.equal(read("failed").stage,"generation");
  assert.deepEqual(paper.terminal,{type:"error",code:"llm_invalid_output"});
  assert.deepEqual(paper.errors,[{index:9,id:"q07",codes:["E_SCHEMA_SHAPE"]}]);
  assert.equal(paper.totalScore,32);

  const plan=planBlueprintBatches(blueprint);
  const slots=plan.batches.flatMap(b=>b.entries);
  assert.equal(slots.find(s=>s.slotIndex===9)?.recommendedId,"q07");
  const expected=[...plan.sections.map(s=>({index:s.slotIndex,id:s.node.id})),
    ...slots.map(s=>({index:s.slotIndex,id:s.recommendedId}))].sort((a,b)=>a.index-b.index).filter(s=>s.index!==9);
  assert.deepEqual(paper.items.map(q=>q.id),expected.map(s=>s.id));
  const bindings=new Map();
  for(const {recommendedId:id,spec,slotIndex} of slots){
    if(slotIndex===9) continue;
    const q=paper.items.find(item=>item.id===id);
    assert.equal(q.type,spec.type);
    assert.equal(q.knowledgePoint,spec.knowledgePoint);
    assert.equal(q.score,spec.score);
    bindings.set(id,{spec,matched:true,conflicts:[]});
  }
  const tasks=makeReviewTasks(paper.items,bindings).map(t=>({...t,number:bindings.get(t.item.id).spec.number}));
  assert.deepEqual(tasks.map(t=>t.number),[1,2,3,4,5,6,8]);
  const request=independentReviewRequestSchema.parse({kind:"quiz",mode:"model",tasks});
  return {paper,request,record};
}

async function main(){
  const {paper,request,record}=recover();
  const numbers=request.tasks.map(task=>task.number);
  console.log("原件校验通过，缺第 7 题，保留题号",numbers.join("、"));
  if(process.argv.length===2) return;
  assert.equal(process.argv.length,3);
  assert.equal(process.argv[2],"review-existing-2");
  assert.equal(REVIEW_PROMPT_VERSION,record.info.reviewVersion);
  assert.ok(!existsSync(file("review"))&&!existsSync(file("review-started")));
  const config=resolveLlmRuntimeConfig("live",{...process.env,LLM_CHAT_MODEL:process.env.LLM_CHAT_MODEL??"deepseek-flash"},
    {promptVersion:record.info.promptVersion});
  assert.ok(config.apiKey);
  assert.equal(new URL(config.baseUrl).origin,"https://api.deepseek.com");
  const {model,seed,maxTokens,reasoningEffort}=config;
  assert.deepEqual({model,seed,maxTokens,reasoningEffort},record.settings);
  const start=Date.now();
  save("review-started",{start:new Date(start).toISOString(),fingerprint,model,numbers,reviewVersion:REVIEW_PROMPT_VERSION});
  const report=await independentlyReview({config},request);
  const ms=Date.now()-start;
  // 不把未获得的第 7 题当作空白试题提交给模型。按真实题号另存结果，对账离线再计算。
  save("review",{paperHash:digest(paper),ms,report});
  console.log("已审原卷",report.calls,report.rows.map(row=>row.number+"="+row.source).join(" "));
  if(report.rows.some(r=>r.source!=="model")) process.exitCode=1;
}
try { await main(); } catch {
  console.error("原件、配置或登记不符，或审题中断。请检查本地记录。");
  process.exitCode=1;
}
