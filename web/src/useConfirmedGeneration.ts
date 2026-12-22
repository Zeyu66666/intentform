import { useCallback, useRef, useState } from "react";
import type { Clarification, FormBlueprint } from "@intentform/schema";
import type { GenerationRetryRecord } from "./panels/blueprint-edit";
import { EMPTY_DRAFTS } from "./panels/clarify-model";
import type { UseGenerateStreamResult } from "./stream/useGenerateStream";
import type { PlanningState } from "./useGenerationPlan";

interface ConfirmedGenerationOptions {
  readonly planning: PlanningState;
  readonly start: UseGenerateStreamResult["start"];
  readonly verifyAnswers: boolean;
  readonly invalidateWorkspaceState: () => void;
  readonly setActiveBlueprint: (value: FormBlueprint | null) => void;
}

export function useConfirmedGeneration({
  planning, start, verifyAnswers, invalidateWorkspaceState, setActiveBlueprint,
}: ConfirmedGenerationOptions) {
  const { kind, preparation, setClarify, setPlan, setDrafts } = planning;
  const [lastGeneration, setLastGeneration] = useState<GenerationRetryRecord | null>(null);
  const lastGenerationRef = useRef<GenerationRetryRecord | null>(null);

  const beginGeneration = useCallback(
    (
      requirementText: string,
      clarifications: readonly Clarification[],
      blueprint?: FormBlueprint,
      savedQuizBlueprint?: FormBlueprint,
    ): void => {
      preparation.current?.abort();
      invalidateWorkspaceState();
      setActiveBlueprint(blueprint ?? null);
      setClarify({ status: "idle" });
      setPlan({ status: "idle" });
      setDrafts(EMPTY_DRAFTS);
      const preservedQuiz =
        savedQuizBlueprint ?? (blueprint?.kind === "quiz" ? blueprint : undefined);
      const nextRecord: GenerationRetryRecord = {
        requirement: requirementText,
        clarifications,
        confirmedKind: kind,
        ...(blueprint === undefined ? {} : { blueprint }),
        ...(preservedQuiz === undefined ? {} : { savedQuizBlueprint: preservedQuiz }),
      };
      lastGenerationRef.current = nextRecord;
      setLastGeneration(nextRecord);
      start(requirementText, clarifications, blueprint, kind, kind === "quiz" && verifyAnswers);
    },
    [start, kind, verifyAnswers, invalidateWorkspaceState],
  );

  return { beginGeneration, lastGeneration, lastGenerationRef, setLastGeneration };
}

export type ConfirmedGeneration = ReturnType<typeof useConfirmedGeneration>;
