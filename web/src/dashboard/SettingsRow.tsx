import { useEffect, useState } from "react";
import type { FormSettingsRequest, FormSettingsResponse, FormSummary } from "@intentform/schema";
import { describeFailure } from "../api/failures";
import type { TeacherApi } from "../api/teacher";
import { fromDatetimeLocalValue, toDatetimeLocalValue, collectionStatusText } from "./classroom";
import { SECONDARY_BUTTON, SectionHeader } from "./DashboardParts";

interface SettingsSnapshot {
  readonly showAnswersAfterSubmit: boolean;
  readonly aiGradingEnabled: boolean;
  readonly collectionClosed: boolean;
  readonly closesAt: string | null;
  readonly rosterAllowResubmit: boolean;
}

/** 首读用默认值。更新回执若缺少旧服务端的可选开关，则沿用上次读数。 */
function settingsSnapshot(data: FormSettingsResponse, previous?: SettingsSnapshot): SettingsSnapshot {
  return {
    showAnswersAfterSubmit: data.showAnswersAfterSubmit,
    aiGradingEnabled: data.aiGradingEnabled,
    collectionClosed: data.collectionClosed ?? previous?.collectionClosed ?? false,
    closesAt: data.closesAt ?? null,
    rosterAllowResubmit: data.rosterAllowResubmit ?? previous?.rosterAllowResubmit ?? false,
  };
}

function useFormSettings(formId: string, api: TeacherApi) {
  const [settings, setSettings] = useState<SettingsSnapshot | null>(null);
  const [closesAtDraft, setClosesAtDraft] = useState("");
  const enabled = settings?.showAnswersAfterSubmit ?? null;
  const aiEnabled = settings?.aiGradingEnabled ?? null;
  const collectionClosed = settings?.collectionClosed ?? null;
  const closesAt = settings?.closesAt ?? null;
  const rosterAllowResubmit = settings?.rosterAllowResubmit ?? null;
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setSettings(null);
    setClosesAtDraft("");
    setMessage(null);
    void api.getSettings(formId).then((outcome) => {
      if (cancelled) return;
      if (outcome.ok) {
        const snapshot = settingsSnapshot(outcome.data);
        setSettings(snapshot);
        setClosesAtDraft(toDatetimeLocalValue(snapshot.closesAt));
        return;
      }
      setMessage(describeFailure(outcome.failure, { notFound: "读不到这份表单的设置" }));
    });
    return () => {
      cancelled = true;
    };
  }, [api, formId]);

  const settingsReady = settings !== null;

  const save = (next: FormSettingsRequest): void => {
    if (busy || !settingsReady) return;
    setBusy(true);
    setMessage(null);
    void api.updateSettings(formId, next).then((outcome) => {
      setBusy(false);
      if (outcome.ok) {
        const snapshot = settingsSnapshot(outcome.data, settings);
        setSettings(snapshot);
        setClosesAtDraft(toDatetimeLocalValue(snapshot.closesAt));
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

  return {
    enabled, aiEnabled, collectionClosed, rosterAllowResubmit, closesAt, closesAtDraft,
    setClosesAtDraft, busy, message, setMessage, settingsReady, save, handleSaveClosesAt, handleClearClosesAt,
  };
}

function SettingsToggle({
  testId, label, value, disabled, onChange, onLabel = "（已开启）", offLabel = "（默认关闭）",
}: {
  readonly testId: string;
  readonly label: string;
  readonly value: boolean | null;
  readonly disabled: boolean;
  readonly onChange: (value: boolean) => void;
  readonly onLabel?: string;
  readonly offLabel?: string;
}): JSX.Element {
  return (
    <label className="flex min-h-[44px] cursor-pointer items-center gap-2 rounded-sm border border-line p-2 transition-colors hover:bg-bg">
      <input
        type="checkbox"
        data-testid={testId}
        className="size-4 shrink-0 accent-accent"
        checked={value === true}
        disabled={disabled}
        onChange={event => onChange(event.target.checked)}
      />
      <span className="text-sm text-ink">{label}</span>
      <span className="ml-auto text-xs text-muted">
        {value === null ? "（读取中…）" : value ? onLabel : offLabel}
      </span>
    </label>
  );
}

/**
 * 表单设置（A-18 / A-23 / P47 N-10 & N-12）：
 * - 收集控制（停止收集、自动截止时间、名单重交）对 quiz 与 survey 均显示；
 * - 展示与批改（提交后展示答案解析、AI 辅助评分）仅 quiz 显示。
 */
export function SettingsRow({
  formId,
  kind,
  api,
}: {
  readonly formId: string;
  readonly kind: FormSummary["kind"];
  readonly api: TeacherApi;
}): JSX.Element {
  const {
    enabled, aiEnabled, collectionClosed, rosterAllowResubmit, closesAt, closesAtDraft,
    setClosesAtDraft, busy, message, setMessage, settingsReady, save, handleSaveClosesAt, handleClearClosesAt,
  } = useFormSettings(formId, api);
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
        <SettingsToggle
          testId="dash-collection-closed"
          label="停止收集"
          value={collectionClosed}
          disabled={!settingsReady || busy}
          onChange={value => save({ collectionClosed: value })}
          onLabel="（已停止）"
          offLabel="（正常收集）"
        />

        <SettingsToggle
          testId="dash-roster-resubmit"
          label="允许名单成员重复提交（统计取最后一次）"
          value={rosterAllowResubmit}
          disabled={!settingsReady || busy}
          onChange={value => save({ rosterAllowResubmit: value })}
        />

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
            <SettingsToggle
              testId="dash-show-answers"
              label="提交后展示答案解析"
              value={enabled}
              disabled={!settingsReady || busy}
              onChange={value => save({ showAnswersAfterSubmit: value })}
            />

            <SettingsToggle
              testId="dash-ai-grading"
              label="AI 辅助评分"
              value={aiEnabled}
              disabled={!settingsReady || busy}
              onChange={value => save({ aiGradingEnabled: value })}
            />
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
