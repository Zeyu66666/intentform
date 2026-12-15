/**
 * 轻量名单管理与已交/未交统计卡片（P47 N-10）。
 */

import { useEffect, useState } from "react";

import type { TeacherRosterEntry, RosterStatusSummary } from "@intentform/schema";

import { describeFailure } from "../api/failures";
import type { TeacherApi } from "../api/teacher";
import { rosterDraftSummary } from "./classroom";

export interface RosterCardProps {
  readonly formId: string;
  readonly api: Pick<TeacherApi, "getRoster" | "updateRoster">;
  readonly rosterStatus?: RosterStatusSummary | undefined;
  readonly onRosterUpdated: () => void;
}

type LoadState =
  | { readonly kind: "loading" }
  | { readonly kind: "error"; readonly message: string }
  | { readonly kind: "ready"; readonly entries: readonly TeacherRosterEntry[] };

export function RosterCard({
  formId,
  api,
  rosterStatus,
  onRosterUpdated,
}: RosterCardProps): JSX.Element {
  const [load, setLoad] = useState<LoadState>({ kind: "loading" });
  const [retryToken, setRetryToken] = useState(0);
  const [draftText, setDraftText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoad({ kind: "loading" });
    setError(null);
    void api.getRoster(formId).then((outcome) => {
      if (cancelled) return;
      if (outcome.ok) {
        setLoad({ kind: "ready", entries: outcome.data.entries });
        setDraftText(outcome.data.entries.map((entry) => entry.label).join("\n"));
        return;
      }
      setLoad({
        kind: "error",
        message: describeFailure(outcome.failure, { notFound: "未找到该表单" }),
      });
    });
    return () => {
      cancelled = true;
    };
  }, [api, formId, retryToken]);

  const draftSummary = rosterDraftSummary(draftText);
  const entries = load.kind === "ready" ? load.entries : [];

  const handleSave = (): void => {
    if (busy || load.kind !== "ready" || draftSummary.problem || !draftSummary.count) return;
    setBusy(true);
    setError(null);
    void api.updateRoster(formId, { text: draftText }).then((outcome) => {
      setBusy(false);
      if (outcome.ok) {
        setLoad({ kind: "ready", entries: outcome.data.entries });
        setDraftText(outcome.data.entries.map((entry) => entry.label).join("\n"));
        onRosterUpdated();
        return;
      }
      setError(describeFailure(outcome.failure, { notFound: "这份表单不存在" }));
    });
  };

  const handleClear = (): void => {
    if (busy || load.kind !== "ready") return;
    setBusy(true);
    setError(null);
    void api.updateRoster(formId, { entries: [] }).then((outcome) => {
      setBusy(false);
      if (outcome.ok) {
        setLoad({ kind: "ready", entries: outcome.data.entries });
        setDraftText("");
        onRosterUpdated();
        return;
      }
      setError(describeFailure(outcome.failure, { notFound: "这份表单不存在" }));
    });
  };

  return (
    <section className="mt-3 rounded-md border border-line bg-surface" data-testid="dash-roster-card">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-3 py-2">
        <h2 className="m-0 text-base font-semibold text-ink">提交名单</h2>
        {load.kind === "ready" ? (
          <span className="text-xs text-muted" data-testid="dash-roster-mode">
            {entries.length === 0 ? "匿名收集" : `按名单收集 · ${String(entries.length)} 人`}
          </span>
        ) : null}
      </div>

      {load.kind === "loading" ? (
        <p className="m-0 px-3 py-3 text-sm text-muted" role="status">
          正在读取名单…
        </p>
      ) : null}

      {load.kind === "error" ? (
        <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-3" role="alert">
          <p className="m-0 text-sm text-danger">{load.message}</p>
          <button
            type="button"
            data-testid="dash-roster-retry"
            className="min-h-[36px] rounded-sm border border-line px-3 text-sm text-ink transition-colors hover:border-accent hover:text-accent"
            onClick={() => {
              setRetryToken((token) => token + 1);
            }}
          >
            重试
          </button>
        </div>
      ) : null}

      {load.kind === "ready" ? (
        <div className="flex flex-col gap-3 p-3">
          {rosterStatus?.enabled ? (
            <div className="rounded-sm border border-line bg-bg p-2">
              <p className="m-0 text-sm font-medium text-ink" data-testid="dash-roster-summary">
                {`已交 ${String(rosterStatus.submittedCount)} / 未交 ${String(rosterStatus.missingCount)}`}
              </p>
              <ul className="m-0 mt-2 flex list-none flex-wrap gap-1.5 p-0">
                {rosterStatus.entries.map((member) => (
                  <li
                    key={member.entryId}
                    data-testid={`dash-roster-member-${member.entryId}`}
                    className={`rounded-sm border bg-surface px-2 py-0.5 text-xs ${
                      member.submitted ? "border-success text-success" : "border-line text-muted"
                    }`}
                  >
                    <span>{member.label}</span>
                    {member.submitted ? (
                      rosterStatus.allowResubmit && member.submissionCount > 1 ? (
                        <span className="ml-1 tabular-nums">{`${String(member.submissionCount)} 次`}</span>
                      ) : null
                    ) : (
                      <span className="ml-1">未交</span>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          <div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label htmlFor="dash-roster-input" className="text-sm font-medium text-ink">
                成员名单
              </label>
              <span className="text-xs tabular-nums text-muted" data-testid="dash-roster-count">
                {`已识别 ${String(draftSummary.count)} 人`}
              </span>
            </div>
            <textarea
              id="dash-roster-input"
              data-testid="dash-roster-input"
              aria-invalid={draftSummary.problem !== null}
              aria-describedby={draftSummary.problem ? "roster-problem" : undefined}
              rows={4}
              value={draftText}
              disabled={busy}
              placeholder="每行一个姓名/学号，或用逗号、分号分隔"
              className="mt-1 w-full rounded-sm border border-line bg-surface p-2 text-sm text-ink"
              onChange={(event) => {
                setDraftText(event.target.value);
                setError(null);
              }}
            />
            {draftSummary.problem && <p id="roster-problem" className="mt-1 text-sm text-danger" role="alert">{draftSummary.problem}</p>}
          </div>

          {entries.length === 0 ? null : (
            <details className="rounded-sm border border-line p-2">
              <summary className="cursor-pointer text-sm font-medium text-ink">个人提交码，请分别发给对应学生</summary>
              <ul className="m-0 mt-2 list-none space-y-2 p-0">
                {entries.map((entry) => (
                  <li key={entry.id} className="flex flex-col gap-1 text-sm">
                    <label htmlFor={`submit-code-${entry.id}`}>{entry.label}</label>
                    <input
                      id={`submit-code-${entry.id}`}
                      className="w-full rounded-sm border border-line bg-bg px-2 py-1 font-mono text-xs"
                      readOnly
                      value={entry.submitCode}
                      onFocus={(event) => event.currentTarget.select()}
                    />
                  </li>
                ))}
              </ul>
            </details>
          )}

          {error === null ? null : (
            <p className="m-0 text-sm text-danger" role="alert" data-testid="dash-roster-error">
              {error}
            </p>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              data-testid="dash-roster-save"
              disabled={busy || draftSummary.problem !== null || draftSummary.count === 0}
              className="min-h-[44px] rounded-sm bg-accent px-3 text-sm font-medium text-white transition-opacity hover:opacity-90 disabled:opacity-50"
              onClick={handleSave}
            >
              {busy ? "保存中…" : "保存名单"}
            </button>
            <button
              type="button"
              data-testid="dash-roster-clear"
              disabled={busy || entries.length === 0}
              className="min-h-[44px] rounded-sm border border-line px-3 text-sm text-ink transition-colors hover:border-accent hover:text-accent disabled:opacity-50"
              onClick={handleClear}
            >
              清空名单并改为匿名
            </button>
          </div>
        </div>
      ) : null}
    </section>
  );
}
