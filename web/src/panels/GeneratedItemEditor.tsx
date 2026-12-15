/**
 * 生成页预览里的就地编辑（发布前改题）。
 *
 * 和编辑器页的 `ItemEditor` 不同：这里没有版本、没有撤销、没有 diff——改的是
 * 还没落库的生成结果，`保存为草稿` 时才一次性提交。所以它只做一件事：
 * 把一张题目卡改成可编辑的受控表单。
 *
 * 教学标注（考什么/知识点）默认折叠：它们是分析口径，不是每题必填项。
 */

import { objectiveLabel } from "@intentform/schema";
import { useEffect, useRef, useState } from "react";

import {
  BLOOM_LEVELS,
  LIMITS,
  type BloomLevel,
  type ChoiceOption,
  type FormItem,
  type FillMode,
  type Objective,
  type RewriteExplanationResponse,
} from "@intentform/schema";

import type { ApiResult } from "../api/http";
import { FillModeFields } from "../edit/FillModeFields";
import { BLOOM_LABELS } from "../bloom";
import {
  alignFillModes,
  fillModePayload,
  answerSignatureOfItem,
  isRewriteSnapshotEqual,
  resolveManualRewriteDecision,
  rewriteSnapshotOfItem,
  supportsAnswer,
} from "../edit/answer-input";

export type ExternalExplanationSyncStatus =
  | { readonly status: "loading" }
  | { readonly status: "fallback"; readonly message: string }
  | { readonly status: "error"; readonly message: string };

export interface GeneratedItemEditorProps {
  readonly survey?: boolean;
  readonly item: FormItem;
  readonly objectives: readonly Objective[];
  readonly onChange: (item: FormItem) => void;
  /** 答案手动变更后一键重写解析（#3）。 */
  readonly onRewriteExplanation?: (item: FormItem) => Promise<ApiResult<RewriteExplanationResponse>>;
  /** 父级持有的该题解析重写在途/失败状态：收起再展开题卡时保持按钮禁用与状态一致，防重复触发。 */
  readonly explanationSync?: ExternalExplanationSyncStatus;
  /**
   * 父级持久化的「当前解析对应的答案签名基线」（#3）：
   * 收起编辑再重新展开时保留过期状态，不因组件重挂载丢失重写按钮。
   */
  readonly explanationBaseline?: string | null;
  readonly onExplanationBaselineChange?: (baselineSig: string | null) => void;
}

interface Draft {
  readonly title: string;
  readonly score: string;
  readonly explanation: string;
  readonly required: boolean;
  readonly options: readonly ChoiceOption[];
  readonly single: string;
  readonly multi: readonly string[];
  readonly fill: string;
  readonly fillModes: readonly FillMode[];
  readonly numberValue: string;
  readonly tolerance: string;
  readonly maxLength: string;
  readonly bloom: BloomLevel | "";
  readonly knowledgePoint: string;
  readonly min: string;
  readonly max: string;
}

function scoreTextOf(item: FormItem): string {
  return "score" in item && item.score !== undefined ? String(item.score) : "";
}

function explanationTextOf(item: FormItem): string {
  return item.type === "section"
    ? item.description ?? ""
    : "explanation" in item
      ? item.explanation ?? ""
      : "";
}

/**
 * 将父级异步重写完成后下发的新解析同步进编辑器草稿：
 * 仅当本地解析仍等于同步前的 props 解析（教师没有在途手改解析文本）时更新，
 * 完整保留教师对分值、题干等其他栏位的在途编辑，绝不让旧解析在改分值时回写覆盖新解析。
 */
export function syncIncomingExplanation(
  draftExplanation: string,
  previousPropExplanation: string,
  incomingPropExplanation: string,
): string {
  if (incomingPropExplanation === previousPropExplanation) return draftExplanation;
  return draftExplanation === previousPropExplanation ? incomingPropExplanation : draftExplanation;
}

