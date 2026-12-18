import {
  blindReviewBatches, blindSolutionSchema, checkIndependentAnswer, comparisonSchema, difficultyFinding,
  DIFFICULTY_LABELS, isAutoGradedType, LIMITS, reviewLocally, stemReferencesFigure,
  type BlindSolution, type IndependentReviewRequest, type IndependentReviewResponse,
  type IndependentReviewRow, type LlmReasoningEffort, type ReviewFinding, type ReviewTask,
  type SolutionComparison,
} from "@intentform/schema";
import type { LlmRuntimeConfig } from "./config.ts";
import { LlmError } from "./errors.ts";
import { asRecord, tryParseJson } from "./json.ts";
import { summarizeUsage } from "./usage.ts";
import { streamChatCompletion, type TokenUsage, type ChatMessage, type FetchLike } from "./provider.ts";
import { blindReviewMessages, compareReviewMessages, REVIEW_PROMPT_VERSION } from "./review-prompts.ts";

export interface ReviewDeps {
  readonly config: LlmRuntimeConfig;
  readonly fetchImpl?: FetchLike;
  readonly signal?: AbortSignal;
}

function split(tasks:readonly ReviewTask[]): ReviewTask[][] {
  const batches: ReviewTask[][] = [];
  for (let i=0; i<tasks.length; i+=LIMITS.reviewBatchSize) batches.push(tasks.slice(i,i+LIMITS.reviewBatchSize));
  return batches;
}

function needsFigure(task:ReviewTask):boolean {
  return Boolean(task.hasFigure || task.item.image ||
    stemReferencesFigure(task.item.title) || stemReferencesFigure(task.material ?? ""));
}

function reduced(
  config:Pick<LlmRuntimeConfig,"reasoningEffort"|"costMode">, eligible:boolean,
):LlmReasoningEffort {
  return eligible && config.reasoningEffort!=="default" ? "low" : config.reasoningEffort;
}

const conflicts=new Set<ReviewFinding["kind"]>(["condition","options","answer","uncertain","bypass","rubric"]);

function locallyClean(
  local:ReadonlyMap<number,IndependentReviewRow>, task:ReviewTask, checkDifficulty=false,
):boolean {
  const row=local.get(task.number);
  return row!==undefined && !row.findings.some(f=>conflicts.has(f.kind) ||
    (checkDifficulty && f.kind==="difficulty"));
}

function blindCanLower(
  config:Pick<LlmRuntimeConfig,"reasoningEffort"|"costMode">, batch:readonly ReviewTask[],
  local:ReadonlyMap<number,IndependentReviewRow>,
):boolean {
  return (config.costMode ?? "standard")!=="full" && batch.length>0 && batch.every(task=>
    isAutoGradedType(task.item.type) && task.target?.difficulty==="basic" &&
    !needsFigure(task) && locallyClean(local,task,true));
}

function compareCanLower(
  config:Pick<LlmRuntimeConfig,"reasoningEffort"|"costMode">, batch:readonly ReviewTask[],
  local:ReadonlyMap<number,IndependentReviewRow>, solved:ReadonlyMap<number,BlindSolution>,
):boolean {
  const costMode=config.costMode ?? "standard";
  return costMode!=="full" && batch.length>0 && batch.every(task=>{
    const attempt=solved.get(task.number);
    if (!attempt || attempt.state!=="solved" || needsFigure(task) || !locallyClean(local,task)) return false;
    const result=checkIndependentAnswer(task.item,attempt.answers);
    return costMode==="quick" ? result!=="disagree" && result!=="invalid" :
      isAutoGradedType(task.item.type) && result==="agree";
  });
}

// 没有行号的坏行绝不按顺序挪给下一题。重复行号即使仅一份能解析也不取舍。
function rows<T extends {number:number}>(input:string, schema:{
  safeParse(value:unknown): {success:true;data:T} | {success:false};
}, allowed:readonly number[]): Map<number,T> {
  const parsed=new Map<number,T>();
  const seen=new Set<number>();
  for (const line of input.split(/\r?\n/u)) {
    if (!line.trim()) continue;
    const value=tryParseJson(line);
    if (!value.ok) continue;
    const number=asRecord(value.value)?.["number"];
    if (typeof number!=="number" || !allowed.includes(number)) continue;
    if (seen.has(number)) { parsed.delete(number); continue; }
    seen.add(number);
    const valid=schema.safeParse(value.value);
    if (valid.success) parsed.set(number,valid.data);
  }
  return parsed;
}

