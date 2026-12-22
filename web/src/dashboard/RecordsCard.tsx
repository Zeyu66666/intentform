import type { SubmissionRow, SubmissionsResponse, RosterStatusSummary } from "@intentform/schema";
import type { TeacherApi } from "../api/teacher";
import { GradeForm } from "./GradeForm";
import { needsGrading, rowScoreText, EMPTY_SUBMISSIONS_TEXT, type DashboardStats } from "./model";
import { formatDateTime } from "../format";
import { useState } from "react";
import { csvFileName, csvHref } from "./csv";
import { Link } from "../Link";
import { routeToPath } from "../router";
import { SECONDARY_LINK, SectionHeader } from "./DashboardParts";

/** `YYYY-MM-DD HH:mm` → 日期与时间两行显示；解析失败时原样留在日期行。 */
function stampParts(iso: string): { readonly date: string; readonly time: string } {
  const stamp = formatDateTime(iso);
  const space = stamp.indexOf(" ");
  if (space < 0) return { date: stamp, time: "" };
  return { date: stamp.slice(0, space), time: stamp.slice(space + 1) };
}

interface GradingActions {
  readonly formId: string;
  readonly shortItems: SubmissionsResponse["shortItems"];
  readonly api: TeacherApi;
  readonly onToggleGrading: (submissionId: string) => void;
  readonly onGraded: (graded: SubmissionRow) => void;
}

/** 内联批改紧跟该次提交，使用当前版本的题目和这一行的分数。 */
function SubmissionRecord({
  row, showRosterCol, isSurvey, hasManualItems, expanded, tableColSpan,
  formId, api, shortItems, onToggleGrading, onGraded,
}: GradingActions & {
  readonly row: SubmissionRow;
  readonly showRosterCol: boolean;
  readonly isSurvey: boolean;
  readonly hasManualItems: boolean;
  readonly expanded: boolean;
  readonly tableColSpan: number;
}): JSX.Element {
  const stamp = stampParts(row.createdAt);
  return (
    <>
      <tr
        className="border-b border-line last:border-0 transition-colors hover:bg-bg"
        data-testid="dash-row"
      >
        <td className="whitespace-nowrap px-3 py-2">
          <span className="block tabular-nums text-ink">{stamp.date}</span>
          {stamp.time === "" ? null : (
            <span className="block text-xs tabular-nums text-muted">{stamp.time}</span>
          )}
        </td>
        {showRosterCol ? (
          <td className="whitespace-nowrap px-3 py-2 text-ink">
            <span>{row.rosterLabel ?? "匿名"}</span>
            {row.isLatest === false ? (
              <span className="ml-1 rounded-sm border border-line px-1 text-xs text-muted">
                已重交，本次不计入统计
              </span>
            ) : null}
          </td>
        ) : null}
        {isSurvey ? null : (
          <>
            <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums text-ink">
              {rowScoreText(row)}
            </td>
            {hasManualItems ? (
              <td className="whitespace-nowrap px-3 py-2 text-right">
                <button
                  type="button"
                  data-testid={`${needsGrading(row) ? "dash-grade" : "dash-regrade"}-${row.submissionId}`}
                  aria-expanded={expanded}
                  className="min-h-[44px] rounded-sm border border-accent px-3 text-sm text-accent transition-colors hover:bg-accent hover:text-white"
                  onClick={() => {
                    onToggleGrading(row.submissionId);
                  }}
                >
                  {expanded ? "收起批改" : needsGrading(row) ? "批改" : "查看或改分"}
                </button>
              </td>
            ) : null}
          </>
        )}
      </tr>
      {expanded ? (
        <tr className="bg-bg">
          <td colSpan={tableColSpan} className="p-2">
            <GradeForm
              formId={formId}
              row={row}
              shortItems={shortItems}
              api={api}
              onGraded={onGraded}
              onClose={() => {
                onToggleGrading(row.submissionId);
              }}
            />
          </td>
        </tr>
      ) : null}
    </>
  );
}

/** 提交/回收记录。批改面板紧跟在被点的那一行下面，不跳到表尾。 */
export function RecordsCard({
  formId,
  formPublished,
  isSurvey,
  stats,
  rows,
  rosterStatus,
  shortItems,
  api,
  gradingId,
  onToggleGrading,
  onGraded,
}: GradingActions & {
  readonly formPublished: boolean;
  readonly isSurvey: boolean;
  readonly stats: DashboardStats;
  readonly rows: readonly SubmissionRow[];
  readonly rosterStatus?: RosterStatusSummary | undefined;
  readonly gradingId: string | null;
}): JSX.Element {
  const [redactCsv, setRedactCsv] = useState(false);
  const hasManualItems = shortItems.length > 0;
  const showRosterCol =
    rosterStatus?.enabled === true || rows.some((row) => row.rosterLabel !== undefined);
  const tableColSpan = (isSurvey ? 1 : hasManualItems ? 3 : 2) + (showRosterCol ? 1 : 0);

  return (
    <section className="rounded-md border border-line bg-surface">
      <SectionHeader
        title={`${isSurvey ? "回收记录" : "提交记录"} · ${stats.versionLabel}`}
        action={
          <div className="flex flex-wrap items-center gap-2">
            {showRosterCol && <label className="flex min-h-[36px] cursor-pointer items-center gap-1.5 text-xs text-muted">
              <input
                type="checkbox"
                data-testid="dash-csv-redact"
                className="size-4 accent-accent"
                checked={redactCsv}
                onChange={(event) => {
                  setRedactCsv(event.target.checked);
                }}
              />
              <span>用代号替换姓名或学号</span>
            </label>}
            <a
              href={csvHref(formId, redactCsv, stats.versionId)}
              download={csvFileName(formId, redactCsv)}
              data-testid="dash-csv"
              className={SECONDARY_LINK}
            >
              导出表格
            </a>
          </div>
        }
      />

      {stats.isEmpty ? (
        <div className="px-3 py-6 text-center" data-testid="dash-empty">
          <p className="m-0 text-base font-medium text-ink">{EMPTY_SUBMISSIONS_TEXT}</p>
          {isSurvey || formPublished ? null : (
            <Link
              href={routeToPath({ name: "edit", formId })}
              className={`${SECONDARY_LINK} mt-3`}
            >
              去发布
            </Link>
          )}
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-sm" data-testid="dash-rows">
            <caption className="sr-only">{isSurvey ? "回收记录" : "提交记录"}</caption>
            <thead>
              <tr className="border-b border-line bg-bg text-left text-xs text-muted">
                <th scope="col" className="px-3 py-2 font-medium">
                  提交时间
                </th>
                {showRosterCol ? (
                  <th scope="col" className="px-3 py-2 font-medium">
                    成员
                  </th>
                ) : null}
                {isSurvey ? null : (
                  <>
                    <th scope="col" className="px-3 py-2 text-right font-medium">
                      得分
                    </th>
                    {hasManualItems ? <th scope="col" className="px-3 py-2 text-right font-medium">
                      简答
                    </th> : null}
                  </>
                )}
              </tr>
            </thead>
            <tbody>
              {rows.map(row => (
                <SubmissionRecord
                  key={row.submissionId}
                  row={row}
                  showRosterCol={showRosterCol}
                  isSurvey={isSurvey}
                  hasManualItems={hasManualItems}
                  expanded={gradingId === row.submissionId}
                  tableColSpan={tableColSpan}
                  formId={formId}
                  api={api}
                  shortItems={shortItems}
                  onToggleGrading={onToggleGrading}
                  onGraded={onGraded}
                />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
