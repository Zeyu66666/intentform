import { plotMismatch, type BlueprintItemSpec, type FormItem } from "@intentform/schema";
import type { TeacherApi } from "../api/teacher";
import { rewriteSnapshotOfItem, type RewriteItemSnapshot } from "../edit/answer-input";
import { figureContentSignatureOf, type PreviewFigureEntry } from "../figure/auto-preview";

export type SaveDraftApi = Pick<TeacherApi, "createForm"> &
  Partial<Pick<TeacherApi, "uploadAsset" | "patchForm" | "saveFigureRecipe" | "getForm">>;

/** 已上传至草稿的配图资产缓存，用于 `409 version_conflict` 刷新版本重试时复用，避免重复上传。 */
export interface UploadedFigureAsset {
  readonly assetId: string;
  readonly alt: string;
}

export function itemExplanationOf(item: FormItem): string | undefined {
  if (item.type === "section" || item.type === "scale") return undefined;
  return item.explanation ?? "";
}

export type DraftExplanationSnapshots = Readonly<Record<string, RewriteItemSnapshot>>;

/** 同一批最终建稿字段产生两种快照，避免补写时使用不同版本的题目。 */
export function snapshotDraft(fields: readonly FormItem[]) {
  const syncedExplanations: Record<string, string> = {};
  const syncedItemSnapshots: Record<string, RewriteItemSnapshot> = {};
  for (const field of fields) {
    const explanation = itemExplanationOf(field);
    if (explanation === undefined) continue;
    syncedExplanations[field.id] = explanation;
    syncedItemSnapshots[field.id] = rewriteSnapshotOfItem(field);
  }
  return { syncedExplanations, syncedItemSnapshots };
}

export function isSameDraftItemContent(
  baseline: RewriteItemSnapshot,
  current: RewriteItemSnapshot,
): boolean {
  return (
    baseline.itemId === current.itemId &&
    baseline.stem === current.stem &&
    baseline.optionsSignature === current.optionsSignature &&
    baseline.answerSignature === current.answerSignature
  );
}

export function isFigureEntryMatchingField(
  entry: PreviewFigureEntry,
  field: FormItem,
  itemSpec?: BlueprintItemSpec,
): boolean {
  if (entry.status !== "ready" || plotMismatch(field.title, entry.candidate.spec)) return false;
  if (entry.contentSignature === undefined) return true;
  return entry.contentSignature === figureContentSignatureOf(field, itemSpec);
}
