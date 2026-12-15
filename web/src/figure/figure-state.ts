/**
 * P49 / P51 AI 学科配图局部状态机与并发/切题竞态守卫（纯函数）。
 *
 * 硬约束：
 * - 单调递增 `requestId` + `activeRequestId` 守卫：切题（`itemId` 变化）、改题干
 *   （`stem` 变化）或发起新生成/重绘请求时，旧请求即使晚到也必须被丢弃。
 * - `ready` 态保存候选题图、草稿参数与图内标注，未点「采用配图」前绝不改动题目已有 `image`。
 */

import {
  assertNever,
  protectFigureAnswer,
  plotMismatch,
  type FigureAnnotation,
  type FigureGenerateResponse,
  type FigureLegendItem,
  type FigureRecipeRecord,
  type FigureSource,
  type FigureSpec,
} from "@intentform/schema";

import { describeFailure, isRetryable, isUnauthorized, isVersionConflict } from "../api/failures";
import type { ApiResult } from "../api/http";

export type ReadyFigureCandidate = Extract<FigureGenerateResponse, { readonly status: "ready" }>;

export type FigurePhase =
  | {
      readonly status: "idle";
      readonly staleNotice: string | null;
    }
  | {
      readonly status: "loading";
      readonly intent: string;
    }
  | {
      readonly status: "ready";
      readonly candidate: ReadyFigureCandidate;
      readonly draftSpec: FigureSpec;
      readonly draftAlt: string;
      readonly draftLegend: readonly FigureLegendItem[];
      readonly draftAnnotations: readonly FigureAnnotation[];
      readonly rerendering: boolean;
      readonly adopting: boolean;
      readonly keepDifference?: boolean;
      readonly adoptError: string | null;
      readonly staleNotice: string | null;
    }
  | {
      readonly status: "clarify";
      readonly question: string;
      readonly hints: readonly string[];
      readonly source: FigureSource;
      readonly promptVersion: string;
    }
  | {
      readonly status: "unsupported";
      readonly reason: string;
      readonly suggestion: string;
      readonly source: FigureSource;
      readonly promptVersion: string;
    }
  | {
      readonly status: "error";
      readonly message: string;
      readonly needsReload: boolean;
      readonly retryable: boolean;
    };

export interface FigureMachineState {
  readonly itemId: string;
  readonly stem: string;
  readonly contextKey?: string | undefined;
  /** 单调递增请求序号，用于识别过时响应。 */
  readonly requestId: number;
  /** 当前唯一被允许落盘结果的请求序号；`null` 表示无进行中请求或已被失效。 */
  readonly activeRequestId: number | null;
  readonly phase: FigurePhase;
}

export function createInitialFigureState(itemId: string, stem: string, contextKey?: string): FigureMachineState {
  return {
    itemId,
    stem,
    contextKey,
    requestId: 0,
    activeRequestId: null,
    phase: { status: "idle", staleNotice: null },
  };
}

export function isRequestCurrent(state: FigureMachineState, requestId: number): boolean {
  return state.activeRequestId !== null && state.activeRequestId === requestId;
}

/**
 * 同步当前题目上下文（切题或题干变化）。
 *
 * - 切题时立即丢弃在途请求并清空候选态；
 * - 同一题改题干时，若存在在途请求或非空候选/引导/错误态，则清理过时候选并提示重新生成；
 * - 题目原已采纳的 `image` 存于编辑器草稿中，不受此清理影响。
 */
export function syncFigureContext(
  state: FigureMachineState,
  itemId: string,
  stem: string,
  contextKey?: string,
): FigureMachineState {
  if (state.itemId !== itemId) {
    return {
      itemId,
      stem,
      contextKey,
      requestId: state.requestId,
      activeRequestId: null,
      phase: { status: "idle", staleNotice: null },
    };
  }

  if (state.stem === stem && state.contextKey === contextKey) {
    return state;
  }

  if (state.phase.status === "idle" && state.activeRequestId === null) {
    return { ...state, stem, contextKey };
  }

  return {
    itemId,
    stem,
    contextKey,
    requestId: state.requestId,
    activeRequestId: null,
    phase: {
      status: "idle",
      staleNotice: state.stem !== stem ? "题干已修改，请重新生成配图" : "选项或试卷版本已变更，请重新生成配图",
    },
  };
}

