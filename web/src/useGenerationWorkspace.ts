import { useCallback, useRef, useState } from "react";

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
