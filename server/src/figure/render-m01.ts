/**
 * M01：二次函数图像 `y = a x^2 + b x + c` 确定性 SVG 渲染器。
 *
 * 特性：
 * - 笛卡尔坐标系（网格、整洁刻度数字、带箭头 x/y 轴与原点 O）
 * - 至少 160 点平滑采样抛物线并严格裁剪在绘图框内
 * - 可选虚线对称轴、顶点圆点及坐标标注、实根标注、y 截距及高亮自定义点
 */

import type { M01FigureSpec } from "@intentform/schema";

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
const PARABOLA_SAMPLES = 160;

function evalQuadratic(spec: Readonly<M01FigureSpec>, x: number): number {
  return spec.a * x * x + spec.b * x + spec.c;
}

function resolveYRange(
  spec: Readonly<M01FigureSpec>,
  vertexX: number,
  vertexY: number,
): { readonly yMin: number; readonly yMax: number } {
  if (spec.yMin !== undefined && spec.yMax !== undefined) {
    return { yMin: spec.yMin, yMax: spec.yMax };
  }

  let lo = Number.POSITIVE_INFINITY;
  let hi = Number.NEGATIVE_INFINITY;
  const include = (v: number): void => {
    if (!Number.isFinite(v)) return;
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  };

  const sampleCount = 60;
  for (let i = 0; i <= sampleCount; i += 1) {
    const x = spec.xMin + ((spec.xMax - spec.xMin) * i) / sampleCount;
    include(evalQuadratic(spec, x));
  }
  if (vertexX >= spec.xMin && vertexX <= spec.xMax) include(vertexY);
  if (spec.xMin <= 0 && spec.xMax >= 0) include(spec.c);
  if (spec.highlightPoints !== undefined) {
    for (const pt of spec.highlightPoints) {
      include(pt.y);
    }
  }
  // 尽量将 x 轴纳入视口（若不会过度压缩图像）
  const rawSpan = Math.max(1, hi - lo);
  if (lo > 0 && lo < rawSpan * 0.8) lo = 0;
  if (hi < 0 && -hi < rawSpan * 0.8) hi = 0;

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

export function renderM01(spec: Readonly<M01FigureSpec>): FigureRenderOutput {
  const warnings: string[] = [];
  const vertexX = -spec.b / (2 * spec.a);
  const vertexY = evalQuadratic(spec, vertexX);
  const { yMin, yMax } = resolveYRange(spec, vertexX, vertexY);

  const xSpan = spec.xMax - spec.xMin;
  const ySpan = yMax - yMin;

  const toSvgX = (x: number): number => PLOT_LEFT + ((x - spec.xMin) / xSpan) * PLOT_WIDTH;
  const toSvgY = (y: number): number => PLOT_BOTTOM - ((y - yMin) / ySpan) * PLOT_HEIGHT;

  const defs: string[] = [
    `<clipPath id="m01-clip"><rect x="${fmt(PLOT_LEFT)}" y="${fmt(PLOT_TOP)}" width="${fmt(PLOT_WIDTH)}" height="${fmt(PLOT_HEIGHT)}"/></clipPath>`,
  ];
  const body: string[] = [];

  // 1. 网格线
  const xStep = niceStep(xSpan, 8);
  const yStep = niceStep(ySpan, 6);
  const xTicks = generateTicks(spec.xMin, spec.xMax, xStep);
  const yTicks = generateTicks(yMin, yMax, yStep);

  for (const x of xTicks) {
    const sx = toSvgX(x);
    body.push(svgLine(sx, PLOT_TOP, sx, PLOT_BOTTOM, { stroke: FIGURE_COLORS.grid, strokeWidth: 0.9 }));
  }
  for (const y of yTicks) {
    const sy = toSvgY(y);
    body.push(svgLine(PLOT_LEFT, sy, PLOT_RIGHT, sy, { stroke: FIGURE_COLORS.grid, strokeWidth: 0.9 }));
  }

  // 外框细线
  body.push(
    `<rect x="${fmt(PLOT_LEFT)}" y="${fmt(PLOT_TOP)}" width="${fmt(PLOT_WIDTH)}" height="${fmt(PLOT_HEIGHT)}" fill="none" stroke="${FIGURE_COLORS.grid}" stroke-width="1"/>`,
  );

  // 2. 坐标轴（若 0 不在视口内则贴边绘制并提示）
  const hasOriginX = spec.xMin <= 0 && spec.xMax >= 0;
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

  // 刻度与数字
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

  // 3. 对称轴（虚线）
  if (spec.showAxisOfSymmetry !== false && vertexX >= spec.xMin && vertexX <= spec.xMax) {
    const vxSvg = toSvgX(vertexX);
    body.push(
      svgLine(vxSvg, PLOT_TOP, vxSvg, PLOT_BOTTOM, {
        stroke: FIGURE_COLORS.muted,
        strokeWidth: 1.3,
        dashArray: "5 4",
        clipPath: "m01-clip",
      }),
    );
    const symAnchor = vxSvg > PLOT_RIGHT - 70 ? "end" : "start";
    const symOffset = symAnchor === "end" ? -6 : 6;
    body.push(
      svgText(vxSvg + symOffset, PLOT_TOP + 12, `x = ${fmtNum(vertexX)}`, {
        fontSize: 11,
        fill: FIGURE_COLORS.muted,
        anchor: symAnchor,
        halo: true,
      }),
    );
  }

  // 4. 抛物线主体（160 点平滑采样，裁剪在绘图区内）
  const curvePoints: Point2D[] = [];
  const yClampLo = yMin - ySpan * 2;
  const yClampHi = yMax + ySpan * 2;
  for (let i = 0; i <= PARABOLA_SAMPLES; i += 1) {
    const x = spec.xMin + (xSpan * i) / PARABOLA_SAMPLES;
    const y = clamp(evalQuadratic(spec, x), yClampLo, yClampHi);
    curvePoints.push({ x: toSvgX(x), y: toSvgY(y) });
  }
  body.push(
    svgPolyline(curvePoints, {
      stroke: FIGURE_COLORS.accent,
      strokeWidth: 2.4,
      clipPath: "m01-clip",
    }),
  );

  // 5. 顶点标注
  const vertexInView =
    vertexX >= spec.xMin && vertexX <= spec.xMax && vertexY >= yMin && vertexY <= yMax;
  if (spec.showVertex !== false) {
    if (vertexInView) {
      const vxSvg = toSvgX(vertexX);
      const vySvg = toSvgY(vertexY);
      body.push(svgCircle(vxSvg, vySvg, 4, { fill: FIGURE_COLORS.accent, stroke: FIGURE_COLORS.white, strokeWidth: 1.5 }));
      const labelOffsetY = spec.a > 0 ? 18 : -16;
      const ly = clamp(vySvg + labelOffsetY, PLOT_TOP + 14, PLOT_BOTTOM - 10);
      const lx = clamp(vxSvg, PLOT_LEFT + 44, PLOT_RIGHT - 44);
      body.push(
        svgText(lx, ly, `(${fmtNum(vertexX)}, ${fmtNum(vertexY)})`, {
          fontSize: 12,
          fontWeight: "600",
          fill: FIGURE_COLORS.accent,
          halo: true,
        }),
      );
    } else {
      warnings.push("抛物线顶点位于当前视口范围外，未在图内标出");
    }
  }

  // 6. 实根标注
  if (spec.showRoots !== false && hasOriginY) {
    const disc = spec.b * spec.b - 4 * spec.a * spec.c;
    if (disc > 1e-9) {
      const sqrtD = Math.sqrt(disc);
      const roots = [(-spec.b - sqrtD) / (2 * spec.a), (-spec.b + sqrtD) / (2 * spec.a)].sort(
        (lhs, rhs) => lhs - rhs,
      );
      for (const [idx, root] of roots.entries()) {
        if (root < spec.xMin || root > spec.xMax) continue;
        const rx = toSvgX(root);
        const ry = toSvgY(0);
        body.push(svgCircle(rx, ry, 3.6, { fill: FIGURE_COLORS.ink, stroke: FIGURE_COLORS.white, strokeWidth: 1.2 }));
        const dx = idx === 0 ? -12 : 12;
        const dy = spec.a > 0 ? -14 : 16;
        body.push(
          svgText(clamp(rx + dx, PLOT_LEFT + 24, PLOT_RIGHT - 24), clamp(ry + dy, PLOT_TOP + 12, PLOT_BOTTOM - 10), `(${fmtNum(root)}, 0)`, {
            fontSize: 11,
            fill: FIGURE_COLORS.ink,
            halo: true,
          }),
        );
      }
    } else if (Math.abs(disc) <= 1e-9 && spec.showVertex === false) {
      if (vertexX >= spec.xMin && vertexX <= spec.xMax) {
        const rx = toSvgX(vertexX);
        const ry = toSvgY(0);
        body.push(svgCircle(rx, ry, 3.6, { fill: FIGURE_COLORS.ink, stroke: FIGURE_COLORS.white, strokeWidth: 1.2 }));
        body.push(
          svgText(rx, clamp(ry + (spec.a > 0 ? 16 : -14), PLOT_TOP + 12, PLOT_BOTTOM - 10), `(${fmtNum(vertexX)}, 0)`, {
            fontSize: 11,
            fill: FIGURE_COLORS.ink,
            halo: true,
          }),
        );
      }
    }
  }

  // 7. y 截距标注
  if (spec.showYIntercept === true && hasOriginX && spec.c >= yMin && spec.c <= yMax) {
    const dupVertex = spec.showVertex !== false && Math.abs(vertexX) < 1e-6;
    if (!dupVertex) {
      const ix = toSvgX(0);
      const iy = toSvgY(spec.c);
      body.push(svgCircle(ix, iy, 3.5, { fill: FIGURE_COLORS.ink, stroke: FIGURE_COLORS.white, strokeWidth: 1.2 }));
      body.push(
        svgText(clamp(ix + 10, PLOT_LEFT + 20, PLOT_RIGHT - 40), iy - 10, `(0, ${fmtNum(spec.c)})`, {
          fontSize: 11,
          fill: FIGURE_COLORS.ink,
          anchor: "start",
          halo: true,
        }),
      );
    }
  }

  // 8. 自定义高亮点
  if (spec.highlightPoints !== undefined) {
    for (const pt of spec.highlightPoints) {
      if (pt.x < spec.xMin || pt.x > spec.xMax || pt.y < yMin || pt.y > yMax) {
        warnings.push(`高亮点 ${pt.label} 超出视口范围`);
        continue;
      }
      const px = toSvgX(pt.x);
      const py = toSvgY(pt.y);
      body.push(svgCircle(px, py, 4, { fill: FIGURE_COLORS.white, stroke: FIGURE_COLORS.accent, strokeWidth: 2 }));
      body.push(
        svgText(clamp(px + 10, PLOT_LEFT + 16, PLOT_RIGHT - 20), clamp(py - 10, PLOT_TOP + 12, PLOT_BOTTOM - 10), pt.label, {
          fontSize: 12,
          fontWeight: "600",
          fill: FIGURE_COLORS.accent,
          anchor: "start",
          halo: true,
        }),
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
