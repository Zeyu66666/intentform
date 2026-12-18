/**
 * 生成页外壳：三栏布局（需求 / 预览 / 时间线）。
 *
 * 三栏宽度由 `styles/tokens.css` 的 `--layout-left` / `--layout-right` 决定，
 * 中间栏用 `minmax(0, 1fr)` 而不是 `1fr`——`1fr` 的最小尺寸是 `auto`，
 * 一个长公式或长单词就能把中间栏撑破、逼出横向滚动条。
 *
 * 接线：
 *   RequirementPanel  ← 需求文本 / 生成 / 取消
 *   PreviewPanel      ← `selectPreviewFields()`（按 index 排序）+ 未解决校验失败
 *   TimelinePanel     ← `buildTimeline()`（阶段分组与耗时）
 * 状态全部来自 `useGenerateStream()` 的 `useReducer`，没有第二个状态源。
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import type {
  BlueprintItemSpec,
  Clarification,
  ClarifyQuestion,
  ClarifySlotId,
  CreateFormResponse,
  FormBlueprint,
  FormItem,
  FormKind,
  Objective,
  PlanSearchStatus,
  RegeneratedItemEntry,
  RewriteExplanationResponse,
} from "@intentform/schema";
import { assertNever, composeRequirement, REGENERATE_ITEMS_MAX_MISSING, summarizeBlueprint } from "@intentform/schema";

import { createClarifyApi } from "./api/clarify";
import { createPlanApi } from "./api/plan";
import { createReferenceApi } from "./api/reference";
import { describeFailure } from "./api/failures";
import { createHttpClient, type ApiResult } from "./api/http";
import { readRuntimeMode } from "./api/runtime";
import { createTeacherApi } from "./api/teacher";
import { consumeRemedialHandoff, type PracticeSource } from "./dashboard/remediation";
import {
  answerSignatureOfItem,
  isRewriteSnapshotEqual,
  resolveDisputeRewriteDecision,
  resolveManualRewriteDecision,
  rewriteSnapshotOfItem,
  withExplanationApplied,
} from "./edit/answer-input";
import {
  buildPreviewFigureRequest,
  figureContentSignatureOf,
  findItemSpecById,
  hasUnresolvedPositionGapFromErrors,
  mapPreviewFigureOutcome,
  runAutoPreviewFigures,
  selectAutoPreviewFigureItems,
  type PreviewFigureEntry,
} from "./figure/auto-preview";
import { figureInputIssue } from "./figure/figure-input";
import { BlueprintCard } from "./panels/BlueprintCard";
import {
  resolveRetryAction,
  transitionBlueprintKind,
  type GenerationRetryRecord,
} from "./panels/blueprint-edit";
import { ClarifyForm } from "./panels/ClarifyForm";
import {
  EMPTY_DRAFTS,
  buildClarifications,
  setCustom,
  toggleOption,
  type ClarifyDrafts,
} from "./panels/clarify-model";
import { RequirementPanel, type ReferenceUploadState } from "./panels/RequirementPanel";
import {
  PreviewPanel,
  type BackfillStatus,
  type ExplanationSyncStatus,
  type ItemRegenerateStatus,
  type PreviewMode,
} from "./panels/PreviewPanel";
import {
  analyzeMissingBlueprint,
  filterResolvedFieldErrors,
  mergeBackfilledEntries,
} from "./panels/item-recovery";
import { TimelinePanel } from "./panels/TimelinePanel";
import {
  applySuggestedAnswer,
  disputeAction,
  extractDisputes,
  type DisputeNotice,
} from "./panels/verify-dispute";
import {
  SaveDraftPanel,
  type PendingExplanationsSnapshot,
  type PendingPreviewFiguresSnapshot,
} from "./publish/SaveDraftPanel";
import { readWebConfig } from "./config";
import {
  selectPreviewFields,
  selectUnresolvedErrors,
  type FieldEntry,
} from "./stream/generate-machine";
import { createDemoStreamSource, DEMO_NOTICE } from "./stream/demo-source";
import { createFetchStreamSource, selectStreamMode, type StreamSource } from "./stream/source";
import { useGenerateStream } from "./stream/useGenerateStream";

/**
 * 澄清的四个状态（R-05）。
 *
 * 「检查中」和「有问题要问」分开，是因为两者界面完全不同：
 * 前者不能点、后者要答题。合成一个 `loading: boolean` 会让按钮态与内容态互相打结。
 */
type ClarifyState =
  | { readonly status: "idle" }
  | { readonly status: "loading" }
  | { readonly status: "ready"; readonly questions: readonly ClarifyQuestion[] }
  | { readonly status: "error"; readonly message: string };

/**
 * 蓝图（R-06）的状态。`ready` 里带着**当次所用的补答**——确认生成时要把它们
 * 原样再发一遍，否则"规划看到的需求"与"生成看到的需求"会不是同一段。
 */
