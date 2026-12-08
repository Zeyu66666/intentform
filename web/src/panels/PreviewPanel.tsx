/**
 * 中栏：实时预览（分节 + 题目卡片流），带 `edit` / `fill` 两态切换。
 *
 * `edit` 用 `EditField`（答案、解析、分值、bloom、知识点都在）；
 * `fill` 用 `FillField`（只有作答控件）。切换只是换注册表，不是换一个布尔开关，
 * 所以"学生视角"不可能因为某个 props 传错而漏出答案。
 */

import { useMemo, useState } from "react";

import {
  ERROR_HINTS,
  resolveBlueprintItemBindings,
  type BlueprintItemMismatch,
  type FormBlueprint,
  type FormItem,
  type Objective,
  type RewriteExplanationResponse,
} from "@intentform/schema";

import type { ApiResult } from "../api/http";
import {
  figureContentSignatureOf,
  hasUnresolvedPositionGapFromErrors,
  type PreviewFigureEntry,
} from "../figure/auto-preview";
import { svgToDataUrl } from "../figure/rasterize";
import {
  assessPreviewMaterialStatus,
  summarizeBlueprintDiff,
  type PreviewMaterialNotice,
} from "./blueprint-compare";
import { GeneratedItemEditor } from "./GeneratedItemEditor";
import {
  extractDisputes,
  formatSuggestedAnswer,
  type DisputeNotice,
} from "./verify-dispute";

import { MathText } from "../render/Latex";
import { EditField, FillField } from "../render/FieldRegistry";
import type { FieldErrorEntry, FieldEntry, RunStatus } from "../stream/generate-machine";

export type PreviewMode = "edit" | "fill";

export type ExplanationSyncStatus =
  | { readonly status: "loading" }
  | { readonly status: "fallback"; readonly message: string }
  | { readonly status: "error"; readonly message: string };

export interface PreviewPanelProps {
  readonly fields: readonly FieldEntry[];
  readonly errors: ReadonlyMap<number, FieldErrorEntry>;
  readonly mode: PreviewMode;
  readonly status: RunStatus;
  readonly objectives: readonly Objective[];
  readonly onModeChange: (mode: PreviewMode) => void;
  /** 发布前就地改题：只有教师视角可编辑。 */
  readonly onFieldChange?: (item: FormItem) => void;
  /** P45 答案独立核对：未解决的争议（按题目 id 索引）。 */
  readonly disputes?: ReadonlyMap<string, DisputeNotice>;
  readonly onAcceptDispute?: (notice: DisputeNotice) => void;
  readonly onKeepDispute?: (id: string) => void;
  /** #3 采纳模型答案后的异步解析更新状态（仅教师视角展示）。 */
  readonly explanationSync?: Readonly<Record<string, ExplanationSyncStatus>>;
  /** #3 父级持久化的每题解析对应答案基线（收起再展开不丢过期提示）。 */
  readonly explanationBaselines?: Readonly<Record<string, string | null>>;
  readonly onExplanationBaselineChange?: (itemId: string, baselineSig: string | null) => void;
  /** #3 教师手动改答案后的一键重写解析回调。 */
  readonly onRewriteExplanation?: (item: FormItem) => Promise<ApiResult<RewriteExplanationResponse>>;
  /** #5 生成完成后的自动预览配图状态（按题目 id 索引）。 */
  readonly previewFigures?: Readonly<Record<string, PreviewFigureEntry>>;
  readonly onRegenerateFigure?: (item: FormItem) => void;
  readonly onRemoveFigure?: (itemId: string) => void;
  /** N-13 蓝图对照：仅教师视角且生成完成时渲染顶部对照栏。 */
  readonly blueprint?: FormBlueprint | null;
}

const MODE_LABEL: Record<PreviewMode, string> = {
  edit: "教师视角",
  fill: "学生视角",
};

const EMPTY_RESOLVED_IDS: ReadonlySet<string> = new Set();

