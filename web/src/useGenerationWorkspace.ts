import { useCallback, useRef, useState } from "react";
import type {
  BlueprintItemSpec,
  FormBlueprint,
  FormItem,
  RegeneratedItemEntry,
  CreateFormResponse,
} from "@intentform/schema";
import type { FieldEntry } from "./stream/generate-machine";
import type { PreviewFigureEntry } from "./figure/auto-preview";
import type { BackfillStatus, ExplanationSyncStatus, ItemRegenerateStatus } from "./panels/PreviewPanel";

type ItemRecord<T> = Readonly<Record<string, T>>;

/** 使用同一份值触发渲染和同步读取。异步回写在下一次渲染前就能拿到最新编辑。 */
function useCurrentRecord<T>() {
  const [values, setValues] = useState<ItemRecord<T>>({});
  const ref = useRef(values);
  const update = useCallback((updater: ItemRecord<T> | ((current: ItemRecord<T>) => ItemRecord<T>)): void => {
    const next = typeof updater === "function" ? updater(ref.current) : updater;
    if (next === ref.current) return;
    ref.current = next;
    setValues(next);
  }, []);
  return [values, ref, update] as const;
}

export function withoutEntry<T>(current: ItemRecord<T>, id: string): ItemRecord<T> {
  if (current[id] === undefined) return current;
  const next = { ...current };
  delete next[id];
  return next;
}

/** 超时只结束等待。稍后完成的任务仍可通过原草稿版本与题目快照补写。 */
export function waitForDraftTasks(tasks: readonly Promise<unknown>[], timeoutMs: number) {
  let timerId: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    Promise.allSettled(tasks),
    new Promise<void>(resolve => { timerId = setTimeout(resolve, timeoutMs); }),
  ]).finally(() => {
    if (timerId !== undefined) clearTimeout(timerId);
  });
}

function useGenerationTasks() {
  /** 组件存活标记、生成轮次与异步请求防串台序号。 */
  const aliveRef = useRef(true);
  const generationEpochRef = useRef(0);
  const rewriteTokenRef = useRef<Map<string, number>>(new Map());
  const pendingRewritePromisesRef = useRef<
    Map<string, { readonly token: number; readonly promise: Promise<unknown> }>
  >(new Map());
  const baseFieldNodesRef = useRef<readonly FormItem[]>([]);
  const latestItemsRef = useRef<Map<string, FormItem>>(new Map());
  const latestItemSpecsByIdRef = useRef<ReadonlyMap<string, BlueprintItemSpec>>(new Map());
  const activeBlueprintRef = useRef<FormBlueprint | null>(null);
  const hasUnresolvedPositionGapRef = useRef(false);
  const autoFigureAbortRef = useRef<AbortController | null>(null);
  const autoFigureTriggeredEpochRef = useRef(-1);
  const autoFigurePromiseRef = useRef<Promise<unknown> | null>(null);
  const singleFigureTokenRef = useRef<Map<string, number>>(new Map());
  const previewRequests = useRef(new Map<string, AbortController>());
  const singleFigurePromisesRef = useRef<Set<Promise<unknown>>>(new Set());
  /** 按题防串台序号、同步补齐在途锁与客户端取消控制器。 */
  const regenerateTokenRef = useRef<Map<string, number>>(new Map());
  const regenerateAbortMapRef = useRef<Map<string, AbortController>>(new Map());
  const backfillInFlightRef = useRef(false);
  const backfillAbortRef = useRef<AbortController | null>(null);
  const backfilledItemsRef = useRef<readonly RegeneratedItemEntry[]>([]);
  const baseEntriesRef = useRef<readonly FieldEntry[]>([]);

  const abortPending = useCallback(() => {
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
  }, []);

  return {
    aliveRef, generationEpochRef, rewriteTokenRef, pendingRewritePromisesRef, baseFieldNodesRef,
    latestItemsRef, latestItemSpecsByIdRef, activeBlueprintRef, hasUnresolvedPositionGapRef,
    autoFigureAbortRef, autoFigureTriggeredEpochRef, autoFigurePromiseRef, singleFigureTokenRef,
    previewRequests, singleFigurePromisesRef, regenerateTokenRef, regenerateAbortMapRef,
    backfillInFlightRef, backfillAbortRef, backfilledItemsRef, baseEntriesRef, abortPending,
  };
}

