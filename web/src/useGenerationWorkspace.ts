import { useCallback, useRef, useState } from "react";
import type { BlueprintItemSpec, FormBlueprint, FormItem, RegeneratedItemEntry } from "@intentform/schema";
import type { FieldEntry } from "./stream/generate-machine";

type ItemRecord<T> = Readonly<Record<string, T>>;

/** 使用同一份值触发渲染和同步读取。异步回写在下一次渲染前就能拿到最新编辑。 */
export function useCurrentRecord<T>() {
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

export function useGenerationTasks() {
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
  /** P1-5 / P1-8：按题防串台序号、同步补齐在途锁与客户端取消控制器。 */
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
