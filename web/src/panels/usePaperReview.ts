import { useEffect, useRef, useState } from "react";
import {
  assertNever, blindReviewBatches, onlineReviewRowSchema,
  type IndependentReviewRow, type ReviewTask,
} from "@intentform/schema";
import { selectReviewSample } from "./review-sample";
import type { TeacherApi } from "../api/teacher";
import {
  buildReviewContext, readReviewAccounting, reviewCallsUpperBound, selectRiskTasks,
  validCacheEntries, type ReviewContext, type ReviewTokenUsage,
} from "./paper-review-model";
import {
  applyReviewFailure, applyReviewSuccess, beginReview, cancelReview,
  createReviewState, pruneReviewState, type ReviewState,
} from "./paper-review-state";

export function validReviewRows(tasks:readonly ReviewTask[],rows:readonly IndependentReviewRow[]):boolean {
  if (!Array.isArray(rows) || tasks.length!==rows.length) return false;
  return tasks.every((task,index)=>{
    const row=rows[index];
    return row?.itemId===task.item.id && row.number===task.number && row.target===(task.target?.difficulty??null) &&
      onlineReviewRowSchema.safeParse(row).success;
  });
}

export function reviewKey(tasks:readonly ReviewTask[],scope:string):string {
  // 比较整个内容，包含编辑的评分标准、分节材料、目标动作、题序和配图状态。不写入本地存储。
  return JSON.stringify([scope,tasks]);
}

export interface PaperReview {
  readonly solveBatches?: number;
  readonly rows: readonly IndependentReviewRow[];
  readonly online: readonly IndependentReviewRow[];
  readonly notice: string | undefined;
  readonly pending: string | undefined;
  readonly run: ((id?: string)=>void) | undefined;
  readonly cancel: ()=>void;
  readonly runRisk?: (()=>void) | undefined;
  readonly sampleNumbers?: readonly number[];
  readonly runSample?: ()=>void;
  readonly riskIds?: readonly string[] | undefined;
  readonly riskCalls?: number | undefined;
  readonly calls?: number | undefined;
  readonly usage?: ReviewTokenUsage | undefined;
  readonly usageMissing?: boolean | undefined;
}

type ReviewRunTarget =
  | { readonly kind: "all" }
  | { readonly kind: "one"; readonly id: string }
  | { readonly kind: "risk" }
  | { readonly kind: "sample" };

