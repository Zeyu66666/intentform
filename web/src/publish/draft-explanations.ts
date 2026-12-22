import type { CreateFormResponse, FormItem } from "@intentform/schema";
import {
  answerSignatureOfItem,
  isRewriteSnapshotEqual,
  rewriteSnapshotOfItem,
  type RewriteItemSnapshot,
} from "../edit/answer-input";
import { figureContentSignatureOf } from "../figure/auto-preview";
import {
  itemExplanationOf,
  type DraftExplanationSnapshots,
  isSameDraftItemContent,
  type SaveDraftApi,
} from "./draft-snapshots";
import type { ExplanationSyncStatus } from "../panels/PreviewPanel";
import { isVersionConflict } from "../api/failures";

export interface SyncLateExplanationsResult {
  readonly attempted: boolean;
  readonly saved: CreateFormResponse;
  readonly syncedExplanations: Readonly<Record<string, string>>;
  readonly resolvedItemIds: readonly string[];
  readonly failedItemIds: readonly string[];
  readonly notice: string | null;
  readonly failed: boolean;
  readonly versionConflict: boolean;
}

export interface ExplanationTarget {
  readonly itemId: string;
  readonly field: FormItem;
  readonly explanation: string;
  readonly baseline: RewriteItemSnapshot | undefined;
}

export function matchesSavedExplanation(
  target: ExplanationTarget,
  remoteField: FormItem,
  syncedExplanations: Readonly<Record<string, string>>,
): boolean {
  // 远端修改过解析时也要跳过。旧草稿没有完整快照，按原先三项签名逐一对照。
  if (target.baseline !== undefined) {
    return isRewriteSnapshotEqual(target.baseline, rewriteSnapshotOfItem(remoteField));
  }
  return itemExplanationOf(remoteField) === (syncedExplanations[target.itemId] ?? "") &&
    answerSignatureOfItem(remoteField) === answerSignatureOfItem(target.field) &&
    figureContentSignatureOf(remoteField) === figureContentSignatureOf(target.field);
}

interface ExplanationSelection {
  readonly fields: readonly FormItem[];
  readonly pendingItemIds: readonly string[];
  readonly syncedExplanations: Readonly<Record<string, string>>;
  readonly syncedItemSnapshots?: DraftExplanationSnapshots | undefined;
  readonly explanationSync?: Readonly<Record<string, ExplanationSyncStatus>> | undefined;
  readonly skipExplanations?: ReadonlyMap<string, string> | undefined;
}

export function pendingExplanations({
  fields, pendingItemIds, syncedExplanations, syncedItemSnapshots, explanationSync, skipExplanations,
}: ExplanationSelection) {
  const fieldById = new Map(fields.map((f) => [f.id, f]));
  const targets: ExplanationTarget[] = [];
  const invalidatedLocalIds: string[] = [];

  for (const itemId of pendingItemIds) {
    const field = fieldById.get(itemId);
    if (field === undefined) {
      invalidatedLocalIds.push(itemId);
      continue;
    }
    const baseline = syncedItemSnapshots?.[itemId];
    if (baseline !== undefined && !isSameDraftItemContent(baseline, rewriteSnapshotOfItem(field))) {
      // 建稿后本地已改答案/题干/选项（例如改选 C 并手写 C 的解析）：立即作废该待补写项，绝不把 C 的解析写进答案为 B 的草稿。
      invalidatedLocalIds.push(itemId);
      continue;
    }
    if (explanationSync?.[itemId]?.status === "loading") continue;
    const currentExp = itemExplanationOf(field);
    if (currentExp === undefined) continue;
    const persistedExp = baseline?.explanation ?? (syncedExplanations[itemId] ?? "");
    if (currentExp === persistedExp) continue;
    if (skipExplanations?.get(itemId) === currentExp) continue;
    targets.push({ itemId, field, explanation: currentExp, baseline });
  }
  return { targets, invalidatedLocalIds };
}

export function explanationPatchResult({
  patched, effectiveSaved, syncedExplanations, validTargets, invalidatedLocalIds,
  skippedRemoteIds, pendingItemIds, explanationSync,
}: {
  readonly patched: Awaited<ReturnType<NonNullable<SaveDraftApi["patchForm"]>>>;
  readonly effectiveSaved: CreateFormResponse;
  readonly syncedExplanations: Readonly<Record<string, string>>;
  readonly validTargets: readonly ExplanationTarget[];
  readonly invalidatedLocalIds: readonly string[];
  readonly skippedRemoteIds: readonly string[];
  readonly pendingItemIds: readonly string[];
  readonly explanationSync: Readonly<Record<string, ExplanationSyncStatus>> | undefined;
}): SyncLateExplanationsResult {
  if (!patched.ok) {
    const conflict = isVersionConflict(patched.failure);
    return {
      attempted: true,
      saved: effectiveSaved,
      syncedExplanations,
      resolvedItemIds: [...invalidatedLocalIds, ...skippedRemoteIds],
      failedItemIds: validTargets.map((t) => t.itemId),
      notice: conflict
        ? "草稿已在别处修改。点击「更新草稿并补充内容」后，只给未修改的题目补上解析。"
        : "最新解析保存失败，请重试或到编辑页重新填写。",
      failed: true,
      versionConflict: conflict,
    };
  }

  const nextSynced: Record<string, string> = { ...syncedExplanations };
  for (const item of validTargets) {
    nextSynced[item.itemId] = item.explanation;
  }
  const finalSaved: CreateFormResponse = {
    ok: true,
    form: patched.data.form,
    version: patched.data.version,
  };
  const resolvedItemIds = [
    ...invalidatedLocalIds,
    ...skippedRemoteIds,
    ...validTargets.map((t) => t.itemId),
  ];
  const remainingLoading = pendingItemIds.filter(
    (id) => !resolvedItemIds.includes(id) && explanationSync?.[id]?.status === "loading",
  ).length;
  const parts: string[] = [`已将 ${String(validTargets.length)} 道题的新解析保存到草稿`];
  if (skippedRemoteIds.length > 0) {
    parts.push(`另有 ${String(skippedRemoteIds.length)} 道题已修改，保留最新草稿里的解析`);
  }
  if (remainingLoading > 0) {
    parts.push(`另有 ${String(remainingLoading)} 题解析仍在生成中`);
  }

  return {
    attempted: true,
    saved: finalSaved,
    syncedExplanations: nextSynced,
    resolvedItemIds,
    failedItemIds: [],
    notice: parts.join("；"),
    failed: false,
    versionConflict: false,
  };
}
