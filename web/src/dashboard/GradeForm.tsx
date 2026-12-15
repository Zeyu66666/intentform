/**
 * 简答批改面板（省赛 R-02）。
 *
 * 一次批完整条提交，而不是每题一个「保存」：
 *   - 每题一个按钮会让教师在一页里点三四次，且每次保存都会刷新整张提交记录；
 *   - 批量保存把所有分数一次落库，失败时停在当前面板、保留已填内容；
 *   - 必填校验在**保存时**统一做：没填的空跳到那一题的输入框，而不是弹一个
 *     “第 N 题未填”却让教师自己找。
 *
 * 分值与满分的判断仍在 `dashboard/model.ts` 的纯函数里（有测试），这里只负责
 * 排版、批量提交与焦点。
 */

import { useEffect, useRef, useState } from "react";

import type { GradableShortItem, SubmissionRow } from "@intentform/schema";

import type { TeacherApi } from "../api/teacher";
import { describeFailure } from "../api/failures";
import { formatScoreNumber } from "../format";
import { MathText } from "../render/Latex";
import { gradeInputValue, parseGradeDrafts } from "./model";

export interface GradeFormProps {
  readonly formId: string;
  readonly row: SubmissionRow;
  readonly shortItems: readonly GradableShortItem[];
  readonly api: TeacherApi;
  /** 整批保存成功后的通知：上层据此刷新均分/待批数，但**不卸载表格**、不跳滚动。 */
  readonly onGraded: (graded: SubmissionRow) => void;
  readonly onClose: () => void;
}

function initialValues(
  row: SubmissionRow,
  shortItems: readonly GradableShortItem[],
): Readonly<Record<string, string>> {
  return Object.fromEntries(
    shortItems.map((item) => [item.itemId, gradeInputValue(row, item.itemId)]),
  );
}

