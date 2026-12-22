import { useCallback, useRef, useState, useMemo } from "react";
import type {
  Clarification,
  ClarifyQuestion,
  FormBlueprint,
  FormKind,
  PlanSearchStatus,
} from "@intentform/schema";
import { transitionBlueprintKind } from "./panels/blueprint-edit";
import { EMPTY_DRAFTS, type ClarifyDrafts } from "./panels/clarify-model";
import { createClarifyApi } from "./api/clarify";
import { createPlanApi } from "./api/plan";
import { describeFailure } from "./api/failures";
import { createHttpClient } from "./api/http";
import type { StreamMode } from "./stream/source";

/** 澄清的加载、待答、失败和空闲状态。 */
type ClarifyState =
  | { readonly status: "idle" }
  | { readonly status: "loading" }
  | { readonly status: "ready"; readonly questions: readonly ClarifyQuestion[] }
  | { readonly status: "error"; readonly message: string };

/** 蓝图持有本次补答，确认生成时沿用同一份需求。 */
type PlanState =
  | { readonly status: "idle" }
  | { readonly status: "loading" }
  | {
      readonly status: "ready";
      readonly blueprint: FormBlueprint;
      readonly clarifications: readonly Clarification[];
      /** 服务端回执：联网参考是否真的发生（离线模式恒为 off）。 */
      readonly searchStatus: PlanSearchStatus;
      readonly searchCount: number;
      /** 这次规划是否带了参考卷（回执用；之后改左栏文本不影响它）。 */
      readonly usedReference: boolean;
      readonly demoReference?: boolean;
      /** 回放命中旧版蓝图录像时的诚实说明。 */
      readonly itemSpecNotice?: string | undefined;
      readonly legacyReplayNotice?: string | undefined;
      /** 测验切问卷时保留的原测验蓝图：切回测验时恢复分值与逐题规格。 */
      readonly savedQuizBlueprint?: FormBlueprint | undefined;
    }
  | { readonly status: "error"; readonly message: string };

export function usePlanningState() {
  const [kind, setKind] = useState<FormKind>("quiz");
  const preparation = useRef<AbortController | null>(null);
  const [plan, setPlan] = useState<PlanState>({ status: "idle" });
  /** 最近一次规划用的补答：规划失败重试时不能把教师刚答的东西弄丢。 */
  const lastClarificationsRef = useRef<readonly Clarification[]>([]);

  // 澄清补答和蓝图共享同一次规划请求的生命周期。
  const [clarify, setClarify] = useState<ClarifyState>({ status: "idle" });
  const [drafts, setDrafts] = useState<ClarifyDrafts>(EMPTY_DRAFTS);
  // 追问与规划先后执行。开始新请求、修改要求或离开页面后，旧结果一律失效。
  const startPreparation = useCallback((): AbortSignal => {
    preparation.current?.abort();
    const controller = new AbortController();
    preparation.current = controller;
    return controller.signal;
  }, []);
  const cancelPreparation = useCallback((): void => {
    preparation.current?.abort();
    preparation.current = null;
    lastClarificationsRef.current = [];
    setClarify({ status: "idle" });
    setPlan({ status: "idle" });
    setDrafts(EMPTY_DRAFTS);
  }, []);

  const handleKindChange = useCallback((nextKind: FormKind): void => {
    if (kind === nextKind) return;
    setKind(nextKind);
    preparation.current?.abort();
    setClarify((current) => (current.status === "idle" ? current : { status: "idle" }));
    setPlan((current) => {
      if (current.status === "loading" || current.status === "error") {
        return { status: "idle" };
      }
      if (current.status !== "ready") return current;
      const transition = transitionBlueprintKind(
        current.blueprint,
        nextKind,
        current.savedQuizBlueprint ?? null,
      );
      if (transition.blueprint === null) {
        return { status: "idle" };
      }
      if (
        transition.blueprint === current.blueprint &&
        (transition.quizDraft ?? undefined) === current.savedQuizBlueprint
      ) {
        return current;
      }
      return {
        ...current,
        blueprint: transition.blueprint,
        savedQuizBlueprint: transition.quizDraft ?? undefined,
      };
    });
  }, [kind]);

  return {
    kind, setKind, preparation, plan, setPlan, clarify, setClarify, drafts, setDrafts,
    lastClarificationsRef, startPreparation, cancelPreparation, handleKindChange,
  };
}

