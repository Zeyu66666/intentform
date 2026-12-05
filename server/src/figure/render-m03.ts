/**
 * M03：指数与对数函数确定性 SVG 渲染器。
 *
 * 特性：
 * - 笛卡尔坐标系（网格、整洁刻度数字、带箭头 x/y 轴与原点 O）
 * - 指数函数 `y = scale * base^(x - shiftX) + shiftY` 与对数函数 `y = scale * log_base(x - shiftX) + shiftY`
 * - 对数曲线严格仅在真数 `> 0.01` 区域采样，且所有曲线经 Liang-Barsky 线性边界裁剪避免纵轴爆炸
 * - 可选水平/垂直虚线渐近线、关键特征点 `(0, 1)` / `(1, 0)` 及自定义高亮点与曲线标签
 */

import type { M03FigureSpec } from "@intentform/schema";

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
const LOG_MIN_ARG = 0.01;

type M03Curve = M03FigureSpec["curves"][number];

interface CurveStyle {
  readonly stroke: string;
  readonly strokeWidth: number;
  readonly dashArray?: string;
}

const CURVE_STYLES: readonly CurveStyle[] = [
  { stroke: FIGURE_COLORS.accent, strokeWidth: 2.4 },
  { stroke: FIGURE_COLORS.ink, strokeWidth: 2.1, dashArray: "7 4" },
  { stroke: FIGURE_COLORS.muted, strokeWidth: 2.0, dashArray: "3 3" },
];

function evalCurve(curve: Readonly<M03Curve>, x: number): number | null {
  const scale = curve.scale ?? 1;
  const shiftX = curve.shiftX ?? 0;
  const shiftY = curve.shiftY ?? 0;
  const base = curve.base;
  if (!Number.isFinite(base) || base <= 0 || Math.abs(base - 1) < 1e-6) return null;

  if (curve.kind === "exp") {
    const exponent = x - shiftX;
    // 防止极端指数溢出为 Infinity
    const logVal = exponent * Math.log(base);
    if (logVal > 30) return Number.POSITIVE_INFINITY;
    if (logVal < -50) return shiftY;
    const val = scale * Math.exp(logVal) + shiftY;
    return Number.isFinite(val) ? val : null;
  }

  const arg = x - shiftX;
  if (arg <= LOG_MIN_ARG * 0.999) return null;
  const val = scale * (Math.log(arg) / Math.log(base)) + shiftY;
  return Number.isFinite(val) ? val : null;
}

