/**
 * 生成页流式完成后的自动并行配图引擎（#5）：
 * - 复用 `@intentform/schema` 的 `assessItemFigureEligibility` 筛选可配图题；
 * - 严格有界并发（默认 2，单批上限 6 题）；
 * - 请求体仅包含题干/选项，严禁携带答案或解析；
 * - 双重 AbortSignal 校验（请求前 + 返回后）防范重新生成/切页时的晚到串台。
 */

import {
  LIMITS,
  assertNever,
  assessItemFigureEligibility,
  materialRequiresFigure,
  plotMismatch,
  plotGuidance,
  stemReferencesFigure,
  resolveBlueprintItemBindings,
  type BlueprintItemSpec,
  type FormBlueprint,
  type FormItem,
  type PreviewFigureRequest,
  type PreviewFigureResponse,
  type ResolveBlueprintItemBindingsOptions,
} from "@intentform/schema";

import { describeFailure } from "../api/failures";
import type { ApiResult } from "../api/http";
import { figureInputIssue } from "./figure-input";
import type { ReadyFigureCandidate } from "./figure-state";

export const MAX_AUTO_PREVIEW_FIGURES = 6 as const;
export const AUTO_PREVIEW_CONCURRENCY = 2 as const;

export type PreviewFigureEntry =
  | { readonly status: "loading"; readonly contentSignature?: string }
  | { readonly status: "ready"; readonly candidate: ReadyFigureCandidate; readonly contentSignature?: string }
  | { readonly status: "failed"; readonly message: string; readonly contentSignature?: string }
  | { readonly status: "removed" };

export interface AutoPreviewProgress {
  readonly itemId: string;
  readonly entry: PreviewFigureEntry | null;
  readonly contentSignature?: string;
}

export interface RunAutoPreviewOptions {
  readonly items: readonly FormItem[];
  readonly itemSpecsById?: ReadonlyMap<string, BlueprintItemSpec> | undefined;
  readonly previewFigure: (request: PreviewFigureRequest, signal?: AbortSignal) => Promise<ApiResult<PreviewFigureResponse>>;
  readonly signal?: AbortSignal;
  readonly concurrency?: number;
  /** 返回该题当前最新的题干/选项内容签名；不匹配时跳过请求或丢弃晚到响应，防旧题干配图串台。 */
  readonly getCurrentContentSignature?: (itemId: string) => string | undefined;
  readonly onUpdate?: (update: AutoPreviewProgress) => void;
}

/** 存在尚未修复的逐行错误（不含 E_ANSWER_DISPUTED 答案争议）时，全卷题位视为不可靠。 */
export function hasUnresolvedPositionGapFromErrors(
  errors: ReadonlyMap<number, { readonly codes: readonly string[] }>,
): boolean {
  for (const entry of errors.values()) {
    if (entry.codes.some((code) => code !== "E_ANSWER_DISPUTED")) return true;
  }
  return false;
}

/** 按题号与题位/分节/题型/主考点一致性绑定蓝图逐题规格；偏离或题位不可靠时不继承原规格材料。 */
export function findItemSpecById(
  items: readonly FormItem[],
  blueprint?: FormBlueprint | null,
  options?: ResolveBlueprintItemBindingsOptions,
): ReadonlyMap<string, BlueprintItemSpec> {
  const result = new Map<string, BlueprintItemSpec>();
  for (const [itemId, binding] of resolveBlueprintItemBindings(items, blueprint, options)) {
    if (binding.matched) result.set(itemId, binding.spec);
  }
  return result;
}

