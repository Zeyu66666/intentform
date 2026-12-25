/**
 * 只读为默认行为。live 每次只接受一个固定序号，先独占登记。无用时重试、无补卷。
 * 每份卷只走一次产品生成（含分批和产品内修复）与一次两步审题。
 */
import {mkdirSync,existsSync,readFileSync,writeFileSync} from "node:fs";
import {createHash} from "node:crypto";
import {fileURLToPath} from "node:url";
import {join} from "node:path";
import {
  compareWithBlueprint, independentReviewRequestSchema, makeReviewTasks, resolveBlueprintItemBindings, reviewQuizItems,
} from "@intentform/schema";
import {
  createLiveSource, generateForm, independentlyReview, resolveLlmRuntimeConfig, REVIEW_PROMPT_VERSION,
} from "@intentform/llm";
import {pilotPlans,pilotSlots} from "./review-pilot-plans.mjs";

const dir=fileURLToPath(new URL("../.tmp/review-pilot-20261218/",import.meta.url));
const digest=value=>createHash("sha256").update(JSON.stringify(value)).digest("hex");
const file=(n,kind)=>join(dir,n+"-"+kind+".json");
const exists=(n,kind)=>existsSync(file(n,kind));
const read=(n,kind)=>JSON.parse(readFileSync(file(n,kind),"utf8"));
const save=(n,kind,value)=>writeFileSync(file(n,kind),JSON.stringify(value,null,2)+"\n",{flag:"wx"});
const batchInfo=pilotSlots.map(([subject,promptVersion])=>({
  subject,promptVersion,blueprintHash:digest(pilotPlans[subject].blueprint),
  requirementHash:digest(pilotPlans[subject].requirement),reviewVersion:"review.v1",
}));

function summary(){
  let count=0;
  for(const [i,info] of batchInfo.entries()){
    const n=i+1;
    if(!exists(n,"started")){ console.log(n,info.subject,info.promptVersion,info.blueprintHash.slice(0,12),"未登记");continue; }
    count++;
    const start=read(n,"started");
    if (digest(start.info)!==digest(info)) throw new Error("manifest_changed");
    const paper=exists(n,"paper")?read(n,"paper"):null;
    const review=exists(n,"review")?read(n,"review"):null;
    console.log(n,info.subject,info.promptVersion,info.blueprintHash.slice(0,12),start.model,
      paper?.terminal?.type??"尚无样卷",paper?.totalScore??"-",paper?.deviation?.isExact??"-",
      review?.report.rows.filter(row=>row.source==="model").length??"未审",
      exists(n,"failed")?"未完成":"");
  }
  console.log("已登记",count,"/",pilotSlots.length);
}

async function run(n){
  const info=batchInfo[n-1];
  if(!Number.isInteger(n)||!info||process.argv.length!==4) throw new Error("invalid_slot");
  if(info.reviewVersion!==REVIEW_PROMPT_VERSION) throw new Error("manifest_changed");
  const config=resolveLlmRuntimeConfig("live",{...process.env,LLM_CHAT_MODEL:process.env.LLM_CHAT_MODEL??"deepseek-flash"},
    {promptVersion:info.promptVersion});
  const settings={model:config.model,seed:config.seed,maxTokens:config.maxTokens,reasoningEffort:config.reasoningEffort};
  const {blueprint,requirement}=pilotPlans[info.subject];
  mkdirSync(dir,{recursive:true});
  for(const [i,slot] of batchInfo.entries()){
    if(!exists(i+1,"started")) continue;
    if(n===i+1) throw new Error("slot_used");
    const record=read(i+1,"started");
    if(digest(record.info)!==digest(slot)||digest(record.settings)!==digest(settings)) throw new Error("manifest_changed");
  }
  const start=Date.now();
  save(n,"started",{n,info,model:config.model,settings,start:new Date(start).toISOString()});
  console.log("已登记",n,info.subject,config.model,info.promptVersion,info.blueprintHash);
  let stage="generation";
  try {
    const fields=new Map(), errors=[], calls=[];
    const live=createLiveSource(config);
    const source={label:live.label,async *stream(input){
      const call={};
      calls.push(call);
      for await(const event of live.stream(input)){
        if(event.kind==="usage") call.usage=event.usage;
        yield event;
      }
    }};
    let terminal,usage;
    for await(const event of generateForm({config,source},{kind:"quiz",requirement,blueprint,verifyAnswers:false})){
      if(event.type==="field") fields.set(event.index,event.node);
      if(event.type==="field_error") errors.push({index:event.index,id:event.id,codes:event.codes});
      if(event.type==="usage") usage=event;
      if(event.type==="done") terminal={type:event.type,stats:event.stats};
      if(event.type==="error") terminal={type:event.type,code:event.code};
    }
    const items=[...fields].sort(([a],[b])=>a-b).map(([,node])=>node);
    const totalScore=items.reduce((sum,item)=>sum+(item.score??0),0);
    const deviation=compareWithBlueprint(blueprint,{items,totalScore,objectives:blueprint.knowledgePoints});
    const paper={items,totalScore,deviation,terminal,errors,ms:Date.now()-start,calls,usage};
    save(n,"paper",paper);
    console.log("出卷",terminal?.type,items.length,totalScore,deviation.isExact,paper.ms);
    if(terminal?.type!=="done") throw new Error("paper_failed");
    stage="review";
    const bindings=resolveBlueprintItemBindings(items,blueprint);
    const tasks=makeReviewTasks(items,bindings);
    const parsed=independentReviewRequestSchema.safeParse({kind:"quiz",mode:"model",tasks});
    if(!parsed.success||tasks.length>blueprint.totalCount) throw new Error("invalid_tasks");
    const t=Date.now();
    const report=await independentlyReview({config},parsed.data);
    const issues=Object.fromEntries(reviewQuizItems(items,{bindings,independent:report.rows}));
    save(n,"review",{paperHash:digest(paper),ms:Date.now()-t,report,issues});
    console.log("审题",report.calls,report.rows.map(r=>r.number+"="+r.source+"/"+(r.level??"?")).join(" "));
    if(report.rows.some(row=>row.source!=="model")) throw new Error("review_incomplete");
  } catch {
    save(n,"failed",{stage,ms:Date.now()-start});
    throw new Error("attempt_incomplete");
  }
}

const command=process.argv[2]??"report";
try {
  if(command==="report") summary();
  else if(command==="live") await run(Number(process.argv[3]));
  else throw new Error("invalid_command");
} catch(error) {
  const safe=["invalid_slot","slot_used","manifest_changed","invalid_command","attempt_incomplete"];
  console.error(safe.includes(error.message)?error.message:"运行失败，请核对配置与本地记录");
  process.exitCode=1;
}