export type PlanningState = ReturnType<typeof usePlanningState>;

interface PlanningRequestOptions {
  readonly requirement: string;
  readonly mode: StreamMode;
  readonly reference: string;
  readonly webSearch: boolean;
  readonly runtimeMode: string | null;
  readonly planFirst: boolean;
  readonly beginGeneration: (text: string, answers: readonly Clarification[]) => void;
}

export function usePlanningRequests(
  { kind, startPreparation, lastClarificationsRef, setClarify, setPlan, setDrafts }: PlanningState,
  { requirement, mode, reference, webSearch, runtimeMode, planFirst, beginGeneration }: PlanningRequestOptions,
) {
  const clarifyApi = useMemo(() => createClarifyApi(createHttpClient()), []);
  const planApi = useMemo(() => createPlanApi(createHttpClient()), []);
  // 规划失败保留补答，供教师重试或明确跳过。
  const requestPlan = useCallback(
    (requirementText: string, clarifications: readonly Clarification[]): void => {
      const signal = startPreparation();
      lastClarificationsRef.current = clarifications;
      setClarify({ status: "idle" });
      setPlan({ status: "loading" });
      const trimmedReference = reference.trim();
      void planApi
        .plan({
          requirement: requirementText,
          kind,
          clarifications: [...clarifications],
          ...(trimmedReference === "" ? {} : { reference: trimmedReference }),
          ...(webSearch && runtimeMode === "live" ? { webSearch: true } : {}),
        }, signal)
        .then((outcome) => {
          if (signal.aborted) return;
          if (!outcome.ok) {
            setPlan({
              status: "error",
              message: describeFailure(outcome.failure, {
                notFound: "暂时无法生成出题计划，请稍后重试或直接生成",
              }),
            });
            return;
          }
          setPlan({
            status: "ready",
            blueprint: outcome.data.blueprint,
            clarifications,
            searchStatus: outcome.data.searchStatus,
            searchCount: outcome.data.searchCount,
            usedReference: trimmedReference !== "",
            demoReference: runtimeMode === "mock",
            itemSpecNotice: outcome.data.itemSpecNotice,
            ...(outcome.data.legacyReplayNotice === undefined
              ? {}
              : { legacyReplayNotice: outcome.data.legacyReplayNotice }),
          });
        });
    },
    [
      planApi, kind, reference, webSearch, runtimeMode, startPreparation, lastClarificationsRef,
      setClarify, setPlan,
    ],
  );

  // 先澄清要求，再按教师选择决定是否规划。
  const requestStart = useCallback((): void => {
    const requirementText = requirement.trim();
    if (requirementText === "") return;
    if (mode === "fixture") {
      beginGeneration(requirementText, []);
      return;
    }
    const signal = startPreparation();
    setClarify({ status: "loading" });
    void clarifyApi.clarify({ requirement: requirementText, kind }, signal).then((outcome) => {
      if (signal.aborted) return;
      if (!outcome.ok) {
        setClarify({
          status: "error",
          message: describeFailure(outcome.failure, {
            notFound: "暂时无法检查出题要求，请稍后重试或直接生成",
          }),
        });
        return;
      }
      if (outcome.data.questions.length === 0) {
        // 需求已经够完整：看「先看蓝图」开关决定是规划还是直接生成。
        if (planFirst) requestPlan(requirementText, []);
        else beginGeneration(requirementText, []);
        return;
      }
      setDrafts(EMPTY_DRAFTS);
      setClarify({ status: "ready", questions: outcome.data.questions });
    });
  }, [
    requirement, mode, clarifyApi, kind, requestPlan, beginGeneration, planFirst,
    startPreparation, setClarify, setDrafts,
  ]);

  return { requestPlan, requestStart };
}