/** 从生成结果中筛选适合自动配图的题目（最多 6 题，跳过分节、量表与已有配图题）。 */
export function selectAutoPreviewFigureItems(
  items: readonly FormItem[],
  blueprint?: FormBlueprint | null,
  options?: ResolveBlueprintItemBindingsOptions,
): readonly FormItem[] {
  const hasPerItemBlueprint = (blueprint?.items?.length ?? 0) > 0;
  const bindings = resolveBlueprintItemBindings(items, blueprint, options);
  const required: FormItem[] = [];
  const optional: FormItem[] = [];
  for (const item of items) {
    if (item.type === "section") continue;
    if (item.type === "scale") continue;
    if (item.image) continue;
    if (figureInputIssue(item.title, "options" in item ? item.options : undefined)) continue;
    const binding = bindings.get(item.id);
    if (hasPerItemBlueprint && (binding === undefined || !binding.matched)) continue;
    const matchedSpec = binding?.spec;
    const eligibility = assessItemFigureEligibility(
      item,
      blueprint ?? undefined,
      matchedSpec,
    );
    if (!eligibility.eligible) continue;
    const queue = stemReferencesFigure(item.title) || materialRequiresFigure(matchedSpec?.material)
      ? required : optional;
    queue.push(item);
  }
  // 配额有限，先给明确引用图形的题预留名额。最终按卷面顺序出队。
  const chosen = new Set([...required, ...optional].slice(0, MAX_AUTO_PREVIEW_FIGURES));
  return items.filter((item) => chosen.has(item));
}

/** 构造免落库配图预览请求（严格零答案、零解析；仅规格与当前题型/主考点一致时透传 `material` 为 `intent`）。 */
export function buildPreviewFigureRequest(
  item: FormItem,
  itemSpec?: BlueprintItemSpec,
): PreviewFigureRequest {
  const stem = item.title.trim().slice(0, LIMITS.titleMax);
  const options =
    "options" in item
      ? item.options
          .slice(0, LIMITS.optionsMax)
          .map((opt) => opt.text.trim().slice(0, LIMITS.optionTextMax))
          .filter((text) => text !== "")
      : [];
  const itemKnowledgePoint = "knowledgePoint" in item ? item.knowledgePoint : undefined;
  const specAligned =
    itemSpec !== undefined &&
    item.type === itemSpec.type &&
    itemKnowledgePoint === itemSpec.knowledgePoint;
  const intent = specAligned ? (itemSpec.material?.trim().slice(0, 300) ?? "") : "";
  return {
    itemId: item.id,
    stem,
    ...(options.length > 0 ? { options } : {}),
    ...(intent === "" ? {} : { intent }),
  };
}

/**
 * 计算配图绑定的题干、选项、主考点与已对齐蓝图材料快照（严格零答案、零解析、不含分值）：
 * - 仅改分值/答案/解析时签名保持不变，已生成的合法配图得以保留；
 * - 只要题干、选项、题型、主考点或对齐后的蓝图规格/材料要求变化，旧请求与旧预览图即刻作废，
 *   防止旧图或跨题材料误挂、误展示或误落盘。
 */
export function figureContentSignatureOf(
  item: FormItem,
  itemSpec?: BlueprintItemSpec,
): string {
  const req = buildPreviewFigureRequest(item, itemSpec);
  const itemKnowledgePoint = "knowledgePoint" in item ? item.knowledgePoint : undefined;
  const specAligned =
    itemSpec !== undefined &&
    item.type === itemSpec.type &&
    itemKnowledgePoint === itemSpec.knowledgePoint;
  return JSON.stringify({
    itemId: req.itemId,
    type: item.type,
    stem: req.stem,
    options: req.options ?? [],
    ...(itemKnowledgePoint === undefined ? {} : { knowledgePoint: itemKnowledgePoint }),
    ...(specAligned
      ? {
          spec: {
            number: itemSpec.number,
            section: itemSpec.section,
            type: itemSpec.type,
            knowledgePoint: itemSpec.knowledgePoint,
            material: req.intent ?? "",
          },
        }
      : {}),
  });
}

