import { useMemo } from "react";
import type { FormBlueprint, FormItem } from "@intentform/schema";
import { answerSignatureOfItem } from "./edit/answer-input";
import { findItemSpecById, hasUnresolvedPositionGapFromErrors } from "./figure/auto-preview";
import {
  analyzeMissingBlueprint,
  filterResolvedFieldErrors,
  mergeBackfilledEntries,
} from "./panels/item-recovery";
import { extractDisputes } from "./panels/verify-dispute";
import { selectPreviewFields, type GenerateState, selectUnresolvedErrors } from "./stream/generate-machine";
import type { GenerationWorkspace } from "./useGenerationWorkspace";

export function usePreviewFields(
  workspace: GenerationWorkspace,
  state: GenerateState,
  activeBlueprint: FormBlueprint | null,
) {
  const {
    fieldEdits, backfilledItems, resolvedDisputeIds, baseFieldNodesRef, latestItemsRef,
    latestItemSpecsByIdRef, activeBlueprintRef, hasUnresolvedPositionGapRef, baseEntriesRef,
    explanationBaselines,
  } = workspace;

  const rawFields = selectPreviewFields(state);
  const mergedBackfill = useMemo(
    () =>
      backfilledItems.length === 0
        ? { entries: rawFields, resolvedSlotIndices: new Set<number>() as ReadonlySet<number> }
        : mergeBackfilledEntries(rawFields, activeBlueprint, backfilledItems),
    [rawFields, activeBlueprint, backfilledItems],
  );
  const fields = mergedBackfill.entries;
  baseEntriesRef.current = fields;
  baseFieldNodesRef.current = fields.map((entry) => entry.node);
  const editedFields = useMemo(
    () =>
      fields.map((entry) => ({
        ...entry,
        node: fieldEdits[entry.node.id] ?? entry.node,
      })),
    [fields, fieldEdits],
  );
  const rawErrors = selectUnresolvedErrors(state);
  const errors = useMemo(
    () => filterResolvedFieldErrors(rawErrors, mergedBackfill.resolvedSlotIndices),
    [rawErrors, mergedBackfill.resolvedSlotIndices],
  );
  const hasUnresolvedPositionGap = useMemo(
    () => hasUnresolvedPositionGapFromErrors(errors),
    [errors],
  );
  const fieldNodes = useMemo(() => editedFields.map((entry) => entry.node), [editedFields]);
  const missingAnalysis = useMemo(
    () => analyzeMissingBlueprint(editedFields, activeBlueprint, backfilledItems),
    [editedFields, activeBlueprint, backfilledItems],
  );
  const missingNumbers = missingAnalysis.missingNumbers;
  const recoveredComplete =
    state.status === "error" &&
    activeBlueprint !== null &&
    backfilledItems.length > 0 &&
    missingNumbers.length === 0 &&
    !hasUnresolvedPositionGap &&
    fieldNodes.some((node) => node.type !== "section");
  const itemSpecsById = useMemo(
    () => findItemSpecById(fieldNodes, activeBlueprint, { hasUnresolvedPositionGap }),
    [fieldNodes, activeBlueprint, hasUnresolvedPositionGap],
  );
  const effectiveExplanationBaselines = useMemo(() => {
    const baselines: Record<string, string | null> = {};
    for (const entry of fields) {
      baselines[entry.node.id] = Object.hasOwn(explanationBaselines, entry.node.id)
        ? (explanationBaselines[entry.node.id] ?? null)
        : answerSignatureOfItem(entry.node);
    }
    return baselines;
  }, [fields, explanationBaselines]);
  {
    const synced = new Map<string, FormItem>();
    for (const node of fieldNodes) {
      synced.set(node.id, node);
    }
    latestItemsRef.current = synced;
    latestItemSpecsByIdRef.current = itemSpecsById;
    activeBlueprintRef.current = activeBlueprint;
    hasUnresolvedPositionGapRef.current = hasUnresolvedPositionGap;
  }
  const disputes = useMemo(
    () => extractDisputes(editedFields, errors, resolvedDisputeIds),
    [editedFields, errors, resolvedDisputeIds],
  );

  return {
    editedFields, fieldNodes, errors, hasUnresolvedPositionGap, missingAnalysis, missingNumbers,
    recoveredComplete, itemSpecsById, effectiveExplanationBaselines, disputes,
  };
}
