import { useEffect } from "react";
import type { BlueprintItemSpec, FormBlueprint, FormItem } from "@intentform/schema";
import type { TeacherApi } from "./api/teacher";
import {
  figureContentSignatureOf,
  runAutoPreviewFigures,
  selectAutoPreviewFigureItems,
  type PreviewFigureEntry,
} from "./figure/auto-preview";
import type { GenerationWorkspace } from "./useGenerationWorkspace";

interface AutomaticFigureOptions {
  readonly enabled: boolean;
  readonly fieldNodes: readonly FormItem[];
  readonly activeBlueprint: FormBlueprint | null;
  readonly hasUnresolvedPositionGap: boolean;
  readonly itemSpecsById: ReadonlyMap<string, BlueprintItemSpec>;
}

export function useAutomaticFigures(
  workspace: GenerationWorkspace,
  api: TeacherApi,
  { enabled, fieldNodes, activeBlueprint, hasUnresolvedPositionGap, itemSpecsById }: AutomaticFigureOptions,
) {
  const {
    updatePreviewFigures, aliveRef, generationEpochRef, latestItemsRef, latestItemSpecsByIdRef,
    autoFigureAbortRef, autoFigureTriggeredEpochRef, autoFigurePromiseRef, singleFigureTokenRef,
  } = workspace;

  // 每轮仅在试卷完整时启动一次。显式移除、换题或教师编辑优先于在途结果。
  useEffect(() => {
    if (!enabled) return;
    const epoch = generationEpochRef.current;
    if (autoFigureTriggeredEpochRef.current === epoch) return;
    autoFigureTriggeredEpochRef.current = epoch;

    const targets = selectAutoPreviewFigureItems(fieldNodes, activeBlueprint, {
      hasUnresolvedPositionGap,
    });
    if (targets.length === 0) return;

    autoFigureAbortRef.current?.abort();
    const controller = new AbortController();
    autoFigureAbortRef.current = controller;

    const batchTokens = new Map<string, number>();
    for (const item of targets) {
      const nextToken = (singleFigureTokenRef.current.get(item.id) ?? 0) + 1;
      singleFigureTokenRef.current.set(item.id, nextToken);
      batchTokens.set(item.id, nextToken);
    }

    updatePreviewFigures((current) => {
      const next: Record<string, PreviewFigureEntry> = { ...current };
      for (const item of targets) {
        if (next[item.id]?.status !== "removed") {
          next[item.id] = {
            status: "loading",
            contentSignature: figureContentSignatureOf(item, itemSpecsById.get(item.id)),
          };
        }
      }
      return next;
    });

    const batchPromise = runAutoPreviewFigures({
      items: targets,
      itemSpecsById,
      previewFigure: api.previewFigure,
      signal: controller.signal,
      getCurrentContentSignature: (itemId) => {
        if (singleFigureTokenRef.current.get(itemId) !== batchTokens.get(itemId)) return undefined;
        const current = latestItemsRef.current.get(itemId);
        if (current === undefined) return undefined;
        return figureContentSignatureOf(current, latestItemSpecsByIdRef.current.get(itemId));
      },
      onUpdate: ({ itemId, entry, contentSignature }) => {
        if (
          !aliveRef.current ||
          controller.signal.aborted ||
          autoFigureAbortRef.current !== controller ||
          generationEpochRef.current !== epoch ||
          singleFigureTokenRef.current.get(itemId) !== batchTokens.get(itemId)
        ) {
          return;
        }
        const currentItem = latestItemsRef.current.get(itemId);
        if (
          contentSignature !== undefined &&
          (currentItem === undefined ||
            figureContentSignatureOf(currentItem, latestItemSpecsByIdRef.current.get(itemId)) !==
              contentSignature)
        ) {
          return;
        }
        updatePreviewFigures((current) => {
          if (current[itemId]?.status === "removed") return current;
          if (entry === null) {
            const existing = current[itemId];
            if (existing === undefined) return current;
            if (
              contentSignature !== undefined &&
              existing.contentSignature !== undefined &&
              existing.contentSignature !== contentSignature
            ) {
              return current;
            }
            const next = { ...current };
            delete next[itemId];
            return next;
          }
          return { ...current, [itemId]: entry };
        });
      },
    }).finally(() => {
      if (autoFigurePromiseRef.current === batchPromise) {
        autoFigurePromiseRef.current = null;
      }
      if (!aliveRef.current || autoFigureAbortRef.current !== controller) return;
      autoFigureAbortRef.current = null;
    });
    autoFigurePromiseRef.current = batchPromise;
    void batchPromise;
  }, [enabled, fieldNodes, activeBlueprint, hasUnresolvedPositionGap, itemSpecsById, api, updatePreviewFigures]);
}