export function PreviewPanel({
  fields,
  errors,
  mode,
  status,
  objectives,
  onModeChange,
  onFieldChange,
  disputes,
  onAcceptDispute,
  onKeepDispute,
  explanationSync,
  explanationBaselines,
  onExplanationBaselineChange,
  onRewriteExplanation,
  previewFigures,
  onRegenerateFigure,
  onRemoveFigure,
  blueprint,
}: PreviewPanelProps): JSX.Element {
  const [editingId, setEditingId] = useState<string | null>(null);
  const effectiveDisputes = useMemo(
    () => disputes ?? extractDisputes(fields, errors, EMPTY_RESOLVED_IDS),
    [disputes, fields, errors],
  );
  // N-13：只在完成态 + 教师视角 + 有蓝图时对照；学生视角（fill）严禁展示蓝图与标准答案线索。
  const blueprintDiff = useMemo(() => {
    if (status !== "done" || mode !== "edit" || blueprint === undefined || blueprint === null) {
      return null;
    }
    return summarizeBlueprintDiff(
      blueprint,
      fields.map((entry) => entry.node),
    );
  }, [status, mode, blueprint, fields]);
  const hasUnresolvedPositionGap = useMemo(
    () => hasUnresolvedPositionGapFromErrors(errors),
    [errors],
  );
  const itemBindingById = useMemo(
    () =>
      resolveBlueprintItemBindings(
        fields.map((entry) => entry.node),
        blueprint,
        { hasUnresolvedPositionGap },
      ),
    [fields, blueprint, hasUnresolvedPositionGap],
  );
  const itemMismatchById = useMemo(() => {
    const map = new Map<string, BlueprintItemMismatch>();
    for (const entry of blueprintDiff?.deviation.itemMismatches ?? []) {
      if (!entry.missing && entry.itemId !== "") {
        map.set(entry.itemId, entry);
      }
    }
    return map;
  }, [blueprintDiff]);
  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex flex-wrap items-center gap-2 border-b border-line px-2 py-1">
        <h2 className="m-0 text-lg font-semibold">预览</h2>
        <span className="text-xs text-muted">{fields.length} 个节点</span>

        <div
          role="group"
          aria-label="预览视角"
          className="ml-auto flex overflow-hidden rounded-sm border border-line"
        >
          {(["edit", "fill"] as const).map((value) => {
            const active = mode === value;
            return (
              <button
                key={value}
                type="button"
                aria-pressed={active}
                onClick={() => {
                  onModeChange(value);
                }}
                className={`px-2 py-1 text-xs ${
                  active ? "bg-accent text-white" : "bg-surface text-muted hover:text-accent"
                }`}
              >
                {MODE_LABEL[value]}
              </button>
            );
          })}
        </div>
      </header>

      {blueprintDiff === null ? null : (
        <section
          data-testid="blueprint-compare"
          aria-label="蓝图对照"
          className="flex flex-wrap items-center gap-1.5 border-b border-line bg-bg px-2 py-1.5 text-xs"
        >
          <span
            className={`rounded-sm border px-1.5 py-0.5 font-medium ${
              blueprintDiff.isExact
                ? "border-success text-success"
                : "border-danger text-danger"
            }`}
          >
            {blueprintDiff.isExact ? "蓝图对齐" : "蓝图有偏差"}
          </span>
          {blueprintDiff.items.map((item) => (
            <span
              key={item.key}
              data-testid={`blueprint-compare-${item.key}`}
              className={`rounded-sm border bg-surface px-1.5 py-0.5 ${
                item.ok ? "border-line text-ink" : "border-danger text-danger"
              }`}
            >
              <span className="text-muted">{`${item.label}：`}</span>
              <span className="font-medium">{item.summary}</span>
            </span>
          ))}
        </section>
      )}

      {/* aria-live：逐字段追加时屏幕阅读器能跟上，而不是等整张表单生成完。 */}
      <div
        aria-live="polite"
        aria-busy={status === "streaming"}
        className="min-h-0 flex-1 overflow-y-auto px-2 py-2"
      >
        {fields.length === 0 ? (
          <p className="text-sm text-muted">暂无题目</p>
        ) : (
          <div className="flex flex-col gap-2">
            {fields.map((entry) => {
              const error = errors.get(entry.index);
              const nonDisputeCodes =
                error === undefined ? [] : error.codes.filter((code) => code !== "E_ANSWER_DISPUTED");
              const hasGenericError = nonDisputeCodes.length > 0;
              // 学生视角（fill）绝不渲染核对争议、建议答案、解析同步状态或复核提示。
              const dispute = mode === "edit" ? effectiveDisputes.get(entry.node.id) : undefined;
              const syncNotice = mode === "edit" ? explanationSync?.[entry.node.id] : undefined;
              const hasBaseline =
                explanationBaselines !== undefined &&
                Object.hasOwn(explanationBaselines, entry.node.id);
              const explanationBaseline = hasBaseline
                ? explanationBaselines[entry.node.id]
                : undefined;
              const itemMismatch = mode === "edit" ? itemMismatchById.get(entry.node.id) : undefined;
              const itemBinding = itemBindingById.get(entry.node.id);
              const matchedSpec = itemBinding?.matched === true ? itemBinding.spec : undefined;
              const rawPreviewFigure = previewFigures?.[entry.node.id];
              const expectedFigureSig = figureContentSignatureOf(entry.node, matchedSpec);
              const previewFigure =
                rawPreviewFigure !== undefined &&
                rawPreviewFigure.status !== "removed" &&
                rawPreviewFigure.contentSignature !== undefined &&
                rawPreviewFigure.contentSignature !== expectedFigureSig
                  ? undefined
                  : rawPreviewFigure;
              const materialNotice: PreviewMaterialNotice | null =
                mode === "edit"
                  ? assessPreviewMaterialStatus(entry.node, itemBinding?.spec, previewFigure, {
                      specMatched: itemBinding?.matched ?? true,
                      ...(itemBinding === undefined ? {} : { conflicts: itemBinding.conflicts }),
                    })
                  : null;
              const borderClass = hasGenericError
                ? "rounded-md border border-danger p-1"
                : dispute !== undefined
                  ? "rounded-md border border-accent p-1"
                  : undefined;

              return (
                <div key={entry.node.id} className={borderClass}>
                  {itemMismatch === undefined ? null : (
                    <p
                      data-testid={`blueprint-item-mismatch-${entry.node.id}`}
                      className="mb-1 m-0 rounded-sm border border-danger bg-bg px-2 py-1 text-xs text-danger"
                    >
                      {`第 ${String(itemMismatch.number)} 题（${itemMismatch.itemId}）与蓝图偏差：${itemMismatch.reasons.join("；")}`}
                    </p>
                  )}
                  {materialNotice === null ? null : (
                    <div
                      data-testid={`preview-material-status-${entry.node.id}`}
                      className={`mb-1 flex flex-wrap items-center gap-2 rounded-sm border bg-bg px-2 py-1 text-xs ${
                        materialNotice.tone === "missing"
                          ? "border-danger text-danger"
                          : materialNotice.tone === "ok"
                            ? "border-success text-success"
                            : "border-line text-muted"
                      }`}
                    >
                      <span>{materialNotice.label}</span>
                      {status === "done" && materialNotice.needsFigureAction && onRegenerateFigure !== undefined ? (
                        <button
                          type="button"
                          data-testid={`preview-material-generate-${entry.node.id}`}
                          onClick={() => {
                            onRegenerateFigure(entry.node);
                          }}
                          className="rounded-sm border border-line bg-surface px-2 py-0.5 text-xs text-ink hover:border-accent hover:text-accent"
                        >
                          生成配图
                        </button>
                      ) : null}
                    </div>
                  )}
                  {hasGenericError ? (
                    <div className="mb-1">
                      <p className="m-0 text-xs text-danger">
                        第 {entry.index + 1} 项校验未通过：{nonDisputeCodes.join("、")}
                      </p>
                      {/* 错误码不是给人看的：跟时间线一样带出固定修复文案。 */}
                      <p className="m-0 text-xs text-muted">
                        {nonDisputeCodes.map((code) => ERROR_HINTS[code]).join(" ")}
                      </p>
                    </div>
                  ) : null}
                  {dispute === undefined ? null : (
                    <div
                      data-testid={`dispute-card-${entry.node.id}`}
                      className="mb-1 flex flex-col gap-1 rounded-sm border border-accent bg-bg p-2"
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="rounded-sm border border-accent px-[6px] py-[1px] text-xs font-medium text-accent">
                          待复核
                        </span>
                        <span className="text-sm text-ink">
                          模型建议答案：<MathText text={formatSuggestedAnswer(dispute.item, dispute.payload)} />
                        </span>
                      </div>
                      {dispute.payload.reason === undefined || dispute.payload.reason.trim() === "" ? null : (
                        <p className="m-0 text-xs text-muted">
                          <MathText text={dispute.payload.reason} />
                        </p>
                      )}
                      <div className="flex flex-wrap gap-1">
                        <button
                          type="button"
                          data-testid={`dispute-accept-${entry.node.id}`}
                          onClick={() => {
                            if (editingId === entry.node.id) setEditingId(null);
                            onAcceptDispute?.(dispute);
                          }}
                          className="rounded-sm bg-accent px-2 py-1 text-xs font-medium text-white hover:opacity-90"
                        >
                          采纳模型答案
                        </button>
                        <button
                          type="button"
                          data-testid={`dispute-keep-${entry.node.id}`}
                          onClick={() => {
                            onKeepDispute?.(entry.node.id);
                          }}
                          className="rounded-sm border border-line bg-surface px-2 py-1 text-xs text-muted hover:border-accent hover:text-accent"
                        >
                          保留原答案
                        </button>
                      </div>
                    </div>
                  )}
                  {syncNotice === undefined ? null : (
                    <p
                      data-testid={`explanation-sync-${entry.node.id}`}
                      role={syncNotice.status === "error" ? "alert" : "status"}
                      className={`mb-1 m-0 rounded-sm border px-2 py-1 text-xs ${
                        syncNotice.status === "error"
                          ? "border-danger bg-bg text-danger"
                          : "border-line bg-bg text-muted"
                      }`}
                    >
                      {syncNotice.status === "loading"
                        ? "正在按新答案更新解析…"
                        : syncNotice.message}
                    </p>
                  )}
                  <ItemView
                    item={entry.node}
                    mode={mode}
                    objectives={objectives}
                    editing={editingId === entry.node.id}
                    onToggleEdit={
                      onFieldChange === undefined || mode !== "edit"
                        ? undefined
                        : () => {
                            setEditingId((current) => (current === entry.node.id ? null : entry.node.id));
                          }
                    }
                    {...(onFieldChange === undefined ? {} : { onFieldChange })}
                    {...(onRewriteExplanation === undefined ? {} : { onRewriteExplanation })}
                    {...(syncNotice === undefined ? {} : { explanationSync: syncNotice })}
                    {...(explanationBaseline === undefined ? {} : { explanationBaseline })}
                    {...(onExplanationBaselineChange === undefined
                      ? {}
                      : {
                          onExplanationBaselineChange: (sig: string | null) => {
                            onExplanationBaselineChange(entry.node.id, sig);
                          },
                        })}
                    {...(previewFigure === undefined ? {} : { previewFigure })}
                    {...(onRegenerateFigure === undefined ? {} : { onRegenerateFigure })}
                    {...(onRemoveFigure === undefined ? {} : { onRemoveFigure })}
                  />
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

function PreviewFigureBlock({
  item,
  mode,
  entry,
  onRegenerate,
  onRemove,
}: {
  readonly item: FormItem;
  readonly mode: PreviewMode;
  readonly entry: PreviewFigureEntry | undefined;
  readonly onRegenerate?: (item: FormItem) => void;
  readonly onRemove?: (itemId: string) => void;
}): JSX.Element | null {
  if (entry === undefined || entry.status === "removed" || item.image !== undefined) {
    return null;
  }

  // 学生视角仅渲染干净白底配图图像，绝不渲染教师操作按钮、加载/失败提示或元信息。
  if (mode !== "edit") {
    if (entry.status !== "ready") return null;
    return (
      <div
        data-testid={`preview-figure-image-${item.id}`}
        className="my-2 rounded-sm border border-line bg-white p-2"
      >
        <img
          src={svgToDataUrl(entry.candidate.svg)}
          alt={entry.candidate.alt.trim() === "" ? "题目配图" : entry.candidate.alt}
          className="mx-auto block max-h-72 w-auto max-w-full object-contain"
        />
      </div>
    );
  }

  if (entry.status === "loading") {
    return (
      <p
        data-testid={`preview-figure-loading-${item.id}`}
        role="status"
        className="my-1 text-xs text-muted"
      >
        正在自动生成配图…
      </p>
    );
  }

  if (entry.status === "failed") {
    return (
      <div
        data-testid={`preview-figure-error-${item.id}`}
        className="my-1 flex flex-wrap items-center gap-2 rounded-sm border border-line bg-bg px-2 py-1 text-xs text-muted"
      >
        <span>{`自动配图未生成：${entry.message}`}</span>
        {onRegenerate === undefined ? null : (
          <button
            type="button"
            data-testid={`preview-figure-regenerate-${item.id}`}
            onClick={() => {
              onRegenerate(item);
            }}
            className="rounded-sm border border-line bg-surface px-2 py-0.5 text-xs text-ink hover:border-accent hover:text-accent"
          >
            重试配图
          </button>
        )}
      </div>
    );
  }

  return (
    <div
      data-testid={`preview-figure-card-${item.id}`}
      className="my-2 flex flex-col gap-1.5 rounded-sm border border-line bg-bg p-2"
    >
      <div
        data-testid={`preview-figure-image-${item.id}`}
        className="rounded-sm border border-line bg-white p-2"
      >
        <img
          src={svgToDataUrl(entry.candidate.svg)}
          alt={entry.candidate.alt.trim() === "" ? "题目配图" : entry.candidate.alt}
          className="mx-auto block max-h-72 w-auto max-w-full object-contain"
        />
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        {onRegenerate === undefined ? null : (
          <button
            type="button"
            data-testid={`preview-figure-regenerate-${item.id}`}
            onClick={() => {
              onRegenerate(item);
            }}
            className="rounded-sm border border-line bg-surface px-2 py-1 text-xs text-ink hover:border-accent hover:text-accent"
          >
            重新生成
          </button>
        )}
        {onRemove === undefined ? null : (
          <button
            type="button"
            data-testid={`preview-figure-remove-${item.id}`}
            onClick={() => {
              onRemove(item.id);
            }}
            className="rounded-sm border border-line bg-surface px-2 py-1 text-xs text-muted hover:border-danger hover:text-danger"
          >
            移除配图
          </button>
        )}
      </div>
    </div>
  );
}

function ItemView({
  item,
  mode,
  objectives,
  editing,
  onToggleEdit,
  onFieldChange,
  onRewriteExplanation,
  explanationSync,
  explanationBaseline,
  onExplanationBaselineChange,
  previewFigure,
  onRegenerateFigure,
  onRemoveFigure,
}: {
  readonly item: FormItem;
  readonly mode: PreviewMode;
  readonly objectives: readonly Objective[];
  readonly editing: boolean;
  readonly onToggleEdit?: (() => void) | undefined;
  readonly onFieldChange?: (item: FormItem) => void;
  readonly onRewriteExplanation?: (item: FormItem) => Promise<ApiResult<RewriteExplanationResponse>>;
  readonly explanationSync?: ExplanationSyncStatus;
  readonly explanationBaseline?: string | null;
  readonly onExplanationBaselineChange?: (baselineSig: string | null) => void;
  readonly previewFigure?: PreviewFigureEntry;
  readonly onRegenerateFigure?: (item: FormItem) => void;
  readonly onRemoveFigure?: (itemId: string) => void;
}): JSX.Element {
  const figureNode = (
    <PreviewFigureBlock
      item={item}
      mode={mode}
      entry={previewFigure}
      {...(onRegenerateFigure === undefined ? {} : { onRegenerate: onRegenerateFigure })}
      {...(onRemoveFigure === undefined ? {} : { onRemove: onRemoveFigure })}
    />
  );

  // 两态各自走自己的注册表：这里没有 `if (mode === "fill") hideAnswer()` 之类的分支。
  if (mode !== "edit") return <FillField item={item} figureSlot={figureNode} />;
  return (
    <div className="flex flex-col gap-1">
      {onToggleEdit === undefined ? null : (
        <button
          type="button"
          data-testid={`preview-edit-${item.id}`}
          className="w-fit rounded-sm border border-line px-2 py-1 text-xs text-muted hover:border-accent hover:text-accent"
          onClick={onToggleEdit}
        >
          {editing ? "收起编辑" : "编辑这题"}
        </button>
      )}
      {editing && onFieldChange !== undefined ? (
        <GeneratedItemEditor
          item={item}
          objectives={objectives}
          onChange={onFieldChange}
          {...(onRewriteExplanation === undefined ? {} : { onRewriteExplanation })}
          {...(explanationSync === undefined ? {} : { explanationSync })}
          {...(explanationBaseline === undefined ? {} : { explanationBaseline })}
          {...(onExplanationBaselineChange === undefined ? {} : { onExplanationBaselineChange })}
        />
      ) : (
        <EditField item={item} figureSlot={figureNode} />
      )}
    </div>
  );
}
