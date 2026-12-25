import { useCallback } from "react";
import { type FormItem, type FormKind, REGENERATE_ITEMS_MAX_MISSING } from "@intentform/schema";
import { describeFailure } from "./api/failures";
import type { TeacherApi } from "./api/teacher";
import { answerSignatureOfItem, isRewriteSnapshotEqual, rewriteSnapshotOfItem } from "./edit/answer-input";
import type { GenerationRetryRecord } from "./panels/blueprint-edit";
import type { StreamMode } from "./stream/source";
import { withoutEntry, type useItemInvalidation, type GenerationWorkspace } from "./useGenerationWorkspace";
import { analyzeMissingBlueprint } from "./panels/item-recovery";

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
      api, getLatestFieldNodes, kind, markDisputeResolved, mode, requirement, updateFieldEdits,
      invalidateExplanation, invalidateFigure, generationEpochRef, regenerateTokenRef,
      regenerateAbortMapRef, lastGenerationRef, activeBlueprintRef, setRegeneratingById, aliveRef,
      latestItemsRef, setExplanationBaselines,
    ],
  );
}

export function useBackfillMissing(
  workspace: GenerationWorkspace,
  { api, kind, mode, lastGenerationRef, requirement }: RecoveryContext,
) {
  const {
    fieldEditsRef, setBackfilledItems, setBackfillStatus, setExplanationBaselines, aliveRef,
    generationEpochRef, activeBlueprintRef, backfillInFlightRef, backfillAbortRef, backfilledItemsRef,
    baseEntriesRef,
  } = workspace;

  return useCallback((): void => {
    if (mode === "fixture" || backfillInFlightRef.current) return;
    const blueprint = activeBlueprintRef.current;
    if (blueprint === null) return;
    const currentEntries = baseEntriesRef.current.map((entry) => ({
      ...entry,
      node: fieldEditsRef.current[entry.node.id] ?? entry.node,
    }));
    const currentNodes = currentEntries.map((entry) => entry.node);
    const missing = analyzeMissingBlueprint(
      currentEntries,
      blueprint,
      backfilledItemsRef.current,
    ).missingNumbers;
    if (missing.length === 0) return;

    const batchNumbers = missing.slice(0, REGENERATE_ITEMS_MAX_MISSING);
    const epoch = generationEpochRef.current;
    const requirementText =
      (lastGenerationRef.current?.requirement ?? requirement).trim() || blueprint.title;

    backfillInFlightRef.current = true;
    backfillAbortRef.current?.abort();
    const controller = new AbortController();
    backfillAbortRef.current = controller;
    setBackfillStatus({ status: "loading" });

    void api
      .regenerateItems(
        {
          requirement: requirementText,
          kind,
          mode: "missing",
          blueprint,
          existingItems: currentNodes,
          missingNumbers: batchNumbers,
        },
        { signal: controller.signal },
      )
      .then((outcome) => {
        if (!aliveRef.current || generationEpochRef.current !== epoch || controller.signal.aborted) {
          return;
        }
        if (!outcome.ok) {
          setBackfillStatus({
            status: "error",
            message: describeFailure(outcome.failure, {
              unauthorized: "请先登录教师账号后再补齐缺题",
              notFound: "暂时无法补题，请稍后重试",
            }),
          });
          return;
        }
        const added = outcome.data.items;
        if (added.length === 0) {
          setBackfillStatus({ status: "error", message: "未能补上缺少的题目，请重试" });
          return;
        }
        setBackfilledItems((current) => {
          const seenIds = new Set(current.map((entry) => entry.item.id));
          const seenNumbers = new Set(
            current
              .map((entry) => entry.number)
              .filter((number): number is number => number !== undefined),
          );
          const merged = [...current];
          for (const entry of added) {
            if (seenIds.has(entry.item.id)) continue;
            if (entry.number !== undefined && seenNumbers.has(entry.number)) continue;
            seenIds.add(entry.item.id);
            if (entry.number !== undefined) seenNumbers.add(entry.number);
            merged.push(entry);
          }
          backfilledItemsRef.current = merged;
          return merged;
        });
        setExplanationBaselines((current) => {
          const next = { ...current };
          for (const entry of added) {
            next[entry.item.id] = answerSignatureOfItem(entry.item);
          }
          return next;
        });
        setBackfillStatus({ status: "idle" });
      })
      .finally(() => {
        if (backfillAbortRef.current === controller) {
          backfillAbortRef.current = null;
          backfillInFlightRef.current = false;
        }
      });
  }, [
    api, kind, mode, requirement, backfillInFlightRef, activeBlueprintRef, baseEntriesRef,
    fieldEditsRef, backfilledItemsRef, generationEpochRef, lastGenerationRef, backfillAbortRef,
    setBackfillStatus, aliveRef, setBackfilledItems, setExplanationBaselines,
  ]);
}
