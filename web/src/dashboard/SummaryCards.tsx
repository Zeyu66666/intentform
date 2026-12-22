import type { SubmissionRow } from "@intentform/schema";
import { needsGrading, type DashboardStats } from "./model";

/**
 * 关键数字卡。四个数字回答四个问题：交了多少、均分多少、卷面多少、还要批多少。
 * 问卷没有均分与卷面，只留回收份数、问题数和版本——不要为了凑四格而造数字。
 */
export function StatsGrid({
  stats,
  rows,
  isSurvey,
  collectionCount,
}: {
  readonly stats: DashboardStats;
  readonly rows: readonly SubmissionRow[];
  readonly isSurvey: boolean;
  readonly collectionCount: number;
}): JSX.Element {
  if (isSurvey) {
    return (
      <section aria-label="回收概览" className="grid grid-cols-3 gap-2">
        <StatCard label="提交数" value={String(stats.count)} />
        <StatCard label="问题数" value={String(collectionCount)} />
        <StatCard label="当前版本" value={stats.versionLabel} />
      </section>
    );
  }

  const pendingRows = rows.filter(needsGrading).length;
  return (
    <section aria-label="提交概览" className="grid grid-cols-2 gap-2 md:grid-cols-4">
      <StatCard label="提交数" value={String(stats.count)} />
      <StatCard
        label={pendingRows > 0 ? "当前平均分" : "平均分"}
        value={stats.averageText}
        muted={stats.averageIsUnknown}
      />
      <StatCard label="满分" value={stats.maxScoreText} />
      <StatCard label="待批改" value={String(pendingRows)} />
    </section>
  );
}

function StatCard({
  label,
  value,
  muted = false,
}: {
  readonly label: string;
  readonly value: string;
  readonly muted?: boolean;
}): JSX.Element {
  return (
    <div className="rounded-md border border-line bg-surface p-3">
      <p className="m-0 text-xs font-medium text-muted">{label}</p>
      <p className={`m-0 mt-1 text-xl font-semibold tabular-nums ${muted ? "text-muted" : "text-ink"}`}>
        {value}
      </p>
    </div>
  );
}
