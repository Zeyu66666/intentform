import { useEffect, useState } from "react";
import type { FormSettingsRequest, FormSettingsResponse } from "@intentform/schema";
import { describeFailure } from "../api/failures";
import type { TeacherApi } from "../api/teacher";
import { fromDatetimeLocalValue, toDatetimeLocalValue } from "./classroom";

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

export function useFormSettings(formId: string, api: TeacherApi) {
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

export function SettingsToggle({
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
