import type { CreateFormResponse, FormItem } from "@intentform/schema";
import {
  answerSignatureOfItem,
  isRewriteSnapshotEqual,
  rewriteSnapshotOfItem,
  type RewriteItemSnapshot,
} from "../edit/answer-input";
import { figureContentSignatureOf } from "../figure/auto-preview";
import { itemExplanationOf } from "./draft-snapshots";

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
