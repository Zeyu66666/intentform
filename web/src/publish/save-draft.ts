import type { CreateFormResponse, FormItem } from "@intentform/schema";
import type { ApiFailure } from "../api/http";
import type { PreviewFigureEntry } from "../figure/auto-preview";
import type { ReadyFigureCandidate } from "../figure/figure-state";
import type { buildPublishDraft } from "./build-draft";
import type { DraftExplanationSnapshots } from "./draft-snapshots";

export type DraftOutcome = ReturnType<typeof buildPublishDraft>;

export type SaveDraftPhase =
  | "idle"
  | "syncing_explanations"
  | "creating"
  | "waiting_figures"
  | "uploading_figures";

export interface PendingExplanationsSnapshot {
  readonly fields: readonly FormItem[];
  readonly pendingItemIds: readonly string[];
}

export interface PendingPreviewFiguresSnapshot {
  readonly figures: Readonly<Record<string, PreviewFigureEntry>>;
  readonly pendingItemIds: readonly string[];
}

export function isExplanationsSnapshot(
  value: readonly FormItem[] | PendingExplanationsSnapshot,
): value is PendingExplanationsSnapshot {
  return !Array.isArray(value);
}

export type SaveDraftWithFiguresResult =
  | {
      readonly ok: true;
      readonly saved: CreateFormResponse;
      readonly notice: string | null;
      readonly syncedCandidates: Readonly<Record<string, ReadyFigureCandidate>>;
      readonly pendingItemIds: readonly string[];
      readonly syncedExplanations: Readonly<Record<string, string>>;
      readonly syncedItemSnapshots: DraftExplanationSnapshots;
      readonly pendingExplanationIds: readonly string[];
      readonly failedCount: number;
      readonly patchedOk: boolean;
      readonly versionConflict: boolean;
    }
  | { readonly ok: false; readonly failure: ApiFailure }
  | { readonly ok: "draft_invalid"; readonly draft: Extract<DraftOutcome, { readonly ok: false }> }
  | { readonly ok: "aborted" };

export function draftNotice(
  savedNotice: string | null,
  pendingExplanationIds: readonly string[],
  pendingItemIds: readonly string[],
): string | null {
  const pendingHints: string[] = [];
  if (pendingExplanationIds.length > 0) {
    pendingHints.push(
      `另有 ${String(pendingExplanationIds.length)} 道题的解析正在生成，完成后会自动保存到草稿`,
    );
  }
  if (pendingItemIds.length > 0) {
    pendingHints.push(
      `另有 ${String(pendingItemIds.length)} 张配图正在生成，完成后会自动保存到草稿`,
    );
  }
  let notice = savedNotice;
  if (pendingHints.length > 0) {
    const joined = pendingHints.join("；");
    notice = notice === null ? `草稿已保存，${joined}` : `${notice}；${joined}`;
  }
  return notice;
}
