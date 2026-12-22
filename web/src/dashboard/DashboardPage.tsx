/**
 * 教师看板 `/dashboard`、`/dashboard/:formId`。
 *
 * 两个数字口径必须守住（`dashboard/model.ts` 里的纯函数 + 测试钉着）：
 *   1. `avgScore: null` 是"还没有人提交"，显示 `—` 与"还没有人提交"，
 *      **不能**显示成 0；
 *   2. 行序按提交时间倒序（同一秒用 submissionId 兜底），不依赖服务端顺序。
 *
 * 选中哪份表单由 URL 决定（`/dashboard/:formId`）：下拉框只负责 `pushState`，
 * 页面永远从 `formId` prop 重新取数。这样刷新、分享链接、后退键三件事都对，
 * 也不需要第二份"当前选中"状态。
 *
 * CSV 走 `<a download>` 而非 fetch：导出是浏览器下载（`Content-Disposition`），
 * 用 fetch 取 blob 再触发下载要多写一遍错误处理，拿不到 200 时用户只会看到"没动静"。
 *
 * 版面按「表单身份 → 关键数字 → 明细表」排：教师打开看板先确认自己在看哪份卷子，
 * 再看提交数与平均分，最后才逐题、逐提交地读。设置项排在数据之后，避免和数字抢视线。
 */

import { Fragment, useEffect, useMemo, useRef, useState } from "react";

import {
  type CollectionStat,
  type FormSettingsRequest,
  type FormSummary,
  type ItemStat,
  type RosterStatusSummary,
  type SubmissionRow,
  type SubmissionsResponse,
} from "@intentform/schema";

import { describeFailure, isUnauthorized } from "../api/failures";
import type { ApiFailure } from "../api/http";
import { createHttpClient } from "../api/http";
import { createTeacherApi, type TeacherApi } from "../api/teacher";
import {
  collectionStatusText,
  fromDatetimeLocalValue,
  toDatetimeLocalValue,
} from "../dashboard/classroom";
import { csvFileName, csvHref } from "../dashboard/csv";
import { GradeForm } from "../dashboard/GradeForm";
import { DerivedFromCard, MasteryCard } from "../dashboard/MasteryCard";
import { RosterCard } from "../dashboard/RosterCard";
import {
  EMPTY_SUBMISSIONS_TEXT,
  UNPUBLISHED_TEXT,
  collectionRateBarWidth,
  collectionRateText,
  correctRateText,
  coverageGapsOf,
  ratePercentText,
  rateToBarWidth,
  formOptionLabel,
  isPublished,
  needsGrading,
  pickInitialForm,
  rateBarWidth,
  rowScoreText,
  sharePath,
  sortRowsNewestFirst,
  statsOf,
  statusLabel,
  type DashboardStats,
} from "../dashboard/model";
import { formatDateTime } from "../format";
import { Link } from "../Link";
import { MathText } from "../render/Latex";
import { LOGIN_PATH, editorAddItemPath, routeToPath } from "../router";
import { navigate } from "../useRoute";

const PAGE = "mx-auto w-full max-w-6xl px-2 py-4";

/** 两种按钮共用同一套触控高度；主操作只有一个，避免一屏里全是蓝色块。 */
const PRIMARY_LINK =
  "inline-flex min-h-[44px] items-center justify-center rounded-sm bg-accent px-3 text-sm font-medium text-white transition-opacity hover:opacity-90";
const SECONDARY_LINK =
  "inline-flex min-h-[44px] items-center justify-center rounded-sm border border-line px-3 text-sm text-ink transition-colors hover:border-accent hover:text-accent";
const SECONDARY_BUTTON =
  "min-h-[44px] rounded-sm border border-line px-3 text-sm text-ink transition-colors hover:border-accent hover:text-accent disabled:opacity-50";
const DANGER_BUTTON =
  "min-h-[44px] rounded-sm border border-danger px-3 text-sm text-danger transition-colors hover:bg-danger hover:text-white disabled:opacity-50";

type FormsState =
  | { readonly status: "loading" }
  | { readonly status: "ready"; readonly forms: readonly FormSummary[] }
  | { readonly status: "error"; readonly failure: ApiFailure };