/** Liang-Barsky 线段裁剪至矩形 [xMin, xMax] × [yMin, yMax]。 */
function clipSegment(
  p1: Point2D,
  p2: Point2D,
  xMin: number,
  xMax: number,
  yMin: number,
  yMax: number,
): readonly [Point2D, Point2D] | null {
  if (!Number.isFinite(p1.y) || !Number.isFinite(p2.y)) return null;
  const dx = p2.x - p1.x;
  const dy = p2.y - p1.y;
  let t0 = 0;
  let t1 = 1;

  const clipTest = (p: number, q: number): boolean => {
    if (Math.abs(p) < 1e-12) return q >= -1e-9;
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

  return [
    { x: p1.x + t0 * dx, y: p1.y + t0 * dy },
    { x: p1.x + t1 * dx, y: p1.y + t1 * dy },
  ];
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

function sampleCurveXs(curve: Readonly<M03Curve>, xMin: number, xMax: number): readonly number[] {
  if (curve.kind === "exp") {
    const count = 180;
    const xs: number[] = [];
    for (let i = 0; i <= count; i += 1) {
      xs.push(xMin + ((xMax - xMin) * i) / count);
    }
    return xs;
  }

  const shiftX = curve.shiftX ?? 0;
  const domStart = Math.max(xMin, shiftX + LOG_MIN_ARG);
  if (domStart >= xMax) return [];

  const xs: number[] = [];
  // 在靠近渐近线 x = shiftX 处加密对数步长采样，保证曲线顺滑贴近渐近线
  const nearEnd = Math.min(xMax, shiftX + 1.5);
  if (nearEnd > domStart) {
    const nearCount = 48;
    const logLo = Math.log(domStart - shiftX);
    const logHi = Math.log(nearEnd - shiftX);
    for (let i = 0; i <= nearCount; i += 1) {
      const arg = Math.exp(logLo + ((logHi - logLo) * i) / nearCount);
      xs.push(shiftX + arg);
    }
  }

  const linearCount = 140;
  for (let i = 0; i <= linearCount; i += 1) {
    xs.push(domStart + ((xMax - domStart) * i) / linearCount);
  }
  xs.sort((a, b) => a - b);

  // 去重过近采样点
  const deduped: number[] = [];
  for (const x of xs) {
    const prev = deduped[deduped.length - 1];
    if (prev === undefined || x - prev > 1e-6) {
      deduped.push(x);
    }
  }
  return deduped;
}

function resolveYRange(spec: Readonly<M03FigureSpec>, xMin: number, xMax: number): { readonly yMin: number; readonly yMax: number } {
  if (spec.yMin !== undefined && spec.yMax !== undefined && spec.yMax > spec.yMin) {
    return { yMin: spec.yMin, yMax: spec.yMax };
  }

  let lo = Number.POSITIVE_INFINITY;
  let hi = Number.NEGATIVE_INFINITY;
  const include = (v: number): void => {
    if (!Number.isFinite(v) || Math.abs(v) > 20) return;
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  };

  for (const curve of spec.curves) {
    const shiftX = curve.shiftX ?? 0;
    const shiftY = curve.shiftY ?? 0;
    const scale = curve.scale ?? 1;
    include(shiftY);
    if (curve.kind === "exp") {
      include(scale + shiftY);
    } else {
      include(shiftY);
    }

    const xs = sampleCurveXs(curve, xMin, xMax);
    for (let i = 0; i < xs.length; i += 3) {
      const x = xs[i];
      if (x === undefined) continue;
      if (curve.kind === "log" && x - shiftX < 0.08) continue;
      const y = evalCurve(curve, x);
      if (y !== null) include(y);
    }
  }

  if (spec.highlightPoints !== undefined) {
    for (const pt of spec.highlightPoints) {
      if (Number.isFinite(pt.y)) {
        if (pt.y < lo) lo = pt.y;
        if (pt.y > hi) hi = pt.y;
      }
    }
  }

  if (!Number.isFinite(lo) || !Number.isFinite(hi)) {
    lo = -4;
    hi = 6;
  }

  if (lo > 0 && lo < 4) lo = -1;
  if (hi < 0 && hi > -4) hi = 1;

  const span = Math.max(4, hi - lo);
  const pad = span * 0.16;
  let yMin = spec.yMin ?? Math.floor(lo - pad);
  let yMax = spec.yMax ?? Math.ceil(hi + pad);
  if (yMax <= yMin) {
    yMin -= 2;
    yMax += 2;
  }
  return { yMin, yMax };
}

/** 将一条曲线的采样点经边界裁剪拆分为多段视口内连续折线。 */
function buildClippedPolylines(
  samples: readonly Point2D[],
  xMin: number,
  xMax: number,
  yMin: number,
  yMax: number,
): readonly (readonly Point2D[])[] {
  const chains: Point2D[][] = [];
  let current: Point2D[] = [];

  for (let i = 1; i < samples.length; i += 1) {
    const a = samples[i - 1];
    const b = samples[i];
    if (a === undefined || b === undefined) continue;
    const clipped = clipSegment(a, b, xMin, xMax, yMin, yMax);
    if (clipped === null) {
      if (current.length >= 2) chains.push(current);
      current = [];
      continue;
    }
    const [c1, c2] = clipped;
    const last = current[current.length - 1];
    if (last === undefined) {
      current.push(c1, c2);
    } else if (Math.hypot(last.x - c1.x, last.y - c1.y) < 1e-4) {
      current.push(c2);
    } else {
      if (current.length >= 2) chains.push(current);
      current = [c1, c2];
    }
  }
  if (current.length >= 2) chains.push(current);
  return chains;
}

export function renderM03(spec: Readonly<M03FigureSpec>): FigureRenderOutput {
  const warnings: string[] = [];
  const xMin = spec.xMin;
  const xMax = spec.xMax > spec.xMin ? spec.xMax : spec.xMin + 1;
  const { yMin, yMax } = resolveYRange(spec, xMin, xMax);

  const xSpan = xMax - xMin;
  const ySpan = yMax - yMin;

  const toSvgX = (x: number): number => PLOT_LEFT + ((x - xMin) / xSpan) * PLOT_WIDTH;
  const toSvgY = (y: number): number => PLOT_BOTTOM - ((y - yMin) / ySpan) * PLOT_HEIGHT;

  const defs: string[] = [
    `<clipPath id="m03-clip"><rect x="${fmt(PLOT_LEFT)}" y="${fmt(PLOT_TOP)}" width="${fmt(PLOT_WIDTH)}" height="${fmt(PLOT_HEIGHT)}"/></clipPath>`,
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

  // 3. 可选水平/垂直虚线渐近线
  if (spec.showAsymptote !== false) {
    const drawnHorizontal = new Set<string>();
    const drawnVertical = new Set<string>();
    for (const curve of spec.curves) {
      if (curve.kind === "exp") {
        const ay = curve.shiftY ?? 0;
        const key = fmtNum(ay);
        if (ay >= yMin && ay <= yMax && !drawnHorizontal.has(key)) {
          drawnHorizontal.add(key);
          const sy = toSvgY(ay);
          body.push(
            svgLine(PLOT_LEFT, sy, PLOT_RIGHT, sy, {
              stroke: FIGURE_COLORS.muted,
              strokeWidth: 1.3,
              dashArray: "5 4",
              clipPath: "m03-clip",
            }),
          );
          if (Math.abs(ay) > 1e-6) {
            body.push(
              svgText(PLOT_RIGHT - 8, clamp(sy - 10, PLOT_TOP + 12, PLOT_BOTTOM - 10), `y = ${key}`, {
                fontSize: 11,
                fill: FIGURE_COLORS.muted,
                anchor: "end",
                halo: true,
              }),
            );
          }
        }
      } else {
        const ax = curve.shiftX ?? 0;
        const key = fmtNum(ax);
        if (ax >= xMin && ax <= xMax && !drawnVertical.has(key)) {
          drawnVertical.add(key);
          const sx = toSvgX(ax);
          body.push(
            svgLine(sx, PLOT_TOP, sx, PLOT_BOTTOM, {
              stroke: FIGURE_COLORS.muted,
              strokeWidth: 1.3,
              dashArray: "5 4",
              clipPath: "m03-clip",
            }),
          );
          if (Math.abs(ax) > 1e-6) {
            const anchor = sx > PLOT_RIGHT - 65 ? "end" : "start";
            body.push(
              svgText(sx + (anchor === "end" ? -6 : 6), PLOT_TOP + 12, `x = ${key}`, {
                fontSize: 11,
                fill: FIGURE_COLORS.muted,
                anchor,
                halo: true,
              }),
            );
          }
        }
      }
    }
  }

  // 4. 曲线主体与特征点
  const seenKeyPoints = new Set<string>();
  const legendEntries: { readonly label: string; readonly style: CurveStyle }[] = [];

  for (let idx = 0; idx < spec.curves.length; idx += 1) {
    const curve = spec.curves[idx];
    if (curve === undefined) continue;
    const style = CURVE_STYLES[idx % CURVE_STYLES.length] ?? CURVE_STYLES[0]!;
    const xs = sampleCurveXs(curve, xMin, xMax);

    const worldSamples: Point2D[] = [];
    for (const x of xs) {
      const y = evalCurve(curve, x);
      if (y === null || !Number.isFinite(y)) continue;
      // 对极端数值做安全限幅（裁剪前保证斜率方向正确）
      const clampedY = clamp(y, yMin - ySpan * 4, yMax + ySpan * 4);
      worldSamples.push({ x, y: clampedY });
    }

    const chains = buildClippedPolylines(worldSamples, xMin, xMax, yMin, yMax);
    if (chains.length === 0) {
      warnings.push(`曲线 ${String(idx + 1)} 在当前视口内无可绘制区段`);
    }
    for (const chain of chains) {
      const svgPts = chain.map((pt) => ({ x: toSvgX(pt.x), y: toSvgY(pt.y) }));
      body.push(
        svgPolyline(svgPts, {
          stroke: style.stroke,
          strokeWidth: style.strokeWidth,
          ...(style.dashArray === undefined ? {} : { dashArray: style.dashArray }),
          clipPath: "m03-clip",
        }),
      );
    }

    // 关键定点：指数过 (shiftX, scale + shiftY)，对数过 (shiftX + 1, shiftY)
    const shiftX = curve.shiftX ?? 0;
    const shiftY = curve.shiftY ?? 0;
    const scale = curve.scale ?? 1;
    const keyPt: Point2D =
      curve.kind === "exp"
        ? { x: shiftX, y: scale + shiftY }
        : { x: shiftX + 1, y: shiftY };

    if (
      keyPt.x >= xMin &&
      keyPt.x <= xMax &&
      keyPt.y >= yMin &&
      keyPt.y <= yMax
    ) {
      const ptKey = `${fmtNum(keyPt.x)},${fmtNum(keyPt.y)}`;
      if (!seenKeyPoints.has(ptKey)) {
        seenKeyPoints.add(ptKey);
        const kx = toSvgX(keyPt.x);
        const ky = toSvgY(keyPt.y);
        body.push(
          svgCircle(kx, ky, 3.8, {
            fill: style.stroke,
            stroke: FIGURE_COLORS.white,
            strokeWidth: 1.4,
          }),
        );
        const dx = curve.kind === "exp" ? 10 : 8;
        const dy = curve.kind === "exp" ? -12 : 15;
        body.push(
          svgText(
            clamp(kx + dx, PLOT_LEFT + 28, PLOT_RIGHT - 42),
            clamp(ky + dy, PLOT_TOP + 12, PLOT_BOTTOM - 10),
            `(${fmtNum(keyPt.x)}, ${fmtNum(keyPt.y)})`,
            {
              fontSize: 11,
              fontWeight: "600",
              fill: style.stroke,
              anchor: "start",
              halo: true,
            },
          ),
        );
      }
    }

    if (curve.label !== undefined) {
      legendEntries.push({ label: curve.label, style });
    }
  }

  // 5. 曲线图例标签（右上角防重叠排布）
  for (let i = 0; i < legendEntries.length; i += 1) {
    const entry = legendEntries[i];
    if (entry === undefined) continue;
    const ly = PLOT_TOP + 16 + i * 18;
    const xEnd = PLOT_RIGHT - 8;
    const xLineStart = xEnd - 108;
    const xLineEnd = xLineStart + 20;
    body.push(
      svgLine(xLineStart, ly, xLineEnd, ly, {
        stroke: entry.style.stroke,
        strokeWidth: entry.style.strokeWidth,
        ...(entry.style.dashArray === undefined ? {} : { dashArray: entry.style.dashArray }),
      }),
    );
    body.push(
      svgText(xLineEnd + 6, ly, entry.label, {
        fontSize: 11,
        fontWeight: "600",
        fill: entry.style.stroke,
        anchor: "start",
        halo: true,
      }),
    );
  }

  // 6. 自定义高亮点
  if (spec.highlightPoints !== undefined) {
    for (const pt of spec.highlightPoints) {
      if (pt.x < xMin || pt.x > xMax || pt.y < yMin || pt.y > yMax) {
        warnings.push(`高亮点 ${pt.label} 超出视口范围`);
        continue;
      }
      const px = toSvgX(pt.x);
      const py = toSvgY(pt.y);
      body.push(
        svgCircle(px, py, 4, {
          fill: FIGURE_COLORS.white,
          stroke: FIGURE_COLORS.accent,
          strokeWidth: 2,
        }),
      );
      body.push(
        svgText(
          clamp(px + 10, PLOT_LEFT + 18, PLOT_RIGHT - 24),
          clamp(py - 11, PLOT_TOP + 12, PLOT_BOTTOM - 10),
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