function draftOf(item: FormItem): Draft {
  const options = "options" in item ? item.options : [];
  return {
    title: item.title,
    score: scoreTextOf(item),
    explanation: explanationTextOf(item),
    required: "required" in item ? item.required : true,
    options,
    single: item.type === "single" ? item.answer ?? "" : "",
    multi: item.type === "multi" ? item.answer ?? [] : [],
    fillModes: item.type === "fill" ? item.fillModes ?? [] : [],
    fill: item.type === "fill" ? (item.answer ?? []).join("\n") : "",
    numberValue: item.type === "number" ? String(item.answer?.value ?? "") : "",
    tolerance: item.type === "number" ? String(item.answer?.tolerance ?? 0) : "0",
    maxLength: item.type === "short" ? String(item.maxLength) : String(LIMITS.shortDefaultMaxLength),
    bloom: "bloom" in item && item.bloom !== undefined ? item.bloom : "",
    knowledgePoint: "knowledgePoint" in item && item.knowledgePoint !== undefined ? item.knowledgePoint : "",
    min: item.type === "scale" ? String(item.min) : "1",
    max: item.type === "scale" ? String(item.max) : "5",
  };
}

type OptionalCommon = {
  readonly score?: number;
  readonly explanation?: string;
  readonly bloom?: BloomLevel;
  readonly knowledgePoint?: string;
};

function optionalCommon(draft: Draft): OptionalCommon {
  const score = Number(draft.score);
  return {
    ...(draft.score.trim() === "" || !Number.isFinite(score) ? {} : { score }),
    ...(draft.explanation.trim() === "" ? {} : { explanation: draft.explanation }),
    ...(draft.bloom === "" ? {} : { bloom: draft.bloom }),
    ...(draft.knowledgePoint === "" ? {} : { knowledgePoint: draft.knowledgePoint }),
  };
}

function fillLines(text: string): readonly string[] {
  return text.split(/\r?\n/u).map((line) => line.trim()).filter(Boolean);
}

function buildItem(original: FormItem, draft: Draft): FormItem {
  const common = {
    id: original.id,
    title: draft.title,
    required: draft.required,
    ...(original.image === undefined ? {} : { image: original.image }),
  };
  const optional = optionalCommon(draft);
  switch (original.type) {
    case "single":
      return {
        type: "single",
        ...common,
        ...optional,
        options: [...draft.options],
        ...(draft.single === "" ? {} : { answer: draft.single }),
      };
    case "multi": {
      const answer = draft.multi.filter((id) => draft.options.some((option) => option.id === id));
      return {
        type: "multi",
        ...common,
        ...optional,
        options: [...draft.options],
        ...(answer.length === 0 ? {} : { answer }),
      };
    }
    case "fill": {
      const answer = fillLines(draft.fill);
      return {
        type: "fill",
        ...fillModePayload(draft.fillModes),
        ...common,
        ...optional,
        ...(answer.length === 0 ? {} : { answer }),
      };
    }
    case "number": {
      const value = Number(draft.numberValue);
      const tolerance = Number(draft.tolerance);
      return {
        type: "number",
        ...common,
        ...optional,
        ...(draft.numberValue.trim() === "" || !Number.isFinite(value)
          ? {}
          : { answer: { value, tolerance: Number.isFinite(tolerance) && tolerance >= 0 ? tolerance : 0 } }),
      };
    }
    case "short": {
      const maxLength = Number(draft.maxLength);
      return {
        type: "short",
        ...common,
        ...optional,
        maxLength:
          Number.isFinite(maxLength) && maxLength >= 1
            ? Math.min(Math.floor(maxLength), LIMITS.shortMaxLengthCap)
            : LIMITS.shortDefaultMaxLength,
      };
    }
    case "section":
      return {
        type: "section",
        ...(original.image === undefined ? {} : { image: original.image }),
        id: original.id,
        title: draft.title,
        ...(draft.explanation.trim() === "" ? {} : { description: draft.explanation }),
      };
    case "scale": {
      const min = Number(draft.min);
      const max = Number(draft.max);
      return {
        type: "scale",
        ...(original.image === undefined ? {} : { image: original.image }),
        id: original.id,
        title: draft.title,
        required: draft.required,
        min: Number.isFinite(min) ? Math.floor(min) : 1,
        max: Number.isFinite(max) ? Math.floor(max) : 5,
        ...("labels" in original && original.labels !== undefined ? { labels: original.labels } : {}),
      };
    }
  }
}