type SubmissionsState =
  | { readonly status: "idle" }
  | { readonly status: "loading" }
  | { readonly status: "ready"; readonly data: SubmissionsResponse; readonly refreshFailed?: boolean }
  | { readonly status: "error"; readonly failure: ApiFailure };

export function DashboardPage({ formId }: { readonly formId: string | null }): JSX.Element {
  const api = useMemo(() => createTeacherApi(createHttpClient()), []);

  const [formsState, setFormsState] = useState<FormsState>({ status: "loading" });
  const [submissionsState, setSubmissionsState] = useState<SubmissionsState>({ status: "idle" });
  /** 正在批改的提交；`null` 表示面板收起。 */
  const [gradingId, setGradingId] = useState<string | null>(null);
  /** 批完一题就 +1，触发提交记录重新拉取：均分与待批数都只有服务端算得对。 */
  const [reloadToken, setReloadToken] = useState(0);
  const [history, setHistory] = useState<{ formId: string; versionId: string } | null>(null);
  /** 只有同表单同版本刷新才可复用原表格。 */
  const loadedSubmissionsFormRef = useRef<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setFormsState({ status: "loading" });
    void api.listForms().then((outcome) => {
      if (cancelled) return;
      setFormsState(
        outcome.ok
          ? { status: "ready", forms: outcome.data.forms }
          : { status: "error", failure: outcome.failure },
      );
    });
    return () => {
      cancelled = true;
    };
  }, [api]);

  const forms = formsState.status === "ready" ? formsState.forms : [];
  const selected = pickInitialForm(forms, formId);
  const selectedId = selected === null ? null : selected.id;
  const versionId = history?.formId === selectedId ? history.versionId : undefined;
  const selectionKey = selectedId === null ? null : `${selectedId}:${versionId ?? "current"}`;

  useEffect(() => {
    if (selectedId === null) {
      loadedSubmissionsFormRef.current = null;
      setSubmissionsState({ status: "idle" });
      return;
    }
    let cancelled = false;
    // 只有换表单才显示 loading。批改后的刷新沿用当前表格：否则整张表被卸载，
    // 浏览器会把滚动位置丢回页面顶部——教师刚填的分就在眼前消失。
    if (loadedSubmissionsFormRef.current !== selectionKey) {
      loadedSubmissionsFormRef.current = selectionKey;
      setSubmissionsState({ status: "loading" });
    }
    void api.submissions(selectedId, versionId).then((outcome) => {
      if (cancelled) return;
      setSubmissionsState(current => {
        if (outcome.ok) return { status: "ready", data: outcome.data };
        if (current.status === "ready" && (outcome.failure.status === null || outcome.failure.status >= 500)) {
          return { ...current, refreshFailed: true };
        }
        return { status: "error", failure: outcome.failure };
      });
    });
    return () => {
      cancelled = true;
    };
  }, [api, selectedId, versionId, selectionKey, reloadToken]);

  return (
    <main className={PAGE}>
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="m-0 text-xl font-semibold tracking-tight text-ink">教师看板</h1>
        <div className="flex flex-wrap items-center gap-1">
          <button
            type="button"
            className={SECONDARY_BUTTON}
            data-testid="dash-refresh"
            onClick={() => {
              setReloadToken((token) => token + 1);
            }}
          >
            刷新数据
          </button>
          <Link href="/" className={PRIMARY_LINK}>
            生成新表单
          </Link>
        </div>
      </header>

      {formsState.status === "loading" ? <LoadingCard text="正在加载表单列表…" /> : null}

      {formsState.status === "error" ? <FormsError failure={formsState.failure} /> : null}

      {formsState.status === "ready" && forms.length === 0 ? <EmptyForms /> : null}

      {selected === null ? null : (
        <>
          <FormHero
            form={selected}
            forms={forms}
            api={api}
            onSelect={(nextFormId) => {
              setHistory(null);
              setGradingId(null);
              navigate(routeToPath({ name: "dashboard", formId: nextFormId }));
            }}
            onDeleted={(deletedId) => {
              setHistory(null);
              setFormsState((current) =>
                current.status === "ready"
                  ? { status: "ready", forms: current.forms.filter((form) => form.id !== deletedId) }
                  : current,
              );
              setGradingId(null);
              navigate(routeToPath({ name: "dashboard", formId: null }));
            }}
          />

          {loadedSubmissionsFormRef.current === selectionKey && submissionsState.status === "ready" &&
            submissionsState.data.versions && (
              <label className="mt-3 flex flex-wrap items-center gap-2 text-sm text-ink">
                答卷版本
                <select
                  className="min-h-[44px] rounded-sm border border-line bg-surface px-2"
                  data-testid="dash-version"
                  value={submissionsState.data.summary.versionId}
                  onChange={event => {
                    const choice = submissionsState.data.versions?.find(v => v.id === event.target.value);
                    setGradingId(null);
                    setHistory(choice && !choice.published ? { formId: selected.id, versionId: choice.id } : null);
                  }}
                >
                  {submissionsState.data.versions.map(v => (
                    <option key={v.id} value={v.id}>第 {v.n} 版{v.published ? "（当前发布）" : "（历史答卷）"}</option>
                  ))}
                </select>
              </label>
            )}
          {versionId && submissionsState.status === "error" && (
            <button type="button" className={SECONDARY_BUTTON} onClick={() => setHistory(null)}>返回当前发布版</button>
          )}
          <SubmissionsSection
            state={loadedSubmissionsFormRef.current === selectionKey ? submissionsState : { status: "loading" }}
            form={selected}
            api={api}
            gradingId={gradingId}
            onToggleGrading={(submissionId) => {
              setGradingId((current) => (current === submissionId ? null : submissionId));
            }}
            onGraded={(graded) => {
              // 先用批改返回的实际分数更新这一行，汇总刷新失败也能继续改分。
              setSubmissionsState(current => {
                if (current.status !== "ready") return current;
                const rows = current.data.rows.map(row =>
                  row.submissionId === graded.submissionId ? { ...row, ...graded } : row);
                return { ...current, data: { ...current.data, rows } };
              });
              setReloadToken((token) => token + 1);
            }}
          />

          <RosterCard
            key={selected.id}
            formId={selected.id}
            api={api}
            rosterStatus={
              loadedSubmissionsFormRef.current === selectionKey && submissionsState.status === "ready"
                ? submissionsState.data.rosterStatus : undefined
            }
            onRosterUpdated={() => {
              setReloadToken((token) => token + 1);
            }}
          />

          <SettingsRow key={selected.id} formId={selected.id} kind={selected.kind} api={api} />
        </>
      )}
    </main>
  );
}