export function usePaperReview(
  tasks:readonly ReviewTask[], review:TeacherApi["independentReview"]|undefined, scope:string,
):PaperReview {
  const scopeKey=scope+(review ? "/online" : "/local");
  const contextKey=reviewKey(tasks,scopeKey);
  const contextCache=useRef<{key:string; value:ReviewContext}|undefined>(undefined);
  if (!contextCache.current || contextCache.current.key!==contextKey || contextCache.current.value.scopeKey!==scopeKey) {
    contextCache.current={key:contextKey,value:buildReviewContext(tasks,scopeKey,contextKey)};
  }
  const context=contextCache.current.value;
  const active=useRef<{id:number; controller:AbortController; contextKey:string; scopeKey:string}|null>(null);
  const requestSeq=useRef(0);
  const [snapshot,setSnapshot]=useState<ReviewState>();
  const latestContext=useRef(context);
  latestContext.current=context;
  const latestSnapshot=useRef(snapshot);
  latestSnapshot.current=snapshot;

  useEffect(()=>{
    active.current?.controller.abort();
    active.current=null;
    setSnapshot(prev=>{
      if (!prev) return prev;
      const next=pruneReviewState(prev,context.scopeKey,context);
      return next===prev ? prev : next;
    });
    return ()=>{
      active.current?.controller.abort();
      active.current=null;
    };
  },[context.scopeKey,context.key,context]);

  const raw=snapshot?.scopeKey===scopeKey ? snapshot : undefined;
  const entries=raw ? validCacheEntries(raw.entries,context) : {};
  const live=raw?.contextKey===context.key ? raw : undefined;
  const online=context.tasks.flatMap(task=>{
    const entry=entries[task.item.id];
    return entry?.row ? [entry.row] : [];
  });
  const rows=context.local.map(row=>entries[row.itemId]?.row ?? row);
  const notice=live?.notice;
  const pending=live?.pending;
  const accounting=raw?.accounting ?? {calls:0,usageMissing:false};

  const cancel=()=>{
    const ctx=latestContext.current;
    active.current?.controller.abort();
    active.current=null;
    setSnapshot(prev=>cancelReview(prev ?? createReviewState(ctx.scopeKey,ctx.key),ctx.scopeKey,ctx));
  };

  const start=(target:ReviewRunTarget)=>{
    if (!review || active.current) return;
    const ctx=latestContext.current;
    let selected: readonly ReviewTask[];
    let pendingLabel: string;
    switch (target.kind) {
      case "all":
        selected=ctx.tasks;
        pendingLabel="*";
        break;
      case "one":
        selected=ctx.tasks.filter(task=>task.item.id===target.id);
        pendingLabel=target.id;
        break;
      case "sample":
      case "risk": {
        const prior=latestSnapshot.current;
        const priorEntries=prior?.scopeKey===ctx.scopeKey ? validCacheEntries(prior.entries,ctx) : {};
        const retryIds=prior?.scopeKey===ctx.scopeKey ? prior.retryIds : undefined;
        selected=selectRiskTasks(ctx.tasks,ctx.local,priorEntries,retryIds);
        if (target.kind==="sample") selected=selectReviewSample(selected,ctx.local);
        pendingLabel=target.kind;
        break;
      }
      default:
        return assertNever(target);
    }
    if (!selected.length) return;
    const controller=new AbortController();
    const requestId=++requestSeq.current;
    active.current={id:requestId,controller,contextKey:ctx.key,scopeKey:ctx.scopeKey};
    const ensure=(prev:ReviewState|undefined):ReviewState=>prev ??
      beginReview(createReviewState(ctx.scopeKey,ctx.key),ctx.scopeKey,ctx,pendingLabel,requestId);
    setSnapshot(prev=>beginReview(prev ?? createReviewState(ctx.scopeKey,ctx.key),ctx.scopeKey,ctx,pendingLabel,requestId));
    void review({mode:"model",kind:"quiz",tasks:selected},controller.signal).then(result=>{
      if (controller.signal.aborted || active.current?.id!==requestId) return;
      if (latestContext.current.key!==ctx.key || latestContext.current.scopeKey!==ctx.scopeKey) return;
      const fail=(text:string)=>setSnapshot(prev=>
        applyReviewFailure(ensure(prev),ctx.scopeKey,ctx,requestId,text));
      if (!result.ok) {
        const text=result.failure.status===401 ? "请先登录教师账号，再进行在线审题。" : result.failure.message;
        fail(text);
        return;
      }
      if (result.data?.mode!=="model" || !validReviewRows(selected,result.data.rows)) {
        fail("题号或内容不匹配，请重新审题。");
        return;
      }
      const accounting=readReviewAccounting(result.data);
      if (!accounting) {
        fail("审题结果缺少完整的调用统计，请重新审题。");
        return;
      }
      const incomplete=result.data.rows.filter(row=>row.source==="incomplete").length;
      const text=incomplete ? `${incomplete} 题未完成，已保留本地检查结果，请逐题复核或重试。` : undefined;
      setSnapshot(prev=>applyReviewSuccess(
        ensure(prev),ctx.scopeKey,ctx,requestId,selected,result.data.rows,accounting,text,
      ));
    }).catch(()=>{
      if (controller.signal.aborted || active.current?.id!==requestId) return;
      if (latestContext.current.key!==ctx.key || latestContext.current.scopeKey!==ctx.scopeKey) return;
      setSnapshot(prev=>applyReviewFailure(
        ensure(prev),ctx.scopeKey,ctx,requestId,"在线审题未完成，请稍后重试。",
      ));
    }).finally(()=>{
      if (active.current?.id===requestId) active.current=null;
    });
  };

  const run=review ? (id?:string)=>{
    start(id===undefined ? {kind:"all"} : {kind:"one",id});
  } : undefined;
  const runRisk=review ? ()=>start({kind:"risk"}) : undefined;
  const retryIds=raw?.scopeKey===scopeKey ? raw.retryIds : undefined;
  const riskTasks=review ? selectRiskTasks(context.tasks,context.local,entries,retryIds) : [];
  const sample=reviewCallsUpperBound(riskTasks)>2 ? selectReviewSample(riskTasks,context.local) : [];
  const base:PaperReview={rows,online,run,cancel,notice,pending};
  return review ? {
    ...base,
    solveBatches:blindReviewBatches(context.tasks).length,
    runRisk,
    ...(sample.length ? {sampleNumbers:sample.map(t=>t.number),runSample:()=>start({kind:"sample"})} : {}),
    riskIds:riskTasks.map(task=>task.item.id),
    riskCalls:reviewCallsUpperBound(riskTasks),
    calls:accounting.calls,
    usage:accounting.usage,
    usageMissing:accounting.usageMissing,
  } : base;
}
