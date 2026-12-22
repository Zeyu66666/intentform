import {
  type CreateFormResponse,
  type FormBlueprint,
  type FormItem,
  FIGURE_ENGINE_VERSION,
  type PatchOp,
  LIMITS,
} from "@intentform/schema";
import { findItemSpecById, type PreviewFigureEntry } from "../figure/auto-preview";
import type { ReadyFigureCandidate } from "../figure/figure-state";
import { isFigureEntryMatchingField, type SaveDraftApi, type UploadedFigureAsset } from "./draft-snapshots";
import { isVersionConflict } from "../api/failures";
import { rasterizeFigureToPng, type RasterizeFigureInput } from "../figure/rasterize";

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

export interface UploadedPreview extends UploadedFigureAsset {
  readonly itemId: string;
  readonly candidate: ReadyFigureCandidate;
}

export async function attachUploadedFigures({
  api, created, uploaded, failedCount, alive, patchForm,
}: {
  readonly api: SaveDraftApi;
  readonly created: CreateFormResponse;
  readonly uploaded: readonly UploadedPreview[];
  readonly patchForm: NonNullable<SaveDraftApi["patchForm"]>;
  readonly failedCount: number;
  readonly alive: () => boolean;
}): Promise<PersistPreviewFiguresResult> {
  const formId = created.form.id;
  const baseVersionId = created.version.id;
  const ops: PatchOp[] = uploaded.map((item) => ({
    op: "setImage",
    itemId: item.itemId,
    image: {
      assetId: item.assetId,
      ...(item.alt === "" ? {} : { alt: item.alt }),
    },
  }));

  const patched = await patchForm.call(api, formId, { baseVersionId, ops });
  if (!alive()) return unchanged(created, failedCount, false);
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


export const unchanged = (created: CreateFormResponse, failedCount = 0, patchedOk = true): PersistPreviewFiguresResult => ({
  saved: created,
  notice: null,
  syncedCandidates: {},
  uploadedCount: 0,
  failedCount,
  patchedOk,
  versionConflict: false,
});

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
  const { created, previewFigures, api } = options;
  if (
    previewFigures === undefined ||
    api.uploadAsset === undefined ||
    api.patchForm === undefined
  ) {
    return unchanged(created);
  }

  const targets = pendingPreviewFigures(previewFigures, options);
  if (targets.length === 0) return unchanged(created);

  const rasterizeFn = options.rasterize ?? rasterizeFigureToPng;
  const alive = options.isAlive ?? (() => true);
  const formId = created.form.id;
  const uploaded: UploadedPreview[] = [];
  let failedCount = 0;

  for (const { itemId, candidate } of targets) {
    if (!alive()) return unchanged(created, failedCount, false);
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
      if (!alive()) return unchanged(created, failedCount, false);
      const upload = await api.uploadAsset(formId, pngFile);
      if (!alive()) return unchanged(created, failedCount, false);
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

  return attachUploadedFigures({
    api, created, uploaded, failedCount, alive, patchForm: api.patchForm,
  });
}