/**
 * 表单身份卡：切换表单、状态、学生链接与三个入口。
 *
 * 切换器放在卡片顶部而不是页面顶上：它影响的是**这一张卡**的全部内容，
 * 视觉上贴着表单名，教师不会误以为它换的是「整个看板的视图」。
 */
function FormHero({
  form,
  forms,
  api,
  onSelect,
  onDeleted,
}: {
  readonly form: FormSummary;
  readonly forms: readonly FormSummary[];
  readonly api: TeacherApi;
  readonly onSelect: (formId: string) => void;
  readonly onDeleted: (formId: string) => void;
}): JSX.Element {
  const path = sharePath(form);
  const published = isPublished(form);

  return (
    <section className="mt-3 rounded-md border border-line bg-surface px-3 py-3">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 flex-1">
          <span
            className={`inline-block rounded-sm border px-1.5 py-0.5 text-xs font-medium ${
              published ? "border-success text-success" : "border-line text-muted"
            }`}
          >
            {statusLabel(form.status)}
          </span>
          <h2 className="m-0 mt-1 break-words text-lg font-semibold tracking-tight text-ink">
            <MathText text={form.title} />
          </h2>
          <div className="mt-1 text-sm">
            {path === null ? (
              <span className="inline-flex flex-wrap items-center gap-2">
                <span className="text-muted">{UNPUBLISHED_TEXT}</span>
                <Link
                  href={routeToPath({ name: "edit", formId: form.id })}
                  className="text-accent underline underline-offset-2"
                >
                  去发布
                </Link>
              </span>
            ) : (
              <Link
                href={path}
                data-testid="dash-student-link"
                className="break-all text-accent underline underline-offset-2"
              >
                {path}
              </Link>
            )}
          </div>
        </div>

        <div className="flex w-full min-w-0 flex-col gap-2 sm:w-auto sm:shrink-0 sm:items-end">
          <label htmlFor="dashboard-form" className="sr-only">
            切换表单
          </label>
          <select
            id="dashboard-form"
            data-testid="dash-form-select"
            className="min-h-[44px] w-full rounded-sm border border-line bg-surface px-2 text-sm text-ink sm:w-[18rem]"
            value={form.id}
            onChange={(event) => {
              onSelect(event.target.value);
            }}
          >
            {forms.map((option) => (
              <option key={option.id} value={option.id}>
                {formOptionLabel(option)}
              </option>
            ))}
          </select>
          <div className="flex flex-wrap items-center gap-1 sm:justify-end">
            <Link href={routeToPath({ name: "edit", formId: form.id })} className={PRIMARY_LINK}>
              编辑题目
            </Link>
            <Link
              href={routeToPath({ name: "print", formId: form.id })}
              className={SECONDARY_LINK}
              data-testid="dash-print-link"
            >
              打印或下载试卷
            </Link>
            {/* `key` 必须跟着表单走：删掉当前表单后，看板会自动选中下一份，
                同一个位置的组件会被 React 复用；没有 key 时 `busy` 会原样留在
                新表单上，按钮永远显示「删除中…」。 */}
            <DeleteFormAction key={form.id} formId={form.id} api={api} onDeleted={onDeleted} />
          </div>
        </div>
      </div>
    </section>
  );
}

