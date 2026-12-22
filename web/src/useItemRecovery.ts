import { useCallback } from "react";
import type { FormItem, FormKind } from "@intentform/schema";
import { describeFailure } from "./api/failures";
import type { TeacherApi } from "./api/teacher";
import { answerSignatureOfItem, isRewriteSnapshotEqual, rewriteSnapshotOfItem } from "./edit/answer-input";
import type { GenerationRetryRecord } from "./panels/blueprint-edit";
import type { StreamMode } from "./stream/source";
import { withoutEntry, useItemInvalidation, type GenerationWorkspace } from "./useGenerationWorkspace";

interface RecoveryContext {
  readonly api: TeacherApi;
  readonly kind: FormKind;
  readonly mode: StreamMode;
  readonly lastGenerationRef: { readonly current: GenerationRetryRecord | null };
  readonly requirement: string;
}

export function useRegenerateItem(
  workspace: GenerationWorkspace,
  { api, kind, mode, lastGenerationRef, requirement }: RecoveryContext,
  { invalidateExplanation, invalidateFigure }: ReturnType<typeof useItemInvalidation>,
) {
  const {
    updateFieldEdits, setRegeneratingById, setExplanationBaselines, getLatestFieldNodes,
    markDisputeResolved, aliveRef, generationEpochRef, latestItemsRef, activeBlueprintRef,
    regenerateTokenRef, regenerateAbortMapRef,
  } = workspace;

  return useCallback(
    (item: FormItem, instruction?: string): void => {
      if (item.type === "section" || mode === "fixture") return;
      const itemId = item.id;
      const epoch = generationEpochRef.current;
      const token = (regenerateTokenRef.current.get(itemId) ?? 0) + 1;
      regenerateTokenRef.current.set(itemId, token);
      regenerateAbortMapRef.current.get(itemId)?.abort();
      const controller = new AbortController();
      regenerateAbortMapRef.current.set(itemId, controller);

      const requestSnapshot = rewriteSnapshotOfItem(item);
      const requirementText =
        (lastGenerationRef.current?.requirement ?? requirement).trim() || "生成测验题目";
      const blueprint = activeBlueprintRef.current;
      const currentNodes = getLatestFieldNodes();

      setRegeneratingById((current) => ({ ...current, [itemId]: { status: "loading" } }));

      void api
        .regenerateItems(
          {
            requirement: requirementText,
            kind,
            mode: "single",
            existingItems: currentNodes,
            targetItemId: itemId,
            ...(instruction ? { instruction } : {}),
            ...(blueprint === null ? {} : { blueprint }),
          },
          { signal: controller.signal },
        )
        .then((outcome) => {
          if (
            !aliveRef.current ||
            generationEpochRef.current !== epoch ||
            regenerateTokenRef.current.get(itemId) !== token ||
            controller.signal.aborted
          ) {
            return;
          }
          const latest = latestItemsRef.current.get(itemId);
          if (
            latest === undefined ||
            !isRewriteSnapshotEqual(requestSnapshot, rewriteSnapshotOfItem(latest))
          ) {
            setRegeneratingById(current => withoutEntry(current, itemId));
            return;
          }
          if (!outcome.ok) {
            setRegeneratingById((current) => ({
              ...current,
              [itemId]: {
                status: "error",
                message: describeFailure(outcome.failure, {
                  unauthorized: "请先登录教师账号，再重新出题",
                  notFound: "暂时无法重新出题，请稍后重试",
                }),
              },
            }));
            return;
          }
          const regenerated = outcome.data.items[0]?.item;
          if (regenerated === undefined) {
            setRegeneratingById((current) => ({
              ...current,
              [itemId]: { status: "error", message: "未返回新题目，请重试" },
            }));
            return;
          }

          invalidateExplanation(itemId);
          setExplanationBaselines((current) => ({
            ...current,
            [itemId]: answerSignatureOfItem(regenerated),
          }));
          invalidateFigure(itemId);

          latestItemsRef.current.set(itemId, regenerated);
          updateFieldEdits((current) => ({ ...current, [itemId]: regenerated }));
          markDisputeResolved(itemId);
          setRegeneratingById(current => withoutEntry(current, itemId));
        })
        .finally(() => {
          if (regenerateAbortMapRef.current.get(itemId) === controller) {
            regenerateAbortMapRef.current.delete(itemId);
          }
        });
    },
    [
      api,
      getLatestFieldNodes,
      kind,
      markDisputeResolved,
      mode,
      requirement,
      updateFieldEdits,
      invalidateExplanation,
      invalidateFigure,
    ],
  );
}
