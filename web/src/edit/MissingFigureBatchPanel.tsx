/**
 * P51 当前草稿缺图清单与有限批量候选面板（上限 5 题，候选全部留在教师端）。
 */

import { useEffect, useLayoutEffect, useRef, useState } from "react";

import { MathText } from "../render/Latex";
import type { TeacherApi } from "../api/teacher";
import {
  MAX_FIGURE_BATCH,
  defaultSelectedMissingFigureIds,
  runFigureBatch,
  figureBinding,
  validBatchResults,
  type BatchResults,
  type BatchItemResult,
  type MissingFigureItem,
} from "../figure/batch";

const BUTTON =
  "inline-flex min-h-[36px] items-center rounded-sm border border-line bg-surface px-2 text-sm text-ink transition-colors hover:border-accent hover:text-accent disabled:cursor-not-allowed disabled:opacity-50";

const PRIMARY_BUTTON =
  "inline-flex min-h-[36px] items-center rounded-sm bg-accent px-3 text-sm font-medium text-white transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50";

export interface MissingFigureBatchPanelProps {
  readonly formId: string;
  readonly baseVersionId: string;
  readonly missingItems: readonly MissingFigureItem[];
  readonly api: TeacherApi;
  readonly results: BatchResults;
  readonly revisionOf: (itemId: string) => number;
  readonly onResultsChange: (
    updater: (
      prev: BatchResults,
    ) => BatchResults,
  ) => void;
  readonly onSelectItem: (itemId: string) => void;
}

function statusBadge(
  running: boolean,
  result: BatchItemResult | undefined,
): { readonly label: string; readonly toneClass: string } {
  if (running) {
    return { label: "生成中…", toneClass: "border-accent text-accent" };
  }
  if (result === undefined) {
    return { label: "待生成", toneClass: "border-line text-muted" };
  }
  switch (result.status) {
    case "ready":
      return { label: "查看配图", toneClass: "border-success text-success" };
    case "clarify":
      return { label: "需补条件", toneClass: "border-line text-muted" };
    case "unsupported":
      return { label: "需上传", toneClass: "border-line text-muted" };
    case "error":
      return { label: "失败", toneClass: "border-danger text-danger" };
  }
}

const useContextEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