/** 删除用就地二次确认，不弹 `window.confirm`：确认按钮与触发按钮在同一位置，误点后能看见「取消」。 */
function DeleteFormAction({
  formId,
  api,
  onDeleted,
}: {
  readonly formId: string;
  readonly api: TeacherApi;
  readonly onDeleted: (formId: string) => void;
}): JSX.Element {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!confirming) {
    return (
      <button
        type="button"
        data-testid="dash-delete"
        className={DANGER_BUTTON}
        onClick={() => {
          setError(null);
          setConfirming(true);
        }}
      >
        删除表单
      </button>
    );
  }

  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      <button
        type="button"
        data-testid="dash-delete-confirm"
        className={DANGER_BUTTON}
        disabled={busy}
        onClick={() => {
          if (busy) return;
          setBusy(true);
          setError(null);
          void api.deleteForm(formId).then((outcome) => {
            if (outcome.ok) {
              // 先收掉本地忙碌态，再通知父级：父级可能在同一个位置换成下一份
              // 表单（`key` 会重建组件，这里是第二道保险）。
              setBusy(false);
              setConfirming(false);
              onDeleted(formId);
              return;
            }
            setBusy(false);
            setError(describeFailure(outcome.failure, { notFound: "这份表单已经不存在" }));
          });
        }}
      >
        {busy ? "删除中…" : "确认删除"}
      </button>
      <button
        type="button"
        data-testid="dash-delete-cancel"
        className={SECONDARY_BUTTON}
        disabled={busy}
        onClick={() => {
          setConfirming(false);
          setError(null);
        }}
      >
        取消
      </button>
      {error === null ? null : (
        <span className="text-xs text-danger" role="alert" data-testid="dash-delete-error">
          {error}
        </span>
      )}
    </span>
  );
}

/**
 * 表单设置（A-18 / A-23 / P47 N-10 & N-12）：
 * - 收集控制（停止收集、自动截止时间、名单重交）对 quiz 与 survey 均显示；
 * - 展示与批改（提交后展示答案解析、AI 辅助评分）仅 quiz 显示。
 */
