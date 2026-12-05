/**
 * P49 确定性学科配图引擎统一出口。
 *
 * - 穷举分派 4 类模板（M01/M06/P03/P05），漏分支编译期报错（`assertNever`）。
 * - 导出安全校验器（`validateGeneratedSvg`）与并发/LRU 执行器（`createDefaultFigureExecutor`）。
 */

import { assertNever, figureTemplateMetaOf, type FigureSpec } from "@intentform/schema";

import {
  createFigureExecutor,
  type FigureExecutor,
  type FigureExecutorOptions,
} from "./queue.ts";
import { renderCustom } from "./render-custom.ts";
import { renderM01 } from "./render-m01.ts";
import { renderM02 } from "./render-m02.ts";
import { renderM03 } from "./render-m03.ts";
import { renderM04 } from "./render-m04.ts";
import { renderM05 } from "./render-m05.ts";
import { renderM06 } from "./render-m06.ts";
import { renderM07 } from "./render-m07.ts";
import { renderM08 } from "./render-m08.ts";
import { renderP01 } from "./render-p01.ts";
import { renderP02 } from "./render-p02.ts";
import { renderP03 } from "./render-p03.ts";
import { renderP04 } from "./render-p04.ts";
import { renderP05 } from "./render-p05.ts";
import { renderP06 } from "./render-p06.ts";
import { renderP07 } from "./render-p07.ts";
import { renderP08 } from "./render-p08.ts";
import { renderP09 } from "./render-p09.ts";
import { renderC01 } from "./render-c01.ts";
import { renderC02 } from "./render-c02.ts";
import { renderC03 } from "./render-c03.ts";
import { renderC04 } from "./render-c04.ts";
import { renderC05 } from "./render-c05.ts";
import { renderC06 } from "./render-c06.ts";
import { renderC07 } from "./render-c07.ts";
import type { FigureRenderOutput } from "./svg-primitives.ts";

export { FIGURE_COLORS, FIGURE_HEIGHT, FIGURE_WIDTH, type FigureRenderOutput } from "./svg-primitives.ts";
export { renderM01 } from "./render-m01.ts";
export { renderM02 } from "./render-m02.ts";
export { renderM03 } from "./render-m03.ts";
export { renderM04 } from "./render-m04.ts";
export { renderM05 } from "./render-m05.ts";
export { renderM06 } from "./render-m06.ts";
export { renderM07 } from "./render-m07.ts";
export { renderM08 } from "./render-m08.ts";
export { renderP01 } from "./render-p01.ts";
export { renderP02 } from "./render-p02.ts";
export { renderP03 } from "./render-p03.ts";
export { renderP04 } from "./render-p04.ts";
export { renderP05 } from "./render-p05.ts";
export { renderP06 } from "./render-p06.ts";
export { renderP07 } from "./render-p07.ts";
export { renderP08 } from "./render-p08.ts";
export { renderP09 } from "./render-p09.ts";
export { renderC01 } from "./render-c01.ts";
export { renderC02 } from "./render-c02.ts";
export { renderC03 } from "./render-c03.ts";
export { renderC04 } from "./render-c04.ts";
export { renderC05 } from "./render-c05.ts";
export { renderC06 } from "./render-c06.ts";
export { renderC07 } from "./render-c07.ts";
export { renderCustom } from "./render-custom.ts";
export { figureTemplateMetaOf };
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
    case "M02":
      return renderM02(spec);
    case "M03":
      return renderM03(spec);
    case "M04":
      return renderM04(spec);
    case "M05":
      return renderM05(spec);
    case "M06":
      return renderM06(spec);
    case "M07":
      return renderM07(spec);
    case "M08":
      return renderM08(spec);
    case "P01":
      return renderP01(spec);
    case "P02":
      return renderP02(spec);
    case "P03":
      return renderP03(spec);
    case "P04":
      return renderP04(spec);
    case "P05":
      return renderP05(spec);
    case "P06":
      return renderP06(spec);
    case "P07":
      return renderP07(spec);
    case "P08":
      return renderP08(spec);
    case "P09":
      return renderP09(spec);
    case "C01":
      return renderC01(spec);
    case "C02":
      return renderC02(spec);
    case "C03":
      return renderC03(spec);
    case "C04":
      return renderC04(spec);
    case "C05":
      return renderC05(spec);
    case "C06":
      return renderC06(spec);
    case "C07":
      return renderC07(spec);
    case "CUSTOM":
      return renderCustom(spec);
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
