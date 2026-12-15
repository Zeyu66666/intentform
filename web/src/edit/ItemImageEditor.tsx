/**
 * 单题配图：上传 / 预览 / 移除。
 *
 * 上传是**立即发生的**（拿到 assetId 才可能落进 `setImage` op），但真正的版本变更
 * 仍等教师点保存：图片先成为表单下的资产，题目草稿只引用它的 id。这样教师传错图
 * 再换一张，不会连续产生两个版本；未保存就离开顶多留下一个没被引用的资产。
 */

import { useEffect, useLayoutEffect, useRef, useState } from "react";

import type { ChoiceOption, FigureRecipeRecord, ItemImage } from "@intentform/schema";

import type { TeacherApi } from "../api/teacher";
import type { ReadyFigureCandidate } from "../figure/figure-state";
import { QuestionImage } from "../render/QuestionImage";
import { FigurePanel } from "./FigurePanel";

const BUTTON =
  "inline-flex min-h-[36px] cursor-pointer items-center rounded-sm border border-line bg-surface px-2 text-sm text-ink hover:border-accent hover:text-accent";

export interface ItemImageEditorProps {
  readonly formId: string;
  readonly api: TeacherApi;
  readonly image: ItemImage | null;
  readonly onImage: (image: ItemImage | null) => void;
  readonly baseVersionId?: string;
  readonly itemId?: string;
  readonly stem?: string;
  readonly options?: readonly ChoiceOption[] | null;
  readonly savedRecipe?: FigureRecipeRecord | null;
  readonly onRecipeSaved?: (recipe: FigureRecipeRecord) => void;
  readonly batchCandidate?: ReadyFigureCandidate | null;
  readonly onDiscardBatch?: () => void;
}

const useContextEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

export function ItemImageEditor({
  formId,
  api,
  image,
  onImage,
  baseVersionId,
  itemId,
  stem,
  options,
  savedRecipe,
  onRecipeSaved,
  batchCandidate,
  onDiscardBatch,
}: ItemImageEditorProps): JSX.Element {
  const [busy, setBusy] = useState(false);
  const [uploadRevision, setUploadRevision] = useState(0);
  const [drawing, setDrawing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const uploadRef = useRef<AbortController | null>(null);
  const inputKey = JSON.stringify([formId, baseVersionId, itemId, stem, options, image?.assetId]);
  useContextEffect(() => {
    setBusy(false);
    setError(null);
    return () => {
      uploadRef.current?.abort();
      uploadRef.current = null;
    };
  }, [inputKey]);

  const upload = (file: File): void => {
    if (drawing) return;
    onDiscardBatch?.();
    uploadRef.current?.abort();
    const controller = new AbortController();
    uploadRef.current = controller;
    setBusy(true);
    setError(null);
    void api.uploadAsset(formId, file, controller.signal).then((outcome) => {
      if (controller.signal.aborted || uploadRef.current !== controller) return;
      uploadRef.current = null;
      setBusy(false);
      if (!outcome.ok) {
        setError(outcome.failure.message);
        return;
      }
      setUploadRevision(value => value + 1);
      onImage({ assetId: outcome.data.assetId, alt: "题目配图" });
    }).catch(() => {
      if (controller.signal.aborted || uploadRef.current !== controller) return;
      uploadRef.current = null;
      setBusy(false);
      setError("图片上传失败，请重新选择图片。");
    });
  };

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <label className={`${BUTTON} ${busy || drawing ? "cursor-not-allowed opacity-60" : ""}`}>
          {image === null ? "上传配图" : "更换配图"}
          <input
            ref={fileInputRef}
            type="file"
            data-testid="edit-image-file"
            accept="image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp"
            disabled={busy || drawing}
            onChange={(event) => {
              const file = event.currentTarget.files?.[0];
              event.currentTarget.value = "";
              if (file !== undefined) upload(file);
            }}
            className="sr-only"
          />
        </label>
        {image === null ? null : (
          <button
            type="button"
            data-testid="edit-image-remove"
            disabled={busy || drawing}
            onClick={() => {
              setError(null);
              setUploadRevision(value => value + 1);
              onImage(null);
            }}
            className="text-sm text-danger underline underline-offset-2 disabled:opacity-50"
          >
            移除
          </button>
        )}
        {busy ? <span className="text-xs text-muted">上传中…</span> : null}
      </div>

      {error === null ? null : (
        <p className="m-0 text-xs text-danger" role="alert" data-testid="edit-image-error">
          {error}
        </p>
      )}

      {baseVersionId !== undefined && itemId !== undefined ? (
        <fieldset className="m-0 min-w-0 border-0 p-0" disabled={busy}>
          <FigurePanel
            key={uploadRevision}
            onBusyChange={setDrawing}
            formId={formId}
            baseVersionId={baseVersionId}
            itemId={itemId}
            stem={stem ?? ""}
            options={options ?? null}
            api={api}
            currentImage={image}
            onImage={onImage}
            onFallbackUpload={() => {
              fileInputRef.current?.click();
            }}
            {...(savedRecipe === undefined ? {} : { savedRecipe })}
            {...(onRecipeSaved === undefined ? {} : { onRecipeSaved })}
            {...(onDiscardBatch === undefined ? {} : { onDiscardBatch })}
            {...(batchCandidate === undefined ? {} : { batchCandidate })}
          />
        </fieldset>
      ) : null}

      <QuestionImage image={image} />
      {image === null ? (
        <p className="m-0 text-xs text-muted">支持 PNG、JPEG、WebP 图片，最大 5 MB。</p>
      ) : null}
    </div>
  );
}