function SettingsRow({
  formId,
  kind,
  api,
}: {
  readonly formId: string;
  readonly kind: FormSummary["kind"];
  readonly api: TeacherApi;
}): JSX.Element {
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [aiEnabled, setAiEnabled] = useState<boolean | null>(null);
  const [collectionClosed, setCollectionClosed] = useState<boolean | null>(null);
  const [closesAt, setClosesAt] = useState<string | null>(null);
  const [closesAtDraft, setClosesAtDraft] = useState("");
  const [rosterAllowResubmit, setRosterAllowResubmit] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setEnabled(null);
    setAiEnabled(null);
    setCollectionClosed(null);
    setClosesAt(null);
    setClosesAtDraft("");
    setRosterAllowResubmit(null);
    setMessage(null);
    void api.getSettings(formId).then((outcome) => {
      if (cancelled) return;
      if (outcome.ok) {
        setEnabled(outcome.data.showAnswersAfterSubmit);
        setAiEnabled(outcome.data.aiGradingEnabled);
        setCollectionClosed(outcome.data.collectionClosed ?? false);
        const resolvedClosesAt = outcome.data.closesAt ?? null;
        setClosesAt(resolvedClosesAt);
        setClosesAtDraft(toDatetimeLocalValue(resolvedClosesAt));
        setRosterAllowResubmit(outcome.data.rosterAllowResubmit ?? false);
        return;
      }
      setMessage(describeFailure(outcome.failure, { notFound: "读不到这份表单的设置" }));
    });
    return () => {
      cancelled = true;
    };
  }, [api, formId]);

  const settingsReady =
    enabled !== null &&
    aiEnabled !== null &&
    collectionClosed !== null &&
    rosterAllowResubmit !== null;

  const save = (next: FormSettingsRequest): void => {
    if (busy || !settingsReady) return;
    setBusy(true);
    setMessage(null);
    void api.updateSettings(formId, next).then((outcome) => {
      setBusy(false);
      if (outcome.ok) {
        setEnabled(outcome.data.showAnswersAfterSubmit);
        setAiEnabled(outcome.data.aiGradingEnabled);
        setCollectionClosed(outcome.data.collectionClosed ?? collectionClosed);
        const resolvedClosesAt = outcome.data.closesAt ?? null;
        setClosesAt(resolvedClosesAt);
        setClosesAtDraft(toDatetimeLocalValue(resolvedClosesAt));
        setRosterAllowResubmit(outcome.data.rosterAllowResubmit ?? rosterAllowResubmit);
        return;
      }
      setClosesAtDraft(toDatetimeLocalValue(closesAt));
      setMessage(describeFailure(outcome.failure, { notFound: "这份表单不存在" }));
    });
  };

  const handleSaveClosesAt = (): void => {
    if (busy || !settingsReady) return;
    if (closesAtDraft.trim() === "") {
      save({ closesAt: null });
      return;
    }
    const iso = fromDatetimeLocalValue(closesAtDraft);
    if (iso === null) {
      setMessage("截止时间格式无效");
      return;
    }
    save({ closesAt: iso });
  };

  const handleClearClosesAt = (): void => {
    if (busy || !settingsReady) return;
    setClosesAtDraft("");
    save({ closesAt: null });
  };

  return (
    <section className="mt-3 rounded-md border border-line bg-surface">
      <SectionHeader
        title="提交设置"
        action={
          <span className="text-xs text-muted" data-testid="dash-collection-status">
            {collectionClosed === null
              ? "读取中…"
              : collectionStatusText(collectionClosed, closesAt)}
          </span>
        }
      />
      <div className="grid gap-2 p-3 md:grid-cols-2">
        <label className="flex min-h-[44px] cursor-pointer items-center gap-2 rounded-sm border border-line p-2 transition-colors hover:bg-bg">
          <input
            type="checkbox"
            data-testid="dash-collection-closed"
            className="size-4 shrink-0 accent-accent"
            checked={collectionClosed === true}
            disabled={!settingsReady || busy}
            onChange={(event) => {
              save({ collectionClosed: event.target.checked });
            }}
          />
          <span className="text-sm text-ink">停止收集</span>
          <span className="ml-auto text-xs text-muted">
            {collectionClosed === null ? "（读取中…）" : collectionClosed ? "（已停止）" : "（正常收集）"}
          </span>
        </label>

        <label className="flex min-h-[44px] cursor-pointer items-center gap-2 rounded-sm border border-line p-2 transition-colors hover:bg-bg">
          <input
            type="checkbox"
            data-testid="dash-roster-resubmit"
            className="size-4 shrink-0 accent-accent"
            checked={rosterAllowResubmit === true}
            disabled={!settingsReady || busy}
            onChange={(event) => {
              save({ rosterAllowResubmit: event.target.checked });
            }}
          />
          <span className="text-sm text-ink">允许名单成员重复提交（统计取最后一次）</span>
          <span className="ml-auto text-xs text-muted">
            {rosterAllowResubmit === null ? "（读取中…）" : rosterAllowResubmit ? "（已开启）" : "（默认关闭）"}
          </span>
        </label>

        <div className="flex flex-wrap items-center gap-2 rounded-sm border border-line p-2 md:col-span-2">
          <label htmlFor="dash-closes-at" className="text-sm text-ink">
            截止时间
          </label>
          <input
            id="dash-closes-at"
            type="datetime-local"
            data-testid="dash-closes-at"
            className="min-h-[44px] rounded-sm border border-line bg-surface px-2 text-sm text-ink"
            value={closesAtDraft}
            disabled={!settingsReady || busy}
            onChange={(event) => {
              setClosesAtDraft(event.target.value);
              setMessage(null);
            }}
          />
          <button
            type="button"
            data-testid="dash-closes-at-save"
            disabled={!settingsReady || busy}
            className={SECONDARY_BUTTON}
            onClick={handleSaveClosesAt}
          >
            保存截止时间
          </button>
          <button
            type="button"
            data-testid="dash-closes-at-clear"
            disabled={!settingsReady || busy || (closesAt === null && closesAtDraft === "")}
            className={SECONDARY_BUTTON}
            onClick={handleClearClosesAt}
          >
            清空
          </button>
        </div>
      </div>

      {kind === "quiz" ? (
        <>
          <div className="border-t border-line">
            <SectionHeader title="展示与批改" />
          </div>
          <div className="grid gap-2 p-3 md:grid-cols-2">
            <label className="flex min-h-[44px] cursor-pointer items-center gap-2 rounded-sm border border-line p-2 transition-colors hover:bg-bg">
              <input
                type="checkbox"
                data-testid="dash-show-answers"
                className="size-4 shrink-0 accent-accent"
                checked={enabled === true}
                disabled={!settingsReady || busy}
                onChange={(event) => {
                  save({ showAnswersAfterSubmit: event.target.checked });
                }}
              />
              <span className="text-sm text-ink">提交后展示答案解析</span>
              <span className="ml-auto text-xs text-muted">
                {enabled === null ? "（读取中…）" : enabled ? "（已开启）" : "（默认关闭）"}
              </span>
            </label>

            <label className="flex min-h-[44px] cursor-pointer items-center gap-2 rounded-sm border border-line p-2 transition-colors hover:bg-bg">
              <input
                type="checkbox"
                data-testid="dash-ai-grading"
                className="size-4 shrink-0 accent-accent"
                checked={aiEnabled === true}
                disabled={!settingsReady || busy}
                onChange={(event) => {
                  save({ aiGradingEnabled: event.target.checked });
                }}
              />
              <span className="text-sm text-ink">AI 辅助评分</span>
              <span className="ml-auto text-xs text-muted">
                {aiEnabled === null ? "（读取中…）" : aiEnabled ? "（已开启）" : "（默认关闭）"}
              </span>
            </label>
          </div>
        </>
      ) : null}

      {message === null ? null : (
        <p className="m-0 px-3 pb-3 text-sm text-danger" role="alert" data-testid="dash-settings-error">
          {message}
        </p>
      )}
    </section>
  );
}

