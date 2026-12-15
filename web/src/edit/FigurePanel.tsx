/**
 * P49 / P51 AI 学科配图面板：意图输入 / 四态反馈 / 独立重渲染 / 图内中文标注 / 跨会话配方恢复 / 批量候选载入 / PNG 采用。
 */

import { useEffect, useLayoutEffect, useRef, useState } from "react";

import {
  FIGURE_ENGINE_VERSION,
  LIMITS,
  figureTemplateMetaOf,
  protectFigureAnswer,
  plotMismatch,
  plotGuidance,
  validateFigureSpec,
  figureIssue,
  figureWarning,
  type ChoiceOption,
  type FigureAnnotation,
  type FigureGenerateRequest,
  type FigureRecipeRecord,
  type FigureRenderRequest,
  type FigureSpec,
  type FigureSubject,
  type ItemImage,
} from "@intentform/schema";

import { figureInputIssue } from "../figure/figure-input";
import type { TeacherApi } from "../api/teacher";
import {
  createInitialFigureState,
  discardFigure,
  finishAdoptingFailure,
  finishAdoptingSuccess,
  isRequestCurrent,
  loadFigureCandidate,
  receiveFigureOutcome,
  restoreFigureRecipe,
  effectiveFigureDraft,
  hasUnrenderedChanges,
  setKeepDifference,
  startAdopting,
  startFigureRequest,
  syncFigureContext,
  updateDraftAlt,
  updateDraftAnnotations,
  updateDraftSpec,
  type FigureMachineState,
  type ReadyFigureCandidate,
} from "../figure/figure-state";
import { rasterizeFigureToPng, svgToDataUrl } from "../figure/rasterize";
import { FigureTweakFields } from "./FigureTweakFields";

const BUTTON =
  "inline-flex min-h-[36px] items-center rounded-sm border border-line bg-surface px-2 text-sm text-ink transition-colors hover:border-accent hover:text-accent disabled:cursor-not-allowed disabled:opacity-50";

const PRIMARY_BUTTON =
  "inline-flex min-h-[36px] items-center rounded-sm bg-accent px-3 text-sm font-medium text-white transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50";

const INPUT =
  "min-h-[36px] w-full rounded-sm border border-line bg-surface px-2 text-sm text-ink transition-colors focus:border-accent disabled:opacity-50";

const SUBJECT_LABELS: Readonly<Record<FigureSubject, string>> = {
  math: "数学",
  physics: "物理",
  chemistry: "化学",
};

const ANNOTATION_LIMIT = 12;

export interface FigurePanelProps {
  readonly formId: string;
  readonly baseVersionId: string;
  readonly itemId: string;
  readonly stem: string;
  readonly options?: readonly ChoiceOption[] | null;
  readonly api: TeacherApi;
  readonly currentImage: ItemImage | null;
  readonly onImage: (image: ItemImage | null) => void;
  readonly onFallbackUpload?: () => void;
  readonly onBusyChange?: (busy: boolean) => void;
  readonly savedRecipe?: FigureRecipeRecord | null;
  readonly onRecipeSaved?: (recipe: FigureRecipeRecord) => void;
  readonly batchCandidate?: ReadyFigureCandidate | null;
  readonly onDiscardBatch?: () => void;
}

function buildOverrides(
  stem: string,
  options: readonly ChoiceOption[] | null | undefined,
): {
  readonly stemOverride?: string;
  readonly optionsOverride?: string[];
} {
  const trimmedStem = stem.trim();
  const stemPart =
    trimmedStem === "" ? {} : { stemOverride: trimmedStem.slice(0, LIMITS.titleMax) };
  const optionTexts =
    options === null || options === undefined
      ? []
      : options
          .slice(0, LIMITS.optionsMax)
          .map((option) => option.text.trim().slice(0, LIMITS.optionTextMax));
  const optionsPart = optionTexts.length > 0 ? { optionsOverride: optionTexts } : {};
  return { ...stemPart, ...optionsPart };
}