function synthesis(
  task:ReviewTask, local:IndependentReviewRow, attempt:BlindSolution|undefined, compared:SolutionComparison|undefined,
): IndependentReviewRow {
  const {item,number}=task;
  if (!attempt || !compared) {
    const reason = attempt ? "独立作答后未取得可靠的对照结果" : "本题未取得可靠的独立解答";
    return {...local,source:"incomplete",findings:[...local.findings,
      {kind:"uncertain",evidence:reason,correction:"请单独重审或人工复核"}]};
  }
  const findings:ReviewFinding[] = local.findings.filter(f=>f.kind!=="difficulty");
  if (attempt.state!=="solved") {
    findings.push({kind:attempt.state==="uncertain" ? "uncertain" : "condition",
      evidence:attempt.solution,correction:"请核对条件是否齐全、相容，答案是否唯一"});
  } else if (checkIndependentAnswer(item,attempt.answers)==="disagree") {
    findings.push({kind:"answer",evidence:"独立作答与现有判分不一致",correction:"核对答案、数值精度与允许的等价写法"});
  }
  findings.push(...compared.concerns);
  if (compared.repeat) findings.push({kind:"repeat",
    evidence:`与第 ${compared.repeat.number} 题的解法可能重复。${compared.repeat.evidence}`,
    correction:"核对是否有必要再次考查这一步"});
  const needsFigure = stemReferencesFigure(item.title) || stemReferencesFigure(task.material ?? "");
  const obstacle = findings.find(f=>f.kind==="condition" || f.kind==="options" || f.kind==="uncertain");
  const conflict = needsFigure || obstacle!==undefined;
  const inconsistent = local.level && attempt.level && local.level!==attempt.level;
  let basis = needsFigure ? local.basis : obstacle ? "暂不定档。"+obstacle.evidence : attempt.basis;
  if (inconsistent && !conflict && local.level && attempt.level) {
    basis="本地验算估计为"+DIFFICULTY_LABELS[local.level]+"，"+local.basis+" 独立解答估计为"+
      DIFFICULTY_LABELS[attempt.level]+"，"+attempt.basis;
    findings.push({kind:"uncertain",evidence:"两种解法对难度的判断不同。"+basis,correction:"以学生能独立完成的最短解法重新定档"});
  }
  const level = conflict || inconsistent ? null : attempt.level;
  const gap = difficultyFinding(local.target,level,attempt.basis);
  if (gap) findings.push(gap);
  return {number,itemId:item.id,source:"model",level,target:local.target,
    basis,solution:attempt.solution,answers:attempt.answers,comparison:compared.check,findings};
}

export async function independentlyReview(
  deps: ReviewDeps, request: IndependentReviewRequest,
): Promise<IndependentReviewResponse> {
  const {config,signal}=deps;
  const {tasks,mode}=request;
  const local=reviewLocally(tasks);
  const localByNumber=new Map(local.map(row=>[row.number,row]));
  if (mode==="local") return {mode,rows:local,calls:0,promptVersion:"local.v1"};
  if ((config.mode!=="live" && config.mode!=="record") || !config.apiKey) {
    throw new LlmError("llm_config","在线审题未启用。可先使用本地检查，或在模型设置中切换为在线模式。");
  }
  const usages:(TokenUsage|undefined)[]=[];
  let halted=false;
  function abortIfCancelled() {
    if (signal?.aborted) throw new LlmError("llm_cancelled","审题已取消");
  }
  async function ask(messages:readonly ChatMessage[],reasoningEffort:LlmReasoningEffort):Promise<string> {
    abortIfCancelled();
    if (halted) return "";
    const index=usages.push(undefined)-1;
    let output="";
    try {
      for await (const event of streamChatCompletion({
        baseUrl:config.baseUrl,apiKey:config.apiKey ?? "",model:config.model,maxTokens:config.maxTokens,
        seed:config.seed,timeoutMs:config.timeoutMs,idleTimeoutMs:config.idleTimeoutMs,reasoningEffort,
        ...(deps.fetchImpl ? {fetchImpl:deps.fetchImpl}:{}),
      },messages,signal ? {signal}:{})) {
        abortIfCancelled();
        if (event.kind==="content") output+=event.delta;
        if (output.length>LIMITS.reviewReplyMax) return "";
        if (event.kind==="usage") usages[index]=event.usage;
      }
      abortIfCancelled();
      return output;
    } catch (error) {
      abortIfCancelled();
      if (error instanceof LlmError && error.code==="llm_cancelled") throw error;
      // 认证、网络或超时故障不向余下批次连发请求。未完成的题保留本地检查。
      halted=true;
      return "";
    }
  }
  const solved=new Map<number,BlindSolution>();
  const checked=new Map<number,SolutionComparison>();
  // 先收齐独立解法。实际题号只用于恢复映射与之后的同卷比较。
  for (const batch of blindReviewBatches(tasks)) {
    const effort=reduced(config,blindCanLower(config,batch,localByNumber));
    const answers=rows(await ask(blindReviewMessages(batch),effort),blindSolutionSchema,batch.map((_,i)=>i+1));
    batch.forEach(({item,number},i)=>{
      const row=answers.get(i+1);
      if (row && (row.state!=="solved" || checkIndependentAnswer(item,row.answers)!=="invalid")) {
        solved.set(number,{...row,number});
      }
    });
  }
  for (const batch of split(tasks.filter(t=>solved.has(t.number)))) {
    const effort=reduced(config,compareCanLower(config,batch,localByNumber,solved));
    const reports=rows(await ask(compareReviewMessages(batch,solved),effort),comparisonSchema,batch.map(t=>t.number));
    for (const [n,row] of reports) {
      if (row.repeat && (row.repeat.number>=n || solved.get(row.repeat.number)?.state!=="solved" || solved.get(n)?.state!=="solved")) continue;
      checked.set(n,row);
    }
  }
  abortIfCancelled();
  const {calls,reportedCalls,...counts}=summarizeUsage(usages);
  return {
    mode,calls,promptVersion:REVIEW_PROMPT_VERSION,
    ...(reportedCalls ? {usage:{...counts,...(reportedCalls<calls ? {reportedCalls}: {})}} : {}),
    rows:tasks.map((t,i)=>synthesis(t,local[i]!,solved.get(t.number),checked.get(t.number))),
  };
}