function FormsError({ failure }: { readonly failure: ApiFailure }): JSX.Element {
  const needsLogin = isUnauthorized(failure);
  return (
    <section className="mt-3 rounded-md border border-danger bg-surface p-3" role="alert">
      <p className="m-0 text-sm font-medium text-danger">加载表单列表失败</p>
      <p className="m-0 mt-1 text-sm text-danger">
        {describeFailure(failure, { notFound: "暂时无法读取表单，请稍后重试" })}
      </p>
      {needsLogin ? (
        <p className="m-0 mt-2 text-sm text-muted">
          <Link href={LOGIN_PATH} className="text-accent underline underline-offset-2">
            去登录
          </Link>
        </p>
      ) : null}
    </section>
  );
}

function EmptyForms(): JSX.Element {
  return (
    <section className="mt-3 rounded-md border border-dashed border-line bg-surface px-3 py-6 text-center">
      <p className="m-0 text-base font-medium text-ink">还没有表单</p>
      <Link href="/" className={`${PRIMARY_LINK} mt-3`}>
        生成表单
      </Link>
    </section>
  );
}

function LoadingCard({ text }: { readonly text: string }): JSX.Element {
  return (
    <section
      className="mt-3 flex items-center gap-2 rounded-md border border-line bg-surface p-3"
      role="status"
    >
      <span aria-hidden="true" className="size-2 animate-pulse rounded-full bg-accent" />
      <p className="m-0 text-sm text-muted">{text}</p>
    </section>
  );
}

