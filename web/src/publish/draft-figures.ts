import type { CreateFormResponse, FormBlueprint, FormItem } from "@intentform/schema";
import { findItemSpecById, type PreviewFigureEntry } from "../figure/auto-preview";
import type { ReadyFigureCandidate } from "../figure/figure-state";
import { isFigureEntryMatchingField } from "./draft-snapshots";

export interface PersistPreviewFiguresResult {
  readonly saved: CreateFormResponse;
  readonly notice: string | null;
  /** 本次成功关联落盘的 `(itemId -> candidate)`，用于避免重复上传并追踪未落盘项。 */
  readonly syncedCandidates: Readonly<Record<string, ReadyFigureCandidate>>;
  readonly uploadedCount: number;
  readonly failedCount: number;
  readonly patchedOk: boolean;
  /** `patchForm` 是否因 `409 version_conflict` 失败，需要刷新草稿版本再核对关联。 */
  readonly versionConflict: boolean;
}

export interface SyncLateFiguresResult {
  readonly attempted: boolean;
  readonly saved: CreateFormResponse;
  readonly syncedCandidates: Readonly<Record<string, ReadyFigureCandidate>>;
  readonly notice: string | null;
  readonly failed: boolean;
  readonly versionConflict: boolean;
  readonly failedItemIds: readonly string[];
}

interface PreviewSelection {
  readonly fields: readonly FormItem[];
  readonly blueprint?: FormBlueprint | null | undefined;
  readonly hasUnresolvedPositionGap?: boolean | undefined;
  readonly syncedCandidates?: Readonly<Record<string, ReadyFigureCandidate>>;
  readonly skipCandidates?: ReadonlyMap<string, ReadyFigureCandidate> | undefined;
}

export function pendingPreviewFigures(
  previewFigures: Readonly<Record<string, PreviewFigureEntry>>,
  { fields, blueprint, hasUnresolvedPositionGap, syncedCandidates, skipCandidates }: PreviewSelection,
) {
  const fieldById = new Map(fields.filter(f => f.type !== "section").map(f => [f.id, f]));
  const specs = findItemSpecById(fields, blueprint, { hasUnresolvedPositionGap });
  return Object.entries(previewFigures).flatMap(([itemId, entry]) => {
    if (entry.status !== "ready") return [];
    const field = fieldById.get(itemId);
    if (!field || !isFigureEntryMatchingField(entry, field, specs.get(itemId))) return [];
    if (syncedCandidates?.[itemId] === entry.candidate || skipCandidates?.get(itemId) === entry.candidate) return [];
    return [{ itemId, entry, candidate: entry.candidate }];
  });
}
