import { DIFFICULTY_LABELS, LIMITS, type IndependentReviewRow } from "@intentform/schema";
import { MathText } from "../render/Latex";
import { reviewLanguage } from "./review-language";
import type { PaperReview } from "./usePaperReview";

const action="min-h-[38px] rounded-sm px-1 text-sm font-medium text-accent hover:bg-bg focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-50";

function reviewAccountingText(paper:PaperReview):string {
  const calls=paper.calls ?? 0;
  const usage=paper.usage;
  let usageText:string;
  if (paper.usageMissing) {
    usageText=usage
      ? `已报告用量：输入 ${usage.promptTokens} / 输出 ${usage.completionTokens} tokens，部分调用未报告。`
      : "用量未报告。";
  } else if (usage) {
    usageText=`用量：输入 ${usage.promptTokens} / 输出 ${usage.completionTokens} tokens。`;
  } else {
    usageText="用量：暂无。";
  }
  return `累计已知实际调用 ${calls} 次。${usageText}`;
}

export function PaperReviewBar({paper,onPick}:{
  readonly paper:PaperReview; readonly onPick:(id:string)=>void;
}): JSX.Element|null {
  if (!paper.rows.length) return null;
  const estimated=paper.rows.filter(r=>r.level!==null).length;
  const changed=paper.rows.filter(r=>r.target && r.level && r.level!==r.target).length;
  const online=paper.online.filter(r=>r.source==="model").length;
  const batches = Math.ceil(paper.rows.length / LIMITS.reviewBatchSize);
  const solveBatches=paper.solveBatches ?? batches;
  const riskCount=paper.riskIds?.length ?? 0;
  const riskCalls=paper.riskCalls ?? (riskCount ? Math.ceil(riskCount / LIMITS.reviewBatchSize) * 2 : 0);
  const estimate=paper.run
    ? `先分 ${solveBatches} 批独立解答，再核对参考答案和评分要求。整卷预计最多 ${solveBatches+batches} 次模型调用，按当前模型计费。`+
      (riskCount ? `仅审风险题 ${riskCount} 道，预计最多 ${riskCalls} 次模型调用。` : "")+
      (paper.sampleNumbers?.length ? "重点抽审仅覆盖第 "+paper.sampleNumbers.join("、")+" 题，最多 2 次调用。" : "")+
      reviewAccountingText(paper)
    : "";
  return <section className="no-print shrink-0 border-b border-line bg-surface text-sm" aria-label="独立审题" data-testid="paper-review">
    <details>
      <summary className="cursor-pointer px-2 py-1 leading-6 text-ink">
        <strong>独立审题</strong>
        <span className="ml-1 text-xs tabular-nums text-muted">{estimated}/{paper.rows.length} 题可估计难度</span>
        {changed>0 && <span className="ml-1 text-xs text-danger">{changed} 题与目标不同</span>}
      </summary>
      <div className="max-h-[30vh] overflow-y-auto px-2 pb-1">
        <p className="m-0 py-1 text-xs leading-5 text-muted">
          {online ? `已在线复核 ${online} 题。` : "本地检查只对能验算的题估计难度。"}
          {paper.run && <span data-testid="review-estimate">{estimate}</span>}
        </p>
        {paper.run && !paper.pending && <div className="mb-1 flex flex-wrap gap-1.5">
          <button type="button" data-testid="review-online"
            className="min-h-[40px] rounded-sm bg-accent px-2 text-sm text-white" onClick={()=>paper.run?.()}>
            {online ? "重新审整卷" : "在线审整卷"}
          </button>
          {paper.runSample && <button type="button" data-testid="review-sample"
            className="min-h-[40px] rounded-sm border border-accent px-2 text-sm text-accent hover:bg-bg"
            onClick={paper.runSample}>重点抽审（{paper.sampleNumbers?.length} 题）</button>}
          {paper.runRisk && riskCount>0 && <button type="button" data-testid="review-risk"
            className="min-h-[40px] rounded-sm border border-accent px-2 text-sm text-accent hover:bg-bg"
            onClick={()=>paper.runRisk?.()}>
            {`仅审风险题（${riskCount} 题）`}
          </button>}
        </div>}
        <div className="grid grid-cols-[1fr_56px_56px] items-center py-1 text-xs text-muted">
          <span>跳转到题目</span><span className="text-center">目标</span><span className="text-right">解法估计</span>
        </div>
        {paper.rows.map(row=><button key={row.itemId} type="button" data-testid={`difficulty-jump-${row.itemId}`}
          className="grid min-h-[38px] w-full grid-cols-[1fr_56px_56px] items-center border-t border-line text-left text-sm hover:bg-bg focus-visible:ring-1 focus-visible:ring-accent"
          onClick={event=>{
            const panel=event.currentTarget.closest("details");
            if(panel) panel.open=false;
            onPick(row.itemId);
          }}>
          <span className="text-accent">第 {row.number} 题{online>0 && <span className="ml-1 text-xs text-muted">{row.source==="model"?"已复核":row.source==="incomplete"?"未完成":"仅本地"}</span>}</span>
          <span className="text-center text-muted">{row.target?DIFFICULTY_LABELS[row.target]:"未设"}</span>
          <span className={row.target && row.level && row.target!==row.level ? "text-right font-semibold text-danger" : "text-right text-ink"}>
            {row.level ? DIFFICULTY_LABELS[row.level] : "待判断"}
          </span>
        </button>)}
      </div>
    </details>
    {paper.pending && <div role="status" className="flex items-center justify-between px-2">正在核对解法和评分要求…
      <button type="button" className={action} onClick={paper.cancel} data-testid="review-cancel">停止审题</button>
    </div>}
    {paper.notice && <p role="status" data-testid="review-notice" className="m-0 px-2 pb-1 text-sm text-ink">{paper.notice}</p>}
  </section>;
}