/** 小标题带一条底边：几张表连排时，边界靠线而不是靠间距猜。 */
function SectionHeader({
  title,
  action,
}: {
  readonly title: string;
  readonly action?: JSX.Element;
}): JSX.Element {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-3 py-2">
      <h2 className="m-0 text-base font-semibold text-ink">{title}</h2>
      {action ?? null}
    </div>
  );
}

function SubmissionsSection({
  state,
  form,
  api,
  gradingId,
  onToggleGrading,
  onGraded,
}: {
  readonly state: SubmissionsState;
  readonly form: FormSummary;
  readonly api: TeacherApi;
  readonly gradingId: string | null;
  readonly onToggleGrading: (submissionId: string) => void;
  readonly onGraded: (graded: SubmissionRow) => void;
}): JSX.Element {
  if (state.status === "loading" || state.status === "idle") {
    return <LoadingCard text="正在加载提交记录…" />;
  }

  if (state.status === "error") {
    return (
      <section className="mt-3 rounded-md border border-danger bg-surface p-3" role="alert">
        <p className="m-0 text-sm font-medium text-danger">加载提交记录失败</p>
        <p className="m-0 mt-1 text-sm text-danger">
          {describeFailure(state.failure, {
            notFound: isPublished(form) ? "这份表单不存在" : "这份表单还没有发布过，没有提交记录",
          })}
        </p>
      </section>
    );
  }

  const summary = state.data.summary;
  const stats = statsOf(summary);
  const rows = sortRowsNewestFirst(state.data.rows);
  const isSurvey = summary.kind === "survey";

  return (
    <div className="mt-3 flex flex-col gap-2">
      {state.refreshFailed ? (
        <p role="alert" className="m-0 text-sm text-danger">刷新失败，统计可能还没更新。请检查网络后点击「刷新数据」。</p>
      ) : null}
      <StatsGrid
        stats={stats}
        rows={rows}
        isSurvey={isSurvey}
        collectionCount={state.data.collectionStats.length}
      />

      {isSurvey ? <CollectionCard stats={state.data.collectionStats} /> : null}

      {!isSurvey && state.data.derivedFrom !== undefined ? (
        <DerivedFromCard comparison={state.data.derivedFrom} />
      ) : null}

      {state.data.itemStats.length === 0 ? null : <ItemStatsCard stats={state.data.itemStats} />}

      {!isSurvey &&
      state.data.masteryMatrix !== undefined &&
      state.data.masteryMatrix.rows.length > 0 ? (
        <MasteryCard
          key={summary.versionId}
          versionId={summary.versionId}
          formId={form.id}
          formTitle={form.title}
          matrix={state.data.masteryMatrix}
          api={api}
        />
      ) : null}

      <RecordsCard
        formId={form.id}
        formPublished={isPublished(form)}
        isSurvey={isSurvey}
        stats={stats}
        rows={rows}
        rosterStatus={state.data.rosterStatus}
        shortItems={state.data.shortItems}
        api={api}
        gradingId={gradingId}
        onToggleGrading={onToggleGrading}
        onGraded={onGraded}
      />

      {state.data.coverageMatrix.rows.length === 0 ? null : (
        <CoverageCard formId={form.id} rows={state.data.coverageMatrix.rows} />
      )}
    </div>
  );
}

