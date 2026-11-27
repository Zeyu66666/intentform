/**
 * M05：圆锥曲线（椭圆、双曲线、抛物线）确定性 SVG 渲染器。
 *
 * 特性：
 * - 等比例对称笛卡尔坐标系（保持几何比例与渐近线夹角精确）
 * - 支持水平/垂直方向：椭圆（参数方程）、双曲线（两支分别采样 + 渐近线）、抛物线（参数方程 + 准线）
 * - 自动标注焦点 `F1`/`F2`/`F` 与顶点 `A1`/`A2`/`V`
 */

import type { M05FigureSpec } from "@intentform/schema";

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

function clipSegment(
  p1: Point2D,
  p2: Point2D,
  xMin: number,
  xMax: number,
  yMin: number,
  yMax: number,
): readonly [Point2D, Point2D] | null {
  if (!Number.isFinite(p1.x) || !Number.isFinite(p1.y) || !Number.isFinite(p2.x) || !Number.isFinite(p2.y)) {
    return null;
  }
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

function generateTicks(min: number, max: number, step: number): readonly number[] {
  const ticks: number[] = [];
  const start = Math.ceil(min / step) * step;
  for (let i = 0; i < 24; i += 1) {
    const val = start + i * step;
    if (val > max + step * 1e-6) break;
    if (val >= min - step * 1e-6) {
      ticks.push(Math.abs(val) < step * 1e-6 ? 0 : val);
    }
  }
  return ticks;
}

interface Viewport {
  readonly xMin: number;
  readonly xMax: number;
  readonly yMin: number;
  readonly yMax: number;
}

/** 计算等比例（isotropic）对称坐标系视口，确保椭圆与渐近线几何不失真。 */
function resolveViewport(spec: Readonly<M05FigureSpec>, cx: number, cy: number): Viewport {
  const a = spec.a;
  const b = spec.b ?? spec.a;
  const p = spec.p ?? 2;

  let reqHalfW = 4;
  let reqHalfH = 3;
  let viewCenterX = cx;
  let viewCenterY = cy;

  if (spec.conicType === "ellipse") {
    const rx = spec.orientation === "horizontal" ? a : b;
    const ry = spec.orientation === "horizontal" ? b : a;
    reqHalfW = Math.max(2, rx * 1.38);
    reqHalfH = Math.max(2, ry * 1.38);
  } else if (spec.conicType === "hyperbola") {
    const c = Math.hypot(a, b);
    if (spec.orientation === "horizontal") {
      reqHalfW = Math.max(3, c * 1.55, a * 2.3);
      reqHalfH = Math.max(2.5, b * 2.1, c * 1.15);
    } else {
      reqHalfW = Math.max(2.5, b * 2.1, c * 1.15);
      reqHalfH = Math.max(3, c * 1.55, a * 2.3);
    }
  } else {
    // 抛物线：偏向开口方向留足曲线与焦点空间，同时容纳准线
    if (spec.orientation === "horizontal") {
      viewCenterX = cx + p * 0.7;
      reqHalfW = Math.max(2.5, p * 2.1);
      reqHalfH = Math.max(2.5, p * 1.9);
    } else {
      viewCenterY = cy + p * 0.7;
      reqHalfW = Math.max(2.5, p * 2.0);
      reqHalfH = Math.max(2.5, p * 2.0);
    }
  }

  // 将原点尽量纳入视口，避免坐标轴贴边
  if (Math.abs(viewCenterX) < reqHalfW * 0.9) {
    reqHalfW = Math.max(reqHalfW, Math.abs(viewCenterX) + 1.2);
  }
  if (Math.abs(viewCenterY) < reqHalfH * 0.9) {
    reqHalfH = Math.max(reqHalfH, Math.abs(viewCenterY) + 1.2);
  }

  const pxPerUnit = Math.min(PLOT_WIDTH / (reqHalfW * 2), PLOT_HEIGHT / (reqHalfH * 2));
  const halfW = PLOT_WIDTH / (2 * pxPerUnit);
  const halfH = PLOT_HEIGHT / (2 * pxPerUnit);

  return {
    xMin: viewCenterX - halfW,
    xMax: viewCenterX + halfW,
    yMin: viewCenterY - halfH,
    yMax: viewCenterY + halfH,
  };
}

interface LabeledMarker {
  readonly pos: Point2D;
  readonly label: string;
  readonly color: string;
  readonly offsetX: number;
  readonly offsetY: number;
}

export function renderM05(spec: Readonly<M05FigureSpec>): FigureRenderOutput {
  const warnings: string[] = [];
  const cx = spec.center?.[0] ?? 0;
  const cy = spec.center?.[1] ?? 0;
  const a = spec.a;
  const b = spec.b ?? spec.a;
  const p = spec.p ?? 2;

  const { xMin, xMax, yMin, yMax } = resolveViewport(spec, cx, cy);
  const xSpan = xMax - xMin;
  const ySpan = yMax - yMin;

  const toSvgX = (x: number): number => PLOT_LEFT + ((x - xMin) / xSpan) * PLOT_WIDTH;
  const toSvgY = (y: number): number => PLOT_BOTTOM - ((y - yMin) / ySpan) * PLOT_HEIGHT;

  const defs: string[] = [
    `<clipPath id="m05-clip"><rect x="${fmt(PLOT_LEFT)}" y="${fmt(PLOT_TOP)}" width="${fmt(PLOT_WIDTH)}" height="${fmt(PLOT_HEIGHT)}"/></clipPath>`,
  ];
  const body: string[] = [];

  // 1. 等比例网格与外框
  const tickStep = niceStep(Math.max(xSpan, ySpan), 8);
  const xTicks = generateTicks(xMin, xMax, tickStep);
  const yTicks = generateTicks(yMin, yMax, tickStep);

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
    if (originShown && Math.abs(x) < 1e-6) continue;
    const sx = toSvgX(x);
    body.push(svgLine(sx, xAxisY - 3, sx, xAxisY + 3, { stroke: FIGURE_COLORS.ink, strokeWidth: 1.2 }));
    const labelY = xAxisY + 15 > FIGURE_HEIGHT - 8 ? xAxisY - 13 : xAxisY + 15;
    body.push(svgText(sx, labelY, fmtNum(x), { fontSize: 10.5, fill: FIGURE_COLORS.muted, halo: true }));
  }
  for (const y of yTicks) {
    if (originShown && Math.abs(y) < 1e-6) continue;
    const sy = toSvgY(y);
    body.push(svgLine(yAxisX - 3, sy, yAxisX + 3, sy, { stroke: FIGURE_COLORS.ink, strokeWidth: 1.2 }));
    const labelX = yAxisX - 10 < 22 ? yAxisX + 12 : yAxisX - 10;
    const anchor = yAxisX - 10 < 22 ? "start" : "end";
    body.push(svgText(labelX, sy, fmtNum(y), { fontSize: 10.5, fill: FIGURE_COLORS.muted, anchor, halo: true }));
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

  // 3. 按圆锥曲线类型绘制主体、渐近线/准线，并收集焦点与顶点
  const markers: LabeledMarker[] = [];
  const showFoci = spec.showFoci !== false;
  const showVertices = spec.showVertices !== false;

  if (spec.conicType === "ellipse") {
    const rx = spec.orientation === "horizontal" ? a : b;
    const ry = spec.orientation === "horizontal" ? b : a;
    const sampleCount = 180;
    const pts: Point2D[] = [];
    for (let i = 0; i <= sampleCount; i += 1) {
      const theta = (2 * Math.PI * i) / sampleCount;
      pts.push({
        x: toSvgX(cx + rx * Math.cos(theta)),
        y: toSvgY(cy + ry * Math.sin(theta)),
      });
    }
    body.push(
      svgPolyline(pts, {
        stroke: FIGURE_COLORS.accent,
        strokeWidth: 2.4,
        clipPath: "m05-clip",
      }),
    );

    if (showVertices) {
      if (spec.orientation === "horizontal") {
        markers.push(
          { pos: { x: cx - rx, y: cy }, label: "A1", color: FIGURE_COLORS.ink, offsetX: -14, offsetY: -12 },
          { pos: { x: cx + rx, y: cy }, label: "A2", color: FIGURE_COLORS.ink, offsetX: 14, offsetY: -12 },
        );
      } else {
        markers.push(
          { pos: { x: cx, y: cy - ry }, label: "A1", color: FIGURE_COLORS.ink, offsetX: 14, offsetY: 12 },
          { pos: { x: cx, y: cy + ry }, label: "A2", color: FIGURE_COLORS.ink, offsetX: 14, offsetY: -12 },
        );
      }
    }

    if (showFoci) {
      const cSq = Math.abs(rx * rx - ry * ry);
      if (cSq > 1e-6) {
        const c = Math.sqrt(cSq);
        if (rx >= ry) {
          markers.push(
            { pos: { x: cx - c, y: cy }, label: "F1", color: FIGURE_COLORS.accent, offsetX: -2, offsetY: -14 },
            { pos: { x: cx + c, y: cy }, label: "F2", color: FIGURE_COLORS.accent, offsetX: 2, offsetY: -14 },
          );
        } else {
          markers.push(
            { pos: { x: cx, y: cy - c }, label: "F1", color: FIGURE_COLORS.accent, offsetX: 16, offsetY: 2 },
            { pos: { x: cx, y: cy + c }, label: "F2", color: FIGURE_COLORS.accent, offsetX: 16, offsetY: -2 },
          );
        }
      } else {
        markers.push({ pos: { x: cx, y: cy }, label: "F", color: FIGURE_COLORS.accent, offsetX: 12, offsetY: -12 });
      }
    }
  } else if (spec.conicType === "hyperbola") {
    const c = Math.hypot(a, b);

    // 渐近线（虚线）
    if (spec.showAsymptotes !== false) {
      const slope = spec.orientation === "horizontal" ? b / a : a / b;
      const farX = Math.max(Math.abs(xMin - cx), Math.abs(xMax - cx)) + xSpan;
      for (const sign of [-1, 1] as const) {
        const p1: Point2D = { x: cx - farX, y: cy - sign * slope * farX };
        const p2: Point2D = { x: cx + farX, y: cy + sign * slope * farX };
        const clipped = clipSegment(p1, p2, xMin, xMax, yMin, yMax);
        if (clipped !== null) {
          body.push(
            svgLine(toSvgX(clipped[0].x), toSvgY(clipped[0].y), toSvgX(clipped[1].x), toSvgY(clipped[1].y), {
              stroke: FIGURE_COLORS.muted,
              strokeWidth: 1.3,
              dashArray: "5 4",
              clipPath: "m05-clip",
            }),
          );
        }
      }
    }

    // 两支分别采样（每支 120 点）
    const branchSamples = 120;
    const maxExtent = Math.max(xSpan, ySpan) * 1.4;
    const tMax = Math.acosh(Math.max(1.2, maxExtent / a));
    for (const sign of [-1, 1] as const) {
      const branch: Point2D[] = [];
      for (let i = 0; i <= branchSamples; i += 1) {
        const t = -tMax + (2 * tMax * i) / branchSamples;
        if (spec.orientation === "horizontal") {
          branch.push({ x: cx + sign * a * Math.cosh(t), y: cy + b * Math.sinh(t) });
        } else {
          branch.push({ x: cx + b * Math.sinh(t), y: cy + sign * a * Math.cosh(t) });
        }
      }
      const chains = buildClippedPolylines(branch, xMin, xMax, yMin, yMax);
      for (const chain of chains) {
        body.push(
          svgPolyline(
            chain.map((pt) => ({ x: toSvgX(pt.x), y: toSvgY(pt.y) })),
            {
              stroke: FIGURE_COLORS.accent,
              strokeWidth: 2.4,
              clipPath: "m05-clip",
            },
          ),
        );
      }
    }

    if (showVertices) {
      if (spec.orientation === "horizontal") {
        markers.push(
          { pos: { x: cx - a, y: cy }, label: "A1", color: FIGURE_COLORS.ink, offsetX: 12, offsetY: -13 },
          { pos: { x: cx + a, y: cy }, label: "A2", color: FIGURE_COLORS.ink, offsetX: -12, offsetY: -13 },
        );
      } else {
        markers.push(
          { pos: { x: cx, y: cy - a }, label: "A1", color: FIGURE_COLORS.ink, offsetX: 14, offsetY: -10 },
          { pos: { x: cx, y: cy + a }, label: "A2", color: FIGURE_COLORS.ink, offsetX: 14, offsetY: 12 },
        );
      }
    }

    if (showFoci) {
      if (spec.orientation === "horizontal") {
        markers.push(
          { pos: { x: cx - c, y: cy }, label: "F1", color: FIGURE_COLORS.accent, offsetX: -10, offsetY: -14 },
          { pos: { x: cx + c, y: cy }, label: "F2", color: FIGURE_COLORS.accent, offsetX: 10, offsetY: -14 },
        );
      } else {
        markers.push(
          { pos: { x: cx, y: cy - c }, label: "F1", color: FIGURE_COLORS.accent, offsetX: 16, offsetY: 4 },
          { pos: { x: cx, y: cy + c }, label: "F2", color: FIGURE_COLORS.accent, offsetX: 16, offsetY: -4 },
        );
      }
    }
  } else {
    // 抛物线：horizontal -> (y - cy)^2 = 2p(x - cx)，vertical -> (x - cx)^2 = 2p(y - cy)
    if (spec.showDirectrix !== false) {
      if (spec.orientation === "horizontal") {
        const dirX = cx - p / 2;
        if (dirX >= xMin && dirX <= xMax) {
          const sx = toSvgX(dirX);
          body.push(
            svgLine(sx, PLOT_TOP, sx, PLOT_BOTTOM, {
              stroke: FIGURE_COLORS.muted,
              strokeWidth: 1.4,
              dashArray: "5 4",
              clipPath: "m05-clip",
            }),
          );
          body.push(
            svgText(clamp(sx - 6, PLOT_LEFT + 34, PLOT_RIGHT - 10), PLOT_TOP + 14, `x = ${fmtNum(dirX)}`, {
              fontSize: 11,
              fill: FIGURE_COLORS.muted,
              anchor: "end",
              halo: true,
            }),
          );
        }
      } else {
        const dirY = cy - p / 2;
        if (dirY >= yMin && dirY <= yMax) {
          const sy = toSvgY(dirY);
          body.push(
            svgLine(PLOT_LEFT, sy, PLOT_RIGHT, sy, {
              stroke: FIGURE_COLORS.muted,
              strokeWidth: 1.4,
              dashArray: "5 4",
              clipPath: "m05-clip",
            }),
          );
          body.push(
            svgText(PLOT_RIGHT - 8, clamp(sy - 10, PLOT_TOP + 12, PLOT_BOTTOM - 10), `y = ${fmtNum(dirY)}`, {
              fontSize: 11,
              fill: FIGURE_COLORS.muted,
              anchor: "end",
              halo: true,
            }),
          );
        }
      }
    }

    const paraSamples = 180;
    const rawPts: Point2D[] = [];
    if (spec.orientation === "horizontal") {
      const tMin = yMin - cy - ySpan * 0.1;
      const tMax = yMax - cy + ySpan * 0.1;
      for (let i = 0; i <= paraSamples; i += 1) {
        const t = tMin + ((tMax - tMin) * i) / paraSamples;
        rawPts.push({ x: cx + (t * t) / (2 * p), y: cy + t });
      }
    } else {
      const tMin = xMin - cx - xSpan * 0.1;
      const tMax = xMax - cx + xSpan * 0.1;
      for (let i = 0; i <= paraSamples; i += 1) {
        const t = tMin + ((tMax - tMin) * i) / paraSamples;
        rawPts.push({ x: cx + t, y: cy + (t * t) / (2 * p) });
      }
    }

    const chains = buildClippedPolylines(rawPts, xMin, xMax, yMin, yMax);
    for (const chain of chains) {
      body.push(
        svgPolyline(
          chain.map((pt) => ({ x: toSvgX(pt.x), y: toSvgY(pt.y) })),
          {
            stroke: FIGURE_COLORS.accent,
            strokeWidth: 2.4,
            clipPath: "m05-clip",
          },
        ),
      );
    }

    if (showVertices) {
      markers.push({
        pos: { x: cx, y: cy },
        label: "V",
        color: FIGURE_COLORS.ink,
        offsetX: spec.orientation === "horizontal" ? -12 : 14,
        offsetY: spec.orientation === "horizontal" ? -12 : 12,
      });
    }
    if (showFoci) {
      const focusPos: Point2D =
        spec.orientation === "horizontal"
          ? { x: cx + p / 2, y: cy }
          : { x: cx, y: cy + p / 2 };
      markers.push({
        pos: focusPos,
        label: "F",
        color: FIGURE_COLORS.accent,
        offsetX: spec.orientation === "horizontal" ? 2 : 15,
        offsetY: spec.orientation === "horizontal" ? -14 : 0,
      });
    }
  }

  // 4. 绘制焦点与顶点标注
  for (const m of markers) {
    if (m.pos.x < xMin || m.pos.x > xMax || m.pos.y < yMin || m.pos.y > yMax) {
      warnings.push(`特征点 ${m.label} 超出视口范围`);
      continue;
    }
    const sx = toSvgX(m.pos.x);
    const sy = toSvgY(m.pos.y);
    body.push(
      svgCircle(sx, sy, 3.8, {
        fill: m.color,
        stroke: FIGURE_COLORS.white,
        strokeWidth: 1.4,
      }),
    );
    body.push(
      svgText(
        clamp(sx + m.offsetX, PLOT_LEFT + 16, PLOT_RIGHT - 16),
        clamp(sy + m.offsetY, PLOT_TOP + 12, PLOT_BOTTOM - 10),
        m.label,
        {
          fontSize: 12,
          fontWeight: "700",
          fill: m.color,
          halo: true,
        },
      ),
    );
  }

  return {
    svg: svgDocument(body, defs),
    width: FIGURE_WIDTH,
    height: FIGURE_HEIGHT,
    warnings,
  };
}
