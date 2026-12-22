import type { SubmissionRow, SubmissionsResponse } from "@intentform/schema";
import type { TeacherApi } from "../api/teacher";
import { GradeForm } from "./GradeForm";
import { needsGrading, rowScoreText } from "./model";
import { formatDateTime } from "../format";

/** `YYYY-MM-DD HH:mm` → 日期与时间两行显示；解析失败时原样留在日期行。 */
function stampParts(iso: string): { readonly date: string; readonly time: string } {
  const stamp = formatDateTime(iso);
  const space = stamp.indexOf(" ");
  if (space < 0) return { date: stamp, time: "" };
  return { date: stamp.slice(0, space), time: stamp.slice(space + 1) };
}

export interface GradingActions {
  readonly formId: string;
  readonly shortItems: SubmissionsResponse["shortItems"];
  readonly api: TeacherApi;
  readonly onToggleGrading: (submissionId: string) => void;
  readonly onGraded: (graded: SubmissionRow) => void;
}

/** 内联批改紧跟该次提交，使用当前版本的题目和这一行的分数。 */
export function SubmissionRecord({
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