function sanitizeAnnotations(
  annotations: readonly FigureAnnotation[],
): FigureAnnotation[] {
  const result: FigureAnnotation[] = [];
  for (const ann of annotations) {
    const text = ann.text.trim().slice(0, 24);
    if (text === "") continue;
    const x = Number.isFinite(ann.x) ? Math.min(0.98, Math.max(0.02, ann.x)) : 0.5;
    const y = Number.isFinite(ann.y) ? Math.min(0.98, Math.max(0.02, ann.y)) : 0.5;
    result.push({
      x,
      y,
      text,
      ...(ann.anchor === undefined ? {} : { anchor: ann.anchor }),
      ...(ann.boxed === undefined ? {} : { boxed: ann.boxed }),
    });
  }
  return result.slice(0, ANNOTATION_LIMIT);
}

const useContextEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

export function FigurePanel({
  formId,
  baseVersionId,
  itemId,
  stem,
  options,
  api,
  currentImage,
  onImage,
  onFallbackUpload,
  onBusyChange,
  savedRecipe: receivedRecipe,
  onRecipeSaved,
  batchCandidate,
  onDiscardBatch,
}: FigurePanelProps): JSX.Element {
  const savedRecipe = receivedRecipe?.assetId === currentImage?.assetId &&
    receivedRecipe?.itemId === itemId ? receivedRecipe : null;
  const inputIssue = figureInputIssue(stem, options);
  const [intent, setIntent] = useState("");
  const [recipeNotice, setRecipeNotice] = useState<string | null>(null);
  const contextKey = JSON.stringify([formId, baseVersionId, options?.map(o => [o.id,o.text])]);
  const [machine, setMachine] = useState<FigureMachineState>(() => {
    const initial = createInitialFigureState(itemId, stem, contextKey);
    return !inputIssue && batchCandidate !== null && batchCandidate !== undefined
      ? loadFigureCandidate(initial, batchCandidate)
      : initial;
  });
  const machineRef = useRef(machine);
  machineRef.current = machine;

  const loadedBatchRef = useRef<ReadyFigureCandidate | null>(batchCandidate ?? null);
  const prevItemIdRef = useRef(itemId);

  const requestRef = useRef<AbortController | null>(null);
  const beginRequest = (): AbortSignal => {
    requestRef.current?.abort();
    requestRef.current = new AbortController();
    return requestRef.current.signal;
  };
  const aliveRef = useRef(true);
  useContextEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
      requestRef.current?.abort();
    };
  }, []);

  useContextEffect(() => {
    if (prevItemIdRef.current !== itemId) {
      setIntent("");
      prevItemIdRef.current = itemId;
      loadedBatchRef.current = null;
      setRecipeNotice(null);
    }
    const synced = syncFigureContext(machineRef.current, itemId, stem, contextKey);
    if (synced !== machineRef.current) {
      setRecipeNotice(null);
      requestRef.current?.abort();
      machineRef.current = synced;
      setMachine(synced);
    }
  }, [itemId, stem, contextKey]);

  useEffect(() => {
    if (batchCandidate === null || batchCandidate === undefined) {
      loadedBatchRef.current = null;
      return;
    }
    if (batchCandidate === loadedBatchRef.current) {
      return;
    }
    const previous = loadedBatchRef.current;
    loadedBatchRef.current = batchCandidate;
    // 仅替换上一次未经改动的批量图，保留单题配图和教师在途的调整。
    const { phase: current, activeRequestId } = machineRef.current;
    const untouched = current.status === "ready" && current.candidate === previous &&
      current.draftSpec === previous.spec && current.draftAlt === previous.alt &&
      current.draftLegend === previous.legend && (current.draftAnnotations === previous.annotations ||
        (previous.annotations === undefined && !current.draftAnnotations.length));
    if (activeRequestId !== null || (current.status !== "idle" && !untouched) || inputIssue) {
      onDiscardBatch?.();
      return;
    }
    const next = loadFigureCandidate(machineRef.current, batchCandidate);
    machineRef.current = next;
    setMachine(next);
    setRecipeNotice(null);
  }, [itemId, batchCandidate, inputIssue, onDiscardBatch]);

  const phase = machine.phase;
  const busy =
    phase.status === "loading" ||
    (phase.status === "ready" && (phase.rerendering || phase.adopting));

  useContextEffect(() => {
    onBusyChange?.(busy);
    return () => { onBusyChange?.(false); };
  }, [busy, onBusyChange]);

  const requestGenerate = (intentText: string): void => {
    if (busy || inputIssue || machineRef.current.activeRequestId !== null) return;
    setRecipeNotice(null);
    onDiscardBatch?.();
    const trimmedIntent = intentText.trim();
    const started = startFigureRequest(machineRef.current, trimmedIntent, "generate");
    machineRef.current = started.state;
    setMachine(started.state);

    const request: FigureGenerateRequest = {
      baseVersionId,
      itemId,
      ...(trimmedIntent === "" ? {} : { intent: trimmedIntent.slice(0, 300) }),
      ...buildOverrides(stem, options),
    };

    const signal = beginRequest();
    void api.generateFigure(formId, request, signal).then((outcome) => {
      if (signal.aborted || !aliveRef.current) return;
      const next = receiveFigureOutcome(machineRef.current, started.requestId, outcome);
      machineRef.current = next;
      setMachine(next);
    });
  };

  const requestRerender = (): void => {
    const currentPhase = machineRef.current.phase;
    if (currentPhase.status !== "ready" || currentPhase.rerendering || currentPhase.adopting) {
      return;
    }
    const validation = validateFigureSpec(currentPhase.draftSpec);
    if (!validation.ok) return;

    setRecipeNotice(null);
    onDiscardBatch?.();
    const draft = effectiveFigureDraft(stem, currentPhase);
    const trimmedAlt = draft.alt.trim();
    const started = startFigureRequest(machineRef.current, intent.trim(), "rerender");
    machineRef.current = started.state;
    setMachine(started.state);

    const request: FigureRenderRequest = {
      ...(stem.trim() ? { stemOverride: stem.trim() } : {}),
      baseVersionId,
      itemId,
      spec: draft.spec,
      ...(trimmedAlt === "" ? {} : { alt: trimmedAlt.slice(0, LIMITS.optionTextMax) }),
      legend: [...draft.legend],
      annotations: sanitizeAnnotations(draft.annotations),
    };

    const signal = beginRequest();
    void api.renderFigure(formId, request, signal).then((outcome) => {
      if (signal.aborted || !aliveRef.current) return;
      const next = receiveFigureOutcome(machineRef.current, started.requestId, outcome);
      machineRef.current = next;
      setMachine(next);
    });
  };

  const handleRestoreRecipe = (): void => {
    if (busy || inputIssue || machineRef.current.activeRequestId !== null || !savedRecipe) return;
    onDiscardBatch?.();
    setRecipeNotice(null);
    const started = startFigureRequest(machineRef.current, "", "generate");
    machineRef.current = started.state;
    setMachine(started.state);

    const safeRecipe = { ...savedRecipe, ...protectFigureAnswer(stem, savedRecipe.spec) };
    const trimmedAlt = safeRecipe.alt.trim();
    const request: FigureRenderRequest = {
      ...(stem.trim() ? { stemOverride: stem.trim() } : {}),
      baseVersionId,
      itemId,
      spec: safeRecipe.spec,
      ...(trimmedAlt === "" ? {} : { alt: trimmedAlt.slice(0, LIMITS.optionTextMax) }),
      legend: [...safeRecipe.legend],
      annotations: sanitizeAnnotations(safeRecipe.annotations),
    };

    const signal = beginRequest();
    void api.renderFigure(formId, request, signal).then((outcome) => {
      if (signal.aborted || !aliveRef.current) return;
      if (!isRequestCurrent(machineRef.current, started.requestId)) return;
      if (!outcome.ok || outcome.data.status !== "ready") {
        const next = receiveFigureOutcome(machineRef.current, started.requestId, outcome);
        machineRef.current = next;
        setMachine(next);
        return;
      }
      const restored = restoreFigureRecipe(machineRef.current, safeRecipe, outcome.data);
      machineRef.current = restored;
      setMachine(restored);
    });
  };

  const handleAdopt = (): void => {
    const currentPhase = machineRef.current.phase;
    if (currentPhase.status !== "ready" || !validateFigureSpec(currentPhase.draftSpec).ok) return;
    const started = startAdopting(machineRef.current);
    if (started === null) return;
    machineRef.current = started.state;
    setMachine(started.state);

    const { candidate } = currentPhase;
    onDiscardBatch?.();
    const draft = effectiveFigureDraft(stem, currentPhase);
    const validAnnotations = sanitizeAnnotations(draft.annotations);
    const legend = draft.legend;
    const signal = beginRequest();
    const sameImage = (): boolean => !signal.aborted && aliveRef.current && machineRef.current.itemId === itemId &&
      machineRef.current.requestId === started.requestId && machineRef.current.stem === stem;
    const filename = `figure-${candidate.templateId.toLowerCase()}.png`;

    void (async () => {
      try {
        const pngFile = await rasterizeFigureToPng({
          svg: candidate.svg,
          width: candidate.width,
          height: candidate.height,
          legend,
          annotations: validAnnotations,
          filename,
        });
        if (!aliveRef.current || !isRequestCurrent(machineRef.current, started.requestId)) {
          return;
        }
        const upload = await api.uploadAsset(formId, pngFile, signal);
        if (!sameImage()) return;
        if (!upload.ok) {
          const next = finishAdoptingFailure(
            machineRef.current,
            started.requestId,
            upload.failure.message,
          );
          machineRef.current = next;
          setMachine(next);
          return;
        }
        const finished = finishAdoptingSuccess(machineRef.current, started.requestId);
        machineRef.current = finished.state;
        setMachine(finished.state);
        if (finished.applied) {
          const alt = draft.alt.trim().slice(0, LIMITS.optionTextMax);
          onImage({ assetId: upload.data.assetId, ...(alt === "" ? {} : { alt }) });

          void api
            .saveFigureRecipe(formId, itemId, {
              assetId: upload.data.assetId,
              templateVersion: candidate.engineVersion ?? FIGURE_ENGINE_VERSION,
              spec: draft.spec,
              alt,
              legend: [...legend],
              annotations: validAnnotations,
            })
            .then((saved) => {
              if (!sameImage()) return;
              if (saved.ok) {
                setRecipeNotice(null);
                onRecipeSaved?.(saved.data.recipe);
              } else {
                setRecipeNotice("配图已采用，但未能保存绘图设置。下次可能需要重新绘制。");
              }
            })
            .catch(() => {
              if (!sameImage()) return;
              setRecipeNotice("配图已采用，但未能保存绘图设置。下次可能需要重新绘制。");
            });
        }
      } catch {
        if (!sameImage()) return;
        const message = "无法保存配图，请检查图片后重试。";
        const next = finishAdoptingFailure(machineRef.current, started.requestId, message);
        machineRef.current = next;
        setMachine(next);
      }
    })();
  };

  const handleFallback = (): void => {
    onDiscardBatch?.();
    const reset = discardFigure(machineRef.current);
    machineRef.current = reset;
    setMachine(reset);
    onFallbackUpload?.();
  };

  const savedRecipeMeta =
    savedRecipe !== undefined && savedRecipe !== null
      ? figureTemplateMetaOf(savedRecipe.spec)
      : null;

  return (
    <div className="flex flex-col gap-2 rounded-sm border border-line bg-surface p-2" data-testid="figure-panel">
      <div className="flex flex-wrap items-center gap-2">
        <label className="min-w-0 flex-1">
          <span className="sr-only">补充绘图要求</span>
          <input
            type="text"
            data-testid="figure-intent"
            value={intent}
            maxLength={300}
            disabled={busy}
            placeholder="绘图要求（可选）"
            className={INPUT}
            onChange={(event) => {
              setIntent(event.target.value);
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                requestGenerate(intent);
              }
            }}
          />
        </label>
        <button
          type="button"
          data-testid="figure-generate"
          className={BUTTON}
          disabled={busy || inputIssue !== null}
          onClick={() => {
            requestGenerate(intent);
          }}
        >
          {phase.status === "loading" ? "生成中…" : "AI 生成配图"}
        </button>
        {currentImage === null ? null : (
          <span className="text-xs text-muted" data-testid="figure-replace-hint">
            采用后会替换原图
          </span>
        )}
      </div>

      {inputIssue && <p className="m-0 text-xs text-muted" role="status">{inputIssue}</p>}
      {!inputIssue && savedRecipeMeta !== null && phase.status !== "ready" && phase.status !== "loading" ? (
        <div
          className="flex flex-wrap items-center justify-between gap-2 rounded-sm border border-line bg-bg px-2 py-1.5 text-xs"
          data-testid="figure-saved-recipe"
        >
          <span className="text-muted">
            {`上次的绘图设置（${savedRecipeMeta.name}）`}
          </span>
          <button
            type="button"
            data-testid="figure-restore-recipe"
            className={BUTTON}
            disabled={busy}
            onClick={handleRestoreRecipe}
          >
            按上次设置重画
          </button>
        </div>
      ) : null}

      {recipeNotice === null ? null : (
        <p className="m-0 text-xs text-muted" role="status" data-testid="figure-recipe-notice">
          {recipeNotice}
        </p>
      )}

      {phase.status === "idle" && phase.staleNotice !== null ? (
        <p className="m-0 text-xs text-muted" role="status" data-testid="figure-stale">
          {phase.staleNotice}
        </p>
      ) : null}

      {phase.status === "loading" ? (
        <p className="m-0 text-xs text-muted" role="status" data-testid="figure-loading">
          正在绘图…
        </p>
      ) : null}

      {phase.status === "clarify" ? (
        <div className="flex flex-col gap-2 rounded-sm border border-line bg-bg p-2" data-testid="figure-clarify">
          <p className="m-0 text-sm text-ink">{phase.question}</p>
          {phase.hints.length > 0 ? (
            <div className="flex flex-wrap gap-1">
              {phase.hints.map((hint) => (
                <button
                  key={hint}
                  type="button"
                  className={BUTTON}
                  onClick={() => {
                    setIntent(hint);
                    requestGenerate(hint);
                  }}
                >
                  {hint}
                </button>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}

      {phase.status === "unsupported" ? (
        <div className="flex flex-col gap-1 rounded-sm border border-line bg-bg p-2" data-testid="figure-unsupported">
          <p className="m-0 text-sm text-ink">{phase.reason}</p>
          <p className="m-0 text-xs text-muted">{phase.suggestion}</p>
          <div className="mt-1 flex flex-wrap gap-2">
            <button type="button" className={BUTTON} onClick={handleFallback}>
              改为上传图片
            </button>
          </div>
        </div>
      ) : null}

      {phase.status === "error" ? (
        <div className="flex flex-wrap items-center gap-2 rounded-sm border border-danger bg-bg p-2" role="alert" data-testid="figure-error">
          <span className="min-w-0 flex-1 text-xs text-danger">{phase.message}</span>
          <button
            type="button"
            data-testid="figure-retry"
            className={BUTTON}
            onClick={() => {
              requestGenerate(intent);
            }}
          >
            重试
          </button>
          <button
            type="button"
            data-testid="figure-fallback-upload"
            className={BUTTON}
            onClick={handleFallback}
          >
            改为上传图片
          </button>
        </div>
      ) : null}

      {phase.status === "ready" ? (
        <ReadyCandidateView
          stem={stem}
          phase={phase}
          onChangeSpec={(spec) => {
            const next = updateDraftSpec(machineRef.current, spec);
            machineRef.current = next;
            setMachine(next);
          }}
          onChangeAlt={(alt) => {
            const next = updateDraftAlt(machineRef.current, alt);
            machineRef.current = next;
            setMachine(next);
          }}
          onChangeAnnotations={(annotations) => {
            const next = updateDraftAnnotations(machineRef.current, annotations);
            machineRef.current = next;
            setMachine(next);
          }}
          onRerender={requestRerender}
          onAdopt={handleAdopt}
          onKeepDifference={(checked) => {
            const next = setKeepDifference(machineRef.current, checked);
            machineRef.current = next;
            setMachine(next);
          }}
          onDiscard={() => {
            onDiscardBatch?.();
            const next = discardFigure(machineRef.current);
            machineRef.current = next;
            setMachine(next);
          }}
        />
      ) : null}
    </div>
  );
}

type ReadyPhase = Extract<FigureMachineState["phase"], { readonly status: "ready" }>;

function ReadyCandidateView({
  stem,
  phase,
  onChangeSpec,
  onChangeAlt,
  onChangeAnnotations,
  onRerender,
  onAdopt,
  onKeepDifference,
  onDiscard,
}: {
  readonly stem: string;
  readonly phase: ReadyPhase;
  readonly onChangeSpec: (spec: FigureSpec) => void;
  readonly onChangeAlt: (alt: string) => void;
  readonly onChangeAnnotations: (annotations: readonly FigureAnnotation[]) => void;
  readonly onRerender: () => void;
  readonly onAdopt: () => void;
  readonly onKeepDifference: (checked: boolean) => void;
  readonly onDiscard: () => void;
}): JSX.Element {
  const {
    candidate,
    rerendering,
    adopting,
    adoptError,
  } = phase;
  const { protected: locked, spec: draftSpec, alt: draftAlt, legend: draftLegend, annotations: draftAnnotations } =
    effectiveFigureDraft(stem, phase);
  const mismatch = plotMismatch(stem, draftSpec);
  const visibleLegend = draftLegend.filter(
    (item) => item.symbol.trim() !== "" || item.text.trim() !== "",
  );
  const specValidation = validateFigureSpec(draftSpec);
  const needsPreview = hasUnrenderedChanges(phase, stem);
  const busy = rerendering || adopting;
  const templateMeta = figureTemplateMetaOf(draftSpec);

  return (
    <div className="flex flex-col gap-2 border-t border-line pt-2" data-testid="figure-ready">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
        <div className="flex flex-wrap items-center gap-1.5">
          <span
            className="inline-flex items-center rounded-sm border border-line bg-bg px-1.5 py-0.5 text-xs font-medium text-ink"
            data-testid="figure-subject-badge"
          >
            {SUBJECT_LABELS[templateMeta.subject]}
          </span>
          <span data-testid="figure-template-label">{templateMeta.name}</span>
        </div>
        {candidate.source === "mock" || candidate.source === "replay" ? (
          <span data-testid="figure-source">{candidate.source === "mock" ? "演示" : "回放"}</span>
        ) : null}
      </div>

      {/* 科学配图以白底纸张容器展示，避免暗色模式下黑线图例对比度失真 */}
      <div className="rounded-sm border border-line bg-white p-2" data-testid="figure-preview-paper">
        <div className="relative mx-auto w-fit max-w-full" data-testid="figure-preview-stage">
          <img
            src={svgToDataUrl(candidate.svg)}
            alt={draftAlt.trim() === "" ? "AI 配图预览" : draftAlt}
            data-testid="figure-preview-img"
            className="block max-h-72 w-auto max-w-full object-contain"
          />
          {draftAnnotations.map((ann, idx) => {
            const text = ann.text.trim();
            if (text === "") return null;
            const translateX =
              ann.anchor === "start" ? "0%" : ann.anchor === "end" ? "-100%" : "-50%";
            return (
              <span
                key={`${String(idx)}-${text}`}
                data-testid={`figure-annotation-overlay-${String(idx)}`}
                style={{
                  left: `${String(ann.x * 100)}%`,
                  top: `${String(ann.y * 100)}%`,
                  transform: `translate(${translateX}, -50%)`,
                }}
                className={`pointer-events-none absolute max-w-[160px] truncate px-1.5 py-0.5 text-xs leading-tight text-[#111827] ${
                  ann.boxed !== false ? "rounded-sm border border-[#d8d6d0] bg-white/90" : ""
                }`}
              >
                {text}
              </span>
            );
          })}
        </div>
        {visibleLegend.length > 0 ? (
          <ul
            className="m-0 mt-2 flex list-none flex-wrap gap-x-4 gap-y-1 border-t border-line pt-2 text-xs text-[#111827]"
            data-testid="figure-legend"
          >
            {visibleLegend.map((item, index) => (
              <li key={`${item.symbol}-${String(index)}`}>
                <span className="font-medium">{item.symbol}</span>
                <span>{`：${item.text}`}</span>
              </li>
            ))}
          </ul>
        ) : null}
      </div>

      {/* 操作中才出现的提示放在控件下方，避免拖动时把整个画布推离指针。 */}
      <FigureTweakFields stem={stem} spec={draftSpec} disabled={busy} onChange={onChangeSpec} />

      {mismatch && (
        <p className="m-0 text-sm text-danger" role="alert" data-testid="figure-mismatch">
          {plotGuidance(mismatch)}
        </p>
      )}
      {mismatch && !needsPreview && specValidation.ok && (
        <label className="flex min-h-9 cursor-pointer items-center gap-2 text-sm text-ink">
          <input
            type="checkbox"
            data-testid="figure-keep-difference"
            disabled={busy}
            checked={phase.keepDifference ?? false}
            onChange={event => onKeepDifference(event.target.checked)}
          />
          我已核对，需要保留这处差异
        </label>
      )}
      {!mismatch && !needsPreview && candidate.warnings.length > 0 ? (
        <p className="m-0 text-xs text-muted" data-testid="figure-warnings">
          {candidate.warnings.map(figureWarning).join("；")}
        </p>
      ) : null}

      {locked ? (
        <p className="m-0 text-xs text-muted" data-testid="figure-protection">
          {draftSpec.templateId === "P06" && draftSpec.incidentOnly && draftSpec.hideIndices
            ? "图中只标入射条件。需要学生计算时，请在题干中补充折射率。"
            : draftSpec.templateId === "P06" && draftSpec.schematicRefraction
              ? "题目没有给全折射率，图中只示意折射方向。要标明折射角，请在题干中补充条件。"
              : draftSpec.templateId === "P06" && draftSpec.suppliedRay
                ? "已按补充条件绘制光路。题干未给出的折射率不会标在图中。"
                : `为避免透露答案，已隐藏图内提示。图片说明为“${draftAlt}”。`}
        </p>
      ) : <details
        className="rounded-sm border border-line bg-bg"
        data-testid="figure-annotations-details"
      >
        <summary className="cursor-pointer select-none px-2 py-1.5 text-xs font-medium text-muted hover:text-ink">
          {draftAnnotations.length > 0
            ? `图内文字标注（已添加 ${String(draftAnnotations.length)} 条）`
            : "添加图内文字"}
        </summary>
        <div className="border-t border-line p-2">
          <AnnotationsEditor
            annotations={draftAnnotations}
            disabled={busy}
            onChange={onChangeAnnotations}
          />
        </div>
      </details>}

      {!specValidation.ok ? (
        <p className="m-0 text-xs text-danger" role="alert" data-testid="figure-spec-error">
          {figureIssue(specValidation.errors[0])}
        </p>
      ) : null}

      {!locked && <label className="flex flex-col gap-1">
        <span className="text-xs text-muted">图片说明</span>
        <input
          type="text"
          data-testid="figure-alt"
          maxLength={LIMITS.optionTextMax}
          value={draftAlt}
          disabled={busy}
          className={INPUT}
          onChange={(event) => {
            onChangeAlt(event.target.value);
          }}
        />
      </label>}

      {adoptError === null ? null : (
        <p className="m-0 text-xs text-danger" role="alert" data-testid="figure-adopt-error">
          {adoptError}
        </p>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          data-testid="figure-rerender"
          className={BUTTON}
          disabled={busy || !specValidation.ok}
          onClick={onRerender}
        >
          {rerendering ? "更新中…" : "更新预览"}
        </button>
        <button
          type="button"
          data-testid="figure-adopt"
          className={PRIMARY_BUTTON}
          disabled={busy || needsPreview || !specValidation.ok || (!!mismatch && !phase.keepDifference)}
          onClick={onAdopt}
        >
          {adopting ? "正在保存图片…" : needsPreview ? "请先更新预览" : "采用配图"}
        </button>
        <button
          type="button"
          data-testid="figure-discard"
          className={BUTTON}
          disabled={adopting}
          onClick={onDiscard}
        >
          放弃
        </button>
      </div>
    </div>
  );
}

function AnnotationsEditor({
  annotations,
  disabled,
  onChange,
}: {
  readonly annotations: readonly FigureAnnotation[];
  readonly disabled: boolean;
  readonly onChange: (next: readonly FigureAnnotation[]) => void;
}): JSX.Element {
  const addAnnotation = (): void => {
    if (disabled || annotations.length >= ANNOTATION_LIMIT) return;
    const offset = (annotations.length % 5) * 0.12;
    onChange([
      ...annotations,
      {
        x: 0.5,
        y: Math.min(0.85, 0.16 + offset),
        text: "标注",
        anchor: "middle",
        boxed: true,
      },
    ]);
  };

  const updateAt = (index: number, patch: Partial<FigureAnnotation>): void => {
    onChange(
      annotations.map((ann, at) => (at === index ? { ...ann, ...patch } : ann)),
    );
  };

  const removeAt = (index: number): void => {
    onChange(annotations.filter((_, at) => at !== index));
  };

  return (
    <div className="flex flex-col gap-1.5" data-testid="figure-annotations-editor">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-muted">
          {`图内标注（${String(annotations.length)}/${String(ANNOTATION_LIMIT)}）`}
        </span>
        <button
          type="button"
          data-testid="figure-annotation-add"
          className={BUTTON}
          disabled={disabled || annotations.length >= ANNOTATION_LIMIT}
          onClick={addAnnotation}
        >
          + 添加标注
        </button>
      </div>
      {annotations.map((ann, index) => (
        <div
          key={`ann-${String(index)}`}
          className="grid grid-cols-[minmax(0,1fr)_4.5rem_4.5rem_auto] items-center gap-1.5"
          data-testid={`figure-annotation-row-${String(index)}`}
        >
          <input
            type="text"
            aria-label={`标注 ${String(index + 1)} 文案`}
            data-testid={`figure-annotation-text-${String(index)}`}
            maxLength={24}
            value={ann.text}
            disabled={disabled}
            placeholder="中文标注"
            className={INPUT}
            onChange={(event) => {
              updateAt(index, { text: event.target.value });
            }}
          />
          <input
            type="number"
            aria-label={`标注 ${String(index + 1)} 横坐标`}
            data-testid={`figure-annotation-x-${String(index)}`}
            min={0.02}
            max={0.98}
            step={0.02}
            value={ann.x}
            disabled={disabled}
            className={`${INPUT} tabular-nums`}
            onChange={(event) => {
              const parsed = Number(event.target.value);
              if (Number.isFinite(parsed)) {
                updateAt(index, { x: Math.min(0.98, Math.max(0.02, parsed)) });
              }
            }}
          />
          <input
            type="number"
            aria-label={`标注 ${String(index + 1)} 纵坐标`}
            data-testid={`figure-annotation-y-${String(index)}`}
            min={0.02}
            max={0.98}
            step={0.02}
            value={ann.y}
            disabled={disabled}
            className={`${INPUT} tabular-nums`}
            onChange={(event) => {
              const parsed = Number(event.target.value);
              if (Number.isFinite(parsed)) {
                updateAt(index, { y: Math.min(0.98, Math.max(0.02, parsed)) });
              }
            }}
          />
          <button
            type="button"
            data-testid={`figure-annotation-remove-${String(index)}`}
            className="min-h-[36px] rounded-sm border border-line bg-surface px-2 text-xs text-danger hover:border-danger disabled:opacity-50"
            disabled={disabled}
            onClick={() => {
              removeAt(index);
            }}
          >
            删除
          </button>
        </div>
      ))}
    </div>
  );
}
