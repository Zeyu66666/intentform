/**
 * 左栏底部的「保存草稿」：把生成结果落库（`POST /api/forms`）**但不发布**。
 *
 * 发布拆成两步是刻意的：生成结果先落成草稿，教师在编辑器里改完题目、确认无误后
 * 再点「发布」。生成页只有一个「保存草稿」按钮；发布入口在编辑页，避免把
 * 「刚生成、还没检查」的卷子直接推给学生。
 *
 * 两条纪律写在这里：
 *   1. **401 不自动跳转**。跳走会把时间线和预览整片抹掉，演示当场断；给一个
 *      「先登录」链接，点不点由人决定。
 *   2. **400 原样显示服务端的 `message`**。那句话是 `E_ANSWER_MISSING@items[3]` 这种
 *      定位信息，前端改写一遍就等于把"哪道题错了"删掉（见 `publish-flow.ts`）。
 *
 * 组件只管"什么时候调谁"，纯决策全在 `build-draft.ts` / `publish-flow.ts` 里（那是被测的）。
 */

import { useCallback, useEffect, useRef, useState } from "react";

import {
  FIGURE_ENGINE_VERSION,
  plotMismatch,
  LIMITS,
  type BlueprintItemSpec,
  type CreateFormRequest,
  type CreateFormResponse,
  type FormBlueprint,
  type FormItem,
  type FormKind,
  type Objective,
  type PatchOp,
} from "@intentform/schema";

import { isVersionConflict } from "../api/failures";
import type { ApiFailure } from "../api/http";
import type { TeacherApi } from "../api/teacher";
import { FORM_KIND_LABELS } from "../dashboard/model";
import {
  answerSignatureOfItem,
  isRewriteSnapshotEqual,
  rewriteSnapshotOfItem,
  type RewriteItemSnapshot,
} from "../edit/answer-input";
import {
  figureContentSignatureOf,
  findItemSpecById,
  type PreviewFigureEntry,
} from "../figure/auto-preview";
import type { ReadyFigureCandidate } from "../figure/figure-state";
import { rasterizeFigureToPng, type RasterizeFigureInput } from "../figure/rasterize";
import { Link } from "../Link";
import type { ExplanationSyncStatus } from "../panels/PreviewPanel";
import { DASHBOARD_PATH, LOGIN_PATH, routeToPath } from "../router";
import type { PracticeSource } from "../dashboard/remediation";
import { buildPublishDraft, studentTitle } from "./build-draft";

type DraftOutcome = ReturnType<typeof buildPublishDraft>;
import {
  describeDraftFailure,
  describePublishFailure,
  type PublishFailureView,
} from "./publish-flow";

export type SaveDraftApi = Pick<TeacherApi, "createForm"> &
  Partial<Pick<TeacherApi, "uploadAsset" | "patchForm" | "saveFigureRecipe" | "getForm">>;

/** 已上传至草稿的配图资产缓存，用于 `409 version_conflict` 刷新版本重试时复用，避免重复上传。 */
export interface UploadedFigureAsset {
  readonly assetId: string;
  readonly alt: string;
}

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

function itemExplanationOf(item: FormItem): string | undefined {
  if (item.type === "section" || item.type === "scale") return undefined;
  return item.explanation ?? "";
}

function snapshotExplanations(fields: readonly FormItem[]): Readonly<Record<string, string>> {
  const result: Record<string, string> = {};
  for (const field of fields) {
    const exp = itemExplanationOf(field);
    if (exp !== undefined) {
      result[field.id] = exp;
    }
  }
  return result;
}

export type DraftExplanationSnapshots = Readonly<Record<string, RewriteItemSnapshot>>;

function snapshotDraftItems(fields: readonly FormItem[]): DraftExplanationSnapshots {
  const result: Record<string, RewriteItemSnapshot> = {};
  for (const field of fields) {
    if (itemExplanationOf(field) !== undefined) {
      result[field.id] = rewriteSnapshotOfItem(field);
    }
  }
  return result;
}

