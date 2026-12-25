/** 按生成阶段展示结果和可执行的修复提示，保留协议诊断供程序检查。 */
import { generationFailure, progressSummary } from "../feedback";
import { MathText } from "../render/Latex";
import { buildTimeline, formatMs, type TimelineStage } from "../stream/timeline";
import type { GenerateState, RunStatus } from "../stream/generate-machine";

export interface TimelinePanelProps {
  readonly state: GenerateState;
  readonly onRetry?: () => void;
  readonly retryLabel?: string;
  /** A2：中断但已有部分题目时，提供直接补齐缺失题目的快捷入口。 */
  readonly missingCount?: number;
  readonly backfilling?: boolean;
  readonly onBackfillMissing?: () => void;
  /** P1-4：原流中断后已通过缺题补齐恢复完整时，展示「已补齐」状态，不误导为仍失败。 */
  readonly recoveredComplete?: boolean;
}

const STATUS_LABEL: Record<RunStatus, string> = {
  idle: "空闲",
  streaming: "进行中",
  done: "完成",
  error: "失败",
  cancelled: "已取消",
};

const STATUS_CLASS: Record<RunStatus, string> = {
  idle: "text-muted",
  streaming: "text-accent",
  done: "text-success",
  error: "text-danger",
  cancelled: "text-muted",
};

export function TimelinePanel({
  state,
  onRetry,
  retryLabel = "重试这次生成",
  missingCount = 0,
  backfilling = false,
  onBackfillMissing,
  recoveredComplete = false,
}: TimelinePanelProps): JSX.Element {
  const timeline = buildTimeline(state);
  const statusLabel = recoveredComplete && state.status === "error" ? "已补齐" : STATUS_LABEL[state.status];
  const statusClass = recoveredComplete && state.status === "error" ? "text-success" : STATUS_CLASS[state.status];

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex flex-wrap items-baseline gap-2 border-b border-line px-2 py-1">
        <h2 className="m-0 text-lg font-semibold">生成进度</h2>
        <span data-testid="timeline-status" className={`text-xs ${statusClass}`}>{statusLabel}</span>
        <span className="ml-auto text-xs text-muted">
          {timeline.totalElapsedMs === null ? "—" : formatMs(timeline.totalElapsedMs)}
        </span>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto px-2 py-2" aria-live="polite">
        {!recoveredComplete && state.terminal?.kind === "error" && (
          <p role="alert" className="mb-2 mt-0 text-sm text-danger" data-testid="generation-error">
            {generationFailure(state.terminal.code, state.terminal.message)}
          </p>
        )}
        {timeline.stages.length === 0 ? (
          <p className="m-0 text-sm text-muted">开始生成后，这里会显示进度。</p>
        ) : (
          <ol className="m-0 flex list-none flex-col gap-2 p-0">
            {timeline.stages.map((stage) => (
              <li key={stage.key}>
                <StageBlock stage={stage} streaming={state.status === "streaming"} isLast={stage.key === timeline.stages[timeline.stages.length - 1]?.key} />
              </li>
            ))}
          </ol>
        )}

        {timeline.anomalies.length === 0 ? null : (
          <details className="mt-2 rounded-sm border border-line px-2 py-1">
            <summary className="cursor-pointer text-xs text-muted">
              接收进度时有 {timeline.anomalies.length} 条提醒
            </summary>
            <ul className="m-0 mt-1 flex list-none flex-col gap-[2px] p-0">
              {timeline.anomalies.map((anomaly, index) => (
                <li key={`${anomaly.kind}-${String(index)}`} className="text-xs text-muted">
                  <span className="text-danger">{anomaly.label}</span>
                </li>
              ))}
            </ul>
          </details>
        )}

        {timeline.stats === null ? null : (
          <p className="mt-2 mb-0 text-xs text-muted">
            已生成 {state.fields.filter(field => field.node.type !== "section").length} 题
            {timeline.stats.repairs > 0 && ` · 已修复 ${timeline.stats.repairs} 项`}
            {timeline.stats.errors > 0 && ` · 仍有 ${timeline.stats.errors} 项未通过检查`}
            {" · 用时 "}{formatMs(timeline.stats.ms)}
          </p>
        )}

        {recoveredComplete && state.status === "error" ? (
          <p data-testid="timeline-recovered" className="mt-2 mb-0 rounded-sm border border-success bg-bg px-2 py-1.5 text-xs text-success">
            缺失题目已全部补齐，可直接保存草稿或在预览中单独调整题目。
          </p>
        ) : null}

        {!recoveredComplete && state.status === "error" && missingCount > 0 && onBackfillMissing !== undefined ? (
          <button
            type="button"
            data-testid="timeline-backfill"
            disabled={backfilling}
            className="mt-2 w-full rounded-sm bg-accent px-2 py-2 text-sm font-semibold text-white hover:opacity-90 disabled:opacity-50"
            onClick={onBackfillMissing}
          >
            {backfilling ? "正在补齐缺题…" : `补齐缺失的 ${String(missingCount)} 题（保留已生成）`}
          </button>
        ) : null}

        {!recoveredComplete && state.status === "error" && state.terminal?.kind === "error" && state.terminal.retryable && onRetry !== undefined ? (
          <button
            type="button"
            data-testid="timeline-retry"
            className="mt-2 w-full rounded-sm border border-accent px-2 py-2 text-sm font-semibold text-accent hover:bg-bg"
            onClick={onRetry}
          >
            {retryLabel}
          </button>
        ) : null}
      </div>
    </div>
  );
}

