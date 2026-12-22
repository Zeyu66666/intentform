import { useCallback, useRef, useState } from "react";
import type {
  Clarification,
  ClarifyQuestion,
  FormBlueprint,
  FormKind,
  PlanSearchStatus,
} from "@intentform/schema";
import { transitionBlueprintKind } from "./panels/blueprint-edit";
import { EMPTY_DRAFTS, type ClarifyDrafts } from "./panels/clarify-model";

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
