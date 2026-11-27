/**
 * 配图渲染并发队列 + LRU 缓存（零第三方依赖）。
 *
 * - 并发护栏：`maxRunning = 1` + `maxWaiting = 4`，超出上限直接拒绝并抛
 *   `FigureBusyError`（`code: "figure_busy"`，由路由映射为 HTTP 429）。
 * - 缓存键：`sha256(teacherId + canonicalSpec)`，按教师隔离并做键序归一化，
 *   命中时直接返回 `cached: true`，不占用渲染槽位。
 */

import { createHash } from "node:crypto";

import type { FigureSpec } from "@intentform/schema";

import type { FigureRenderOutput } from "./svg-primitives.ts";

export class FigureBusyError extends Error {
  readonly code = "figure_busy" as const;

  constructor(message = "配图渲染队列繁忙，请稍后重试") {
    super(message);
    this.name = "FigureBusyError";
  }
}

export function isFigureBusyError(error: unknown): error is FigureBusyError {
  return (
    error instanceof FigureBusyError ||
    (typeof error === "object" &&
      error !== null &&
      "code" in error &&
      (error as { readonly code: unknown }).code === "figure_busy")
  );
}

/** 递归按键名字典序归一化 JSON，保证字段顺序不同的等价 spec 命中同一缓存键。 */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJson(item)).join(",")}]`;
  }
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).sort();
  const entries: string[] = [];
  for (const key of keys) {
    const prop = record[key];
    if (prop === undefined) continue;
    entries.push(`${JSON.stringify(key)}:${canonicalJson(prop)}`);
  }
  return `{${entries.join(",")}}`;
}

export function figureCacheKey(teacherId: string, spec: Readonly<FigureSpec>): string {
  return createHash("sha256")
    .update(`${teacherId}\0${canonicalJson(spec)}`)
    .digest("hex");
}

export interface FigureExecutionResult extends FigureRenderOutput {
  readonly cached: boolean;
}

export interface FigureExecutorOptions {
  readonly maxRunning?: number;
  readonly maxWaiting?: number;
  readonly cacheMaxEntries?: number;
  /** 可选任务延迟（毫秒），供单测确定性验证排队饱和与 429 边界。 */
  readonly taskDelayMs?: number;
  /** 注入渲染函数（默认由 index.ts 绑定 `renderFigureSpec`）。 */
  readonly renderFn: (spec: Readonly<FigureSpec>) => FigureRenderOutput;
}

export interface FigureExecutorStats {
  readonly running: number;
  readonly waiting: number;
  readonly cacheSize: number;
}

export interface FigureExecutor {
  render(teacherId: string, spec: Readonly<FigureSpec>): Promise<FigureExecutionResult>;
  stats(): FigureExecutorStats;
}

interface QueuedJob {
  readonly key: string;
  readonly spec: Readonly<FigureSpec>;
  readonly resolve: (result: FigureExecutionResult) => void;
  readonly reject: (error: unknown) => void;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

export function createFigureExecutor(options: FigureExecutorOptions): FigureExecutor {
  const maxRunning = Math.max(1, options.maxRunning ?? 1);
  const maxWaiting = Math.max(0, options.maxWaiting ?? 4);
  const cacheMaxEntries = Math.max(0, options.cacheMaxEntries ?? 64);
  const taskDelayMs = Math.max(0, options.taskDelayMs ?? 0);
  const renderFn = options.renderFn;

  const cache = new Map<string, FigureRenderOutput>();
  const waiting: QueuedJob[] = [];
  let running = 0;

  const getCached = (key: string): FigureRenderOutput | undefined => {
    const hit = cache.get(key);
    if (hit === undefined) return undefined;
    // LRU 刷新：移到 Map 尾部
    cache.delete(key);
    cache.set(key, hit);
    return hit;
  };

  const setCached = (key: string, output: FigureRenderOutput): void => {
    if (cacheMaxEntries === 0) return;
    if (cache.has(key)) {
      cache.delete(key);
    } else if (cache.size >= cacheMaxEntries) {
      const oldest = cache.keys().next().value;
      if (oldest !== undefined) cache.delete(oldest);
    }
    cache.set(key, output);
  };

  const runJob = async (job: QueuedJob): Promise<void> => {
    running += 1;
    try {
      const hit = getCached(job.key);
      if (hit !== undefined) {
        job.resolve({ ...hit, cached: true });
        return;
      }
      if (taskDelayMs > 0) {
        await delay(taskDelayMs);
      }
      const output = renderFn(job.spec);
      setCached(job.key, output);
      job.resolve({ ...output, cached: false });
    } catch (error) {
      job.reject(error);
    } finally {
      running -= 1;
      pump();
    }
  };

  const pump = (): void => {
    while (running < maxRunning && waiting.length > 0) {
      const next = waiting.shift();
      if (next !== undefined) {
        void runJob(next);
      }
    }
  };

  return {
    async render(teacherId: string, spec: Readonly<FigureSpec>): Promise<FigureExecutionResult> {
      const key = figureCacheKey(teacherId, spec);
      const hit = getCached(key);
      if (hit !== undefined) {
        return { ...hit, cached: true };
      }

      if (running >= maxRunning && waiting.length >= maxWaiting) {
        throw new FigureBusyError();
      }

      return new Promise<FigureExecutionResult>((resolve, reject) => {
        waiting.push({ key, spec, resolve, reject });
        pump();
      });
    },

    stats(): FigureExecutorStats {
      return {
        running,
        waiting: waiting.length,
        cacheSize: cache.size,
      };
    },
  };
}