export function GradeForm(props: GradeFormProps): JSX.Element {
  const { formId, row, shortItems, api, onGraded, onClose } = props;
  const [aiEnabled, setAiEnabled] = useState(false);
  // 只覆盖本次编辑的分数。刷新同一份答卷时，未保存的修改保留，其余题跟随服务端。
  const [drafts, setDrafts] = useState<Readonly<Record<string, string>>>({});
  const values = { ...initialValues(row, shortItems), ...drafts };
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [invalidId, setInvalidId] = useState<string | null>(null);
  const inputRefs = useRef(new Map<string, HTMLInputElement>());

  // AI 辅助评分是表单级开关（A-23）：关着就完全不显示按钮，避免「点了才被拒」。
  useEffect(() => {
    let cancelled = false;
    void api.getSettings(formId).then((outcome) => {
      if (cancelled || !outcome.ok) return;
      setAiEnabled(outcome.data.aiGradingEnabled);
    });
    return () => {
      cancelled = true;
    };
  }, [api, formId]);

  if (shortItems.length === 0) {
    return (
      <section className="rounded-md border border-line bg-surface p-3" data-testid="grade-panel">
        <p className="m-0 text-sm text-muted">这份表单没有需要人工批改的题，全自动判分。</p>
      </section>
    );
  }

  const focusItem = (itemId: string): void => {
    setInvalidId(itemId);
    const input = inputRefs.current.get(itemId);
    // 立刻定位，避免老师已填分并点击保存后，之前的滚动动画仍在移动页面。
    input?.scrollIntoView({ block: "center", behavior: "instant" });
    input?.focus({ preventScroll: true });
  };

  const changeValue = (itemId: string, value: string): void => {
    setDrafts((current) => ({ ...current, [itemId]: value }));
    setSaved(false);
    setError(null);
    if (invalidId === itemId) setInvalidId(null);
  };

  const submitAll = (): void => {
    if (saving) return;

    // 先整批校验：空的、超满分的、带小数的都算“没填好”。只把第一处滚到眼前，
    // 一次跳一个比连续滚三次更容易看清。
    const checked = parseGradeDrafts(values, shortItems);
    if (!checked.ok) {
      setError(checked.reason);
      focusItem(checked.itemId);
      return;
    }
    const parsedScores = checked.scores;

    const changed = shortItems.filter(
      (item) => row.manualScores[item.itemId] !== parsedScores.get(item.itemId),
    );
    if (changed.length === 0) {
      setDrafts({});
      setSaved(true);
      setError(null);
      return;
    }

    setSaving(true);
    setSaved(false);
    setError(null);
    void (async () => {
      let latest = row;
      let count = 0;
      for (const item of changed) {
        const score = parsedScores.get(item.itemId);
        if (score === undefined) continue;
        const outcome = await api.grade(formId, row.submissionId, {
          itemId: item.itemId,
          score,
        });
        if (!outcome.ok) {
          setSaving(false);
          const reason = describeFailure(outcome.failure, { notFound: "这条提交不存在了" });
          if (count > 0) onGraded(latest);
          setError(count === 0 ? reason : `已保存 ${count} 题，其余分数请重新保存。${reason}`);
          return;
        }
        latest = outcome.data.submission;
        count += 1;
      }
      setSaving(false);
      setDrafts({});
      setSaved(true);
      onGraded(latest);
    })();
  };

  return (
    <section
      className="overflow-hidden rounded-md border border-line bg-surface"
      data-testid="grade-panel"
      aria-label="简答批改"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-surface px-3 py-2">
        <h2 className="m-0 text-base font-semibold text-ink">批改简答</h2>
        <button
          type="button"
          data-testid="grade-close"
          className="min-h-[44px] rounded-sm border border-line px-3 text-sm text-muted transition-colors hover:border-accent hover:text-accent"
          onClick={onClose}
        >
          收起
        </button>
      </div>

      <ul className="m-0 flex list-none flex-col gap-2 p-3">
        {shortItems.map((item) => (
          <GradeRow
            key={item.itemId}
            formId={formId}
            row={row}
            item={item}
            api={api}
            aiEnabled={aiEnabled}
            value={values[item.itemId] ?? ""}
            disabled={saving}
            invalid={invalidId === item.itemId}
            onChange={(value) => {
              changeValue(item.itemId, value);
            }}
            registerInput={(element) => {
              if (element === null) inputRefs.current.delete(item.itemId);
              else inputRefs.current.set(item.itemId, element);
            }}
          />
        ))}
      </ul>

      <div className="flex flex-wrap items-center gap-2 border-t border-line bg-surface px-3 py-3">
        <button
          type="button"
          data-testid="grade-save-all"
          className="min-h-[44px] rounded-sm bg-accent px-4 text-sm font-medium text-white transition-opacity hover:opacity-90 disabled:opacity-50"
          disabled={saving}
          onClick={submitAll}
        >
          {saving ? "保存中…" : "保存批改"}
        </button>
        {saved ? (
          <span className="text-xs text-accent" data-testid="grade-saved">
            已保存
          </span>
        ) : null}
        {error === null ? null : (
          <span className="text-xs text-danger" role="alert" data-testid="grade-error">
            {error}
          </span>
        )}
      </div>
    </section>
  );
}

