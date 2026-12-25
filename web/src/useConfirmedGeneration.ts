import { useCallback, useRef, useState, useMemo } from "react";
import { type Clarification, type FormBlueprint, assertNever } from "@intentform/schema";
import { type GenerationRetryRecord, resolveRetryAction } from "./panels/blueprint-edit";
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
    [
      start, kind, verifyAnswers, invalidateWorkspaceState, preparation, setActiveBlueprint,
      setClarify, setPlan, setDrafts,
    ],
  );

  return { beginGeneration, lastGeneration, lastGenerationRef, setLastGeneration };
}

type ConfirmedGeneration = ReturnType<typeof useConfirmedGeneration>;

interface RetryOptions {
  readonly planning: PlanningState;
  readonly generation: ConfirmedGeneration;
  readonly planFirst: boolean;
  readonly requestPlan: (text: string, answers: readonly Clarification[]) => void;
  readonly reset: () => void;
  readonly invalidateWorkspaceState: () => void;
}

export function useGenerationRetry({
  planning, generation, planFirst, requestPlan, reset, invalidateWorkspaceState,
}: RetryOptions) {
  const { lastGeneration, lastGenerationRef, beginGeneration } = generation;
  const { kind, setClarify, setPlan } = planning;
  const retryDecision = useMemo(
    () => (lastGeneration === null ? null : resolveRetryAction(lastGeneration, kind, planFirst)),
    [lastGeneration, kind, planFirst],
  );
  const retryLabel =
    retryDecision?.action === "restore_plan"
      ? retryDecision.blueprint.kind === "quiz"
        ? "恢复测验计划并确认"
        : "恢复问卷计划并确认"
      : retryDecision?.action === "replan"
        ? "按当前类型重新安排题目"
        : "重试这次生成";
  const retryGeneration = useCallback((): void => {
    const last = lastGenerationRef.current;
    if (last === null) return;
    const decision = resolveRetryAction(last, kind, planFirst);
    switch (decision.action) {
      case "rerun":
        beginGeneration(
          decision.requirement,
          decision.clarifications,
          decision.blueprint,
          decision.savedQuizBlueprint,
        );
        return;
      case "restore_plan":
        invalidateWorkspaceState();
        reset();
        setClarify({ status: "idle" });
        setPlan({
          status: "ready",
          blueprint: decision.blueprint,
          clarifications: decision.clarifications,
          ...(decision.savedQuizBlueprint === undefined
            ? {}
            : { savedQuizBlueprint: decision.savedQuizBlueprint }),
          searchStatus: "off",
          searchCount: 0,
          usedReference: false,
        });
        return;
      case "replan":
        invalidateWorkspaceState();
        reset();
        requestPlan(decision.requirement, decision.clarifications);
        return;
      default:
        return assertNever(decision);
    }
  }, [
    beginGeneration, invalidateWorkspaceState, kind, planFirst, requestPlan, reset,
    lastGenerationRef, setClarify, setPlan,
  ]);
  return { retryLabel, retryGeneration };
}