function isSameDraftItemContent(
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

function isFigureEntryMatchingField(
  entry: PreviewFigureEntry,
  field: FormItem,
  itemSpec?: BlueprintItemSpec,
): boolean {
  if (entry.status !== "ready" || plotMismatch(field.title,entry.candidate.spec)) return false;
  if (entry.contentSignature === undefined) return true;
  return entry.contentSignature === figureContentSignatureOf(field, itemSpec);
}

/**
 * 将保留的自动生成预览图依次光栅化 → 上传资产 → 合并一条 `patchForm(setImage)` + `saveFigureRecipe` 落盘。
 *
 * 纪律：
 * - 同题 ID 下内容签名（含题干、选项、题型、主考点及蓝图材料绑定）不匹配的旧预览图直接作废，绝不上传或关联；
 * - 若传入 `uploadedAssets` 缓存且已有该候选图对应的已上传资产，直接复用不重复上传；
 * - 遇到 `409 version_conflict` 明确标记 `versionConflict: true` 提示刷新版本，不静默丢弃。
 */
export async function persistPreviewFigures(options: {
  readonly created: CreateFormResponse;
  readonly fields: readonly FormItem[];
  readonly previewFigures: Readonly<Record<string, PreviewFigureEntry>> | undefined;
  readonly blueprint?: FormBlueprint | null | undefined;
  readonly hasUnresolvedPositionGap?: boolean | undefined;
  readonly api: SaveDraftApi;
  readonly uploadedAssets?: Map<ReadyFigureCandidate, UploadedFigureAsset>;
  readonly rasterize?: (input: RasterizeFigureInput) => Promise<File>;
  readonly isAlive?: () => boolean;
}): Promise<PersistPreviewFiguresResult> {
  const { created, fields, previewFigures, api } = options;
  if (
    previewFigures === undefined ||
    api.uploadAsset === undefined ||
    api.patchForm === undefined
  ) {
    return {
      saved: created,
      notice: null,
      syncedCandidates: {},
      uploadedCount: 0,
      failedCount: 0,
      patchedOk: true,
      versionConflict: false,
    };
  }

  const fieldById = new Map(fields.filter((f) => f.type !== "section").map((f) => [f.id, f]));
  const itemSpecsById = findItemSpecById(fields, options.blueprint, {
    hasUnresolvedPositionGap: options.hasUnresolvedPositionGap,
  });
  const targets: { readonly itemId: string; readonly candidate: ReadyFigureCandidate }[] = [];
  for (const [itemId, entry] of Object.entries(previewFigures)) {
    if (entry.status !== "ready") continue;
    const field = fieldById.get(itemId);
    if (field === undefined) continue;
    if (!isFigureEntryMatchingField(entry, field, itemSpecsById.get(itemId))) continue;
    targets.push({ itemId, candidate: entry.candidate });
  }
  if (targets.length === 0) {
    return {
      saved: created,
      notice: null,
      syncedCandidates: {},
      uploadedCount: 0,
      failedCount: 0,
      patchedOk: true,
      versionConflict: false,
    };
  }

  const rasterizeFn = options.rasterize ?? rasterizeFigureToPng;
  const alive = options.isAlive ?? (() => true);
  const formId = created.form.id;
  const baseVersionId = created.version.id;

  const uploaded: {
    readonly itemId: string;
    readonly assetId: string;
    readonly alt: string;
    readonly candidate: ReadyFigureCandidate;
  }[] = [];
  let failedCount = 0;

  for (const { itemId, candidate } of targets) {
    if (!alive()) {
      return {
        saved: created,
        notice: null,
        syncedCandidates: {},
        uploadedCount: 0,
        failedCount,
        patchedOk: false,
        versionConflict: false,
      };
    }
    const cachedAsset = options.uploadedAssets?.get(candidate);
    if (cachedAsset !== undefined) {
      uploaded.push({ itemId, assetId: cachedAsset.assetId, alt: cachedAsset.alt, candidate });
      continue;
    }
    try {
      const pngFile = await rasterizeFn({
        svg: candidate.svg,
        width: candidate.width,
        height: candidate.height,
        legend: candidate.legend,
        ...(candidate.annotations === undefined ? {} : { annotations: candidate.annotations }),
        filename: `figure-${candidate.templateId.toLowerCase()}.png`,
      });
      if (!alive()) {
        return {
          saved: created,
          notice: null,
          syncedCandidates: {},
          uploadedCount: 0,
          failedCount,
          patchedOk: false,
          versionConflict: false,
        };
      }
      const upload = await api.uploadAsset(formId, pngFile);
      if (!alive()) {
        return {
          saved: created,
          notice: null,
          syncedCandidates: {},
          uploadedCount: 0,
          failedCount,
          patchedOk: false,
          versionConflict: false,
        };
      }
      if (!upload.ok) {
        failedCount += 1;
        continue;
      }
      const alt = candidate.alt.trim().slice(0, LIMITS.optionTextMax);
      const asset: UploadedFigureAsset = { assetId: upload.data.assetId, alt };
      options.uploadedAssets?.set(candidate, asset);
      uploaded.push({ itemId, assetId: asset.assetId, alt: asset.alt, candidate });
    } catch {
      failedCount += 1;
    }
  }

  if (uploaded.length === 0) {
    return {
      saved: created,
      notice: `草稿已保存，但 ${String(failedCount)} 张配图上传失败（可在编辑页补图）`,
      syncedCandidates: {},
      uploadedCount: 0,
      failedCount,
      patchedOk: false,
      versionConflict: false,
    };
  }

  const ops: PatchOp[] = uploaded.map((item) => ({
    op: "setImage",
    itemId: item.itemId,
    image: {
      assetId: item.assetId,
      ...(item.alt === "" ? {} : { alt: item.alt }),
    },
  }));

  const patched = await api.patchForm(formId, { baseVersionId, ops });
  if (!alive()) {
    return {
      saved: created,
      notice: null,
      syncedCandidates: {},
      uploadedCount: 0,
      failedCount,
      patchedOk: false,
      versionConflict: false,
    };
  }
  if (!patched.ok) {
    const conflict = isVersionConflict(patched.failure);
    return {
      saved: created,
      notice: conflict
        ? "草稿已在别处修改。点击「更新草稿并补充内容」后，只给未修改的题目补上配图。"
        : "草稿已保存，但配图还没加到题目中。请重试或到编辑页补图。",
      syncedCandidates: {},
      uploadedCount: 0,
      failedCount: failedCount + uploaded.length,
      patchedOk: false,
      versionConflict: conflict,
    };
  }

  if (api.saveFigureRecipe !== undefined) {
    const saveRecipe = api.saveFigureRecipe;
    await Promise.allSettled(
      uploaded.map((item) =>
        saveRecipe(formId, item.itemId, {
          assetId: item.assetId,
          templateVersion: item.candidate.engineVersion ?? FIGURE_ENGINE_VERSION,
          spec: item.candidate.spec,
          alt: item.alt,
          legend: [...item.candidate.legend],
          ...(item.candidate.annotations === undefined
            ? {}
            : { annotations: [...item.candidate.annotations] }),
        }),
      ),
    );
  }

  const syncedCandidates: Record<string, ReadyFigureCandidate> = {};
  for (const item of uploaded) {
    syncedCandidates[item.itemId] = item.candidate;
  }

  const finalSaved: CreateFormResponse = {
    ok: true,
    form: patched.data.form,
    version: patched.data.version,
  };
  const notice =
    failedCount > 0
      ? `已保存 ${String(uploaded.length)} 张配图，另有 ${String(failedCount)} 张上传失败（可点击重试或在编辑页补图）`
      : `已保存 ${String(uploaded.length)} 张配图`;

  return {
    saved: finalSaved,
    notice,
    syncedCandidates,
    uploadedCount: uploaded.length,
    failedCount,
    patchedOk: true,
    versionConflict: false,
  };
}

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

/**
 * 协调「等待在途解析重写 → 创建草稿 → 等待在途自动配图收口 → 上传并 setImage 落盘」全流程（#3/#5）：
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

  const syncedExplanations = snapshotExplanations(effectiveFields);
  const syncedItemSnapshots = snapshotDraftItems(effectiveFields);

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
  let notice = persisted.notice;
  if (pendingHints.length > 0) {
    const joined = pendingHints.join("；");
    notice = notice === null ? `草稿已保存，${joined}` : `${notice}；${joined}`;
  }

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

export interface SyncLateFiguresResult {
  readonly attempted: boolean;
  readonly saved: CreateFormResponse;
  readonly syncedCandidates: Readonly<Record<string, ReadyFigureCandidate>>;
  readonly notice: string | null;
  readonly failed: boolean;
  readonly versionConflict: boolean;
  readonly failedItemIds: readonly string[];
}

/**
 * 超时后或晚到就绪的自动配图补写：
 * - 严格按题干/选项内容签名核对，不匹配当前题干的旧候选直接跳过；
 * - 支持 `refreshBeforeSync: true`（在 `409 version_conflict` 后先 `getForm` 刷新到最新版本、核对目标题目未变，再复用已上传资产关联 `setImage`）。
 */
export async function syncLateReadyPreviewFigures(options: {
  readonly saved: CreateFormResponse;
  readonly fields: readonly FormItem[];
  readonly previewFigures: Readonly<Record<string, PreviewFigureEntry>> | undefined;
  readonly blueprint?: FormBlueprint | null | undefined;
  readonly hasUnresolvedPositionGap?: boolean | undefined;
  readonly syncedCandidates: Readonly<Record<string, ReadyFigureCandidate>>;
  readonly skipCandidates?: ReadonlyMap<string, ReadyFigureCandidate>;
  readonly uploadedAssets?: Map<ReadyFigureCandidate, UploadedFigureAsset>;
  readonly refreshBeforeSync?: boolean;
  readonly api: SaveDraftApi;
  readonly rasterize?: (input: RasterizeFigureInput) => Promise<File>;
  readonly isAlive?: () => boolean;
}): Promise<SyncLateFiguresResult> {
  const { saved, fields, previewFigures, syncedCandidates, skipCandidates, api } = options;
  if (previewFigures === undefined) {
    return {
      attempted: false,
      saved,
      syncedCandidates,
      notice: null,
      failed: false,
      versionConflict: false,
      failedItemIds: [],
    };
  }

  const alive = options.isAlive ?? (() => true);
  const fieldById = new Map(fields.filter((f) => f.type !== "section").map((f) => [f.id, f]));
  const localSpecsById = findItemSpecById(fields, options.blueprint, {
    hasUnresolvedPositionGap: options.hasUnresolvedPositionGap,
  });
  const unsynced: Record<string, PreviewFigureEntry> = {};
  const targetIds: string[] = [];

  for (const [itemId, entry] of Object.entries(previewFigures)) {
    if (entry.status !== "ready") continue;
    const field = fieldById.get(itemId);
    if (field === undefined) continue;
    if (!isFigureEntryMatchingField(entry, field, localSpecsById.get(itemId))) continue;
    if (syncedCandidates[itemId] === entry.candidate) continue;
    if (skipCandidates?.get(itemId) === entry.candidate) continue;
    unsynced[itemId] = entry;
    targetIds.push(itemId);
  }

  if (targetIds.length === 0) {
    return {
      attempted: false,
      saved,
      syncedCandidates,
      notice: null,
      failed: false,
      versionConflict: false,
      failedItemIds: [],
    };
  }

  let effectiveSaved = saved;
  let effectiveFields = fields;
  let verifiedUnsynced: Record<string, PreviewFigureEntry> = unsynced;
  let verifiedTargetIds: string[] = targetIds;
  let skippedRemoteMismatch = 0;

  if (options.refreshBeforeSync === true) {
    if (api.getForm === undefined) {
      return {
        attempted: true,
        saved,
        syncedCandidates,
        notice: "无法读取最新草稿，请到编辑页核对后补图",
        failed: true,
        versionConflict: true,
        failedItemIds: targetIds,
      };
    }
    const detail = await api.getForm(saved.form.id);
    if (!alive()) {
      return {
        attempted: false,
        saved,
        syncedCandidates,
        notice: null,
        failed: false,
        versionConflict: false,
        failedItemIds: [],
      };
    }
    if (!detail.ok) {
      return {
        attempted: true,
        saved,
        syncedCandidates,
        notice: "未能打开最新草稿，请稍后重试或去编辑页检查",
        failed: true,
        versionConflict: true,
        failedItemIds: targetIds,
      };
    }
    effectiveSaved = {
      ok: true,
      form: detail.data.form,
      version: detail.data.version,
    };
    effectiveFields = detail.data.schema.items;
    const remoteById = new Map(
      effectiveFields.filter((f) => f.type !== "section").map((f) => [f.id, f]),
    );
    const remoteSpecsById = findItemSpecById(effectiveFields, options.blueprint);
    const nextUnsynced: Record<string, PreviewFigureEntry> = {};
    const nextTargetIds: string[] = [];
    for (const itemId of targetIds) {
      const entry = unsynced[itemId];
      const remoteField = remoteById.get(itemId);
      if (
        entry === undefined ||
        remoteField === undefined ||
        !isFigureEntryMatchingField(entry, remoteField, remoteSpecsById.get(itemId))
      ) {
        skippedRemoteMismatch += 1;
        continue;
      }
      nextUnsynced[itemId] = entry;
      nextTargetIds.push(itemId);
    }
    verifiedUnsynced = nextUnsynced;
    verifiedTargetIds = nextTargetIds;

    if (verifiedTargetIds.length === 0) {
      return {
        attempted: true,
        saved: effectiveSaved,
        syncedCandidates,
        notice: `已打开第 ${String(effectiveSaved.version.n)} 版草稿。另有 ${String(skippedRemoteMismatch)} 道题已修改或删除，未添加原配图`,
        failed: false,
        versionConflict: false,
        failedItemIds: [],
      };
    }
  }

  const persisted = await persistPreviewFigures({
    created: effectiveSaved,
    fields: effectiveFields,
    previewFigures: verifiedUnsynced,
    blueprint: options.blueprint,
    hasUnresolvedPositionGap:
      options.refreshBeforeSync === true ? undefined : options.hasUnresolvedPositionGap,
    api,
    ...(options.uploadedAssets === undefined ? {} : { uploadedAssets: options.uploadedAssets }),
    ...(options.rasterize === undefined ? {} : { rasterize: options.rasterize }),
    isAlive: alive,
  });

  const mergedSynced: Record<string, ReadyFigureCandidate> = {
    ...syncedCandidates,
    ...persisted.syncedCandidates,
  };
  const failedItemIds = verifiedTargetIds.filter((id) => persisted.syncedCandidates[id] === undefined);

  const stillLoadingCount = Object.values(previewFigures).filter(
    (entry) => entry.status === "loading",
  ).length;
  let notice = persisted.notice;
  if (skippedRemoteMismatch > 0 && notice !== null) {
    notice = `${notice}；另有 ${String(skippedRemoteMismatch)} 道题已修改或删除，未添加原配图`;
  }
  if (stillLoadingCount > 0 && notice !== null) {
    notice = `${notice}；另有 ${String(stillLoadingCount)} 张配图正在生成，完成后会自动保存到草稿`;
  }

  return {
    attempted: true,
    saved: persisted.saved,
    syncedCandidates: mergedSynced,
    notice,
    failed: !persisted.patchedOk || persisted.failedCount > 0,
    versionConflict: persisted.versionConflict,
    failedItemIds,
  };
}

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

/**
 * 解析重写超过等待超时才返回时的自动补写（#3）：
 * 使用最新 `saved.version.id` 乐观锁执行 `patchForm(setExplanation)`，遇到 `409 version_conflict`
 * 时支持刷新版本并核对目标题目的答案与题干一致后再落盘，绝不将旧解析永久留在草稿中。
 */
export async function syncLateUpdatedExplanations(options: {
  readonly saved: CreateFormResponse;
  readonly fields: readonly FormItem[];
  readonly pendingItemIds: readonly string[];
  readonly syncedExplanations: Readonly<Record<string, string>>;
  /** 创建草稿时各题的完整内容快照（题干/选项/答案/原解析）；本地任一内容变化即作废该待补写项。 */
  readonly syncedItemSnapshots?: DraftExplanationSnapshots;
  readonly explanationSync?: Readonly<Record<string, ExplanationSyncStatus>>;
  readonly skipExplanations?: ReadonlyMap<string, string>;
  readonly refreshBeforeSync?: boolean;
  readonly api: SaveDraftApi;
  readonly isAlive?: () => boolean;
}): Promise<SyncLateExplanationsResult> {
  const {
    saved,
    fields,
    pendingItemIds,
    syncedExplanations,
    syncedItemSnapshots,
    explanationSync,
    skipExplanations,
    api,
  } = options;
  const alive = options.isAlive ?? (() => true);
  if (pendingItemIds.length === 0 || api.patchForm === undefined) {
    return {
      attempted: false,
      saved,
      syncedExplanations,
      resolvedItemIds: [],
      failedItemIds: [],
      notice: null,
      failed: false,
      versionConflict: false,
    };
  }

  const fieldById = new Map(fields.map((f) => [f.id, f]));
  const targets: {
    readonly itemId: string;
    readonly field: FormItem;
    readonly explanation: string;
    readonly baseline: RewriteItemSnapshot | undefined;
  }[] = [];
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

  if (targets.length === 0) {
    return {
      attempted: false,
      saved,
      syncedExplanations,
      resolvedItemIds: invalidatedLocalIds,
      failedItemIds: [],
      notice:
        invalidatedLocalIds.length > 0
          ? `有 ${String(invalidatedLocalIds.length)} 道题已修改，未添加原解析`
          : null,
      failed: false,
      versionConflict: false,
    };
  }

  let effectiveSaved = saved;
  let validTargets = targets;
  const skippedRemoteIds: string[] = [];

  if (options.refreshBeforeSync === true) {
    if (api.getForm === undefined) {
      return {
        attempted: true,
        saved,
        syncedExplanations,
        resolvedItemIds: invalidatedLocalIds,
        failedItemIds: targets.map((t) => t.itemId),
        notice: "无法读取最新草稿，请到编辑页核对最新解析",
        failed: true,
        versionConflict: true,
      };
    }
    const detail = await api.getForm(saved.form.id);
    if (!alive()) {
      return {
        attempted: false,
        saved,
        syncedExplanations,
        resolvedItemIds: [],
        failedItemIds: [],
        notice: null,
        failed: false,
        versionConflict: false,
      };
    }
    if (!detail.ok) {
      return {
        attempted: true,
        saved,
        syncedExplanations,
        resolvedItemIds: invalidatedLocalIds,
        failedItemIds: targets.map((t) => t.itemId),
        notice: "未能打开最新草稿，请稍后重试或去编辑页核对解析",
        failed: true,
        versionConflict: true,
      };
    }
    effectiveSaved = {
      ok: true,
      form: detail.data.form,
      version: detail.data.version,
    };
    const remoteById = new Map(detail.data.schema.items.map((f) => [f.id, f]));
    const nextTargets: typeof targets = [];
    for (const target of targets) {
      const remoteField = remoteById.get(target.itemId);
      if (remoteField === undefined) {
        skippedRemoteIds.push(target.itemId);
        continue;
      }
      const expectedPersistedExp =
        target.baseline?.explanation ?? (syncedExplanations[target.itemId] ?? "");
      const remoteExp = itemExplanationOf(remoteField);
      // 刷新版本后必须同时核对题干、选项、答案及持久化解析与建稿原快照完全一致，
      // 只要另一窗口的教师已改写该题解析（即使题干与答案相同），也必须保留远端内容并跳过 AI 覆盖。
      const remoteStillMatchesOriginal =
        target.baseline !== undefined
          ? isRewriteSnapshotEqual(target.baseline, rewriteSnapshotOfItem(remoteField))
          : remoteExp === expectedPersistedExp &&
            answerSignatureOfItem(remoteField) === answerSignatureOfItem(target.field) &&
            figureContentSignatureOf(remoteField) === figureContentSignatureOf(target.field);
      if (!remoteStillMatchesOriginal) {
        skippedRemoteIds.push(target.itemId);
        continue;
      }
      nextTargets.push(target);
    }
    validTargets = nextTargets;
    if (validTargets.length === 0) {
      return {
        attempted: true,
        saved: effectiveSaved,
        syncedExplanations,
        resolvedItemIds: [...invalidatedLocalIds, ...skippedRemoteIds],
        failedItemIds: [],
        notice: `已打开第 ${String(effectiveSaved.version.n)} 版草稿。另有 ${String(skippedRemoteIds.length)} 道题已修改，保留最新草稿里的解析`,
        failed: false,
        versionConflict: false,
      };
    }
  }

  const ops: PatchOp[] = validTargets.map((item) => ({
    op: "setExplanation",
    itemId: item.itemId,
    explanation: item.explanation === "" ? null : item.explanation,
  }));

  const patched = await api.patchForm(effectiveSaved.form.id, {
    baseVersionId: effectiveSaved.version.id,
    ops,
  });
  if (!alive()) {
    return {
      attempted: false,
      saved: effectiveSaved,
      syncedExplanations,
      resolvedItemIds: [],
      failedItemIds: [],
      notice: null,
      failed: false,
      versionConflict: false,
    };
  }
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

export interface SaveDraftPanelProps {
  /** 当前生成出来的字段（`selectPreviewFields()` 的 node）。 */
  readonly fields: readonly FormItem[];
  /** 需求原文：标题从它派生。 */
  readonly requirementText: string;
  readonly kind: FormKind;
  /** 教师确认过的蓝图知识点：保存时把中文名一起带进 meta.objectives。 */
  readonly objectives: readonly Objective[];
  /** 面板调 `createForm`（有自动配图/补写解析时复用 `uploadAsset`/`patchForm`/`saveFigureRecipe`/`getForm`）；收窄依赖便于单测注入桩。 */
  readonly api: SaveDraftApi;
  /** 已保存的草稿由 `App` 持有：生成页重渲染不丢「去编辑」的入口。 */
  readonly saved: CreateFormResponse | null;
  readonly onSaved: (value: CreateFormResponse) => void;
  /** #3 等待在途采纳答案解析重写收口并返回最新题目列表及未完成题 id，防旧解析冻结进草稿。 */
  readonly waitForPendingExplanationRewrites?: () => Promise<
    readonly FormItem[] | PendingExplanationsSnapshot
  >;
  /** #3 各题解析异步同步状态，用于超时后监听重写完成/失败并自动补写草稿。 */
  readonly explanationSync?: Readonly<Record<string, ExplanationSyncStatus>>;
  /** #5 生成后自动生成的预览配图：保存草稿时自动光栅化上传并关联落盘。 */
  readonly previewFigures?: Readonly<Record<string, PreviewFigureEntry>>;
  /** #5 等待在途自动配图/重生成收口并返回最新配图快照与仍在加载项（带安全超时上限，防漏图）。 */
  readonly waitForPendingPreviewFigures?: () => Promise<PendingPreviewFiguresSnapshot>;
  /** P45 答案独立核对：待复核题数，大于 0 时仅作非阻塞提示。 */
  readonly pendingDisputes?: number;
  /** 用于前后测对比的原卷和对应版本。 */
  readonly derivedFrom?: PracticeSource | null;
  readonly plannedTotalScore?: number | null;
  /** 本轮生成绑定的蓝图与未修复题位缺口状态：用于落盘与 409 冲突重试时重新核对配图签名。 */
  readonly blueprint?: FormBlueprint | null;
  readonly hasUnresolvedPositionGap?: boolean;
}

export function SaveDraftPanel({
  fields,
  requirementText,
  kind,
  objectives,
  api,
  saved,
  onSaved,
  waitForPendingExplanationRewrites,
  explanationSync,
  previewFigures,
  waitForPendingPreviewFigures,
  pendingDisputes = 0,
  derivedFrom,
  plannedTotalScore = null,
  blueprint = null,
  hasUnresolvedPositionGap = false,
}: SaveDraftPanelProps): JSX.Element {
  const [savingPhase, setSavingPhase] = useState<SaveDraftPhase>("idle");
  const saving = savingPhase !== "idle";
  const [editedTitle, setEditedTitle] = useState<string | null>(null);
  const title = editedTitle ?? studentTitle(fields, requirementText, blueprint?.title, kind);
  const emptyTitle = title.trim() === "";
  const [figureSaveNotice, setFigureSaveNotice] = useState<string | null>(null);
  const [lateSyncing, setLateSyncing] = useState<"idle" | "explanations" | "figures">("idle");
  const [lateSyncFailed, setLateSyncFailed] = useState(false);
  const [lateSyncFailedKind, setLateSyncFailedKind] = useState<"figures" | "explanations">("figures");
  const [lateSyncVersionConflict, setLateSyncVersionConflict] = useState(false);
  const [failure, setFailure] = useState<PublishFailureView | null>(null);
  const [acceptedScore, setAcceptedScore] = useState<{ readonly actual: number; readonly planned: number } | null>(null);
  const previewFiguresRef = useRef(previewFigures);
  previewFiguresRef.current = previewFigures;
  const explanationSyncRef = useRef(explanationSync);
  explanationSyncRef.current = explanationSync;
  const savedRef = useRef(saved);
  savedRef.current = saved;
  const fieldsRef = useRef(fields);
  fieldsRef.current = fields;
  const blueprintRef = useRef(blueprint);
  blueprintRef.current = blueprint;
  const hasUnresolvedPositionGapRef = useRef(hasUnresolvedPositionGap);
  hasUnresolvedPositionGapRef.current = hasUnresolvedPositionGap;
  const syncedCandidatesRef = useRef<Readonly<Record<string, ReadyFigureCandidate>>>({});
  const failedSkipRef = useRef<Map<string, ReadyFigureCandidate>>(new Map());
  const uploadedAssetsRef = useRef<Map<ReadyFigureCandidate, UploadedFigureAsset>>(new Map());
  const syncedExplanationsRef = useRef<Readonly<Record<string, string>>>({});
  const syncedItemSnapshotsRef = useRef<DraftExplanationSnapshots>({});
  const pendingExplanationIdsRef = useRef<Set<string>>(new Set());
  const failedExplanationSkipRef = useRef<Map<string, string>>(new Map());
  const lateSyncVersionConflictRef = useRef(false);
  const draftSyncingRef = useRef(false);

  // 新一轮生成清空草稿时重置同步追踪与已上传资产缓存。
  useEffect(() => {
    if (saved === null) {
      syncedCandidatesRef.current = {};
      failedSkipRef.current.clear();
      uploadedAssetsRef.current.clear();
      syncedExplanationsRef.current = {};
      syncedItemSnapshotsRef.current = {};
      pendingExplanationIdsRef.current.clear();
      failedExplanationSkipRef.current.clear();
      lateSyncVersionConflictRef.current = false;
      setLateSyncFailed(false);
      setLateSyncFailedKind("figures");
      setLateSyncVersionConflict(false);
      setLateSyncing("idle");
      setFigureSaveNotice(null);
    }
  }, [saved]);

  // 卸载后不再 setState：请求还在路上时用户可能已经清空重来。
  // 挂载时置回 true —— StrictMode 的双挂载会先跑一次 cleanup，不置回就永远拿不到结果。
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const triggerDraftSync = useCallback(
    (ignoreFailedSkip: boolean, refreshVersion: boolean): void => {
      const currentSaved = savedRef.current;
      if (currentSaved === null || draftSyncingRef.current) return;
      // 已知存在 409 版本冲突时，未触发「刷新版本并同步」前不再对旧 baseVersionId 盲目发起自动补写。
      if (!refreshVersion && lateSyncVersionConflictRef.current) return;
      if (ignoreFailedSkip) {
        failedSkipRef.current.clear();
        failedExplanationSkipRef.current.clear();
      }

      const currentFields = fieldsRef.current;
      const currentFieldById = new Map(currentFields.map((f) => [f.id, f]));
      const currentExpSync = explanationSyncRef.current;

      // 1) 优先检查超时遗留的解析重写：失败给明确提示，就绪则串行补写 setExplanation。
      if (pendingExplanationIdsRef.current.size > 0) {
        let failedRewriteCount = 0;
        let settledUnchangedCount = 0;
        let invalidatedCount = 0;
        for (const itemId of pendingExplanationIdsRef.current) {
          const status = currentExpSync?.[itemId]?.status;
          const field = currentFieldById.get(itemId);
          const baseline = syncedItemSnapshotsRef.current[itemId];
          if (
            field === undefined ||
            (baseline !== undefined &&
              !isSameDraftItemContent(baseline, rewriteSnapshotOfItem(field)))
          ) {
            pendingExplanationIdsRef.current.delete(itemId);
            invalidatedCount += 1;
            continue;
          }
          const currentExp = itemExplanationOf(field);
          const persistedExp = baseline?.explanation ?? (syncedExplanationsRef.current[itemId] ?? "");
          const changed = currentExp !== undefined && currentExp !== persistedExp;
          if (status === "error" && !changed) {
            pendingExplanationIdsRef.current.delete(itemId);
            failedRewriteCount += 1;
          } else if (currentExpSync !== undefined && status === undefined && !changed) {
            pendingExplanationIdsRef.current.delete(itemId);
            settledUnchangedCount += 1;
          }
        }
        if (failedRewriteCount > 0) {
          setFigureSaveNotice(
            `另有 ${String(failedRewriteCount)} 题解析自动生成失败，草稿仍保留旧解析（请到编辑页重写）`,
          );
        } else if (invalidatedCount > 0 && pendingExplanationIdsRef.current.size === 0) {
          setFigureSaveNotice(
            `有 ${String(invalidatedCount)} 道题已修改，未添加原解析`,
          );
        } else if (settledUnchangedCount > 0 && pendingExplanationIdsRef.current.size === 0) {
          setFigureSaveNotice((prev) =>
            prev !== null && prev.includes("解析仍在生成中") ? null : prev,
          );
        }

        const pendingList = [...pendingExplanationIdsRef.current];
        const hasReadyExplanation = pendingList.some((itemId) => {
          if (currentExpSync?.[itemId]?.status === "loading") return false;
          const field = currentFieldById.get(itemId);
          if (field === undefined) return false;
          const baseline = syncedItemSnapshotsRef.current[itemId];
          if (baseline !== undefined && !isSameDraftItemContent(baseline, rewriteSnapshotOfItem(field))) {
            return false;
          }
          const currentExp = itemExplanationOf(field);
          if (currentExp === undefined) return false;
          const persistedExp = baseline?.explanation ?? (syncedExplanationsRef.current[itemId] ?? "");
          if (currentExp === persistedExp) return false;
          if (!ignoreFailedSkip && failedExplanationSkipRef.current.get(itemId) === currentExp) {
            return false;
          }
          return true;
        });

        if (hasReadyExplanation) {
          draftSyncingRef.current = true;
          setLateSyncing("explanations");
          setLateSyncFailed(false);
          let hitConflict = false;

          void syncLateUpdatedExplanations({
            saved: currentSaved,
            fields: currentFields,
            pendingItemIds: pendingList,
            syncedExplanations: syncedExplanationsRef.current,
            syncedItemSnapshots: syncedItemSnapshotsRef.current,
            ...(currentExpSync === undefined ? {} : { explanationSync: currentExpSync }),
            ...(ignoreFailedSkip ? {} : { skipExplanations: failedExplanationSkipRef.current }),
            refreshBeforeSync: refreshVersion,
            api,
            isAlive: () => alive.current,
          })
            .then((res) => {
              if (!alive.current) return;
              syncedExplanationsRef.current = res.syncedExplanations;
              for (const id of res.resolvedItemIds) {
                pendingExplanationIdsRef.current.delete(id);
              }
              hitConflict = res.versionConflict;
              lateSyncVersionConflictRef.current = res.versionConflict;
              setLateSyncVersionConflict(res.versionConflict);
              if (res.failed) {
                const latestFieldById = new Map(fieldsRef.current.map((f) => [f.id, f]));
                for (const id of res.failedItemIds) {
                  const f = latestFieldById.get(id);
                  const exp = f === undefined ? undefined : itemExplanationOf(f);
                  if (exp !== undefined) {
                    failedExplanationSkipRef.current.set(id, exp);
                  }
                }
                setLateSyncFailedKind("explanations");
                setLateSyncFailed(true);
              } else {
                setLateSyncFailed(false);
              }
              if (res.notice !== null) {
                setFigureSaveNotice(res.notice);
              }
              if (res.saved.version.id !== currentSaved.version.id) {
                savedRef.current = res.saved;
                onSaved(res.saved);
              }
            })
            .finally(() => {
              draftSyncingRef.current = false;
              if (alive.current) {
                setLateSyncing("idle");
                if (!hitConflict) {
                  triggerDraftSync(false, false);
                }
              }
            });
          return;
        }
      }

      // 2) 检查晚到就绪或待重试的预览配图：按题干/选项/主考点/蓝图绑定签名校验并复用已上传资产。
      const currentFigures = previewFiguresRef.current;
      if (currentFigures === undefined) return;
      const currentSpecsById = findItemSpecById(currentFields, blueprintRef.current, {
        hasUnresolvedPositionGap: hasUnresolvedPositionGapRef.current,
      });

      const hasPendingFigureWork = Object.entries(currentFigures).some(([itemId, entry]) => {
        if (entry.status !== "ready") return false;
        const field = currentFieldById.get(itemId);
        if (field === undefined || field.type === "section") return false;
        if (!isFigureEntryMatchingField(entry, field, currentSpecsById.get(itemId))) return false;
        if (syncedCandidatesRef.current[itemId] === entry.candidate) return false;
        if (!ignoreFailedSkip && failedSkipRef.current.get(itemId) === entry.candidate) {
          return false;
        }
        return true;
      });
      if (!hasPendingFigureWork) return;

      draftSyncingRef.current = true;
      setLateSyncing("figures");
      setLateSyncFailed(false);
      let hitConflict = false;

      void syncLateReadyPreviewFigures({
        saved: currentSaved,
        fields: currentFields,
        previewFigures: currentFigures,
        blueprint: blueprintRef.current,
        hasUnresolvedPositionGap: hasUnresolvedPositionGapRef.current,
        syncedCandidates: syncedCandidatesRef.current,
        ...(ignoreFailedSkip ? {} : { skipCandidates: failedSkipRef.current }),
        uploadedAssets: uploadedAssetsRef.current,
        refreshBeforeSync: refreshVersion,
        api,
        isAlive: () => alive.current,
      })
        .then((res) => {
          if (!alive.current) return;
          syncedCandidatesRef.current = res.syncedCandidates;
          hitConflict = res.versionConflict;
          lateSyncVersionConflictRef.current = res.versionConflict;
          setLateSyncVersionConflict(res.versionConflict);
          if (res.failed) {
            for (const itemId of res.failedItemIds) {
              const entry = previewFiguresRef.current?.[itemId];
              if (entry?.status === "ready") {
                failedSkipRef.current.set(itemId, entry.candidate);
              }
            }
            setLateSyncFailedKind("figures");
            setLateSyncFailed(true);
          } else {
            setLateSyncFailed(false);
          }
          if (res.notice !== null) {
            setFigureSaveNotice(res.notice);
          }
          if (res.saved.version.id !== currentSaved.version.id) {
            savedRef.current = res.saved;
            onSaved(res.saved);
          }
        })
        .finally(() => {
          draftSyncingRef.current = false;
          if (alive.current) {
            setLateSyncing("idle");
            // 若本次补写期间有新解析或另一张配图变为就绪（且未遇版本冲突阻塞），立刻接力串行补写。
            if (!hitConflict) {
              triggerDraftSync(false, false);
            }
          }
        });
    },
    [api, onSaved],
  );

  // 超时后或草稿已保存期间，只要出现新的解析重写结果或 ready 预览图即串行补写到草稿最新版本。
  useEffect(() => {
    if (saved === null || saving) return;
    triggerDraftSync(false, false);
  }, [saved, saving, fields, previewFigures, explanationSync, blueprint, hasUnresolvedPositionGap, triggerDraftSync]);

  // 每次渲染都重算：本组件只在 `status === "done"` 之后挂载，
  // 渲染次数与"用户点了几个按钮"同级，为它加 memo 反而要维护一个不稳定的依赖数组。
  const draft = buildPublishDraft(
    fields,
    requirementText,
    kind,
    objectives,
    derivedFrom ?? undefined,
    title,
    blueprint,
    hasUnresolvedPositionGap,
  );
  const blocked = draft.ok ? null : describeDraftFailure(draft);
  const actualScore = draft.ok ? draft.totalScore : null;
  const scoreDiffers = actualScore !== null && plannedTotalScore !== null && actualScore !== plannedTotalScore;
  const needsScoreConfirmation =
    scoreDiffers && (acceptedScore?.actual !== actualScore || acceptedScore.planned !== plannedTotalScore);

  async function handleSave(): Promise<void> {
    if (saving || emptyTitle || needsScoreConfirmation) return;
    setFailure(null);

    const current = buildPublishDraft(
      fields,
      requirementText,
      kind,
      objectives,
      derivedFrom ?? undefined,
      title,
      blueprintRef.current,
      hasUnresolvedPositionGapRef.current,
    );
    if (!current.ok) {
      setFailure(describeDraftFailure(current));
      return;
    }

    setFigureSaveNotice(null);
    setLateSyncFailed(false);
    setLateSyncVersionConflict(false);
    lateSyncVersionConflictRef.current = false;
    failedSkipRef.current.clear();
    failedExplanationSkipRef.current.clear();
    uploadedAssetsRef.current.clear();
    const result = await saveDraftWithFigures({
      buildDraft: (latestFields) =>
        buildPublishDraft(
          latestFields,
          requirementText,
          kind,
          objectives,
          derivedFrom ?? undefined,
          title,
          blueprintRef.current,
          hasUnresolvedPositionGapRef.current,
        ),
      fields,
      blueprint: blueprintRef.current,
      hasUnresolvedPositionGap: hasUnresolvedPositionGapRef.current,
      api,
      getLatestPreviewFigures: () => previewFiguresRef.current,
      ...(waitForPendingExplanationRewrites === undefined
        ? {}
        : { waitForPendingExplanationRewrites }),
      ...(waitForPendingPreviewFigures === undefined ? {} : { waitForPendingPreviewFigures }),
      uploadedAssets: uploadedAssetsRef.current,
      isAlive: () => alive.current,
      onPhase: (phase) => {
        if (alive.current) setSavingPhase(phase);
      },
    });
    if (!alive.current || result.ok === "aborted") return;
    setSavingPhase("idle");
    if (result.ok === "draft_invalid") {
      setFailure(describeDraftFailure(result.draft));
      return;
    }
    if (!result.ok) {
      setFailure(describePublishFailure(result.failure));
      return;
    }
    syncedCandidatesRef.current = result.syncedCandidates;
    syncedExplanationsRef.current = result.syncedExplanations;
    syncedItemSnapshotsRef.current = result.syncedItemSnapshots;
    pendingExplanationIdsRef.current = new Set(result.pendingExplanationIds);
    lateSyncVersionConflictRef.current = result.versionConflict;
    setLateSyncVersionConflict(result.versionConflict);
    if (!result.patchedOk || result.failedCount > 0) {
      // 初次保存失败的候选图登记进 skip 表，避免 useEffect 立即重复盲试；改由用户点击重试/刷新版本按钮或新 ready 图触发。
      const latestMap = previewFiguresRef.current;
      if (latestMap !== undefined) {
        for (const [itemId, entry] of Object.entries(latestMap)) {
          if (entry.status === "ready" && result.syncedCandidates[itemId] !== entry.candidate) {
            failedSkipRef.current.set(itemId, entry.candidate);
          }
        }
      }
      setLateSyncFailedKind("figures");
      setLateSyncFailed(true);
    }
    savedRef.current = result.saved;
    setFigureSaveNotice(result.notice);
    onSaved(result.saved);
  }

  const shownFailure = failure ?? blocked;

  if (saved !== null) {
    return (
      <div className="flex shrink-0 flex-col gap-1 border-t border-line p-2" data-testid="saved-draft">
        <h2 className="m-0 text-sm font-semibold">草稿已保存</h2>
        <p className="m-0 text-sm text-success" aria-live="polite">
          {`${saved.form.title} · 已保存第 ${String(saved.version.n)} 版草稿`}
        </p>
        {figureSaveNotice === null && lateSyncing === "idle" ? null : (
          <div className="flex flex-wrap items-center gap-2">
            <p className="m-0 text-xs text-muted" role="status" data-testid="saved-draft-figures-notice">
              {lateSyncing === "explanations"
                ? "正在保存新解析…"
                : lateSyncing === "figures"
                  ? "正在保存新配图…"
                  : figureSaveNotice}
            </p>
            {lateSyncFailed && lateSyncing === "idle" ? (
              <button
                type="button"
                data-testid="retry-sync-figures"
                onClick={() => {
                  triggerDraftSync(true, lateSyncVersionConflictRef.current);
                }}
                className="rounded-sm border border-accent px-2 py-0.5 text-xs text-accent hover:bg-bg"
              >
                {lateSyncVersionConflict
                  ? "更新草稿并补充内容"
                  : lateSyncFailedKind === "explanations"
                    ? "重新保存解析"
                    : "重新保存配图"}
              </button>
            ) : null}
          </div>
        )}
        <p className="m-0 text-xs text-muted">
          在编辑页检查题目，点击「发布」后学生才能看到这份草稿。
        </p>
        <div className="flex flex-wrap gap-1">
          <Link
            href={routeToPath({ name: "edit", formId: saved.form.id })}
            data-testid="saved-draft-link"
            className="rounded-sm bg-accent px-2 py-1 text-sm font-medium text-white hover:opacity-90"
          >
            去编辑并发布
          </Link>
          <Link
            href={DASHBOARD_PATH}
            className="rounded-sm border border-line px-2 py-1 text-sm text-muted hover:border-accent hover:text-accent"
          >
            回看板
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="flex shrink-0 flex-col gap-1 border-t border-line p-2">
      <label className="flex min-w-0 flex-col gap-1 text-sm font-semibold">
        {kind === "quiz" ? "试卷标题" : "问卷标题"}
        <input
          data-testid="draft-title"
          className="min-h-[44px] w-full rounded-sm border border-line bg-surface px-2 font-normal text-ink"
          value={title}
          disabled={saving}
          maxLength={LIMITS.formTitleMax}
          aria-invalid={emptyTitle}
          onChange={(event) => setEditedTitle(event.target.value)}
        />
      </label>
      {emptyTitle && <p className="m-0 text-xs text-danger" role="alert">请填写标题</p>}

      {draft.ok ? (
        <p className="m-0 text-xs text-muted">
          {FORM_KIND_LABELS[kind]} · {String(fields.filter(item => item.type !== "section").length)} 题
          {draft.totalScore === null ? "" : ` · 满分 ${String(draft.totalScore)} 分`}
        </p>
      ) : null}
      <p className="m-0 text-xs text-muted">保存后可继续修改，学生暂时看不到这份草稿。</p>

      {scoreDiffers ? (
        <label className="flex items-start gap-2 text-xs text-ink">
          <input
            type="checkbox"
            data-testid="accept-score-deviation"
            checked={!needsScoreConfirmation}
            onChange={(event) => {
              setAcceptedScore(event.target.checked ? { actual: actualScore, planned: plannedTotalScore } : null);
            }}
          />
          { `计划总分 ${String(plannedTotalScore)} 分，当前卷面 ${String(actualScore)} 分。确认按当前分值保存。` }
        </label>
      ) : null}

      {pendingDisputes > 0 ? (
        <p
          role="alert"
          data-testid="dispute-save-hint"
          className="m-0 rounded-sm border border-accent bg-bg px-2 py-1 text-xs text-ink"
        >
          还有 {String(pendingDisputes)} 题答案待复核，仍可先保存草稿。
        </p>
      ) : null}

      <button
        type="button"
        data-testid="save-draft"
        onClick={() => {
          void handleSave();
        }}
        disabled={saving || emptyTitle || blocked !== null || needsScoreConfirmation}
        className="w-full rounded-sm bg-accent px-2 py-2 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-40"
      >
        {savingPhase === "syncing_explanations"
          ? "正在保存解析和草稿…"
          : savingPhase === "uploading_figures"
            ? "正在保存配图…"
            : savingPhase === "waiting_figures"
              ? "等待配图并保存草稿…"
              : saving
                ? "正在保存草稿…"
                : "保存为草稿"}
      </button>

      {shownFailure === null ? null : (
        <div role="alert" className="flex flex-col gap-1 rounded-sm border border-danger p-1">
          <p className="m-0 text-xs break-words text-danger">{shownFailure.message}</p>
          {shownFailure.showLogin ? (
            <Link
              href={LOGIN_PATH}
              className="w-fit rounded-sm border border-accent px-2 py-1 text-xs text-accent hover:bg-bg"
            >
              先登录
            </Link>
          ) : null}
        </div>
      )}
    </div>
  );
}
