/**
 * M02：一次与分段函数确定性 SVG 渲染器。
 *
 * 特性：
 * - 笛卡尔坐标系（网格、整洁刻度数字、带箭头 x/y 轴与原点 O）
 * - 各分段线性精确裁剪在绘图框内（Liang-Barsky 参数裁剪）
 * - 分段起止端点自动绘制空心圆（`fill="#ffffff"`）或实心圆（`fill="#111827"`）
 * - 支持自定义高亮标注点与自适应纵轴范围
 */

import type { M02FigureSpec } from "@intentform/schema";

import {
  clamp,
  FIGURE_COLORS,
  FIGURE_HEIGHT,
  FIGURE_WIDTH,
  fmt,
  fmtNum,
  niceStep,
  svgArrow,
  svgCircle,
  svgDocument,
  svgLine,
  svgPolyline,
  svgText,
  type FigureRenderOutput,
  type Point2D,
} from "./svg-primitives.ts";

const PLOT_LEFT = 54;
const PLOT_RIGHT = 524;
const PLOT_TOP = 28;
const PLOT_BOTTOM = 304;
const PLOT_WIDTH = PLOT_RIGHT - PLOT_LEFT;
const PLOT_HEIGHT = PLOT_BOTTOM - PLOT_TOP;

interface ClippedSegment {
  readonly p1: Point2D;
  readonly p2: Point2D;
}

/** Liang-Barsky 线段裁剪至矩形 [xMin, xMax] × [yMin, yMax]。 */
function clipLineToBox(
  p1: Point2D,
  p2: Point2D,
  xMin: number,
  xMax: number,
  yMin: number,
  yMax: number,
): ClippedSegment | null {
  const dx = p2.x - p1.x;
  const dy = p2.y - p1.y;
  let t0 = 0;
  let t1 = 1;

  const clipTest = (p: number, q: number): boolean => {
    if (Math.abs(p) < 1e-12) {
      return q >= -1e-9;
    }
    const r = q / p;
    if (p < 0) {
      if (r > t1) return false;
      if (r > t0) t0 = r;
    } else {
      if (r < t0) return false;
      if (r < t1) t1 = r;
    }
    return true;
  };

  if (
    !clipTest(-dx, p1.x - xMin) ||
    !clipTest(dx, xMax - p1.x) ||
    !clipTest(-dy, p1.y - yMin) ||
    !clipTest(dy, yMax - p1.y)
  ) {
    return null;
  }

  return {
    p1: { x: p1.x + t0 * dx, y: p1.y + t0 * dy },
    p2: { x: p1.x + t1 * dx, y: p1.y + t1 * dy },
  };
}

function generateTicks(min: number, max: number, step: number): readonly number[] {
  const ticks: number[] = [];
  const start = Math.ceil(min / step) * step;
  const maxCount = 24;
  for (let i = 0; i < maxCount; i += 1) {
    const val = start + i * step;
    if (val > max + step * 1e-6) break;
    if (val >= min - step * 1e-6) {
      ticks.push(Math.abs(val) < step * 1e-6 ? 0 : val);
    }
  }
  return ticks;
}

function resolveYRange(spec: Readonly<M02FigureSpec>): { readonly yMin: number; readonly yMax: number } {
  if (spec.yMin !== undefined && spec.yMax !== undefined && spec.yMax > spec.yMin) {
    return { yMin: spec.yMin, yMax: spec.yMax };
  }

  let lo = Number.POSITIVE_INFINITY;
  let hi = Number.NEGATIVE_INFINITY;
  const include = (v: number): void => {
    if (!Number.isFinite(v)) return;
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  };

  for (const seg of spec.segments) {
    if (seg.xEnd <= seg.xStart) continue;
    const clampedStart = clamp(seg.xStart, spec.xMin, spec.xMax);
    const clampedEnd = clamp(seg.xEnd, spec.xMin, spec.xMax);
    if (clampedEnd >= clampedStart) {
      include(seg.k * clampedStart + seg.b);
      include(seg.k * clampedEnd + seg.b);
    } else {
      include(seg.k * seg.xStart + seg.b);
      include(seg.k * seg.xEnd + seg.b);
    }
  }

  if (spec.highlightPoints !== undefined) {
    for (const pt of spec.highlightPoints) {
      include(pt.y);
    }
  }

  if (!Number.isFinite(lo) || !Number.isFinite(hi)) {
    lo = -4;
    hi = 4;
  }

  const rawSpan = Math.max(1, hi - lo);
  if (lo > 0 && lo < rawSpan * 0.8) lo = 0;
  if (hi < 0 && -hi < rawSpan * 0.8) hi = 0;

  const span = Math.max(4, hi - lo);
  const pad = span * 0.18;
  let yMin = spec.yMin ?? Math.floor(lo - pad);
  let yMax = spec.yMax ?? Math.ceil(hi + pad);
  if (yMax <= yMin) {
    yMin -= 2;
    yMax += 2;
  }
  return { yMin, yMax };
}

