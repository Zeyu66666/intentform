import type { SubmissionRow, CollectionStat, ItemStat, SubmissionsResponse } from "@intentform/schema";
import {
  needsGrading,
  type DashboardStats,
  collectionRateBarWidth,
  collectionRateText,
  ratePercentText,
  correctRateText,
  rateToBarWidth,
  rateBarWidth,
  coverageGapsOf,
} from "./model";
import { Fragment, useState } from "react";
import { MathText } from "../render/Latex";
import { SectionHeader } from "./DashboardParts";
import { Link } from "../Link";
import { editorAddItemPath } from "../router";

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

/** 问卷回收：逐字段填写率 + 选项分布（A-09）。 */
export function CollectionCard({ stats }: { readonly stats: readonly CollectionStat[] }): JSX.Element {
  return (
    <section className="rounded-md border border-line bg-surface" data-testid="dash-collection-stats">
      <SectionHeader title="回收情况" />
      {stats.length === 0 ? (
        <p className="m-0 px-3 py-3 text-sm text-muted">这份问卷还没有需要填写的问题</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-sm">
            <caption className="sr-only">问卷回收情况</caption>
            <thead>
              <tr className="border-b border-line bg-bg text-left text-xs text-muted">
                <th scope="col" className="px-3 py-2 font-medium">
                  问题
                </th>
                <th scope="col" className="px-3 py-2 text-right font-medium">
                  已填写
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  填写率
                </th>
              </tr>
            </thead>
            <tbody>
              {stats.map((stat) => (
                <Fragment key={stat.itemId}>
                  <tr
                    className="border-b border-line last:border-0 transition-colors hover:bg-bg"
                    data-testid="dash-collection-stat"
                  >
                    <td className="px-3 py-2 text-ink">
                      <MathText text={stat.title} />
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums text-ink">
                      {`${String(stat.answered)}/${String(stat.total)}`}
                    </td>
                    <td className="px-3 py-2">
                      <div className="flex items-center gap-2">
                        <span
                          className={`w-12 text-right tabular-nums ${stat.rate === null ? "text-muted" : "text-ink"}`}
                        >
                          {collectionRateText(stat)}
                        </span>
                        {stat.rate === null ? null : (
                          <span aria-hidden="true" className="h-2 w-16 overflow-hidden rounded-sm bg-line">
                            <span
                              className="block h-full bg-accent"
                              style={{ width: `${String(collectionRateBarWidth(stat))}%` }}
                            />
                          </span>
                        )}
                      </div>
                    </td>
                  </tr>
                  {stat.options === undefined ? null : (
                    <tr className="border-b border-line last:border-0">
                      <td colSpan={3} className="px-3 pb-2">
                        {/* 各选项分布（A-09）：分母与上一行一致；多选的占比之和可能超过 100%。 */}
                        <ul className="m-0 flex list-none flex-wrap gap-1 p-0 text-xs">
                          {stat.options.map((option) => (
                            <li
                              key={option.optionId}
                              data-testid="dash-collection-option"
                              className="flex items-center gap-1 rounded-sm bg-bg px-2 py-1"
                            >
                              <span className="text-muted">{option.label}</span>
                              <span className="tabular-nums text-ink">{String(option.count)}</span>
                              <span className="text-muted">{`（${ratePercentText(option.rate)}）`}</span>
                            </li>
                          ))}
                        </ul>
                      </td>
                    </tr>
                  )}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

/** 每题正确率（R-04）。第四格必须只有百分比文本，CSS 条不带文本。 */
export function ItemStatsCard({ stats }: { readonly stats: readonly ItemStat[] }): JSX.Element {
  return (
    <section className="rounded-md border border-line bg-surface" data-testid="dash-item-stats">
      <SectionHeader title="每题正确率" />
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-sm">
          <caption className="sr-only">每题正确率</caption>
          <thead>
            <tr className="border-b border-line bg-bg text-left text-xs text-muted">
              <th scope="col" className="px-3 py-2 font-medium">
                题目
              </th>
              <th scope="col" className="px-3 py-2 text-right font-medium">
                作答
              </th>
              <th scope="col" className="px-3 py-2 text-right font-medium">
                答对
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                正确率
              </th>
            </tr>
          </thead>
          <tbody>
            {stats.map((stat) => (
              <Fragment key={stat.itemId}>
                <tr
                  className="border-b border-line last:border-0 transition-colors hover:bg-bg"
                  data-testid="dash-item-stat"
                >
                  <td className="px-3 py-2 text-ink">
                    <MathText text={stat.title} />
                    <span className="ml-1 whitespace-nowrap rounded-sm bg-bg px-1 text-xs text-muted">{`${String(stat.score)} 分`}</span>
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums text-ink">
                    {`${String(stat.answered)}/${String(stat.total)}`}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums text-ink">{String(stat.correct)}</td>
                  <td className="px-3 py-2">
                    <div className="flex items-center gap-2">
                      <span
                        className={`w-12 text-right tabular-nums ${stat.rate === null ? "text-muted" : "text-ink"}`}
                      >
                        {correctRateText(stat)}
                      </span>
                      {/* 条只是辅助读数的视觉，数字才是事实：条对屏幕阅读器隐藏。
                          无数据（`—`）时整根条不画：一条空轨道看起来仍像「0%」。 */}
                      {stat.rate === null ? null : (
                        <span aria-hidden="true" className="h-2 w-16 overflow-hidden rounded-sm bg-line">
                          <span
                            className="block h-full bg-accent"
                            style={{ width: `${String(rateBarWidth(stat))}%` }}
                          />
                        </span>
                      )}
                    </div>
                  </td>
                </tr>
                {stat.options === undefined || stat.options.length === 0 ? null : (
                  <tr className="border-b border-line last:border-0">
                    <td colSpan={4} className="px-3 pb-2">
                      <ul className="m-0 flex list-none flex-wrap gap-1 p-0 text-xs">
                        {stat.options.map((option) => {
                          const barColor = option.isCorrect
                            ? "bg-success"
                            : option.isTopDistractor
                              ? "bg-danger"
                              : "bg-accent";
                          const chipTone = option.isCorrect
                            ? "border-success text-success"
                            : option.isTopDistractor
                              ? "border-danger text-danger"
                              : "border-line text-ink";
                          return (
                            <li
                              key={option.optionId}
                              data-testid={
                                option.isTopDistractor
                                  ? `top-distractor-${stat.itemId}-${option.optionId}`
                                  : `dash-item-option-${stat.itemId}-${option.optionId}`
                              }
                              className={`flex items-center gap-1.5 rounded-sm border bg-bg px-2 py-1 ${chipTone}`}
                            >
                              <span className="font-medium">
                                <MathText text={option.label} />
                              </span>
                              {option.isCorrect ? (
                                <span className="rounded-sm border border-success px-1 text-xs text-success">
                                  正确
                                </span>
                              ) : null}
                              {option.isTopDistractor ? (
                                <span className="rounded-sm border border-danger px-1 text-xs text-danger">
                                  最多人误选
                                </span>
                              ) : null}
                              <span className="tabular-nums text-muted">
                                {`${String(option.count)}（${ratePercentText(option.rate)}）`}
                              </span>
                              {option.rate === null ? null : (
                                <span aria-hidden="true" className="h-1.5 w-12 overflow-hidden rounded-sm bg-line">
                                  <span
                                    className={`block h-full ${barColor}`}
                                    style={{ width: `${String(rateToBarWidth(option.rate))}%` }}
                                  />
                                </span>
                              )}
                            </li>
                          );
                        })}
                      </ul>
                    </td>
                  </tr>
                )}
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

/** 仅为有缺口的考点展示补题入口。 */
export function CoverageCard({
  formId,
  rows,
}: {
  readonly formId: string;
  readonly rows: SubmissionsResponse["coverageMatrix"]["rows"];
}): JSX.Element | null {
  const [openId, setOpenId] = useState<string | null>(null);

  const gaps = coverageGapsOf(rows);

  if (gaps.length === 0) return null;

  return (
    <section className="rounded-md border border-line bg-surface" data-testid="dash-coverage">
      <SectionHeader title="还可以考查哪些能力" />
      <ul className="m-0 flex list-none flex-col divide-y divide-line" data-testid="dash-coverage-gaps">
        {gaps.map((gap) => {
          const open = openId === gap.objectiveId;
          const panelId = `coverage-panel-${gap.objectiveId}`;
          return (
            <li key={gap.objectiveId} className="flex flex-col" data-testid={`coverage-gap-${gap.objectiveId}`}>
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 px-3 py-2">
                <span className="text-sm font-medium text-ink">{gap.objectiveName}</span>
                <span className="text-xs text-muted">{`尚未考查：${gap.missingLabels.join("、")}`}</span>
                <button
                  type="button"
                  data-testid={`coverage-add-${gap.objectiveId}`}
                  aria-expanded={open}
                  aria-controls={panelId}
                  className="ml-auto inline-flex min-h-[36px] items-center rounded-sm border border-line px-2 text-xs text-accent transition-colors hover:border-accent"
                  onClick={() => {
                    setOpenId(open ? null : gap.objectiveId);
                  }}
                >
                  增加题目
                </button>
              </div>
              {open ? (
                <ul
                  id={panelId}
                  data-testid={panelId}
                  className="m-0 flex list-none flex-col border-t border-line bg-bg"
                >
                  {gap.tiers.map((tier, index) => (
                    <li key={tier.id} className="px-3">
                      <Link
                        href={editorAddItemPath(formId, gap.objectiveId, tier.bloom)}
                        data-testid={`coverage-tier-${gap.objectiveId}-${tier.bloom}`}
                        aria-label={`为${gap.objectiveName}补一道「${tier.title}」题`}
                        className={`flex min-h-[36px] items-center text-sm text-accent underline-offset-2 hover:underline ${
                          index === 0 ? "" : "border-t border-line"
                        }`}
                      >
                        {tier.title}
                      </Link>
                    </li>
                  ))}
                </ul>
              ) : null}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
