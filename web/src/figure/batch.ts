/**
 * P51 当前草稿缺图清单检测与有界可取消批量候选生成器（上限 5 题）。
 */

import {
  LIMITS,
  assertNever,
  assessItemFigureEligibility,
  type ChoiceOption,
  type FigureGenerateRequest,
  type FigureGenerateResponse,
  type FormItem,
  type ItemImage,
} from "@intentform/schema";

import { describeFailure } from "../api/failures";
import type { ApiResult } from "../api/http";
import { figureInputIssue } from "./figure-input";
import type { ReadyFigureCandidate } from "./figure-state";

export const MAX_FIGURE_BATCH = 5 as const;
export const DEFAULT_FIGURE_BATCH_CONCURRENCY = 2 as const;

export interface MissingFigureItem {
  readonly itemId: string;
  readonly ordinal: number;
  readonly stem: string;
  readonly options?: readonly ChoiceOption[];
  /** 是否经 `assessItemFigureEligibility` 判定为建议自动配图题（#5）。 */
  readonly recommended: boolean;
  readonly eligibilityReason: string;
}

export type BatchItemResult =
  | {
      readonly status: "ready";
      readonly candidate: ReadyFigureCandidate;
    }
  | {
      readonly status: "clarify";
      readonly question: string;
      readonly hints: readonly string[];
    }
  | {
      readonly status: "unsupported";
      readonly reason: string;
      readonly suggestion: string;
    }
  | {
      readonly status: "error";
      readonly message: string;
    };

export type BoundBatchResult = BatchItemResult & { readonly binding: string };
export type BatchResults = Readonly<Record<string, BoundBatchResult>>;

/** 题号、分数变化不影响图形。题干、选项、所属试卷和版本必须与请求一致。 */
export function figureBinding(formId: string, version: string, item: MissingFigureItem): string {
  return JSON.stringify([formId, version, item.itemId, item.stem, item.options?.map(o => [o.id, o.text])]);
}

export function validBatchResults(
  results: BatchResults, formId: string, version: string, items: readonly MissingFigureItem[],
): BatchResults {
  const entries = Object.entries(results);
  if (!entries.length) return results;
  const current = new Map(items.map(item => [item.itemId, item]));
  const valid = entries.filter(([id, result]) => {
    const item = current.get(id);
    return item !== undefined && result.binding === figureBinding(formId, version, item);
  });
  return valid.length === entries.length ? results : Object.fromEntries(valid);
}

export interface BatchProgressUpdate {
  readonly itemId: string;
  readonly state: "running" | "done";
  readonly result?: BatchItemResult;
}

export interface RunFigureBatchOptions {
  readonly items: readonly MissingFigureItem[];
  readonly formId: string;
  readonly baseVersionId: string;
  readonly generateFigure: (
    formId: string,
    request: FigureGenerateRequest,
    signal?: AbortSignal,
  ) => Promise<ApiResult<FigureGenerateResponse>>;
  readonly signal?: AbortSignal;
  readonly concurrency?: number;
  readonly revisionOf?: (itemId: string) => number;
  readonly onProgress?: (update: BatchProgressUpdate) => void;
}

export interface RunFigureBatchSummary {
  readonly cancelled: boolean;
  readonly results: Readonly<Record<string, BatchItemResult>>;
}

/**
 * 统计当前草稿中 `type !== "section"` 且 未附图片 的缺图题目，保留真实题号顺序。
 */
export function findMissingFigureItems(
  items: readonly FormItem[],
  drafts: Readonly<Record<string, {
    readonly stem?: string;
    readonly options?: readonly ChoiceOption[];
    readonly image?: ItemImage | null;
  }>> = {},
): readonly MissingFigureItem[] {
  const missing: MissingFigureItem[] = [];
  let ordinal = 0;

  for (const item of items) {
    if (item.type === "section") continue;
    ordinal += 1;
    const draft = drafts[item.id];
    if (draft?.image !== undefined ? draft.image : item.image) continue;
    // 即使其他题未填完导致整表暂不能保存，也按当前编辑框的内容判断。
    const stem = draft?.stem ?? item.title;
    const current = item.type === "single" || item.type === "multi"
      ? { ...item, title: stem, options: draft?.options ?? item.options }
      : { ...item, title: stem };
    if (figureInputIssue(stem, "options" in current ? current.options : undefined)) continue;
    const eligibility = assessItemFigureEligibility(current);
    missing.push({
      itemId: item.id,
      ordinal,
      stem,
      ...("options" in current ? { options: current.options } : {}),
      recommended: eligibility.eligible,
      eligibilityReason: eligibility.reason,
    });
  }

  return missing;
}