interface EndpointMarker {
  readonly x: number;
  readonly y: number;
  readonly open: boolean;
}

export function renderM02(spec: Readonly<M02FigureSpec>): FigureRenderOutput {
  const warnings: string[] = [];
  const xMin = spec.xMin;
  const xMax = spec.xMax > spec.xMin ? spec.xMax : spec.xMin + 1;
  const { yMin, yMax } = resolveYRange(spec);

  const xSpan = xMax - xMin;
  const ySpan = yMax - yMin;

  const toSvgX = (x: number): number => PLOT_LEFT + ((x - xMin) / xSpan) * PLOT_WIDTH;
  const toSvgY = (y: number): number => PLOT_BOTTOM - ((y - yMin) / ySpan) * PLOT_HEIGHT;

  const defs: string[] = [
    `<clipPath id="m02-clip"><rect x="${fmt(PLOT_LEFT)}" y="${fmt(PLOT_TOP)}" width="${fmt(PLOT_WIDTH)}" height="${fmt(PLOT_HEIGHT)}"/></clipPath>`,
  ];
  const body: string[] = [];

  // 1. 网格线与边框
  const xStep = niceStep(xSpan, 8);
  const yStep = niceStep(ySpan, 6);
  const xTicks = generateTicks(xMin, xMax, xStep);
  const yTicks = generateTicks(yMin, yMax, yStep);

  for (const x of xTicks) {
    const sx = toSvgX(x);
    body.push(svgLine(sx, PLOT_TOP, sx, PLOT_BOTTOM, { stroke: FIGURE_COLORS.grid, strokeWidth: 0.9 }));
  }
  for (const y of yTicks) {
    const sy = toSvgY(y);
    body.push(svgLine(PLOT_LEFT, sy, PLOT_RIGHT, sy, { stroke: FIGURE_COLORS.grid, strokeWidth: 0.9 }));
  }
  body.push(
    `<rect x="${fmt(PLOT_LEFT)}" y="${fmt(PLOT_TOP)}" width="${fmt(PLOT_WIDTH)}" height="${fmt(PLOT_HEIGHT)}" fill="none" stroke="${FIGURE_COLORS.grid}" stroke-width="1"/>`,
  );

  // 2. 坐标轴与刻度
  const hasOriginX = xMin <= 0 && xMax >= 0;
  const hasOriginY = yMin <= 0 && yMax >= 0;
  const xAxisY = hasOriginY ? toSvgY(0) : PLOT_BOTTOM;
  const yAxisX = hasOriginX ? toSvgX(0) : PLOT_LEFT;

  body.push(
    ...svgArrow(
      { x: PLOT_LEFT - 6, y: xAxisY },
      { x: PLOT_RIGHT + 16, y: xAxisY },
      { stroke: FIGURE_COLORS.ink, strokeWidth: 1.6, headLength: 8, headHalfWidth: 3.5 },
    ),
  );
  body.push(
    svgText(PLOT_RIGHT + 24, xAxisY, "x", {
      fontSize: 13,
      fontStyle: "italic",
      fontWeight: "600",
      anchor: "start",
    }),
  );

  body.push(
    ...svgArrow(
      { x: yAxisX, y: PLOT_BOTTOM + 6 },
      { x: yAxisX, y: PLOT_TOP - 14 },
      { stroke: FIGURE_COLORS.ink, strokeWidth: 1.6, headLength: 8, headHalfWidth: 3.5 },
    ),
  );
  body.push(
    svgText(yAxisX, PLOT_TOP - 20, "y", {
      fontSize: 13,
      fontStyle: "italic",
      fontWeight: "600",
      anchor: "middle",
    }),
  );

  const originShown = hasOriginX && hasOriginY;
  for (const x of xTicks) {
    const sx = toSvgX(x);
    if (originShown && Math.abs(x) < 1e-9) continue;
    body.push(svgLine(sx, xAxisY - 3, sx, xAxisY + 3, { stroke: FIGURE_COLORS.ink, strokeWidth: 1.2 }));
    const labelY = xAxisY + 15 > FIGURE_HEIGHT - 8 ? xAxisY - 13 : xAxisY + 15;
    body.push(
      svgText(sx, labelY, fmtNum(x), {
        fontSize: 11,
        fill: FIGURE_COLORS.muted,
        halo: true,
      }),
    );
  }
  for (const y of yTicks) {
    const sy = toSvgY(y);
    if (originShown && Math.abs(y) < 1e-9) continue;
    body.push(svgLine(yAxisX - 3, sy, yAxisX + 3, sy, { stroke: FIGURE_COLORS.ink, strokeWidth: 1.2 }));
    const labelX = yAxisX - 10 < 22 ? yAxisX + 12 : yAxisX - 10;
    const anchor = yAxisX - 10 < 22 ? "start" : "end";
    body.push(
      svgText(labelX, sy, fmtNum(y), {
        fontSize: 11,
        fill: FIGURE_COLORS.muted,
        anchor,
        halo: true,
      }),
    );
  }
  if (originShown) {
    body.push(
      svgText(yAxisX - 10, xAxisY + 14, "O", {
        fontSize: 12,
        fontStyle: "italic",
        fill: FIGURE_COLORS.ink,
        anchor: "end",
        halo: true,
      }),
    );
  }

  // 3. 各分段线性采样与绘图框裁剪
  const endpoints: EndpointMarker[] = [];
  const inBox = (x: number, y: number): boolean =>
    x >= xMin - 1e-6 && x <= xMax + 1e-6 && y >= yMin - 1e-6 && y <= yMax + 1e-6;

  for (let idx = 0; idx < spec.segments.length; idx += 1) {
    const seg = spec.segments[idx];
    if (seg === undefined) continue;
    if (seg.xEnd <= seg.xStart) {
      warnings.push(`分段 ${String(idx + 1)} 区间无效（xEnd <= xStart），已跳过`);
      continue;
    }

    const yStart = seg.k * seg.xStart + seg.b;
    const yEnd = seg.k * seg.xEnd + seg.b;
    const clipped = clipLineToBox(
      { x: seg.xStart, y: yStart },
      { x: seg.xEnd, y: yEnd },
      xMin,
      xMax,
      yMin,
      yMax,
    );

    if (clipped !== null) {
      const sampleCount = 16;
      const pts: Point2D[] = [];
      for (let i = 0; i <= sampleCount; i += 1) {
        const t = i / sampleCount;
        const wx = clipped.p1.x + (clipped.p2.x - clipped.p1.x) * t;
        const wy = clipped.p1.y + (clipped.p2.y - clipped.p1.y) * t;
        pts.push({ x: toSvgX(wx), y: toSvgY(wy) });
      }
      body.push(
        svgPolyline(pts, {
          stroke: FIGURE_COLORS.accent,
          strokeWidth: 2.4,
          clipPath: "m02-clip",
        }),
      );
    } else {
      warnings.push(`分段 ${String(idx + 1)} 位于当前视口范围外`);
    }

    if (inBox(seg.xStart, yStart)) {
      endpoints.push({ x: seg.xStart, y: yStart, open: seg.startOpen === true });
    }
    if (inBox(seg.xEnd, yEnd)) {
      endpoints.push({ x: seg.xEnd, y: yEnd, open: seg.endOpen === true });
    }
  }

  // 4. 分段端点：先绘制空心圆，再绘制实心圆（同一点处实心优先覆盖，跳跃间断点清晰可辨）
  const openEndpoints = endpoints.filter((ep) => ep.open);
  const closedEndpoints = endpoints.filter((ep) => !ep.open);

  for (const ep of openEndpoints) {
    body.push(
      svgCircle(toSvgX(ep.x), toSvgY(ep.y), 4.2, {
        fill: FIGURE_COLORS.white,
        stroke: FIGURE_COLORS.ink,
        strokeWidth: 2,
      }),
    );
  }
  for (const ep of closedEndpoints) {
    body.push(
      svgCircle(toSvgX(ep.x), toSvgY(ep.y), 4.2, {
        fill: FIGURE_COLORS.ink,
        stroke: FIGURE_COLORS.white,
        strokeWidth: 1.4,
      }),
    );
  }

  // 5. 高亮标注点
  if (spec.highlightPoints !== undefined) {
    for (const pt of spec.highlightPoints) {
      if (!inBox(pt.x, pt.y)) {
        warnings.push(`高亮点 ${pt.label} 超出视口范围`);
        continue;
      }
      const px = toSvgX(pt.x);
      const py = toSvgY(pt.y);
      body.push(
        svgCircle(px, py, 4.2, {
          fill: FIGURE_COLORS.white,
          stroke: FIGURE_COLORS.accent,
          strokeWidth: 2,
        }),
      );
      body.push(
        svgText(
          clamp(px + 10, PLOT_LEFT + 18, PLOT_RIGHT - 24),
          clamp(py - 12, PLOT_TOP + 12, PLOT_BOTTOM - 10),
          pt.label,
          {
            fontSize: 12,
            fontWeight: "600",
            fill: FIGURE_COLORS.accent,
            anchor: "start",
            halo: true,
          },
        ),
      );
    }
  }

  return {
    svg: svgDocument(body, defs),
    width: FIGURE_WIDTH,
    height: FIGURE_HEIGHT,
    warnings,
  };
}
