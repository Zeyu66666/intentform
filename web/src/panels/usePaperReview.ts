import { useEffect, useRef, useState } from "react";
import { blindReviewBatches, onlineReviewRowSchema, reviewLocally, type IndependentReviewRow, type ReviewTask } from "@intentform/schema";
import type { TeacherApi } from "../api/teacher";

interface ReviewSnapshot {
  readonly key: string;
  readonly online: readonly IndependentReviewRow[];
  readonly notice?: string;
  readonly pending?: string;
}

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
}

export function usePaperReview(
  tasks:readonly ReviewTask[], review:TeacherApi["independentReview"]|undefined, scope:string,
):PaperReview {
  const key=reviewKey(tasks,scope+(review ? "/online" : "/local"));
  const active=useRef<AbortController | null>(null);
  const [snapshot,setSnapshot]=useState<ReviewSnapshot>();
  const current=snapshot?.key===key ? snapshot : undefined;
  const online=current?.online ?? [];
  const previous=new Map(online.map(row=>[row.itemId,row]));
  const rows=reviewLocally(tasks).map(row=>previous.get(row.itemId)??row);
  useEffect(()=>{
    setSnapshot(old=>old?.key===key ? old : undefined);
    return ()=>{
      active.current?.abort();
      active.current=null;
    };
  },[key]);
  const cancel=()=>{
    active.current?.abort();
    active.current=null;
    setSnapshot({key,online,notice:online.length ? "已停止审题，保留上次结果。" : "已停止在线审题。"});
  };
  const run=review ? (id?:string)=>{
    const selected=id ? tasks.filter(task=>task.item.id===id) : tasks;
    if (!selected.length || active.current) return;
    const request=new AbortController();
    active.current=request;
    setSnapshot({key,online,pending:id??"*"});
    void review({mode:"model",kind:"quiz",tasks:selected},request.signal).then(result=>{
      if (request.signal.aborted || active.current!==request) return;
      if (!result.ok) {
        const notice=result.failure.status===401 ? "请先登录教师账号，再进行在线审题。" : result.failure.message;
        setSnapshot({key,online,notice});
        return;
      }
      if (result.data?.mode!=="model" || !validReviewRows(selected,result.data.rows)) {
        setSnapshot({key,online,notice:"题号或内容不匹配，请重新审题。"});
        return;
      }
      const incomplete=result.data.rows.filter(row=>row.source==="incomplete").length;
      const retained=id ? online.filter(row=>row.itemId!==id) : [];
      setSnapshot({key,online:[...retained,...result.data.rows],
        ...(incomplete ? {notice:`${incomplete} 题未完成，已保留本地检查结果，请逐题复核。`} : {})});
    }).catch(()=>{
      if (active.current===request) setSnapshot({key,online,notice:"在线审题未完成，请稍后重试。"});
    }).finally(()=>{
      if (active.current===request) active.current=null;
    });
  }:undefined;
  return {rows,online,run,pending:current?.pending,notice:current?.notice,cancel,
    ...(review ? {solveBatches:blindReviewBatches(tasks).length} : {})};
}