/** 默认仅勾选建议配图题（跳过纯计算题，仍允许教师手动勾选），最多 `MAX_FIGURE_BATCH` 题。 */
export function defaultSelectedMissingFigureIds(
  missingItems: readonly MissingFigureItem[],
): readonly string[] {
  return missingItems
    .filter((item) => item.recommended)
    .slice(0, MAX_FIGURE_BATCH)
    .map((item) => item.itemId);
}

function buildBatchRequest(
  baseVersionId: string,
  item: MissingFigureItem,
): FigureGenerateRequest {
  const trimmedStem = item.stem.trim();
  const optionTexts =
    item.options === undefined
      ? []
      : item.options
          .slice(0, LIMITS.optionsMax)
          .map((opt) => opt.text.trim().slice(0, LIMITS.optionTextMax));

  return {
    baseVersionId,
    itemId: item.itemId,
    ...(trimmedStem === "" ? {} : { stemOverride: trimmedStem.slice(0, LIMITS.titleMax) }),
    ...(optionTexts.length > 0 ? { optionsOverride: optionTexts } : {}),
  };
}

function mapOutcomeToBatchResult(outcome: ApiResult<FigureGenerateResponse>): BatchItemResult {
  if (!outcome.ok) {
    return {
      status: "error",
      message: describeFailure(outcome.failure, { notFound: "题目或表单不存在" }),
    };
  }
  const data = outcome.data;
  switch (data.status) {
    case "ready":
      return { status: "ready", candidate: data };
    case "clarify":
      return { status: "clarify", question: data.question, hints: data.hints };
    case "unsupported":
      return { status: "unsupported", reason: data.reason, suggestion: data.suggestion };
    default:
      return assertNever(data);
  }
}

/**
 * 针对最多 `MAX_FIGURE_BATCH` 道缺图题执行有界并发生成，单题失败不阻塞后续，支持中途取消并保留已出候选。
 */
export async function runFigureBatch(
  options: RunFigureBatchOptions,
): Promise<RunFigureBatchSummary> {
  const queue = options.items.slice(0, MAX_FIGURE_BATCH);
  const revisions = new Map(queue.map(item => [item.itemId, options.revisionOf?.(item.itemId)]));
  const current = (id: string): boolean => options.revisionOf?.(id) === revisions.get(id);
  const results: Record<string, BatchItemResult> = {};
  if (queue.length === 0 || options.signal?.aborted === true) {
    return { cancelled: options.signal?.aborted === true, results };
  }

  const workerCount = Math.max(
    1,
    Math.min(
      MAX_FIGURE_BATCH,
      queue.length,
      Number.isFinite(options.concurrency)
        ? Math.floor(options.concurrency ?? DEFAULT_FIGURE_BATCH_CONCURRENCY)
        : DEFAULT_FIGURE_BATCH_CONCURRENCY,
    ),
  );

  let cursor = 0;
  const isAborted = (): boolean => options.signal?.aborted === true;

  const runWorker = async (): Promise<void> => {
    while (true) {
      if (isAborted()) {
        return;
      }
      const index = cursor;
      cursor += 1;
      const item = queue[index];
      if (item === undefined) {
        return;
      }

      if (!current(item.itemId) || figureInputIssue(item.stem, item.options)) continue;
      options.onProgress?.({ itemId: item.itemId, state: "running" });

      let result: BatchItemResult;
      try {
        const outcome = await options.generateFigure(
          options.formId,
          buildBatchRequest(options.baseVersionId, item),
          options.signal,
        );
        if (isAborted()) {
          return;
        }
        result = mapOutcomeToBatchResult(outcome);
      } catch {
        if (isAborted()) {
          return;
        }
        result = {
          status: "error",
          message: "配图生成失败，请稍后重试",
        };
      }

      if (!current(item.itemId)) {
        options.onProgress?.({ itemId: item.itemId, state: "done" });
        continue;
      }
      results[item.itemId] = result;
      options.onProgress?.({ itemId: item.itemId, state: "done", result });
    }
  };

  await Promise.all(Array.from({ length: workerCount }, () => runWorker()));

  return {
    cancelled: isAborted(),
    results,
  };
}