type PlanState =
  | { readonly status: "idle" }
  | { readonly status: "loading" }
  | {
      readonly status: "ready";
      readonly blueprint: FormBlueprint;
      readonly summary: string;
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

/** 联网参考回执的人话。`off` 是默认状态，也要显示，避免「以为搜了」。 */
function searchReceiptText(status: PlanSearchStatus, count: number): string {
  switch (status) {
    case "used":
      return `联网参考：已搜到 ${String(count)} 条（只取结构/风格，不复用原题）`;
    case "empty":
      return "联网参考：已调用搜索，但没有可用结果";
    case "failed":
      return "联网参考：搜索失败，已按不联网继续规划";
    case "off":
      return "联网参考：未启用（离线模式或未配置搜索）";
  }
}

export interface AppProps {
  readonly runtimeMode?: string | null;
}

export function App({ runtimeMode: propRuntimeMode }: AppProps = {}): JSX.Element {
  // 只读 `VITE_API_BASE`（`config.ts` 的白名单），且必须走 `resolveApiBase()`：
  // 前端零 Key，任何密钥类变量都不许出现在这里。
  const config = useMemo(() => readWebConfig({ VITE_API_BASE: import.meta.env.VITE_API_BASE }), []);
  const mode = useMemo(() => selectStreamMode(window.location.search, import.meta.env.DEV), []);

  const source = useMemo<StreamSource>(
    () =>
      mode === "fixture"
        ? createDemoStreamSource()
        : createFetchStreamSource({ apiBase: config.apiBase }),
    [mode, config.apiBase],
  );

  const { state, start, cancel, reset } = useGenerateStream(source);

  const [lastGeneration, setLastGeneration] = useState<GenerationRetryRecord | null>(null);
  const lastGenerationRef = useRef<GenerationRetryRecord | null>(null);

  const [requirement, setRequirement] = useState("");
  const [previewMode, setPreviewMode] = useState<PreviewMode>("edit");
  const [kind, setKind] = useState<FormKind>("quiz");
  /** 从上传文件提取出的参考试卷：只随 `/api/plan` 发送，生成请求里没有这个字段。 */
  const [reference, setReference] = useState("");
  const [referenceUpload, setReferenceUpload] = useState<ReferenceUploadState>({ status: "idle" });
  /** 上传解析的序号：连着换文件时，迟到的结果不能覆盖后选的那一份。 */
  const referenceTokenRef = useRef(0);
  const preparation = useRef<AbortController | null>(null);
  /** 请求级联网开关；服务端四道闸会再判一次。 */
  const [webSearch, setWebSearch] = useState(false);
  /**
   * 服务端当前 LLM 模式（`/healthz`）。`null` = 没读到（服务未起/网络问题）。
   * 只有确定为 `live` 才允许勾选联网，其余情况一律禁用并说明原因。
   */
  const hasPropRuntimeMode = propRuntimeMode !== undefined;
  const [localRuntimeMode, setLocalRuntimeMode] = useState<string | null>(null);
  const runtimeMode = hasPropRuntimeMode ? propRuntimeMode : localRuntimeMode;
  /**
   * 「先看蓝图再生成」开关（A-02）：默认开，走两阶段；关掉时跳过规划直接生成。
   * 关掉之后两阶段对照不会出现——界面上如实写明，而不是让时间线"少一段"。
   */
  const [planFirst, setPlanFirst] = useState(true);
  /** P45 答案独立核对开关（默认关闭，保持已有生成路径与回放键不变）。 */
  const [verifyAnswers, setVerifyAnswers] = useState(false);

  // 保存结果留在 App：`SaveDraftPanel` 只在 done 之后挂载，把结果存在它自己里面的化，
  // 下面任何一次重渲染（预览视角切换、时间线更新）都可能把刚拿到的编辑入口弄丢。
  const [saved, setSaved] = useState<CreateFormResponse | null>(null);
  /** 保存前就地改过的题：按字段 id 覆盖生成结果，保存时一起带走。 */
  const [fieldEdits, setFieldEdits] = useState<Readonly<Record<string, FormItem>>>({});
  /** A2：缺题补齐返回的额外题目，按蓝图分节与题号合入预览。 */
  const [backfilledItems, setBackfilledItems] = useState<readonly RegeneratedItemEntry[]>([]);
  const [backfillStatus, setBackfillStatus] = useState<BackfillStatus>({ status: "idle" });
  const [regeneratingById, setRegeneratingById] = useState<
    Readonly<Record<string, ItemRegenerateStatus>>
  >({});
  /** 教师已处理（采纳 / 保留 / 手改）的争议题目 id。 */
  const [resolvedDisputeIds, setResolvedDisputeIds] = useState<ReadonlySet<string>>(() => new Set());
  /** #3 采纳模型答案后的单题解析异步重写状态。 */
  const [explanationSync, setExplanationSync] = useState<Readonly<Record<string, ExplanationSyncStatus>>>({});
  /** #3 持久化的每题「当前解析对应的答案签名基线」（收起编辑再展开不丢过期提示）。 */
  const [explanationBaselines, setExplanationBaselines] = useState<Readonly<Record<string, string | null>>>({});
  /** #5 生成完成后自动并行生成的预览配图状态。 */
  const [previewFigures, setPreviewFigures] = useState<Readonly<Record<string, PreviewFigureEntry>>>({});
  /** 生成蓝图里的知识点，供预览里的「教学标注」下拉使用。 */
  const [objectives, setObjectives] = useState<readonly Objective[]>([]);
  /** P46 补救卷派生来源表单 id 与当前生成所使用的蓝图（N-13 对照用）。 */
  const [practiceSource, setPracticeSource] = useState<(PracticeSource & { sourceTitle: string }) | null>(null);
  const [activeBlueprint, setActiveBlueprint] = useState<FormBlueprint | null>(null);

  /** 组件存活标记、生成轮次与异步请求防串台序号。 */
  const aliveRef = useRef(true);
  const generationEpochRef = useRef(0);
  const rewriteTokenRef = useRef<Map<string, number>>(new Map());
  const pendingRewritePromisesRef = useRef<
    Map<string, { readonly token: number; readonly promise: Promise<unknown> }>
  >(new Map());
  const baseFieldNodesRef = useRef<readonly FormItem[]>([]);
  const fieldEditsRef = useRef<Readonly<Record<string, FormItem>>>({});
  const latestItemsRef = useRef<Map<string, FormItem>>(new Map());
  const latestItemSpecsByIdRef = useRef<ReadonlyMap<string, BlueprintItemSpec>>(new Map());
  const activeBlueprintRef = useRef<FormBlueprint | null>(null);
  const hasUnresolvedPositionGapRef = useRef(false);
  const previewFiguresRef = useRef<Readonly<Record<string, PreviewFigureEntry>>>({});
  const autoFigureAbortRef = useRef<AbortController | null>(null);
  const autoFigureTriggeredEpochRef = useRef(-1);
  const autoFigurePromiseRef = useRef<Promise<unknown> | null>(null);
  const singleFigureTokenRef = useRef<Map<string, number>>(new Map());
  const previewRequests = useRef(new Map<string, AbortController>());
  const singleFigurePromisesRef = useRef<Set<Promise<unknown>>>(new Set());
  /** P1-5 / P1-8：按题防串台序号、同步补齐在途锁与客户端取消控制器。 */
  const regenerateTokenRef = useRef<Map<string, number>>(new Map());
  const regenerateAbortMapRef = useRef<Map<string, AbortController>>(new Map());
  const backfillInFlightRef = useRef(false);
  const backfillAbortRef = useRef<AbortController | null>(null);
  const backfilledItemsRef = useRef<readonly RegeneratedItemEntry[]>([]);
  const baseEntriesRef = useRef<readonly FieldEntry[]>([]);

  const updateFieldEdits = useCallback(
    (
      updater:
        | Readonly<Record<string, FormItem>>
        | ((current: Readonly<Record<string, FormItem>>) => Readonly<Record<string, FormItem>>),
    ): void => {
      const next = typeof updater === "function" ? updater(fieldEditsRef.current) : updater;
      if (next === fieldEditsRef.current) return;
      fieldEditsRef.current = next;
      setFieldEdits(next);
    },
    [],
  );

  const getLatestFieldNodes = useCallback(
    (): readonly FormItem[] =>
      baseFieldNodesRef.current.map((node) => fieldEditsRef.current[node.id] ?? node),
    [],
  );

  const updatePreviewFigures = useCallback(
    (
      updater:
        | Readonly<Record<string, PreviewFigureEntry>>
        | ((
            current: Readonly<Record<string, PreviewFigureEntry>>,
          ) => Readonly<Record<string, PreviewFigureEntry>>),
    ): void => {
      const next = typeof updater === "function" ? updater(previewFiguresRef.current) : updater;
      if (next === previewFiguresRef.current) return;
      previewFiguresRef.current = next;
      setPreviewFigures(next);
    },
    [],
  );

  const waitForPendingExplanationRewrites = useCallback(async (): Promise<PendingExplanationsSnapshot> => {
    const pendingEntries = [...pendingRewritePromisesRef.current.values()];
    if (pendingEntries.length > 0) {
      let timerId: ReturnType<typeof setTimeout> | undefined;
      await Promise.race([
        Promise.allSettled(pendingEntries.map((entry) => entry.promise)),
        new Promise<void>((resolve) => {
          timerId = setTimeout(resolve, 10_000);
        }),
      ]).finally(() => {
        if (timerId !== undefined) clearTimeout(timerId);
      });
    }
    return {
      fields: getLatestFieldNodes(),
      pendingItemIds: [...pendingRewritePromisesRef.current.keys()],
    };
  }, [getLatestFieldNodes]);

  const waitForPendingPreviewFigures = useCallback(async (): Promise<PendingPreviewFiguresSnapshot> => {
    const pending: Promise<unknown>[] = [];
    if (autoFigurePromiseRef.current !== null) {
      pending.push(autoFigurePromiseRef.current);
    }
    for (const promise of singleFigurePromisesRef.current) {
      pending.push(promise);
    }
    if (pending.length > 0) {
      let timerId: ReturnType<typeof setTimeout> | undefined;
      await Promise.race([
        Promise.allSettled(pending),
        new Promise<void>((resolve) => {
          timerId = setTimeout(resolve, 15_000);
        }),
      ]).finally(() => {
        if (timerId !== undefined) clearTimeout(timerId);
      });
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
  }, []);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
      preparation.current?.abort();
      referenceTokenRef.current++;
      autoFigureAbortRef.current?.abort();
      autoFigureAbortRef.current = null;
      autoFigurePromiseRef.current = null;
      backfillAbortRef.current?.abort();
      backfillAbortRef.current = null;
      backfillInFlightRef.current = false;
      for (const controller of regenerateAbortMapRef.current.values()) {
        controller.abort();
      }
      regenerateAbortMapRef.current.clear();
      pendingRewritePromisesRef.current.clear();
      for (const request of previewRequests.current.values()) request.abort();
      previewRequests.current.clear();
      singleFigurePromisesRef.current.clear();
    };
  }, []);

  // 唯一的 HTTP 出口（`credentials: "include"` + CSRF 头都在 `http.ts` 里）。
  const api = useMemo(() => createTeacherApi(createHttpClient()), []);
  const clarifyApi = useMemo(() => createClarifyApi(createHttpClient()), []);
  const planApi = useMemo(() => createPlanApi(createHttpClient()), []);
  const referenceApi = useMemo(() => createReferenceApi(createHttpClient()), []);

  const handleReferenceFile = useCallback(
    (file: File | null): void => {
      const token = referenceTokenRef.current + 1;
      referenceTokenRef.current = token;
      if (file === null) {
        setReference("");
        setReferenceUpload({ status: "idle" });
        return;
      }
      setReference("");
      setReferenceUpload({ status: "loading", filename: file.name });
      void referenceApi.extract(file).then((outcome) => {
        if (referenceTokenRef.current !== token) return;
        if (!outcome.ok) {
          setReferenceUpload({
            status: "error",
            filename: file.name,
            message: describeFailure(outcome.failure, {
              notFound: "暂时无法读取参考卷，请稍后重试",
            }),
          });
          return;
        }
        setReference(outcome.data.text);
        setReferenceUpload({
          status: "ready",
          filename: outcome.data.filename,
          charCount: outcome.data.charCount,
          truncated: outcome.data.truncated,
          warnings: outcome.data.warnings,
        });
      });
    },
    [referenceApi],
  );

  useEffect(() => {
    if (hasPropRuntimeMode) return;
    let cancelled = false;
    void readRuntimeMode().then((mode) => {
      if (!cancelled) setLocalRuntimeMode(mode);
    });
    return () => {
      cancelled = true;
    };
  }, [hasPropRuntimeMode]);
  const [plan, setPlan] = useState<PlanState>({ status: "idle" });
  /** 最近一次规划用的补答：规划失败重试时不能把教师刚答的东西弄丢。 */
  const lastClarificationsRef = useRef<readonly Clarification[]>([]);

  // 澄清（R-05）：状态与草稿都留在 App，左栏只负责画。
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

  // 从看板「生成补救卷」跳转过来时，消费单次交接包并预填需求与蓝图。
  useEffect(() => {
    const handoff = consumeRemedialHandoff();
    if (handoff === null) return;
    setRequirement(handoff.requirement);
    setKind("quiz");
    setPracticeSource({
      sourceFormId: handoff.sourceFormId,
      sourceTitle: handoff.sourceTitle,
      ...(handoff.sourceVersionId && { sourceVersionId: handoff.sourceVersionId }),
    });
    setActiveBlueprint(handoff.blueprint);
    setObjectives(handoff.blueprint.knowledgePoints);
    setClarify({ status: "idle" });
    setPlan({
      status: "ready",
      blueprint: handoff.blueprint,
      summary: summarizeBlueprint(handoff.blueprint),
      clarifications: [],
      searchStatus: "off",
      searchCount: 0,
      usedReference: false,
    });
  }, []);

  /** P1-5：所有重置/重新规划/新生成路径共用同一个失效入口，彻底阻断迟到响应污染新会话。 */
  const invalidateWorkspaceState = useCallback((): void => {
    generationEpochRef.current += 1;
    autoFigureAbortRef.current?.abort();
    autoFigureAbortRef.current = null;
    autoFigurePromiseRef.current = null;
    autoFigureTriggeredEpochRef.current = -1;
    backfillAbortRef.current?.abort();
    backfillAbortRef.current = null;
    backfillInFlightRef.current = false;
    for (const controller of regenerateAbortMapRef.current.values()) {
      controller.abort();
    }
    regenerateAbortMapRef.current.clear();
    regenerateTokenRef.current.clear();
    rewriteTokenRef.current.clear();
    pendingRewritePromisesRef.current.clear();
    singleFigureTokenRef.current.clear();
    for (const request of previewRequests.current.values()) request.abort();
    previewRequests.current.clear();
    singleFigurePromisesRef.current.clear();
    backfilledItemsRef.current = [];
    setSaved(null);
    updateFieldEdits({});
    setBackfilledItems([]);
    setBackfillStatus({ status: "idle" });
    setRegeneratingById({});
    setResolvedDisputeIds(new Set());
    setExplanationSync({});
    setExplanationBaselines({});
    updatePreviewFigures({});
  }, [updateFieldEdits, updatePreviewFigures]);

  /** P1-5 / P1-8：手动编辑、采纳答案或再次触发单题重生成时，取消并作废同一题的旧在途重生成请求。 */
  const cancelInFlightRegenerate = useCallback((itemId: string): void => {
    regenerateTokenRef.current.set(itemId, (regenerateTokenRef.current.get(itemId) ?? 0) + 1);
    const active = regenerateAbortMapRef.current.get(itemId);
    if (active !== undefined) {
      active.abort();
      regenerateAbortMapRef.current.delete(itemId);
    }
    setRegeneratingById((current) => {
      if (current[itemId] === undefined) return current;
      const next = { ...current };
      delete next[itemId];
      return next;
    });
  }, []);

  const beginGeneration = useCallback(
    (
      requirementText: string,
      clarifications: readonly Clarification[],
      blueprint?: FormBlueprint,
      savedQuizBlueprint?: FormBlueprint,
    ): void => {
      preparation.current?.abort();
      invalidateWorkspaceState();
      setObjectives(blueprint?.knowledgePoints ?? []);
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

  /**
   * 澄清走完之后的第二站：请模型规划结构。
   *
   * 规划接口不可用时不静默跳过（那会让"两阶段"在演示里凭空消失），
   * 而是给两条出路：重试，或明确降级为"跳过蓝图"。
   */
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
            summary: outcome.data.summary,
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
    [planApi, kind, reference, webSearch, runtimeMode, startPreparation],
  );

  /**
   * 点「生成表单」：先问一次「缺不缺槽位」，再决定是直接生成还是弹追问。
   * 澄清接口不可用时给出两条出路（重试 / 仍然生成），**不静默跳过**——
   * 悄悄跳过会让「意图控制」在演示里变成一段没有发生的对话。
   */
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
  }, [requirement, mode, clarifyApi, kind, requestPlan, beginGeneration, planFirst, startPreparation]);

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
  const markDisputeResolved = useCallback((id: string): void => {
    setResolvedDisputeIds((current) => {
      if (current.has(id)) return current;
      const next = new Set(current);
      next.add(id);
      return next;
    });
  }, []);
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

      // 异步按新答案重写解析；记录发起时的完整快照，无论成功或回退 verifyReason 都校验快照未被改写。
      const requestSnapshot = rewriteSnapshotOfItem(updated);
      const token = (rewriteTokenRef.current.get(itemId) ?? 0) + 1;
      rewriteTokenRef.current.set(itemId, token);
      const epoch = generationEpochRef.current;
      const trimmedReason = (notice.payload.reason ?? "").trim();

      setExplanationSync((current) => ({ ...current, [itemId]: { status: "loading" } }));

      const rewritePromise = api
        .rewriteExplanation({
          item: updated,
          ...(trimmedReason === "" ? {} : { verifyReason: trimmedReason }),
        })
        .then((outcome) => {
          if (
            !aliveRef.current ||
            generationEpochRef.current !== epoch ||
            rewriteTokenRef.current.get(itemId) !== token
          ) {
            return;
          }

          const decision = resolveDisputeRewriteDecision({
            requestSnapshot,
            currentItem: latestItemsRef.current.get(itemId),
            outcome,
            verifyReason: trimmedReason,
          });

          switch (decision.kind) {
            case "discard":
              setExplanationSync((current) => {
                if (current[itemId] === undefined) return current;
                const next = { ...current };
                delete next[itemId];
                return next;
              });
              return;
            case "apply": {
              let appliedItem: FormItem | null = null;
              updateFieldEdits((current) => {
                const target = current[itemId] ?? updated;
                if (!isRewriteSnapshotEqual(requestSnapshot, rewriteSnapshotOfItem(target))) {
                  return current;
                }
                const applied = withExplanationApplied(target, decision.explanation);
                appliedItem = applied;
                latestItemsRef.current.set(itemId, applied);
                return { ...current, [itemId]: applied };
              });
              if (appliedItem !== null) {
                const sig = answerSignatureOfItem(appliedItem);
                setExplanationBaselines((current) => ({ ...current, [itemId]: sig }));
              }
              setExplanationSync((current) => {
                if (current[itemId] === undefined) return current;
                const next = { ...current };
                delete next[itemId];
                return next;
              });
              return;
            }
            case "fallback": {
              let appliedItem: FormItem | null = null;
              updateFieldEdits((current) => {
                const target = current[itemId] ?? updated;
                if (!isRewriteSnapshotEqual(requestSnapshot, rewriteSnapshotOfItem(target))) {
                  return current;
                }
                const applied = withExplanationApplied(target, decision.explanation);
                appliedItem = applied;
                latestItemsRef.current.set(itemId, applied);
                return { ...current, [itemId]: applied };
              });
              if (appliedItem !== null) {
                const sig = answerSignatureOfItem(appliedItem);
                setExplanationBaselines((current) => ({ ...current, [itemId]: sig }));
              }
              setExplanationSync((current) => ({
                ...current,
                [itemId]: {
                  status: "fallback",
                  message: decision.message,
                },
              }));
              return;
            }
            case "error":
              setExplanationSync((current) => ({
                ...current,
                [itemId]: {
                  status: "error",
                  message: decision.message,
                },
              }));
              return;
            default:
              return assertNever(decision);
          }
        })
        .finally(() => {
          if (pendingRewritePromisesRef.current.get(itemId)?.token === token) {
            pendingRewritePromisesRef.current.delete(itemId);
          }
        });
      pendingRewritePromisesRef.current.set(itemId, { token, promise: rewritePromise });
      void rewritePromise;
    },
    [api, cancelInFlightRegenerate, markDisputeResolved, updateFieldEdits],
  );
  const handleKeepDispute = useCallback(
    (id: string): void => {
      markDisputeResolved(id);
    },
    [markDisputeResolved],
  );

  // #5 流式生成进入 done 或缺题补齐恢复完整（P1-4）且为判分卷时，自动筛选可配图题并行生成预览 SVG。
  useEffect(() => {
    const readyForFigures = state.status === "done" || recoveredComplete;
    if (!readyForFigures || kind !== "quiz" || mode === "fixture") return;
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
  }, [state.status, recoveredComplete, kind, mode, fieldNodes, activeBlueprint, hasUnresolvedPositionGap, itemSpecsById, api, updatePreviewFigures]);

  const handleRegenerateFigure = useCallback(
    (item: FormItem): void => {
      const itemId = item.id;
      const epoch = generationEpochRef.current;
      const token = (singleFigureTokenRef.current.get(itemId) ?? 0) + 1;
      previewRequests.current.get(itemId)?.abort();
      previewRequests.current.delete(itemId);
      singleFigureTokenRef.current.set(itemId, token);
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
    [api, updatePreviewFigures],
  );

  const handleRemoveFigure = useCallback(
    (itemId: string): void => {
      const token = (singleFigureTokenRef.current.get(itemId) ?? 0) + 1;
      previewRequests.current.get(itemId)?.abort();
      previewRequests.current.delete(itemId);
      singleFigureTokenRef.current.set(itemId, token);
      updatePreviewFigures((current) => ({ ...current, [itemId]: { status: "removed" } }));
    },
    [updatePreviewFigures],
  );

  const handleManualRewriteExplanation = useCallback(
    (item: FormItem): Promise<ApiResult<RewriteExplanationResponse>> => {
      const itemId = item.id;
      cancelInFlightRegenerate(itemId);
      const requestSnapshot = rewriteSnapshotOfItem(item);
      const token = (rewriteTokenRef.current.get(itemId) ?? 0) + 1;
      rewriteTokenRef.current.set(itemId, token);
      const epoch = generationEpochRef.current;

      setExplanationSync((current) => ({ ...current, [itemId]: { status: "loading" } }));

      const trackedPromise = api
        .rewriteExplanation({ item })
        .then((outcome) => {
          if (
            !aliveRef.current ||
            generationEpochRef.current !== epoch ||
            rewriteTokenRef.current.get(itemId) !== token
          ) {
            return outcome;
          }

          const currentItem = latestItemsRef.current.get(itemId);
          const decision = resolveManualRewriteDecision({
            requestSnapshot,
            currentSnapshot:
              currentItem === undefined
                ? { ...requestSnapshot, stem: "__missing__" }
                : rewriteSnapshotOfItem(currentItem),
            outcome,
          });

          switch (decision.kind) {
            case "discard":
              setExplanationSync((current) => {
                if (current[itemId] === undefined) return current;
                const next = { ...current };
                delete next[itemId];
                return next;
              });
              return outcome;
            case "error":
              setExplanationSync((current) => ({
                ...current,
                [itemId]: { status: "error", message: decision.message },
              }));
              return outcome;
            case "apply": {
              let appliedItem: FormItem | null = null;
              updateFieldEdits((current) => {
                const target = current[itemId] ?? latestItemsRef.current.get(itemId) ?? item;
                if (!isRewriteSnapshotEqual(requestSnapshot, rewriteSnapshotOfItem(target))) {
                  return current;
                }
                const applied = withExplanationApplied(target, decision.explanation);
                appliedItem = applied;
                latestItemsRef.current.set(itemId, applied);
                return { ...current, [itemId]: applied };
              });
              if (appliedItem !== null) {
                const sig = answerSignatureOfItem(appliedItem);
                setExplanationBaselines((current) => ({ ...current, [itemId]: sig }));
              }
              setExplanationSync((current) => {
                if (current[itemId] === undefined) return current;
                const next = { ...current };
                delete next[itemId];
                return next;
              });
              return outcome;
            }
            default:
              return assertNever(decision);
          }
        })
        .finally(() => {
          if (pendingRewritePromisesRef.current.get(itemId)?.token === token) {
            pendingRewritePromisesRef.current.delete(itemId);
          }
        });

      pendingRewritePromisesRef.current.set(itemId, { token, promise: trackedPromise });
      return trackedPromise;
    },
    [api, cancelInFlightRegenerate, updateFieldEdits],
  );
  const handleRegenerateItem = useCallback(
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
            setRegeneratingById((current) => {
              if (current[itemId] === undefined) return current;
              const next = { ...current };
              delete next[itemId];
              return next;
            });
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

          rewriteTokenRef.current.set(itemId, (rewriteTokenRef.current.get(itemId) ?? 0) + 1);
          pendingRewritePromisesRef.current.delete(itemId);
          setExplanationSync((current) => {
            if (current[itemId] === undefined) return current;
            const next = { ...current };
            delete next[itemId];
            return next;
          });
          setExplanationBaselines((current) => ({
            ...current,
            [itemId]: answerSignatureOfItem(regenerated),
          }));
          previewRequests.current.get(itemId)?.abort();
          singleFigureTokenRef.current.set(
            itemId,
            (singleFigureTokenRef.current.get(itemId) ?? 0) + 1,
          );
          updatePreviewFigures((current) => {
            if (current[itemId] === undefined) return current;
            const next = { ...current };
            delete next[itemId];
            return next;
          });

          latestItemsRef.current.set(itemId, regenerated);
          updateFieldEdits((current) => ({ ...current, [itemId]: regenerated }));
          markDisputeResolved(itemId);
          setRegeneratingById((current) => {
            if (current[itemId] === undefined) return current;
            const next = { ...current };
            delete next[itemId];
            return next;
          });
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
      updatePreviewFigures,
    ],
  );

  const handleBackfillMissing = useCallback((): void => {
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
  }, [api, kind, mode, requirement]);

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
          summary: summarizeBlueprint(decision.blueprint),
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
  }, [beginGeneration, invalidateWorkspaceState, kind, planFirst, requestPlan, reset]);
  /** 追问块：只在后端真的回了追问时出现；「跳过」永远在旁边。 */
  const clarifySlot =
    clarify.status === "ready" ? (
      <ClarifyForm
        questions={clarify.questions}
        drafts={drafts}
        onToggleOption={(slot: ClarifySlotId, option: string) => {
          setDrafts((previous) => toggleOption(previous, slot, option));
        }}
        onCustomChange={(slot: ClarifySlotId, text: string) => {
          setDrafts((previous) => setCustom(previous, slot, text));
        }}
        onConfirm={() => {
          const answers = buildClarifications(clarify.questions, drafts);
          if (planFirst) requestPlan(requirement.trim(), answers);
          else beginGeneration(requirement.trim(), answers);
        }}
        onSkip={() => {
          if (planFirst) requestPlan(requirement.trim(), []);
          else beginGeneration(requirement.trim(), []);
        }}
      />
    ) : clarify.status === "loading" ? (
      <p className="m-0 text-sm text-muted" data-testid="clarify-loading" aria-live="polite">
        正在检查需求是否写全…
      </p>
    ) : clarify.status === "error" ? (
      <section className="flex flex-col gap-1 rounded-sm border border-danger bg-surface p-2" role="alert">
        <p className="m-0 text-sm text-danger">{clarify.message}</p>
        <button
          type="button"
          onClick={requestStart}
          className="w-full rounded-sm border border-line px-2 py-1 text-xs text-muted"
        >
          重试
        </button>
        <button
          type="button"
          data-testid="clarify-still-generate"
          onClick={() => {
            beginGeneration(requirement.trim(), []);
          }}
          className="w-full rounded-sm bg-accent px-2 py-2 text-sm font-semibold text-white"
        >
          仍然生成
        </button>
      </section>
    ) : null;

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
        summary: summarizeBlueprint(transition.blueprint),
        savedQuizBlueprint: transition.quizDraft ?? undefined,
      };
    });
  }, [kind]);

  // 生成前的两步共用左栏同一块位置：先追问（若缺槽位），再蓝图确认。
  const preStepSlot =
    plan.status === "ready" ? (
      <div className="flex flex-col gap-2">
        <div className="flex flex-col gap-1 rounded-sm border border-line bg-bg p-2 text-xs text-muted">
          <span data-testid="plan-search-receipt">
            {searchReceiptText(plan.searchStatus, plan.searchCount)}
          </span>
          {plan.usedReference ? (
            <span data-testid="plan-reference-receipt">
              {plan.demoReference ? "已收到参考卷。离线演示不分析原文。" : "已提供参考卷，用于参考题型和分值安排。"}
            </span>
          ) : null}
        </div>
        <BlueprintCard
          requirement={composeRequirement(requirement, plan.clarifications)}
          blueprint={plan.blueprint}
          legacyReplayNotice={plan.legacyReplayNotice}
          itemSpecNotice={plan.itemSpecNotice}
          onChange={(blueprint) => {
            setPlan((current) =>
              current.status === "ready"
                ? {
                    ...current,
                    blueprint,
                    summary: summarizeBlueprint(blueprint),
                    ...(blueprint.kind === "survey" ? { savedQuizBlueprint: undefined } : {}),
                  }
                : current,
            );
          }}
          onConfirm={() => {
            beginGeneration(
              requirement.trim(),
              plan.clarifications,
              plan.blueprint,
              plan.savedQuizBlueprint,
            );
          }}
          onSkip={() => {
            beginGeneration(requirement.trim(), plan.clarifications);
          }}
        />
      </div>
    ) : plan.status === "loading" ? (
      <p className="m-0 text-sm text-muted" data-testid="plan-loading" aria-live="polite">
        正在准备出题计划…
      </p>
    ) : plan.status === "error" ? (
      <section className="flex flex-col gap-1 rounded-sm border border-danger bg-surface p-2" role="alert">
        <p className="m-0 text-sm text-danger">{plan.message}</p>
        <button
          type="button"
          onClick={() => {
            requestPlan(requirement.trim(), lastClarificationsRef.current);
          }}
          className="w-full rounded-sm border border-line px-2 py-1 text-xs text-muted"
        >
          重试
        </button>
        <button
          type="button"
          data-testid="plan-still-generate"
          onClick={() => {
            beginGeneration(requirement.trim(), lastClarificationsRef.current);
          }}
          className="w-full rounded-sm bg-accent px-2 py-2 text-sm font-semibold text-white"
        >
          跳过计划，直接生成
        </button>
      </section>
    ) : (
      clarifySlot
    );

  const webSearchDisabled = runtimeMode !== "live";
  const webSearchHint =
    runtimeMode === "live"
      ? "请先在「模型设置」填写搜索服务地址和密钥。"
      : runtimeMode === null
        ? "暂时无法确认生成方式，联网搜索不可用。"
        : runtimeMode === "mock" ? "当前为离线演示模式，联网参考不会生效。"
          : "仅选择「在线生成」时可使用联网参考。";

  return (
    <div className="flex h-full min-h-0 flex-col">
      <main className="grid min-h-0 flex-1 grid-cols-1 gap-[var(--layout-gap)] overflow-y-auto p-2 xl:grid-cols-[var(--layout-left)_minmax(0,1fr)_var(--layout-right)] xl:overflow-hidden">
        <section
          aria-label="需求输入"
          className="flex max-h-full min-h-0 min-w-0 flex-col self-start overflow-y-auto rounded-md border border-line bg-surface"
        >
          <div className="min-w-0">
            {practiceSource && kind === "quiz" && !saved && (
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-sm" data-testid="practice-source">
                <span className="min-w-0 break-words">巩固练习来自《{practiceSource.sourceTitle}》</span>
                <button type="button" onClick={() => setPracticeSource(null)}
                  className="min-h-[36px] shrink-0 text-accent">取消关联</button>
              </div>
            )}
            <RequirementPanel
              requirement={requirement}
              status={state.status}
              kind={kind}
              onKindChange={handleKindChange}
              onRequirementChange={(value) => {
                setRequirement(value);
                if (value.trim() === requirement.trim()) return;
                cancelPreparation();
                setPracticeSource(null);
                // 保留当前已生成的题目，禁用针对旧要求的一键重试。
                setLastGeneration(null);
              }}
              onStart={requestStart}
              preparing={plan.status === "loading" || clarify.status === "loading"}
              onCancel={state.status === "streaming" ? cancel : cancelPreparation}
              onReset={() => {
                cancelPreparation();
                referenceTokenRef.current++;
                invalidateWorkspaceState();
                reset();
                setRequirement("");
                setReference("");
                setReferenceUpload({ status: "idle" });
                setWebSearch(false);
                setVerifyAnswers(false);
                setObjectives([]);
                setPracticeSource(null);
                setActiveBlueprint(null);
                lastGenerationRef.current = null;
                setLastGeneration(null);
              }}
              demoNotice={mode === "fixture" ? DEMO_NOTICE : null}
              preStepSlot={preStepSlot}
              planFirst={planFirst}
              onPlanFirstChange={(next) => {
                if (plan.status !== "idle" || clarify.status === "loading") cancelPreparation();
                setPlanFirst(next);
              }}
              verifyAnswers={kind === "survey" ? false : verifyAnswers}
              onVerifyAnswersChange={setVerifyAnswers}
              reference={reference}
              referenceUpload={referenceUpload}
              onReferenceFileChange={(file) => {
                cancelPreparation();
                handleReferenceFile(file);
              }}
              webSearch={webSearch}
              onWebSearchChange={(enabled) => {
                cancelPreparation();
                setWebSearch(enabled);
              }}
              webSearchDisabled={webSearchDisabled}
              webSearchHint={webSearchHint}
            />
          </div>
          {fieldNodes.some((node) => node.type !== "section") &&
          (state.status === "done" || state.status === "error" || state.status === "cancelled") ? (
            <SaveDraftPanel
              fields={fieldNodes}
              requirementText={lastGenerationRef.current?.requirement ?? requirement}
              kind={kind}
              objectives={objectives}
              api={api}
              saved={saved}
              onSaved={setSaved}
              waitForPendingExplanationRewrites={waitForPendingExplanationRewrites}
              explanationSync={explanationSync}
              previewFigures={previewFigures}
              waitForPendingPreviewFigures={waitForPendingPreviewFigures}
              pendingDisputes={disputes.size}
              plannedTotalScore={activeBlueprint?.totalScore ?? null}
              derivedFrom={practiceSource}
              blueprint={activeBlueprint}
              hasUnresolvedPositionGap={hasUnresolvedPositionGap}
            />
          ) : null}
        </section>

        <section
          aria-label="实时预览"
          className="min-h-0 min-w-0 overflow-hidden rounded-md border border-line bg-surface"
        >
          <PreviewPanel
            {...(mode !== "fixture" && (runtimeMode === "live" || runtimeMode === "record")
              ? {onlineReview: api.independentReview} : {})}
            kind={kind}
            fields={editedFields}
            errors={errors}
            objectives={objectives}
            disputes={disputes}
            onAcceptDispute={handleAcceptDispute}
            onKeepDispute={handleKeepDispute}
            explanationSync={explanationSync}
            explanationBaselines={effectiveExplanationBaselines}
            onExplanationBaselineChange={(itemId, baselineSig) => {
              setExplanationBaselines((current) => ({ ...current, [itemId]: baselineSig }));
            }}
            onRewriteExplanation={handleManualRewriteExplanation}
            previewFigures={previewFigures}
            onRegenerateFigure={handleRegenerateFigure}
            onRemoveFigure={handleRemoveFigure}
            onFieldChange={(item) => {
              cancelInFlightRegenerate(item.id);
              const previous = latestItemsRef.current.get(item.id);
              const previousSpec = latestItemSpecsByIdRef.current.get(item.id);
              latestItemsRef.current.set(item.id, item);
              const nextNodes = baseFieldNodesRef.current.map((node) =>
                node.id === item.id ? item : (fieldEditsRef.current[node.id] ?? node),
              );
              const nextSpecsById = findItemSpecById(nextNodes, activeBlueprintRef.current, {
                hasUnresolvedPositionGap: hasUnresolvedPositionGapRef.current,
              });
              latestItemSpecsByIdRef.current = nextSpecsById;
              const nextSpec = nextSpecsById.get(item.id);
              if (
                previous === undefined ||
                !isRewriteSnapshotEqual(rewriteSnapshotOfItem(previous), rewriteSnapshotOfItem(item))
              ) {
                rewriteTokenRef.current.set(
                  item.id,
                  (rewriteTokenRef.current.get(item.id) ?? 0) + 1,
                );
                pendingRewritePromisesRef.current.delete(item.id);
                setExplanationSync((current) => {
                  if (current[item.id] === undefined) return current;
                  const next = { ...current };
                  delete next[item.id];
                  return next;
                });
              }
              if (
                previous !== undefined &&
                figureContentSignatureOf(previous, previousSpec) !==
                  figureContentSignatureOf(item, nextSpec)
              ) {
                previewRequests.current.get(item.id)?.abort();
                singleFigureTokenRef.current.set(
                  item.id,
                  (singleFigureTokenRef.current.get(item.id) ?? 0) + 1,
                );
                updatePreviewFigures((current) => {
                  if (current[item.id] === undefined) return current;
                  const next = { ...current };
                  delete next[item.id];
                  return next;
                });
              }
              updateFieldEdits((current) => ({ ...current, [item.id]: item }));
              markDisputeResolved(item.id);
            }}
            mode={previewMode}
            status={state.status}
            onModeChange={setPreviewMode}
            blueprint={activeBlueprint}
            {...(mode === "fixture"
              ? {}
              : {
                  onRegenerateItem: handleRegenerateItem,
                  regeneratingById,
                  missingNumbers,
                  collapsedSectionsHint: missingAnalysis.collapsedSections,
                  backfillStatus,
                  onBackfillMissing: handleBackfillMissing,
                })}
          />
        </section>

        <section
          aria-label="生成进度"
          className="min-h-0 min-w-0 overflow-hidden rounded-md border border-line bg-surface"
        >
          <TimelinePanel
            state={state}
            {...(lastGeneration && !preStepSlot && referenceUpload.status !== "loading" && { onRetry: retryGeneration })}
            retryLabel={retryLabel}
            recoveredComplete={recoveredComplete}
            {...(mode === "fixture" || previewMode !== "edit"
              ? {}
              : {
                  missingCount: missingNumbers.length,
                  backfilling: backfillStatus.status === "loading",
                  onBackfillMissing: handleBackfillMissing,
                })}
          />
        </section>
      </main>
    </div>
  );
}