function GradeRow({
  formId,
  row,
  item,
  api,
  aiEnabled,
  value,
  disabled,
  invalid,
  onChange,
  registerInput,
}: {
  readonly formId: string;
  readonly row: SubmissionRow;
  readonly item: GradableShortItem;
  readonly api: TeacherApi;
  readonly aiEnabled: boolean;
  readonly value: string;
  readonly disabled: boolean;
  readonly invalid: boolean;
  readonly onChange: (value: string) => void;
  readonly registerInput: (element: HTMLInputElement | null) => void;
}): JSX.Element {
  const [aiBusy, setAiBusy] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [aiSuggestion, setAiSuggestion] = useState<{ readonly score: number; readonly rationale: string } | null>(
    null,
  );

  const answer = row.answers[item.itemId];
  const answerText = typeof answer === "string" ? answer : Array.isArray(answer) ? answer.join(" / ") : "";

  const askAi = (): void => {
    if (aiBusy || disabled) return;
    setAiBusy(true);
    setAiError(null);
    void api.aiGrade(formId, row.submissionId, { itemId: item.itemId }).then((outcome) => {
      setAiBusy(false);
      if (!outcome.ok) {
        setAiError(describeFailure(outcome.failure, { notFound: "这条提交不存在了" }));
        return;
      }
      // 建议可能晚于教师输入返回，只有教师明确采用时才改分。
      setAiSuggestion({ score: outcome.data.suggestedScore, rationale: outcome.data.rationale });
    });
  };

  return (
    <li
      className={`rounded-sm border p-3 ${invalid ? "border-danger ring-1 ring-danger" : "border-line"}`}
      data-testid={`grade-row-${item.itemId}`}
    >
      <div className="flex flex-wrap items-baseline justify-between gap-1">
        <div className="m-0 min-w-0 text-sm font-medium text-ink">
          <MathText text={item.title} />
        </div>
        <span className="whitespace-nowrap rounded-sm bg-bg px-1 text-xs text-muted">
          {`满分 ${formatScoreNumber(item.score)} 分`}
        </span>
      </div>

      {/* 学生原文单独一块浅底：教师扫读时，答案与题目标题不会糊在一起。 */}
      <p
        className="m-0 mt-2 whitespace-pre-wrap break-words rounded-sm border border-line bg-bg p-2 text-sm text-ink"
        data-testid={`grade-answer-${item.itemId}`}
      >
        {answerText.trim() === "" ? (
          <span className="text-muted">（未作答）</span>
        ) : (
          <MathText text={answerText} />
        )}
      </p>

      {aiEnabled ? (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <button
            type="button"
            data-testid={`grade-ai-${item.itemId}`}
            className="min-h-[44px] rounded-sm border border-line px-3 text-sm text-accent transition-colors hover:border-accent disabled:opacity-50"
            disabled={aiBusy || disabled}
            onClick={askAi}
          >
            {aiBusy ? "评分中…" : "AI 辅助评分"}
          </button>
        </div>
      ) : null}
      {aiError === null ? null : (
        <p className="m-0 mt-2 text-xs text-danger" role="alert" data-testid={`grade-ai-error-${item.itemId}`}>
          {aiError}
        </p>
      )}
      {aiSuggestion === null ? null : (
        <p
          className="m-0 mt-2 rounded-sm border border-line bg-bg p-2 text-xs text-ink"
          data-testid={`grade-ai-suggestion-${item.itemId}`}
        >
          {`建议 ${formatScoreNumber(aiSuggestion.score)} 分：${aiSuggestion.rationale}`}
          <button
            type="button"
            className="ml-2 min-h-[44px] px-2 text-sm text-accent underline disabled:opacity-50"
            data-testid={`grade-apply-${item.itemId}`}
            disabled={disabled || aiBusy || value === String(aiSuggestion.score)}
            onClick={() => { onChange(String(aiSuggestion.score)); }}
          >
            采用建议分
          </button>
        </p>
      )}

      <div className="mt-2 flex flex-wrap items-center gap-2">
        <label className="text-xs text-muted" htmlFor={`grade-input-${item.itemId}`}>
          得分
        </label>
        <input
          id={`grade-input-${item.itemId}`}
          data-testid={`grade-input-${item.itemId}`}
          ref={registerInput}
          className={`min-h-[44px] w-20 rounded-sm border bg-surface px-2 text-base text-ink ${
            invalid ? "border-danger" : "border-line"
          }`}
          inputMode="numeric"
          value={value}
          disabled={disabled}
          onChange={(event) => {
            onChange(event.target.value);
          }}
        />
        <span className="text-xs text-muted">{`/ ${formatScoreNumber(item.score)}`}</span>
      </div>
    </li>
  );
}
