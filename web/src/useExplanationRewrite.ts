import { useCallback } from "react";
import { type FormItem, type RewriteExplanationResponse, assertNever } from "@intentform/schema";
import type { ApiResult } from "./api/http";
import type { TeacherApi } from "./api/teacher";
import {
  answerSignatureOfItem,
  isRewriteSnapshotEqual,
  resolveDisputeRewriteDecision,
  resolveManualRewriteDecision,
  rewriteSnapshotOfItem,
  withExplanationApplied,
} from "./edit/answer-input";
import { applySuggestedAnswer, disputeAction, type DisputeNotice } from "./panels/verify-dispute";
import type { PendingExplanationsSnapshot } from "./publish/SaveDraftPanel";
import { withoutEntry, waitForDraftTasks, type GenerationWorkspace } from "./useGenerationWorkspace";

export function useExplanationRewrite(workspace: GenerationWorkspace, api: TeacherApi) {
  const {
    updateFieldEdits, setExplanationSync, setExplanationBaselines, getLatestFieldNodes,
    cancelInFlightRegenerate, markDisputeResolved, aliveRef, generationEpochRef, rewriteTokenRef,
    pendingRewritePromisesRef, latestItemsRef,
  } = workspace;

  const waitForPendingExplanationRewrites = useCallback(async (): Promise<PendingExplanationsSnapshot> => {
    const pendingEntries = [...pendingRewritePromisesRef.current.values()];
    if (pendingEntries.length > 0) {
      await waitForDraftTasks(pendingEntries.map(entry => entry.promise), 10_000);
    }
    return {
      fields: getLatestFieldNodes(),
      pendingItemIds: [...pendingRewritePromisesRef.current.keys()],
    };
  }, [getLatestFieldNodes, pendingRewritePromisesRef]);

  // undefined 表示手动重写。采纳争议答案时即使理由为空，也沿用争议裁决。
  const rewrite = useCallback(
    (item: FormItem, verifyReason?: string): Promise<ApiResult<RewriteExplanationResponse>> => {
      const itemId = item.id;
      const requestSnapshot = rewriteSnapshotOfItem(item);
      const token = (rewriteTokenRef.current.get(itemId) ?? 0) + 1;
      rewriteTokenRef.current.set(itemId, token);
      const epoch = generationEpochRef.current;
      setExplanationSync(current => ({ ...current, [itemId]: { status: "loading" } }));

      const trackedPromise = api
        .rewriteExplanation({ item, ...(verifyReason ? { verifyReason } : {}) })
        .then(outcome => {
          if (
            !aliveRef.current ||
            generationEpochRef.current !== epoch ||
            rewriteTokenRef.current.get(itemId) !== token
          ) return outcome;

          const currentItem = latestItemsRef.current.get(itemId);
          const decision = verifyReason !== undefined
            ? resolveDisputeRewriteDecision({ requestSnapshot, currentItem, outcome, verifyReason })
            : resolveManualRewriteDecision({
                requestSnapshot,
                currentSnapshot: currentItem === undefined
                  ? { ...requestSnapshot, stem: "__missing__" }
                  : rewriteSnapshotOfItem(currentItem),
                outcome,
              });
          switch (decision.kind) {
            case "discard":
              setExplanationSync(current => withoutEntry(current, itemId));
              break;
            case "apply":
            case "fallback": {
              let appliedItem: FormItem | null = null;
              updateFieldEdits(current => {
                const target = current[itemId] ?? (verifyReason === undefined ? currentItem ?? item : item);
                if (!isRewriteSnapshotEqual(requestSnapshot, rewriteSnapshotOfItem(target))) return current;
                const applied = withExplanationApplied(target, decision.explanation);
                appliedItem = applied;
                latestItemsRef.current.set(itemId, applied);
                return { ...current, [itemId]: applied };
              });
              if (appliedItem !== null) {
                const sig = answerSignatureOfItem(appliedItem);
                setExplanationBaselines(current => ({ ...current, [itemId]: sig }));
              }
              setExplanationSync(current => decision.kind === "apply"
                ? withoutEntry(current, itemId)
                : { ...current, [itemId]: { status: "fallback", message: decision.message } });
              break;
            }
            case "error":
              setExplanationSync(current => ({
                ...current, [itemId]: { status: "error", message: decision.message },
              }));
              break;
            default:
              return assertNever(decision);
          }
          return outcome;
        })
        .finally(() => {
          if (pendingRewritePromisesRef.current.get(itemId)?.token === token) {
            pendingRewritePromisesRef.current.delete(itemId);
          }
        });
      pendingRewritePromisesRef.current.set(itemId, { token, promise: trackedPromise });
      return trackedPromise;
    },
    [
      api, updateFieldEdits, setExplanationBaselines, setExplanationSync, rewriteTokenRef,
      generationEpochRef, aliveRef, latestItemsRef, pendingRewritePromisesRef,
    ],
  );

  const handleAcceptDispute = useCallback(
    (notice: DisputeNotice): void => {
      const itemId = notice.item.id;
      const action = disputeAction(notice.item, notice.payload);
      if (action.kind === "editFirst") return;
      cancelInFlightRegenerate(itemId);
      const updated = applySuggestedAnswer(notice.item, notice.payload);
      latestItemsRef.current.set(itemId, updated);
      updateFieldEdits((current) => ({ ...current, [itemId]: updated }));
      markDisputeResolved(itemId);
      if (action.kind === "allowRational") return;

      void rewrite(updated, (notice.payload.reason ?? "").trim());
    },
    [cancelInFlightRegenerate, markDisputeResolved, updateFieldEdits, rewrite, latestItemsRef],
  );
  const handleManualRewriteExplanation = useCallback(
    (item: FormItem): Promise<ApiResult<RewriteExplanationResponse>> => {
      cancelInFlightRegenerate(item.id);
      return rewrite(item);
    },
    [cancelInFlightRegenerate, rewrite],
  );

  return { handleManualRewriteExplanation, handleAcceptDispute, waitForPendingExplanationRewrites };
}