export function useGenerationWorkspace() {
  // 草稿入口跟随当前试卷，在预览模式切换和面板重新挂载时保留。
  const [saved, setSaved] = useState<CreateFormResponse | null>(null);
  /** 保存前就地改过的题：按字段 id 覆盖生成结果，保存时一起带走。 */
  const [fieldEdits, fieldEditsRef, updateFieldEdits] = useCurrentRecord<FormItem>();
  /** 缺题补齐返回的额外题目，按蓝图分节与题号合入预览。 */
  const [backfilledItems, setBackfilledItems] = useState<readonly RegeneratedItemEntry[]>([]);
  const [backfillStatus, setBackfillStatus] = useState<BackfillStatus>({ status: "idle" });
  const [regeneratingById, setRegeneratingById] = useState<
    Readonly<Record<string, ItemRegenerateStatus>>
  >({});
  /** 教师已处理（采纳 / 保留 / 手改）的争议题目 id。 */
  const [resolvedDisputeIds, setResolvedDisputeIds] = useState<ReadonlySet<string>>(() => new Set());
  /** 采纳模型答案后的单题解析异步重写状态。 */
  const [explanationSync, setExplanationSync] = useState<Readonly<Record<string, ExplanationSyncStatus>>>({});
  /** 持久化的每题「当前解析对应的答案签名基线」（收起编辑再展开不丢过期提示）。 */
  const [explanationBaselines, setExplanationBaselines] = useState<Readonly<Record<string, string | null>>>({});
  /** 生成完成后自动并行生成的预览配图状态。 */
  const [previewFigures, previewFiguresRef, updatePreviewFigures] = useCurrentRecord<PreviewFigureEntry>();
  const tasks = useGenerationTasks();
  const {
    generationEpochRef, rewriteTokenRef, baseFieldNodesRef, autoFigureTriggeredEpochRef,
    singleFigureTokenRef, regenerateTokenRef, regenerateAbortMapRef, backfilledItemsRef, abortPending,
  } = tasks;
  const getLatestFieldNodes = useCallback(
    (): readonly FormItem[] =>
      baseFieldNodesRef.current.map((node) => fieldEditsRef.current[node.id] ?? node),
    [baseFieldNodesRef, fieldEditsRef],
  );

  /** 所有重置/重新规划/新生成路径共用同一个失效入口，彻底阻断迟到响应污染新会话。 */
  const invalidateWorkspaceState = useCallback((): void => {
    generationEpochRef.current += 1;
    abortPending();
    autoFigureTriggeredEpochRef.current = -1;
    regenerateTokenRef.current.clear();
    rewriteTokenRef.current.clear();
    singleFigureTokenRef.current.clear();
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
  }, [
    abortPending, updateFieldEdits, updatePreviewFigures, generationEpochRef,
    autoFigureTriggeredEpochRef, regenerateTokenRef, rewriteTokenRef, singleFigureTokenRef,
    backfilledItemsRef,
  ]);

  /** 手动编辑、采纳答案或再次触发单题重生成时，取消并作废同一题的旧在途重生成请求。 */
  const cancelInFlightRegenerate = useCallback((itemId: string): void => {
    regenerateTokenRef.current.set(itemId, (regenerateTokenRef.current.get(itemId) ?? 0) + 1);
    const active = regenerateAbortMapRef.current.get(itemId);
    if (active !== undefined) {
      active.abort();
      regenerateAbortMapRef.current.delete(itemId);
    }
    setRegeneratingById(current => withoutEntry(current, itemId));
  }, [regenerateTokenRef, regenerateAbortMapRef]);

  const markDisputeResolved = useCallback((id: string): void => {
    setResolvedDisputeIds((current) => {
      if (current.has(id)) return current;
      const next = new Set(current);
      next.add(id);
      return next;
    });
  }, []);

  return {
    ...tasks,
    saved, setSaved, fieldEdits, fieldEditsRef, updateFieldEdits, backfilledItems, setBackfilledItems,
    backfillStatus, setBackfillStatus, regeneratingById, setRegeneratingById, resolvedDisputeIds,
    explanationSync, setExplanationSync, explanationBaselines, setExplanationBaselines, previewFigures,
    previewFiguresRef, updatePreviewFigures, getLatestFieldNodes, invalidateWorkspaceState,
    cancelInFlightRegenerate, markDisputeResolved,
  };
}

export type GenerationWorkspace = ReturnType<typeof useGenerationWorkspace>;

export function useItemInvalidation(workspace: GenerationWorkspace) {
  const {
    setExplanationSync, updatePreviewFigures, rewriteTokenRef, pendingRewritePromisesRef,
    singleFigureTokenRef, previewRequests,
  } = workspace;

  const invalidateExplanation = useCallback((itemId: string) => {
    rewriteTokenRef.current.set(itemId, (rewriteTokenRef.current.get(itemId) ?? 0) + 1);
    pendingRewritePromisesRef.current.delete(itemId);
    setExplanationSync(current => withoutEntry(current, itemId));
  }, [rewriteTokenRef, pendingRewritePromisesRef, setExplanationSync]);

  const invalidateFigure = useCallback((itemId: string) => {
    previewRequests.current.get(itemId)?.abort();
    singleFigureTokenRef.current.set(itemId, (singleFigureTokenRef.current.get(itemId) ?? 0) + 1);
    updatePreviewFigures(current => withoutEntry(current, itemId));
  }, [previewRequests, singleFigureTokenRef, updatePreviewFigures]);

  return { invalidateExplanation, invalidateFigure };
}