export function ReviewEvidence({row,paper}:{
  readonly row:IndependentReviewRow|undefined; readonly paper:PaperReview;
}):JSX.Element|null {
  if (!row || (!paper.run && !row.solution && !row.target)) return null;
  const label=row.level ? "估计"+DIFFICULTY_LABELS[row.level] : "难度待判断";
  return <details className="no-print mb-1 rounded-sm bg-bg px-2 text-sm leading-6 text-ink [overflow-wrap:anywhere]"
    data-testid={`review-evidence-${row.itemId}`}>
    <summary className="cursor-pointer py-1">
      {row.target && <span className="mr-1 text-muted">目标{DIFFICULTY_LABELS[row.target]}</span>}
      <span className="font-medium">{label}</span>
      <span className="ml-1 text-accent">{row.source==="model" ? "独立解答" : "审题依据"}</span>
    </summary>
    <div className="space-y-1 pb-1">
      {row.source==="incomplete" && <p className="m-0 text-danger">在线复核未完成，仅显示本地依据。可重试。</p>}
      {row.solution && <div><strong>关键解法　</strong><MathText text={reviewLanguage(row.solution)}/></div>}
      {row.answers?.length ? <div><strong>独立作答　</strong><MathText text={row.answers.join("，")}/></div> : null}
      <div><strong>判档依据　</strong><MathText text={reviewLanguage(row.basis)}/></div>
      {row.comparison && <div><strong>对照结果　</strong><MathText text={reviewLanguage(row.comparison)}/></div>}
      {paper.run && <div className="flex flex-wrap items-baseline gap-x-2">
        <button type="button" className={action} disabled={!!paper.pending}
          data-testid={`review-one-${row.itemId}`} onClick={()=>paper.run?.(row.itemId)}>在线复核本题</button>
        <span className="text-xs text-muted">最多 2 次模型调用，按当前模型计费，发送题面和评分依据</span>
      </div>}
    </div>
  </details>;
}