export function startFigureRequest(
  state: FigureMachineState,
  intent: string,
  kind: "generate" | "rerender",
): { readonly state: FigureMachineState; readonly requestId: number } {
  const requestId = state.requestId + 1;

  if (kind === "rerender" && state.phase.status === "ready") {
    return {
      requestId,
      state: {
        ...state,
        requestId,
        activeRequestId: requestId,
        phase: {
          ...state.phase,
          rerendering: true,
          adoptError: null,
          staleNotice: null,
        },
      },
    };
  }

  return {
    requestId,
    state: {
      ...state,
      requestId,
      activeRequestId: requestId,
      phase: { status: "loading", intent },
    },
  };
}

export function receiveFigureOutcome(
  state: FigureMachineState,
  requestId: number,
  outcome: ApiResult<FigureGenerateResponse>,
): FigureMachineState {
  if (!isRequestCurrent(state, requestId)) {
    return state;
  }

  if (!outcome.ok) {
    const conflict = isVersionConflict(outcome.failure);
    const unauthorized = isUnauthorized(outcome.failure);
    const message = conflict
      ? "这份表单已被改动，请刷新后重试"
      : describeFailure(outcome.failure, { notFound: "题目或表单不存在" });

    // 重绘参数出错时保留现有候选图与 draftSpec，方便教师原地修正参数；
    // 若是版本冲突或未登录，则切到 error 态提示刷新/登录。
    if (state.phase.status === "ready" && state.phase.rerendering && !conflict && !unauthorized) {
      return {
        ...state,
        activeRequestId: null,
        phase: {
          ...state.phase,
          rerendering: false,
          adoptError: message,
        },
      };
    }

    return {
      ...state,
      activeRequestId: null,
      phase: {
        status: "error",
        message,
        needsReload: conflict || unauthorized,
        retryable: isRetryable(outcome.failure),
      },
    };
  }

  const data = outcome.data;
  switch (data.status) {
    case "ready": {
      const preservedAnnotations =
        data.annotations !== undefined
          ? data.annotations
          : state.phase.status === "ready" && state.phase.rerendering
            ? state.phase.draftAnnotations
            : [];
      return {
        ...state,
        activeRequestId: null,
        phase: {
          status: "ready",
          candidate: data,
          draftSpec: data.spec,
          draftAlt: data.alt,
          draftLegend: data.legend,
          draftAnnotations: preservedAnnotations,
          rerendering: false,
          adopting: false,
          adoptError: null,
          staleNotice: null,
        },
      };
    }
    case "clarify":
      return {
        ...state,
        activeRequestId: null,
        phase: {
          status: "clarify",
          question: data.question,
          hints: data.hints,
          source: data.source,
          promptVersion: data.promptVersion,
        },
      };
    case "unsupported":
      return {
        ...state,
        activeRequestId: null,
        phase: {
          status: "unsupported",
          reason: data.reason,
          suggestion: data.suggestion,
          source: data.source,
          promptVersion: data.promptVersion,
        },
      };
    default:
      return assertNever(data);
  }
}

export function loadFigureCandidate(
  state: FigureMachineState,
  candidate: ReadyFigureCandidate,
): FigureMachineState {
  return {
    ...state,
    activeRequestId: null,
    phase: {
      status: "ready",
      candidate,
      draftSpec: candidate.spec,
      draftAlt: candidate.alt,
      draftLegend: candidate.legend,
      draftAnnotations: candidate.annotations ?? [],
      rerendering: false,
      adopting: false,
      adoptError: null,
      staleNotice: null,
    },
  };
}

export function restoreFigureRecipe(
  state: FigureMachineState,
  recipe: FigureRecipeRecord,
  rendered: ReadyFigureCandidate,
): FigureMachineState {
  if (state.itemId !== recipe.itemId) {
    return state;
  }
  return {
    ...state,
    activeRequestId: null,
    phase: {
      status: "ready",
      candidate: rendered,
      draftSpec: rendered.spec,
      draftAlt: recipe.alt,
      draftLegend: recipe.legend,
      draftAnnotations: recipe.annotations,
      rerendering: false,
      adopting: false,
      adoptError: null,
      staleNotice: null,
    },
  };
}

export function updateDraftSpec(state: FigureMachineState, draftSpec: FigureSpec): FigureMachineState {
  if (state.phase.status !== "ready" || state.phase.rerendering || state.phase.adopting) {
    return state;
  }
  return {
    ...state,
    phase: {
      ...state.phase,
      draftSpec,
      keepDifference: false,
      adoptError: null,
    },
  };
}