/**
 * 关键数字卡。四个数字回答四个问题：交了多少、均分多少、卷面多少、还要批多少。
 * 问卷没有均分与卷面，只留回收份数、问题数和版本——不要为了凑四格而造数字。
 */
function StatsGrid({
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
function CollectionCard({ stats }: { readonly stats: readonly CollectionStat[] }): JSX.Element {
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
function ItemStatsCard({ stats }: { readonly stats: readonly ItemStat[] }): JSX.Element {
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

/** 提交/回收记录。批改面板紧跟在被点的那一行下面，不跳到表尾。 */
function RecordsCard({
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
}: {
  readonly formId: string;
  readonly formPublished: boolean;
  readonly isSurvey: boolean;
  readonly stats: DashboardStats;
  readonly rows: readonly SubmissionRow[];
  readonly rosterStatus?: RosterStatusSummary | undefined;
  readonly shortItems: SubmissionsResponse["shortItems"];
  readonly api: TeacherApi;
  readonly gradingId: string | null;
  readonly onToggleGrading: (submissionId: string) => void;
  readonly onGraded: (graded: SubmissionRow) => void;
}): JSX.Element {
  const [redactCsv, setRedactCsv] = useState(false);
  const gradingRow = gradingId === null ? null : (rows.find((row) => row.submissionId === gradingId) ?? null);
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
              {rows.map((row) => {
                const stamp = stampParts(row.createdAt);
                return (
                  <Fragment key={row.submissionId}>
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
                                aria-expanded={gradingId === row.submissionId}
                                className="min-h-[44px] rounded-sm border border-accent px-3 text-sm text-accent transition-colors hover:bg-accent hover:text-white"
                                onClick={() => {
                                  onToggleGrading(row.submissionId);
                                }}
                              >
                                {gradingId === row.submissionId ? "收起批改" : needsGrading(row) ? "批改" : "查看或改分"}
                              </button>
                            </td>
                          ) : null}
                        </>
                      )}
                    </tr>
                    {gradingId === row.submissionId && gradingRow !== null ? (
                      <tr className="bg-bg">
                        <td colSpan={tableColSpan} className="p-2">
                          {/* 批改面板跟着这一行走：教师点哪行，输入框就在哪行下面，
                              不再跳到整张表末尾。 */}
                          <GradeForm
                            formId={formId}
                            row={gradingRow}
                            shortItems={shortItems}
                            api={api}
                            onGraded={onGraded}
                            onClose={() => {
                              onToggleGrading(gradingRow.submissionId);
                            }}
                          />
                        </td>
                      </tr>
                    ) : null}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

/**
 * 覆盖缺口：一行一个知识点，右侧一个「增加题目」按钮，点开才展开五档面板。
 *
 * 原来把六个层级全摆成按钮：一屏十个知识点就是六十个只差两个字的标签，教师还得
 * 自己数「哪一层是 0」才知道下一步做什么。现在行上只说一句现状（「还缺 背诵、拆解」），
 * 面板里是五档「考什么」——每档是一句人话而不是一个术语；点哪一档就进补题流程，
 * 落到该档里还缺的那一层。
 *
 * 没有缺口时整张卡不出现，避免变成一块只证明"都覆盖了"的摆设。
 */
function CoverageCard({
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

/** `YYYY-MM-DD HH:mm` → 日期与时间两行显示；解析失败时原样留在日期行。 */
function stampParts(iso: string): { readonly date: string; readonly time: string } {
  const stamp = formatDateTime(iso);
  const space = stamp.indexOf(" ");
  if (space < 0) return { date: stamp, time: "" };
  return { date: stamp.slice(0, space), time: stamp.slice(space + 1) };
}