function nextOptionId(options: readonly ChoiceOption[]): string {
  const used = new Set(options.map((option) => option.id));
  for (let index = 1; index <= LIMITS.optionsMax + 1; index += 1) {
    const candidate = `opt${String(index)}`;
    if (!used.has(candidate)) return candidate;
  }
  return `opt${String(options.length + 1)}`;
}

const INPUT =
  "min-h-[44px] w-full rounded-sm border border-line bg-surface px-2 text-sm text-ink focus:outline-none focus:ring-1 focus:ring-accent";

type RewriteState =
  | { readonly status: "idle" }
  | { readonly status: "loading" }
  | { readonly status: "done" }
  | { readonly status: "error"; readonly message: string };

export function GeneratedItemEditor({
  survey = false,
  item,
  objectives,
  onChange,
  onRewriteExplanation,
  explanationSync,
  explanationBaseline,
  onExplanationBaselineChange,
}: GeneratedItemEditorProps): JSX.Element {
  const [draft, setDraft] = useState<Draft>(() => draftOf(item));
  const [localBaselineAnswerSig, setLocalBaselineAnswerSig] = useState<string | null>(() =>
    answerSignatureOfItem(item),
  );
  const baselineAnswerSig =
    explanationBaseline !== undefined ? explanationBaseline : localBaselineAnswerSig;
  const [rewriteState, setRewriteState] = useState<RewriteState>({ status: "idle" });
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const itemRef = useRef(item);
  itemRef.current = item;
  const prevPropExplanationRef = useRef(explanationTextOf(item));
  const rewriteSeqRef = useRef(0);
  const aliveRef = useRef(true);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
      rewriteSeqRef.current += 1;
    };
  }, []);

  const incomingExplanation = explanationTextOf(item);
  const externalSyncLoading = explanationSync?.status === "loading";
  const externalSyncError =
    explanationSync?.status === "error" ? explanationSync.message : null;

  // 跨题卡收起/重开或父级异步重写完成后，把新解析同步进本地 draft（若教师未手改解析正文），
  // 同时保留分值/题干等在途编辑，防止后续仅改分值时用旧 draft.explanation 覆盖父级新解析。
  useEffect(() => {
    const prevPropExp = prevPropExplanationRef.current;
    prevPropExplanationRef.current = incomingExplanation;
    if (incomingExplanation === prevPropExp) return;
    const synced = syncIncomingExplanation(
      draftRef.current.explanation,
      prevPropExp,
      incomingExplanation,
    );
    if (synced !== draftRef.current.explanation) {
      const nextDraft: Draft = { ...draftRef.current, explanation: synced };
      draftRef.current = nextDraft;
      setDraft(nextDraft);
      setRewriteState({ status: "done" });
    }
  }, [incomingExplanation]);

  const commitBaseline = (sig: string | null): void => {
    setLocalBaselineAnswerSig(sig);
    onExplanationBaselineChange?.(sig);
  };

  // 跳过蓝图直接生成时，题目自带的知识点不一定出现在蓝图列表里；
  // 不补进选项的话，下拉会显示空白，教师会以为标注丢了。
  const knowledgeOptions =
    draft.knowledgePoint !== "" && !objectives.some((objective) => objective.id === draft.knowledgePoint)
      ? [...objectives, { id: draft.knowledgePoint, name: draft.knowledgePoint }]
      : objectives;

  const update = (next: Draft): void => {
    const prevItem = buildItem(itemRef.current, draftRef.current);
    const nextItem = buildItem(itemRef.current, next);
    const explanationEdited = next.explanation !== draftRef.current.explanation;
    const contentChanged = !isRewriteSnapshotEqual(
      rewriteSnapshotOfItem(prevItem),
      rewriteSnapshotOfItem(nextItem),
    );
    draftRef.current = next;
    setDraft(next);
    if (contentChanged) {
      if (rewriteState.status === "loading") {
        rewriteSeqRef.current += 1;
        setRewriteState({ status: "idle" });
      } else if (rewriteState.status === "done" || rewriteState.status === "error") {
        setRewriteState({ status: "idle" });
      }
    }
    if (explanationEdited) {
      commitBaseline(answerSignatureOfItem(nextItem));
    }
    onChange(nextItem);
  };

  const currentItem = buildItem(item, draft);
  const currentAnswerSig = answerSignatureOfItem(currentItem);
  const canRewrite = supportsAnswer(item) && onRewriteExplanation !== undefined;
  const answerChanged = canRewrite && currentAnswerSig !== baselineAnswerSig;
  const isRewriting = rewriteState.status === "loading" || externalSyncLoading;
  const rewriteErrorMessage =
    rewriteState.status === "error" ? rewriteState.message : externalSyncError;
  const showRewriteBar =
    canRewrite && (answerChanged || isRewriting || rewriteErrorMessage !== null || rewriteState.status === "done");

  const handleRewriteExplanation = (): void => {
    if (
      onRewriteExplanation === undefined ||
      isRewriting ||
      currentAnswerSig === null ||
      draft.title.trim() === ""
    ) {
      return;
    }
    const seq = rewriteSeqRef.current + 1;
    rewriteSeqRef.current = seq;
    const targetAnswerSig = currentAnswerSig;
    const requestItem = buildItem(itemRef.current, draftRef.current);
    const requestSnapshot = rewriteSnapshotOfItem(requestItem);
    setRewriteState({ status: "loading" });

    void onRewriteExplanation(requestItem).then((outcome) => {
      if (!aliveRef.current || rewriteSeqRef.current !== seq) return;
      const latestItem = buildItem(itemRef.current, draftRef.current);
      const decision = resolveManualRewriteDecision({
        requestSnapshot,
        currentSnapshot: rewriteSnapshotOfItem(latestItem),
        outcome,
      });
      if (decision.kind === "discard") {
        setRewriteState({ status: "idle" });
        return;
      }
      if (decision.kind === "error") {
        setRewriteState({ status: "error", message: decision.message });
        return;
      }
      const nextDraft: Draft = { ...draftRef.current, explanation: decision.explanation };
      draftRef.current = nextDraft;
      setDraft(nextDraft);
      commitBaseline(targetAnswerSig);
      setRewriteState({ status: "done" });
      onChange(buildItem(itemRef.current, nextDraft));
    });
  };

  const setOptions = (options: readonly ChoiceOption[]): void => {
    update({
      ...draft,
      options,
      single: options.some((option) => option.id === draft.single) ? draft.single : "",
      multi: draft.multi.filter((id) => options.some((option) => option.id === id)),
    });
  };

  return (
    <div className="flex flex-col gap-2" data-testid={`preview-editor-${item.id}`}>
      <label className="flex flex-col gap-1 text-xs text-muted">
        {item.type === "section" ? "分节标题" : "题干"}
        <textarea
          data-testid={`preview-title-${item.id}`}
          className={`${INPUT} min-h-[64px] py-1`}
          value={draft.title}
          onChange={(event) => {
            update({ ...draft, title: event.target.value });
          }}
        />
      </label>

      <div className="flex flex-wrap items-end gap-2">
        {!survey && item.type !== "scale" && item.type !== "section" ? (
          <label className="flex flex-col gap-1 text-xs text-muted">
            分值
            <input
              data-testid={`preview-score-${item.id}`}
              className={`${INPUT} w-24`}
              inputMode="numeric"
              value={draft.score}
              onChange={(event) => {
                update({ ...draft, score: event.target.value });
              }}
            />
          </label>
        ) : null}
        {"required" in item ? (
          <label className="flex min-h-[44px] items-center gap-2 text-sm text-ink">
            <input
              type="checkbox"
              className="size-4 accent-accent"
              checked={draft.required}
              onChange={(event) => {
                update({ ...draft, required: event.target.checked });
              }}
            />
            必答
          </label>
        ) : null}
      </div>

      {item.type === "single" || item.type === "multi" ? (
        <fieldset className="m-0 flex flex-col gap-1 border-0 p-0">
          <legend className="text-xs text-muted">{survey ? "选项" : "选项（勾选正确答案）"}</legend>
          {draft.options.map((option, index) => (
            <div key={option.id} className="flex items-center gap-2">
              {survey ? null : <input
                aria-label={`选项 ${index + 1} 是正确答案`}
                type={item.type === "single" ? "radio" : "checkbox"}
                name={`answer-${item.id}`}
                className="size-4 accent-accent"
                checked={item.type === "single" ? draft.single === option.id : draft.multi.includes(option.id)}
                onChange={() => {
                  if (item.type === "single") update({ ...draft, single: option.id });
                  else {
                    update({
                      ...draft,
                      multi: draft.multi.includes(option.id)
                        ? draft.multi.filter((id) => id !== option.id)
                        : [...draft.multi, option.id],
                    });
                  }
                }}
              />}
              <input
                className={INPUT}
                value={option.text}
                aria-label={`选项 ${String(index + 1)}`}
                onChange={(event) => {
                  const options = draft.options.map((entry) =>
                    entry.id === option.id ? { ...entry, text: event.target.value } : entry,
                  );
                  setOptions(options);
                }}
              />
              <button
                type="button"
                className="min-h-[44px] rounded-sm border border-line px-2 text-xs text-muted disabled:opacity-40"
                disabled={draft.options.length <= LIMITS.optionsMin}
                onClick={() => {
                  setOptions(draft.options.filter((entry) => entry.id !== option.id));
                }}
              >
                删除
              </button>
            </div>
          ))}
          <button
            type="button"
            className="w-fit rounded-sm border border-line px-2 py-1 text-xs text-muted"
            disabled={draft.options.length >= LIMITS.optionsMax}
            onClick={() => {
              setOptions([...draft.options, { id: nextOptionId(draft.options), text: "新选项" }]);
            }}
          >
            添加选项
          </button>
        </fieldset>
      ) : null}

      {!survey && item.type === "fill" ? (
        <div className="grid min-w-0 gap-1">
          <label className="flex flex-col gap-1 text-xs text-muted">
            答案（每行一个空）
            <textarea
              className={`${INPUT} min-h-[64px] py-1`}
              value={draft.fill}
              onChange={(event) => {
                const fill = event.target.value;
                const fillModes = alignFillModes(fillLines(draft.fill), fillLines(fill), draft.fillModes);
                update({ ...draft, fill, fillModes });
              }}
            />
          </label>
          <FillModeFields
            stem={draft.title}
            blanks={fillLines(draft.fill)}
            modes={draft.fillModes}
            onChange={(fillModes) => update({ ...draft, fillModes })}
          />
        </div>
      ) : null}

      {!survey && item.type === "number" ? (
        <div className="flex flex-wrap gap-2">
          <label className="flex flex-col gap-1 text-xs text-muted">
            正确答案
            <input
              className={`${INPUT} w-28`}
              inputMode="decimal"
              value={draft.numberValue}
              onChange={(event) => {
                update({ ...draft, numberValue: event.target.value });
              }}
            />
          </label>
          <label className="flex flex-col gap-1 text-xs text-muted">
            允许误差
            <input
              className={`${INPUT} w-28`}
              inputMode="decimal"
              value={draft.tolerance}
              onChange={(event) => {
                update({ ...draft, tolerance: event.target.value });
              }}
            />
          </label>
        </div>
      ) : null}

      {item.type === "short" ? (
        <label className="flex flex-col gap-1 text-xs text-muted">
          字数上限
          <input
            className={`${INPUT} w-28`}
            inputMode="numeric"
            value={draft.maxLength}
            onChange={(event) => {
              update({ ...draft, maxLength: event.target.value });
            }}
          />
        </label>
      ) : null}

      {item.type === "scale" ? (
        <div className="flex flex-wrap gap-2">
          <label className="flex flex-col gap-1 text-xs text-muted">
            最小值
            <input
              className={`${INPUT} w-24`}
              inputMode="numeric"
              value={draft.min}
              onChange={(event) => {
                update({ ...draft, min: event.target.value });
              }}
            />
          </label>
          <label className="flex flex-col gap-1 text-xs text-muted">
            最大值
            <input
              className={`${INPUT} w-24`}
              inputMode="numeric"
              value={draft.max}
              onChange={(event) => {
                update({ ...draft, max: event.target.value });
              }}
            />
          </label>
        </div>
      ) : null}

      {item.type === "section" ? (
        <label className="flex flex-col gap-1 text-xs text-muted">
          分节说明
          <textarea
            className={`${INPUT} min-h-[56px] py-1`}
            value={draft.explanation}
            onChange={(event) => {
              update({ ...draft, explanation: event.target.value });
            }}
          />
        </label>
      ) : survey || item.type === "scale" ? null : (
        <div className="flex flex-col gap-1">
          {showRewriteBar ? (
            <div
              data-testid={`preview-rewrite-bar-${item.id}`}
              className="flex flex-wrap items-center justify-between gap-2 rounded-sm border border-accent/50 bg-bg px-2 py-1 text-xs"
            >
              <span
                role={rewriteErrorMessage !== null ? "alert" : "status"}
                className={
                  rewriteErrorMessage !== null
                    ? "text-danger"
                    : rewriteState.status === "done" && !isRewriting && !answerChanged
                      ? "text-success"
                      : "text-ink"
                }
              >
                {rewriteErrorMessage !== null
                  ? rewriteErrorMessage
                  : isRewriting
                    ? "正在按新答案重写解析…"
                    : rewriteState.status === "done" && !answerChanged
                      ? "已按新答案更新解析"
                      : "答案已修改，解析可能与新答案不一致"}
              </span>
              <button
                type="button"
                data-testid={`preview-rewrite-explanation-${item.id}`}
                disabled={isRewriting || currentAnswerSig === null || draft.title.trim() === ""}
                onClick={handleRewriteExplanation}
                className="rounded-sm bg-accent px-2 py-1 text-xs font-medium text-white hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {isRewriting
                  ? "重写中…"
                  : rewriteErrorMessage !== null
                    ? "重试重写解析"
                    : "按新答案重写解析"}
              </button>
            </div>
          ) : null}
          <label className="flex flex-col gap-1 text-xs text-muted">
            解析
            <textarea
              data-testid={`preview-explanation-${item.id}`}
              className={`${INPUT} min-h-[56px] py-1`}
              value={draft.explanation}
              onChange={(event) => {
                update({ ...draft, explanation: event.target.value });
              }}
            />
          </label>
        </div>
      )}

      {survey || item.type === "section" || item.type === "scale" ? null : (
        <details className="rounded-sm border border-line px-2 py-1">
          <summary className="cursor-pointer text-xs text-muted">教学标注（可选）</summary>
          <div className="mt-2 flex flex-wrap gap-2">
            <label className="flex flex-col gap-1 text-xs text-muted">
              考什么
              <select
                className={INPUT}
                value={draft.bloom}
                onChange={(event) => {
                  update({ ...draft, bloom: event.target.value as BloomLevel | "" });
                }}
              >
                <option value="">（无）</option>
                {BLOOM_LEVELS.map((level) => (
                  <option key={level} value={level}>
                    {BLOOM_LABELS[level]}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1 text-xs text-muted">
              知识点
              <select
                className={INPUT}
                value={draft.knowledgePoint}
                onChange={(event) => {
                  update({ ...draft, knowledgePoint: event.target.value });
                }}
              >
                <option value="">（无）</option>
                {knowledgeOptions.map((objective, index) => (
                  <option key={objective.id} value={objective.id}>
                    {objectiveLabel(objective, index)}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </details>
      )}
    </div>
  );
}
