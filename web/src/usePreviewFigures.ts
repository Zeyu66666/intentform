import { useEffect, useCallback } from "react";
import type { BlueprintItemSpec, FormBlueprint, FormItem } from "@intentform/schema";
import type { TeacherApi } from "./api/teacher";
import {
  figureContentSignatureOf,
  runAutoPreviewFigures,
  selectAutoPreviewFigureItems,
  type PreviewFigureEntry,
  buildPreviewFigureRequest,
  mapPreviewFigureOutcome,
} from "./figure/auto-preview";
import { type GenerationWorkspace, waitForDraftTasks } from "./useGenerationWorkspace";
import { figureInputIssue } from "./figure/figure-input";
import type { PendingPreviewFiguresSnapshot } from "./publish/SaveDraftPanel";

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
  }, [
    enabled, fieldNodes, activeBlueprint, hasUnresolvedPositionGap, itemSpecsById, api,
    updatePreviewFigures, generationEpochRef, autoFigureTriggeredEpochRef, autoFigureAbortRef,
    singleFigureTokenRef, latestItemsRef, latestItemSpecsByIdRef, aliveRef, autoFigurePromiseRef,
  ]);
}

export function usePreviewFigures(workspace: GenerationWorkspace, api: TeacherApi) {
  const {
    previewFiguresRef, updatePreviewFigures, aliveRef, generationEpochRef, latestItemsRef,
    latestItemSpecsByIdRef, autoFigurePromiseRef, singleFigureTokenRef, previewRequests,
    singleFigurePromisesRef,
  } = workspace;

  const waitForPendingPreviewFigures = useCallback(async (): Promise<PendingPreviewFiguresSnapshot> => {
    const pending: Promise<unknown>[] = [];
    if (autoFigurePromiseRef.current !== null) {
      pending.push(autoFigurePromiseRef.current);
    }
    for (const promise of singleFigurePromisesRef.current) {
      pending.push(promise);
    }
    if (pending.length > 0) {
      await waitForDraftTasks(pending, 15_000);
    }
    const figures = previewFiguresRef.current;
    const pendingItemIds = Object.entries(figures)
      .filter(([itemId, entry]) => {
        if (entry.status !== "loading") return false;
        if (entry.contentSignature === undefined) return true;
        const current = latestItemsRef.current.get(itemId);
        const currentSpec = latestItemSpecsByIdRef.current.get(itemId);
        return (
          current !== undefined &&
          figureContentSignatureOf(current, currentSpec) === entry.contentSignature
        );
      })
      .map(([itemId]) => itemId);
    return { figures, pendingItemIds };
  }, [
    autoFigurePromiseRef, singleFigurePromisesRef, previewFiguresRef, latestItemsRef,
    latestItemSpecsByIdRef,
  ]);

  const restartRequest = useCallback((itemId: string) => {
    const token = (singleFigureTokenRef.current.get(itemId) ?? 0) + 1;
    previewRequests.current.get(itemId)?.abort();
    previewRequests.current.delete(itemId);
    singleFigureTokenRef.current.set(itemId, token);
    return token;
  }, [previewRequests, singleFigureTokenRef]);

  const handleRegenerateFigure = useCallback(
    (item: FormItem): void => {
      const itemId = item.id;
      const epoch = generationEpochRef.current;
      const token = restartRequest(itemId);
      const itemSpec = latestItemSpecsByIdRef.current.get(itemId);
      const contentSignature = figureContentSignatureOf(item, itemSpec);

      updatePreviewFigures((current) => ({
        ...current,
        [itemId]: { status: "loading", contentSignature },
      }));

      const issue = figureInputIssue(item.title, "options" in item ? item.options : undefined);
      if (issue) {
        updatePreviewFigures(current => ({ ...current, [itemId]: { status: "failed", message: issue, contentSignature } }));
        return;
      }
      const controller = new AbortController();
      previewRequests.current.set(itemId, controller);
      const singlePromise = api
        .previewFigure(buildPreviewFigureRequest(item, itemSpec), controller.signal)
        .then((outcome) => {
          if (
            !aliveRef.current ||
            generationEpochRef.current !== epoch ||
            singleFigureTokenRef.current.get(itemId) !== token
          ) {
            return;
          }
          const currentItem = latestItemsRef.current.get(itemId);
          if (
            currentItem === undefined ||
            figureContentSignatureOf(currentItem, latestItemSpecsByIdRef.current.get(itemId)) !==
              contentSignature
          ) {
            return;
          }
          const mapped = mapPreviewFigureOutcome(outcome, currentItem.title, true, contentSignature);
          updatePreviewFigures((current) => {
            if (current[itemId]?.status === "removed") return current;
            if (mapped === null) {
              const next = { ...current };
              delete next[itemId];
              return next;
            }
            return { ...current, [itemId]: mapped };
          });
        })
        .finally(() => {
          if (previewRequests.current.get(itemId) === controller) previewRequests.current.delete(itemId);
          singleFigurePromisesRef.current.delete(singlePromise);
        });
      singleFigurePromisesRef.current.add(singlePromise);
      void singlePromise;
    },
    [
      api, restartRequest, updatePreviewFigures, generationEpochRef, latestItemSpecsByIdRef,
      previewRequests, aliveRef, singleFigureTokenRef, latestItemsRef, singleFigurePromisesRef,
    ],
  );

  const handleRemoveFigure = useCallback(
    (itemId: string): void => {
      restartRequest(itemId);
      updatePreviewFigures((current) => ({ ...current, [itemId]: { status: "removed" } }));
    },
    [restartRequest, updatePreviewFigures],
  );

  return { handleRegenerateFigure, handleRemoveFigure, waitForPendingPreviewFigures };
}