export function updateDraftAlt(state: FigureMachineState, draftAlt: string): FigureMachineState {
  if (state.phase.status !== "ready") {
    return state;
  }
  return {
    ...state,
    phase: {
      ...state.phase,
      draftAlt,
    },
  };
}

export function updateDraftLegend(
  state: FigureMachineState,
  draftLegend: readonly FigureLegendItem[],
): FigureMachineState {
  if (state.phase.status !== "ready") {
    return state;
  }
  return {
    ...state,
    phase: {
      ...state.phase,
      draftLegend,
    },
  };
}

export function updateDraftAnnotations(
  state: FigureMachineState,
  draftAnnotations: readonly FigureAnnotation[],
): FigureMachineState {
  if (state.phase.status !== "ready") {
    return state;
  }
  return {
    ...state,
    phase: {
      ...state.phase,
      draftAnnotations,
    },
  };
}

type ReadyPhase = Extract<FigurePhase, { status: "ready" }>;

/** 预览、重绘和采用必须使用同一套文字与绘图参数。 */
export function effectiveFigureDraft(stem: string, phase: ReadyPhase) {
  const protectedDraft = protectFigureAnswer(stem, phase.draftSpec);
  return {
    protected: !!protectedDraft,
    spec: protectedDraft?.spec ?? phase.draftSpec,
    alt: protectedDraft?.alt ?? phase.draftAlt,
    legend: protectedDraft?.legend ?? phase.draftLegend,
    annotations: protectedDraft?.annotations ?? phase.draftAnnotations,
  };
}

/** 预览的 SVG 与拟保存的参数必须来自同一版。文字标注单独栅格化，不依赖重绘。 */
export function hasUnrenderedChanges(phase: ReadyPhase, stem = ""): boolean {
  // 候选、编辑草稿由同一份已解析的模板创建，编辑只替换属性，恢复时以实际渲染的参数为准。
  const { spec } = effectiveFigureDraft(stem, phase);
  return JSON.stringify(spec) !== JSON.stringify(phase.candidate.spec);
}

/** 允许教师有意保留错例，但只对刚核对过的这张预览生效。 */
export function setKeepDifference(state: FigureMachineState, keepDifference: boolean): FigureMachineState {
  const { phase, stem } = state;
  if (phase.status !== "ready" || phase.rerendering || phase.adopting ||
      hasUnrenderedChanges(phase, stem) || !plotMismatch(stem, phase.candidate.spec)) return state;
  return { ...state, phase: { ...phase, keepDifference } };
}

export function startAdopting(
  state: FigureMachineState,
): { readonly state: FigureMachineState; readonly requestId: number } | null {
  if (state.phase.status !== "ready" || state.phase.adopting || state.phase.rerendering) {
    return null;
  }
  if (hasUnrenderedChanges(state.phase, state.stem)) return null;
  if (!state.phase.keepDifference && plotMismatch(state.stem, state.phase.candidate.spec)) return null;
  const requestId = state.requestId + 1;
  return {
    requestId,
    state: {
      ...state,
      requestId,
      activeRequestId: requestId,
      phase: {
        ...state.phase,
        adopting: true,
        adoptError: null,
      },
    },
  };
}

export function finishAdoptingSuccess(
  state: FigureMachineState,
  requestId: number,
): { readonly state: FigureMachineState; readonly applied: boolean } {
  if (!isRequestCurrent(state, requestId) || state.phase.status !== "ready") {
    return { state, applied: false };
  }
  return {
    applied: true,
    state: {
      ...state,
      activeRequestId: null,
      phase: { status: "idle", staleNotice: null },
    },
  };
}

export function finishAdoptingFailure(
  state: FigureMachineState,
  requestId: number,
  message: string,
): FigureMachineState {
  if (!isRequestCurrent(state, requestId) || state.phase.status !== "ready") {
    return state;
  }
  return {
    ...state,
    activeRequestId: null,
    phase: {
      ...state.phase,
      adopting: false,
      adoptError: message,
    },
  };
}

export function discardFigure(state: FigureMachineState): FigureMachineState {
  return {
    ...state,
    activeRequestId: null,
    phase: { status: "idle", staleNotice: null },
  };
}