/**
 * 将 `previewFigure` 响应映射为预览条目：
 * - `ready` → 挂载 SVG；
 * - `unsupported` / `clarify` → 返回 `null`（自动流静默跳过，不阻断不噪扰）；
 * - 接口失败 → 返回轻量 `failed` 状态（不阻断保存草稿）。
 */
export function mapPreviewFigureOutcome(
  outcome: ApiResult<PreviewFigureResponse>,
  stem: string,
  keepUnsupportedAsFailed = false,
  contentSignature?: string,
): PreviewFigureEntry | null {
  const sigPart = contentSignature === undefined ? {} : { contentSignature };
  if (!outcome.ok) {
    return {
      status: "failed",
      message: describeFailure(outcome.failure, { notFound: "配图服务暂不可用" }),
      ...sigPart,
    };
  }
  const data = outcome.data;
  switch (data.status) {
    case "ready": {
      const mismatch = plotMismatch(stem, data.spec);
      if (mismatch) return { status: "failed", message: plotGuidance(mismatch), ...sigPart };
      return { status: "ready", candidate: data, ...sigPart };
    }
    case "unsupported":
      return keepUnsupportedAsFailed ? { status: "failed", message: data.reason, ...sigPart } : null;
    case "clarify":
      return keepUnsupportedAsFailed ? { status: "failed", message: data.question, ...sigPart } : null;
    default:
      return assertNever(data);
  }
}

/** 有界并发执行自动预览配图；支持中途 Abort 且晚到响应与旧题干响应绝不回调。 */
export async function runAutoPreviewFigures(
  options: RunAutoPreviewOptions,
): Promise<{ readonly cancelled: boolean; readonly entries: Readonly<Record<string, PreviewFigureEntry>> }> {
  const queue = options.items.slice(0, MAX_AUTO_PREVIEW_FIGURES);
  const entries: Record<string, PreviewFigureEntry> = {};
  const isAborted = (): boolean => options.signal?.aborted === true;

  if (queue.length === 0 || isAborted()) {
    return { cancelled: isAborted(), entries };
  }

  const workerCount = Math.max(
    1,
    Math.min(
      MAX_AUTO_PREVIEW_FIGURES,
      queue.length,
      Number.isFinite(options.concurrency)
        ? Math.floor(options.concurrency ?? AUTO_PREVIEW_CONCURRENCY)
        : AUTO_PREVIEW_CONCURRENCY,
    ),
  );

  let cursor = 0;

  const isSignatureCurrent = (itemId: string, expected: string): boolean => {
    if (options.getCurrentContentSignature === undefined) return true;
    return options.getCurrentContentSignature(itemId) === expected;
  };

  const runWorker = async (): Promise<void> => {
    while (true) {
      if (isAborted()) return;
      const index = cursor;
      cursor += 1;
      const item = queue[index];
      if (item === undefined) return;

      const itemSpec = options.itemSpecsById?.get(item.id);
      const contentSignature = figureContentSignatureOf(item, itemSpec);
      if (!isSignatureCurrent(item.id, contentSignature)) {
        continue;
      }

      options.onUpdate?.({
        itemId: item.id,
        entry: { status: "loading", contentSignature },
        contentSignature,
      });

      let mapped: PreviewFigureEntry | null;
      try {
        const outcome = await options.previewFigure(buildPreviewFigureRequest(item, itemSpec), options.signal);
        if (isAborted() || !isSignatureCurrent(item.id, contentSignature)) continue;
        mapped = mapPreviewFigureOutcome(outcome, item.title, false, contentSignature);
      } catch {
        if (isAborted() || !isSignatureCurrent(item.id, contentSignature)) continue;
        mapped = {
          status: "failed",
          message: "请稍后重试，或在编辑时上传图片。",
          contentSignature,
        };
      }

      if (mapped !== null) {
        entries[item.id] = mapped;
      }
      options.onUpdate?.({ itemId: item.id, entry: mapped, contentSignature });
    }
  };

  await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
  return { cancelled: isAborted(), entries };
}
