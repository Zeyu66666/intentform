/**
 * P49 确定性学科配图引擎统一出口。
 *
 * - 穷举分派 4 类模板（M01/M06/P03/P05），漏分支编译期报错（`assertNever`）。
 * - 导出安全校验器（`validateGeneratedSvg`）与并发/LRU 执行器（`createDefaultFigureExecutor`）。
 */

import { assertNever, type FigureSpec } from "@intentform/schema";

import {
  createFigureExecutor,
  type FigureExecutor,
  type FigureExecutorOptions,
} from "./queue.ts";
import { renderM01 } from "./render-m01.ts";
import { renderM06 } from "./render-m06.ts";
import { renderP03 } from "./render-p03.ts";
import { renderP05 } from "./render-p05.ts";
import type { FigureRenderOutput } from "./svg-primitives.ts";

export { FIGURE_COLORS, FIGURE_HEIGHT, FIGURE_WIDTH, type FigureRenderOutput } from "./svg-primitives.ts";
export { renderM01 } from "./render-m01.ts";
export { renderM06 } from "./render-m06.ts";
export { renderP03 } from "./render-p03.ts";
export { renderP05 } from "./render-p05.ts";
export {
  SVG_MAX_BYTES,
  SVG_MAX_ELEMENTS,
  validateGeneratedSvg,
  type SvgValidationResult,
} from "./sanitize.ts";
export {
  canonicalJson,
  createFigureExecutor,
  FigureBusyError,
  figureCacheKey,
  isFigureBusyError,
  type FigureExecutionResult,
  type FigureExecutor,
  type FigureExecutorOptions,
  type FigureExecutorStats,
} from "./queue.ts";

export function renderFigureSpec(spec: Readonly<FigureSpec>): FigureRenderOutput {
  switch (spec.templateId) {
    case "M01":
      return renderM01(spec);
    case "M06":
      return renderM06(spec);
    case "P03":
      return renderP03(spec);
    case "P05":
      return renderP05(spec);
    default:
      return assertNever(spec);
  }
}

export function createDefaultFigureExecutor(
  overrides: Omit<FigureExecutorOptions, "renderFn"> & {
    readonly renderFn?: FigureExecutorOptions["renderFn"];
  } = {},
): FigureExecutor {
  return createFigureExecutor({
    maxRunning: 1,
    maxWaiting: 4,
    cacheMaxEntries: 64,
    ...overrides,
    renderFn: overrides.renderFn ?? renderFigureSpec,
  });
}
