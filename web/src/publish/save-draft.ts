import type { CreateFormResponse, FormItem, CreateFormRequest, FormBlueprint } from "@intentform/schema";
import type { ApiFailure } from "../api/http";
import type { PreviewFigureEntry } from "../figure/auto-preview";
import type { ReadyFigureCandidate } from "../figure/figure-state";
import type { buildPublishDraft } from "./build-draft";
import {
  type DraftExplanationSnapshots,
  type SaveDraftApi,
  type UploadedFigureAsset,
  snapshotDraft,
} from "./draft-snapshots";
import type { RasterizeFigureInput } from "../figure/rasterize";
import { persistPreviewFigures } from "./draft-figures";

type DraftOutcome = ReturnType<typeof buildPublishDraft>;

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

function isExplanationsSnapshot(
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

function draftNotice(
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

/**
 * 建稿前等待解析，建稿后等待配图并上传关联。
 * - 先等待在途解析重写收口并用最新题目构建草稿；若等待超过超时上限仍未完成，明确返回 `pendingExplanationIds` 与提示，供完成后自动补写；
 * - 草稿创建成功后等待仍在加载中的预览配图（带超时上限），返回仍在生成的题 id 供明确提示与后续自动补写。
 */
export async function saveDraftWithFigures(options: {
  readonly request?: CreateFormRequest;
  readonly buildDraft?: (fields: readonly FormItem[]) => DraftOutcome;
  readonly fields: readonly FormItem[];
  readonly blueprint?: FormBlueprint | null | undefined;
  readonly hasUnresolvedPositionGap?: boolean | undefined;
  readonly api: SaveDraftApi;
  readonly getLatestPreviewFigures: () => Readonly<Record<string, PreviewFigureEntry>> | undefined;
  readonly waitForPendingExplanationRewrites?: () => Promise<
    readonly FormItem[] | PendingExplanationsSnapshot
  >;
  readonly waitForPendingPreviewFigures?: () => Promise<PendingPreviewFiguresSnapshot>;
  readonly uploadedAssets?: Map<ReadyFigureCandidate, UploadedFigureAsset>;
  readonly rasterize?: (input: RasterizeFigureInput) => Promise<File>;
  readonly isAlive?: () => boolean;
  readonly onPhase?: (phase: SaveDraftPhase) => void;
}): Promise<SaveDraftWithFiguresResult> {
  const alive = options.isAlive ?? (() => true);

  let effectiveFields = options.fields;
  let pendingExplanationIds: readonly string[] = [];
  if (options.waitForPendingExplanationRewrites !== undefined) {
    options.onPhase?.("syncing_explanations");
    const snapshot = await options.waitForPendingExplanationRewrites();
    if (!alive()) return { ok: "aborted" };
    if (isExplanationsSnapshot(snapshot)) {
      effectiveFields = snapshot.fields;
      pendingExplanationIds = snapshot.pendingItemIds;
    } else {
      effectiveFields = snapshot;
    }
  }

  let createRequest: CreateFormRequest;
  if (options.buildDraft !== undefined) {
    const built = options.buildDraft(effectiveFields);
    if (!built.ok) {
      return { ok: "draft_invalid", draft: built };
    }
    createRequest = built.request;
  } else if (options.request !== undefined) {
    createRequest = options.request;
  } else {
    throw new Error("saveDraftWithFigures 需要提供 request 或 buildDraft");
  }

  const { syncedExplanations, syncedItemSnapshots } = snapshotDraft(effectiveFields);

  const initialFigures = options.getLatestPreviewFigures();
  const hasLoadingInitially =
    initialFigures !== undefined &&
    Object.values(initialFigures).some((entry) => entry.status === "loading");
  options.onPhase?.(hasLoadingInitially ? "waiting_figures" : "creating");

  const created = await options.api.createForm(createRequest);
  if (!alive()) return { ok: "aborted" };
  if (!created.ok) {
    return { ok: false, failure: created.failure };
  }

  let latestFigures = options.getLatestPreviewFigures();
  let pendingItemIds: readonly string[] =
    latestFigures === undefined
      ? []
      : Object.entries(latestFigures)
          .filter(([, entry]) => entry.status === "loading")
          .map(([itemId]) => itemId);

  if (options.waitForPendingPreviewFigures !== undefined) {
    if (pendingItemIds.length > 0) {
      options.onPhase?.("waiting_figures");
    }
    const snapshot = await options.waitForPendingPreviewFigures();
    if (!alive()) return { ok: "aborted" };
    latestFigures = snapshot.figures;
    pendingItemIds = snapshot.pendingItemIds;
  }

  const hasReadyFigures =
    latestFigures !== undefined &&
    Object.values(latestFigures).some((entry) => entry.status === "ready");
  if (hasReadyFigures) {
    options.onPhase?.("uploading_figures");
  }

  const persisted = await persistPreviewFigures({
    created: created.data,
    fields: effectiveFields,
    previewFigures: latestFigures,
    blueprint: options.blueprint,
    hasUnresolvedPositionGap: options.hasUnresolvedPositionGap,
    api: options.api,
    ...(options.uploadedAssets === undefined ? {} : { uploadedAssets: options.uploadedAssets }),
    ...(options.rasterize === undefined ? {} : { rasterize: options.rasterize }),
    isAlive: alive,
  });
  if (!alive()) return { ok: "aborted" };

  const notice = draftNotice(persisted.notice, pendingExplanationIds, pendingItemIds);

  return {
    ok: true,
    saved: persisted.saved,
    notice,
    syncedCandidates: persisted.syncedCandidates,
    pendingItemIds,
    syncedExplanations,
    syncedItemSnapshots,
    pendingExplanationIds,
    failedCount: persisted.failedCount,
    patchedOk: persisted.patchedOk,
    versionConflict: persisted.versionConflict,
  };
}