export function MissingFigureBatchPanel({
  formId,
  baseVersionId,
  missingItems,
  api,
  results,
  revisionOf,
  onResultsChange,
  onSelectItem,
}: MissingFigureBatchPanelProps): JSX.Element {
  const [open, setOpen] = useState(false);
  const [selectedIds, setSelectedIds] = useState<readonly string[]>(() =>
    defaultSelectedMissingFigureIds(missingItems),
  );
  const [running, setRunning] = useState(false);
  const [runningIds, setRunningIds] = useState<ReadonlySet<string>>(() => new Set());
  const abortRef = useRef<AbortController | null>(null);
  const aliveRef = useRef(true);
  const prevFormIdRef = useRef(formId);
  const hadMissingItemsRef = useRef(missingItems.length > 0);

  useContextEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
      abortRef.current?.abort();
    };
  }, []);

  const selectedSet = new Set(selectedIds);
  const targets = missingItems.filter(item => selectedSet.has(item.itemId)).slice(0, MAX_FIGURE_BATCH);
  const inputs = JSON.stringify(targets.map(item => figureBinding(formId, baseVersionId, item)).sort());

  useContextEffect(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    setRunning(false);
    setRunningIds(new Set());
  }, [formId, baseVersionId, inputs]);

  useEffect(() => {
    onResultsChange(prev => validBatchResults(prev, formId, baseVersionId, missingItems));
    const validIds = new Set(missingItems.map((item) => item.itemId));
    const formChanged = prevFormIdRef.current !== formId;
    const newlyPopulated = !hadMissingItemsRef.current && missingItems.length > 0;
    prevFormIdRef.current = formId;
    hadMissingItemsRef.current = missingItems.length > 0;

    if (formChanged || newlyPopulated) {
      setSelectedIds(defaultSelectedMissingFigureIds(missingItems));
      return;
    }

    setSelectedIds(prev => prev.every(id => validIds.has(id)) ? prev : prev.filter(id => validIds.has(id)));
  }, [formId, baseVersionId, missingItems, onResultsChange]);

  const toggleSelect = (itemId: string): void => {
    if (running) return;
    setSelectedIds((prev) => {
      if (prev.includes(itemId)) {
        return prev.filter((id) => id !== itemId);
      }
      if (prev.length >= MAX_FIGURE_BATCH) {
        return prev;
      }
      return [...prev, itemId];
    });
  };

  const handleRun = (): void => {
    if (running) return;
    if (targets.length === 0) return;

    const controller = new AbortController();
    abortRef.current = controller;
    setRunning(true);
    setRunningIds(new Set());

    void runFigureBatch({
      items: targets,
      revisionOf,
      formId,
      baseVersionId,
      generateFigure: api.generateFigure,
      signal: controller.signal,
      onProgress: (update) => {
        if (!aliveRef.current || controller.signal.aborted || abortRef.current !== controller) return;
        setRunningIds((prev) => {
          const next = new Set(prev);
          if (update.state === "running") {
            next.add(update.itemId);
          } else {
            next.delete(update.itemId);
          }
          return next;
        });
        if (update.state === "done" && update.result !== undefined) {
          const input = targets.find(item => item.itemId === update.itemId);
          if (!input) return;
          const result = { ...update.result, binding: figureBinding(formId, baseVersionId, input) };
          onResultsChange(prev => ({ ...prev, [update.itemId]: result }));
        }
      },
    }).finally(() => {
      if (!aliveRef.current || abortRef.current !== controller) return;
      abortRef.current = null;
      setRunning(false);
      setRunningIds(new Set());
    });
  };

  const handleCancel = (): void => {
    abortRef.current?.abort();
  };

  const readyCount = missingItems.filter((item) => results[item.itemId]?.status === "ready").length;

  return (
    <section
      aria-label="未配图的题目"
      data-testid="missing-figure-batch-panel"
      className="border-b border-line bg-surface"
    >
      <div className="mx-auto flex w-full max-w-5xl flex-wrap items-center gap-2 px-2 py-1.5">
        <button
          type="button"
          data-testid="missing-figure-batch-toggle"
          aria-expanded={open}
          className="inline-flex min-h-[36px] items-center gap-2 rounded-sm border border-line bg-bg px-2 text-xs font-medium text-ink transition-colors hover:border-accent hover:text-accent"
          onClick={() => {
            setOpen((prev) => !prev);
          }}
        >
          <span>{`未配图的题目（${String(missingItems.length)} 题）`}</span>
          <span className="text-muted">{open ? "收起" : "展开"}</span>
        </button>

        {readyCount > 0 ? (
          <span className="text-xs text-success" data-testid="missing-figure-ready-count">
            {`已备好 ${String(readyCount)} 题配图`}
          </span>
        ) : null}

        {open ? (
          <div className="ml-auto flex flex-wrap items-center gap-2">
            <span className="text-xs tabular-nums text-muted" data-testid="missing-figure-selected-count">
              {`已选 ${String(selectedIds.length)} / ${String(MAX_FIGURE_BATCH)}`}
            </span>
            {running ? (
              <button
                type="button"
                data-testid="missing-figure-batch-cancel"
                className={BUTTON}
                onClick={handleCancel}
              >
                取消生成
              </button>
            ) : (
              <button
                type="button"
                data-testid="missing-figure-batch-run"
                className={PRIMARY_BUTTON}
                disabled={missingItems.length === 0 || selectedIds.length === 0}
                onClick={handleRun}
              >
                批量绘图
              </button>
            )}
          </div>
        ) : null}
      </div>

      {open ? (
        <div className="mx-auto w-full max-w-5xl px-2 pb-2">
          {missingItems.length === 0 ? (
            <p className="m-0 text-xs text-muted" data-testid="missing-figure-empty">
              暂时没有可以补图的题目
            </p>
          ) : (
            <ul className="m-0 flex max-h-48 list-none flex-col gap-1 overflow-y-auto p-0">
              {missingItems.map((item) => {
                const checked = selectedSet.has(item.itemId);
                const disabledCheck = running || (!checked && selectedIds.length >= MAX_FIGURE_BATCH);
                const badge = statusBadge(runningIds.has(item.itemId), results[item.itemId]);
                return (
                  <li
                    key={item.itemId}
                    data-testid={`missing-figure-row-${item.itemId}`}
                    className="flex items-center gap-2 rounded-sm border border-line bg-bg px-2 py-1"
                  >
                    <input
                      type="checkbox"
                      aria-label={`选择第 ${String(item.ordinal)} 题`}
                      data-testid={`missing-figure-check-${item.itemId}`}
                      checked={checked}
                      disabled={disabledCheck}
                      className="h-4 w-4 shrink-0 accent-[var(--color-accent)]"
                      onChange={() => {
                        toggleSelect(item.itemId);
                      }}
                    />
                    <button
                      type="button"
                      data-testid={`missing-figure-jump-${item.itemId}`}
                      className="min-w-0 flex-1 truncate text-left text-xs text-ink hover:text-accent"
                      title={item.eligibilityReason}
                      onClick={() => {
                        onSelectItem(item.itemId);
                      }}
                    >
                      第 {item.ordinal} 题 · <MathText text={item.stem} />
                    </button>
                    {item.recommended ? (
                      <span
                        data-testid={`missing-figure-recommended-${item.itemId}`}
                        className="shrink-0 rounded-sm border border-accent px-1 py-0.5 text-[11px] text-accent"
                      >
                        建议配图
                      </span>
                    ) : null}
                    <button
                      type="button"
                      data-testid={`missing-figure-status-${item.itemId}`}
                      className={`shrink-0 rounded-sm border px-1.5 py-0.5 text-xs ${badge.toneClass}`}
                      onClick={() => {
                        onSelectItem(item.itemId);
                      }}
                    >
                      {badge.label}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      ) : null}
    </section>
  );
}