function StageBlock({
  stage,
  streaming,
  isLast,
}: {
  readonly stage: TimelineStage;
  readonly streaming: boolean;
  readonly isLast: boolean;
}): JSX.Element {
  const active = streaming && isLast;
  const empty =
    stage.summaries.length === 0 &&
    stage.reasoning === "" &&
    stage.fields.length === 0 &&
    stage.errors.length === 0 &&
    stage.repairs.length === 0 &&
    stage.usages.length === 0;

  return (
    <div className={`rounded-sm border px-2 py-1 ${active ? "border-accent" : "border-line"}`}>
      <div className="flex items-baseline gap-2">
        <span className={`text-sm font-semibold ${active ? "text-accent" : "text-ink"}`}>
          {stage.label}
          {stage.occurrence > 1 ? `（第 ${String(stage.occurrence)} 次）` : ""}
        </span>
        <span className="ml-auto shrink-0 text-xs text-muted">
          {stage.durationMs === null ? (active ? "进行中" : "—") : formatMs(stage.durationMs)}
        </span>
      </div>

      {stage.summaries.map((summary, index) =>
        summary === "" ? null : (
          <p key={`s${String(index)}`} className="m-0 mt-1 text-sm">
            {progressSummary(summary)}
          </p>
        ),
      )}

      {/* 推理原文不再展开（《计划 v3.0》§2.4）：模型自述最容易被读成"它真的这样想"，
          而实际推理过程不可核验。只保留段数这一可观测事实。 */}
      {stage.reasoningChunks === 0 ? null : (
        <p className="mt-1 mb-0 text-xs text-muted">{active ? "正在分析题目…" : "已完成分析"}</p>
      )}

      {stage.fields.length === 0 ? null : (
        <ul className="m-0 mt-1 flex list-none flex-col gap-[2px] p-0">
          {stage.fields.map((field) => (
            <li key={`f${String(field.seq)}`} className="flex items-baseline gap-1 text-xs">
              <span className="shrink-0 text-success">＋</span>
              <span className="shrink-0 text-muted">
                {field.typeLabel}
              </span>
              <span className="min-w-0 truncate text-ink"><MathText text={field.title} /></span>
              <span className="ml-auto shrink-0 text-muted">{formatMs(field.tMs)}</span>
            </li>
          ))}
        </ul>
      )}

      {stage.errors.length === 0 ? null : (
        <ul className="m-0 mt-1 flex list-none flex-col gap-1 p-0">
          {stage.errors.map((error) => (
            <li key={`e${String(error.seq)}`} className="rounded-sm bg-bg px-1 py-[2px]">
              <p className={`m-0 text-xs ${error.resolved ? "text-success" : "text-danger"}`}>
                第 {error.index + 1} 项 · {error.resolved ? "已修复" : "需要检查"}
              </p>
              {error.hints.map((hint, index) => (
                <p key={`h${String(index)}`} className="m-0 text-xs text-muted">
                  {hint}
                </p>
              ))}
            </li>
          ))}
        </ul>
      )}

      {stage.repairs.length === 0 ? null : (
        <ul className="m-0 mt-1 flex list-none flex-col gap-[2px] p-0">
          {stage.repairs.map((repair) => (
            <li
              key={`r${String(repair.seq)}`}
              className={`text-xs ${repair.status === "fixed" ? "text-success" : "text-danger"}`}
            >
              {repair.text}
            </li>
          ))}
        </ul>
      )}

      {stage.usages.length > 0 && <details className="mt-1 text-xs text-muted">
        <summary className="cursor-pointer">模型用量</summary>
        {stage.usages.map((usage) => (
        <p key={`u${String(usage.seq)}`} className="m-0 mt-1 text-xs text-muted">
          出题{usage.estimated ? "估算" : (usage.reportedCalls ?? 0) < (usage.calls ?? 0) ? "已知下限" : "用量"} {usage.promptTokens+usage.completionTokens} Token · {formatMs(usage.ms)}
          {usage.calls !== undefined && " · 已报告 "+(usage.reportedCalls ?? 0)+"/"+usage.calls+" 次"}
          <br/>输入 {usage.promptTokens}{usage.cachedTokens !== undefined && "（含缓存 "+usage.cachedTokens+"）"}、输出 {usage.completionTokens}{usage.reasoningTokens !== undefined && "（含推理 "+usage.reasoningTokens+"）"}
        </p>
        ))}
      </details>}

      {empty && active ? <p className="m-0 mt-1 text-xs text-muted">…</p> : null}
    </div>
  );
}
