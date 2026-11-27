/**
 * P49 AI 学科配图面板：意图输入 / 四态反馈 / 轻调重绘 / CSP 安全预览 / PNG 光栅化采用。
 */

import { useEffect, useRef, useState } from "react";

import {
  FIGURE_TEMPLATE_META,
  LIMITS,
  validateFigureSpec,
  type ChoiceOption,
  type FigureGenerateRequest,
  type FigureSpec,
  type FigureSubject,
  type ItemImage,
} from "@intentform/schema";

import type { TeacherApi } from "../api/teacher";
import {
  createInitialFigureState,
  discardFigure,
  finishAdoptingFailure,
  finishAdoptingSuccess,
  isRequestCurrent,
  receiveFigureOutcome,
  startAdopting,
  startFigureRequest,
  syncFigureContext,
  updateDraftAlt,
  updateDraftSpec,
  type FigureMachineState,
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
}: FigurePanelProps): JSX.Element {
  const [intent, setIntent] = useState("");
  const [machine, setMachine] = useState<FigureMachineState>(() =>
    createInitialFigureState(itemId, stem),
  );
  const machineRef = useRef(machine);
  machineRef.current = machine;

  const aliveRef = useRef(true);
  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  useEffect(() => {
    const synced = syncFigureContext(machineRef.current, itemId, stem);
    if (synced !== machineRef.current) {
      machineRef.current = synced;
      setMachine(synced);
    }
  }, [itemId, stem]);

  const phase = machine.phase;
  const busy =
    phase.status === "loading" ||
    (phase.status === "ready" && (phase.rerendering || phase.adopting));

  const requestGenerate = (intentText: string): void => {
    if (busy) return;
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

    void api.generateFigure(formId, request).then((outcome) => {
      if (!aliveRef.current) return;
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

    const trimmedAlt = currentPhase.draftAlt.trim();
    const started = startFigureRequest(machineRef.current, intent.trim(), "rerender");
    machineRef.current = started.state;
    setMachine(started.state);

    const request: FigureGenerateRequest = {
      baseVersionId,
      itemId,
      specOverride: currentPhase.draftSpec,
      ...(trimmedAlt === "" ? {} : { altOverride: trimmedAlt.slice(0, LIMITS.optionTextMax) }),
      legendOverride: [...currentPhase.draftLegend],
      ...buildOverrides(stem, options),
    };

    void api.generateFigure(formId, request).then((outcome) => {
      if (!aliveRef.current) return;
      const next = receiveFigureOutcome(machineRef.current, started.requestId, outcome);
      machineRef.current = next;
      setMachine(next);
    });
  };

  const handleAdopt = (): void => {
    const currentPhase = machineRef.current.phase;
    if (currentPhase.status !== "ready") return;
    const started = startAdopting(machineRef.current);
    if (started === null) return;
    machineRef.current = started.state;
    setMachine(started.state);

    const { candidate, draftAlt, draftLegend } = currentPhase;
    const filename = `figure-${candidate.templateId.toLowerCase()}.png`;

    void (async () => {
      try {
        const pngFile = await rasterizeFigureToPng({
          svg: candidate.svg,
          width: candidate.width,
          height: candidate.height,
          legend: draftLegend,
          filename,
        });
        if (!aliveRef.current || !isRequestCurrent(machineRef.current, started.requestId)) {
          return;
        }
        const upload = await api.uploadAsset(formId, pngFile);
        if (!aliveRef.current) return;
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
          const alt = draftAlt.trim().slice(0, LIMITS.optionTextMax);
          onImage({ assetId: upload.data.assetId, ...(alt === "" ? {} : { alt }) });
        }
      } catch (err: unknown) {
        if (!aliveRef.current) return;
        const message = err instanceof Error ? err.message : "配图导出失败，请重试";
        const next = finishAdoptingFailure(machineRef.current, started.requestId, message);
        machineRef.current = next;
        setMachine(next);
      }
    })();
  };

  const handleFallback = (): void => {
    const reset = discardFigure(machineRef.current);
    machineRef.current = reset;
    setMachine(reset);
    onFallbackUpload?.();
  };

  return (
    <div className="flex flex-col gap-2 rounded-sm border border-line bg-surface p-2" data-testid="figure-panel">
      <div className="flex flex-wrap items-center gap-2">
        <label className="min-w-0 flex-1">
          <span className="sr-only">配图补充意图</span>
          <input
            type="text"
            data-testid="figure-intent"
            value={intent}
            maxLength={300}
            disabled={busy}
            placeholder="补充配图要求（可选，如：标出顶点与对称轴）"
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
          disabled={busy}
          onClick={() => {
            requestGenerate(intent);
          }}
        >
          {phase.status === "loading" ? "生成中…" : "AI 生成配图"}
        </button>
        {currentImage === null ? null : (
          <span className="text-xs text-muted" data-testid="figure-replace-hint">
            当前已配图，采用新图后将替换
          </span>
        )}
      </div>

      {phase.status === "idle" && phase.staleNotice !== null ? (
        <p className="m-0 text-xs text-muted" role="status" data-testid="figure-stale">
          {phase.staleNotice}
        </p>
      ) : null}

      {phase.status === "loading" ? (
        <p className="m-0 text-xs text-muted" role="status" data-testid="figure-loading">
          正在生成学科配图…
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
              退回手工上传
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
            退回手工上传
          </button>
        </div>
      ) : null}

      {phase.status === "ready" ? (
        <ReadyCandidateView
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
          onRerender={requestRerender}
          onAdopt={handleAdopt}
          onDiscard={() => {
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
  phase,
  onChangeSpec,
  onChangeAlt,
  onRerender,
  onAdopt,
  onDiscard,
}: {
  readonly phase: ReadyPhase;
  readonly onChangeSpec: (spec: FigureSpec) => void;
  readonly onChangeAlt: (alt: string) => void;
  readonly onRerender: () => void;
  readonly onAdopt: () => void;
  readonly onDiscard: () => void;
}): JSX.Element {
  const { candidate, draftSpec, draftAlt, draftLegend, rerendering, adopting, adoptError } = phase;
  const specValidation = validateFigureSpec(draftSpec);
  const busy = rerendering || adopting;
  const templateMeta = FIGURE_TEMPLATE_META[draftSpec.templateId];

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
          <span data-testid="figure-template-label">{`${templateMeta.id} · ${templateMeta.name}`}</span>
        </div>
        {candidate.source === "mock" || candidate.source === "replay" ? (
          <span data-testid="figure-source">{candidate.source === "mock" ? "演示" : "回放"}</span>
        ) : null}
      </div>

      {/* 科学配图以白底纸张容器展示，避免暗色模式下黑线图例对比度失真 */}
      <div className="rounded-sm border border-line bg-white p-2" data-testid="figure-preview-paper">
        <img
          src={svgToDataUrl(candidate.svg)}
          alt={draftAlt.trim() === "" ? "AI 配图预览" : draftAlt}
          data-testid="figure-preview-img"
          className="mx-auto block max-h-72 w-auto max-w-full object-contain"
        />
        {draftLegend.length > 0 ? (
          <ul
            className="m-0 mt-2 flex list-none flex-wrap gap-x-4 gap-y-1 border-t border-line pt-2 text-xs text-[#111827]"
            data-testid="figure-legend"
          >
            {draftLegend.map((item, index) => (
              <li key={`${item.symbol}-${String(index)}`}>
                <span className="font-medium">{item.symbol}</span>
                <span>{`：${item.text}`}</span>
              </li>
            ))}
          </ul>
        ) : null}
      </div>

      {candidate.warnings.length > 0 ? (
        <p className="m-0 text-xs text-muted" data-testid="figure-warnings">
          {candidate.warnings.join("；")}
        </p>
      ) : null}

      <FigureTweakFields spec={draftSpec} disabled={busy} onChange={onChangeSpec} />

      {!specValidation.ok ? (
        <p className="m-0 text-xs text-danger" role="alert" data-testid="figure-spec-error">
          {specValidation.errors[0]?.message ?? "参数超出有效范围"}
        </p>
      ) : null}

      <label className="flex flex-col gap-1">
        <span className="text-xs text-muted">替代文本（alt）</span>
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
      </label>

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
          disabled={busy}
          onClick={onAdopt}
        >
          {adopting ? "导出上传中…" : "采用配图"}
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
