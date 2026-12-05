/**
 * CUSTOM：受约束长尾数理化组合图确定性 SVG 渲染器（560×340 白底，零第三方依赖）。
 *
 * 支持两种统一稳定的坐标系：
 * - `cartesian`：与 M01 风格一致的坐标轴、箭头、虚线网格、整洁数字刻度，再将数学坐标投影进绘图框；
 * - `canvas`：将逻辑画布 `[0..100] × [0..60]`（保留合理外扩容差，y 向下递增与 SVG/画布惯例一致）
 *   等比留白投影进 `560×340`。
 *
 * 完整支持全部 10 类原语（point / segment / polyline / circle / arc / curve / rect /
 * angle_mark / component / note）及全部 18 种学科元件，所有数值经 `fmt` 规整、所有文本经 `escapeXml`
 * 转义，保证同参数二次渲染逐字节一致且通过 `validateGeneratedSvg`。
 */

import {
  assertNever,
  type CustomComponentPart,
  type CustomFigureSpec,
  type CustomPrimitive,
} from "@intentform/schema";

import {
  clamp,
  FIGURE_COLORS,
  FIGURE_HEIGHT,
  FIGURE_WIDTH,
  fmt,
  fmtNum,
  niceStep,
  svgArrow,
  svgArrowhead,
  svgCircle,
  svgDocument,
  svgLine,
  svgPath,
  svgPolygon,
  svgPolyline,
  svgRightAngleMark,
  svgText,
  vecAdd,
  vecLen,
  vecPerp,
  vecScale,
  vecSub,
  vecUnit,
  type FigureRenderOutput,
  type Point2D,
} from "./svg-primitives.ts";

const CARTESIAN_LEFT = 54;
const CARTESIAN_RIGHT = 524;
const CARTESIAN_BOTTOM = 306;
const CURVE_SAMPLES = 120;

const CANVAS_LOGICAL_W = 100;
const CANVAS_LOGICAL_H = 60;
const CANVAS_SCALE = 4.6;
const CANVAS_ORIGIN_X = (FIGURE_WIDTH - CANVAS_LOGICAL_W * CANVAS_SCALE) / 2;

const HATCH_PATTERN_ID = "custom-hatch";
const PLOT_CLIP_ID = "custom-plot-clip";
const MAX_SVG_COORD = 1e5;

function clampCoord(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return clamp(value, -MAX_SVG_COORD, MAX_SVG_COORD);
}

interface CoordinateMapper {
  readonly system: "canvas" | "cartesian";
  readonly plotLeft: number;
  readonly plotRight: number;
  readonly plotTop: number;
  readonly plotBottom: number;
  readonly scaleX: number;
  readonly scaleY: number;
  readonly yMin: number;
  readonly yMax: number;
  readonly toSvg: (x: number, y: number) => Point2D;
}

function generateTicks(min: number, max: number, step: number): readonly number[] {
  if (!Number.isFinite(min) || !Number.isFinite(max) || !Number.isFinite(step) || step <= 0) {
    return [];
  }
  const ticks: number[] = [];
  const start = Math.ceil(min / step) * step;
  if (!Number.isFinite(start)) return [];
  const maxCount = 24;
  for (let i = 0; i < maxCount; i += 1) {
    const val = start + i * step;
    if (!Number.isFinite(val) || val > max + step * 1e-6) break;
    if (val >= min - step * 1e-6) {
      ticks.push(Math.abs(val) < step * 1e-6 ? 0 : val);
    }
  }
  return ticks;
}

function buildMapper(spec: Readonly<CustomFigureSpec>): CoordinateMapper {
  const hasTitle = spec.title !== undefined && spec.title.length > 0;

  if (spec.coordinateSystem === "cartesian") {
    const plotTop = hasTitle ? 46 : 28;
    const plotWidth = CARTESIAN_RIGHT - CARTESIAN_LEFT;
    const plotHeight = CARTESIAN_BOTTOM - plotTop;

    const rawXMin = spec.xMin ?? -10;
    const rawXMax = spec.xMax ?? 10;
    const rawYMin = spec.yMin ?? -10;
    const rawYMax = spec.yMax ?? 10;
    const xMin = rawXMax > rawXMin ? rawXMin : -10;
    const xMax = rawXMax > rawXMin ? rawXMax : 10;
    const yMin = rawYMax > rawYMin ? rawYMin : -10;
    const yMax = rawYMax > rawYMin ? rawYMax : 10;
    const xSpan = xMax - xMin;
    const ySpan = yMax - yMin;

    return {
      system: "cartesian",
      plotLeft: CARTESIAN_LEFT,
      plotRight: CARTESIAN_RIGHT,
      plotTop,
      plotBottom: CARTESIAN_BOTTOM,
      scaleX: clampCoord(plotWidth / xSpan),
      scaleY: clampCoord(plotHeight / ySpan),
      yMin,
      yMax,
      toSvg: (x: number, y: number): Point2D => ({
        x: clampCoord(CARTESIAN_LEFT + ((x - xMin) / xSpan) * plotWidth),
        y: clampCoord(CARTESIAN_BOTTOM - ((y - yMin) / ySpan) * plotHeight),
      }),
    };
  }

  const originY = hasTitle ? 38 : 30;
  const plotLeft = CANVAS_ORIGIN_X;
  const plotRight = CANVAS_ORIGIN_X + CANVAS_LOGICAL_W * CANVAS_SCALE;
  const plotTop = originY;
  const plotBottom = originY + CANVAS_LOGICAL_H * CANVAS_SCALE;

  return {
    system: "canvas",
    plotLeft,
    plotRight,
    plotTop,
    plotBottom,
    scaleX: CANVAS_SCALE,
    scaleY: CANVAS_SCALE,
    yMin: 0,
    yMax: CANVAS_LOGICAL_H,
    toSvg: (x: number, y: number): Point2D => ({
      x: clampCoord(CANVAS_ORIGIN_X + x * CANVAS_SCALE),
      y: clampCoord(originY + y * CANVAS_SCALE),
    }),
  };
}

function drawCartesianGridAndAxes(
  body: string[],
  spec: Readonly<CustomFigureSpec>,
  mapper: CoordinateMapper,
): void {
  const rawXMin = spec.xMin ?? -10;
  const rawXMax = spec.xMax ?? 10;
  const xMin = rawXMax > rawXMin ? rawXMin : -10;
  const xMax = rawXMax > rawXMin ? rawXMax : 10;
  const yMin = mapper.yMin;
  const yMax = mapper.yMax;
  const xSpan = xMax - xMin;
  const ySpan = yMax - yMin;

  const xStep = niceStep(xSpan, 8);
  const yStep = niceStep(ySpan, 6);
  const xTicks = generateTicks(xMin, xMax, xStep);
  const yTicks = generateTicks(yMin, yMax, yStep);

  // 1. 虚线网格
  for (const x of xTicks) {
    const sx = mapper.toSvg(x, yMin).x;
    body.push(
      svgLine(sx, mapper.plotTop, sx, mapper.plotBottom, {
        stroke: FIGURE_COLORS.grid,
        strokeWidth: 0.9,
        dashArray: "3 3",
      }),
    );
  }
  for (const y of yTicks) {
    const sy = mapper.toSvg(xMin, y).y;
    body.push(
      svgLine(mapper.plotLeft, sy, mapper.plotRight, sy, {
        stroke: FIGURE_COLORS.grid,
        strokeWidth: 0.9,
        dashArray: "3 3",
      }),
    );
  }

  // 外框细线
  body.push(
    `<rect x="${fmt(mapper.plotLeft)}" y="${fmt(mapper.plotTop)}" width="${fmt(mapper.plotRight - mapper.plotLeft)}" height="${fmt(mapper.plotBottom - mapper.plotTop)}" fill="none" stroke="${FIGURE_COLORS.grid}" stroke-width="1"/>`,
  );

  // 2. 坐标轴与箭头
  const hasOriginX = xMin <= 0 && xMax >= 0;
  const hasOriginY = yMin <= 0 && yMax >= 0;
  const xAxisY = hasOriginY ? mapper.toSvg(0, 0).y : mapper.plotBottom;
  const yAxisX = hasOriginX ? mapper.toSvg(0, 0).x : mapper.plotLeft;

  body.push(
    ...svgArrow(
      { x: mapper.plotLeft - 6, y: xAxisY },
      { x: mapper.plotRight + 16, y: xAxisY },
      { stroke: FIGURE_COLORS.ink, strokeWidth: 1.6, headLength: 8, headHalfWidth: 3.5 },
    ),
  );
  body.push(
    svgText(mapper.plotRight + 24, xAxisY, "x", {
      fontSize: 13,
      fontStyle: "italic",
      fontWeight: "600",
      anchor: "start",
    }),
  );

  body.push(
    ...svgArrow(
      { x: yAxisX, y: mapper.plotBottom + 6 },
      { x: yAxisX, y: mapper.plotTop - 12 },
      { stroke: FIGURE_COLORS.ink, strokeWidth: 1.6, headLength: 8, headHalfWidth: 3.5 },
    ),
  );
  body.push(
    svgText(yAxisX, mapper.plotTop - 18, "y", {
      fontSize: 13,
      fontStyle: "italic",
      fontWeight: "600",
      anchor: "middle",
    }),
  );

  // 3. 刻度与数字
  const originShown = hasOriginX && hasOriginY;
  for (const x of xTicks) {
    if (originShown && Math.abs(x) < 1e-9) continue;
    const sx = mapper.toSvg(x, 0).x;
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
    if (originShown && Math.abs(y) < 1e-9) continue;
    const sy = mapper.toSvg(0, y).y;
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
}

function resolveFill(fill: "none" | "light" | "hatch" | undefined): string {
  switch (fill) {
    case "light":
      return FIGURE_COLORS.accentFill;
    case "hatch":
      return `url(#${HATCH_PATTERN_ID})`;
    case "none":
    case undefined:
      return "none";
    default:
      return assertNever(fill);
  }
}

function clampedLabel(
  x: number,
  y: number,
  text: string,
  opts: {
    readonly fontSize?: number;
    readonly fill?: string;
    readonly anchor?: "start" | "middle" | "end";
    readonly fontWeight?: "normal" | "600" | "700";
  } = {},
): string {
  const cx = clamp(x, 16, FIGURE_WIDTH - 16);
  const cy = clamp(y, 14, FIGURE_HEIGHT - 12);
  return svgText(cx, cy, text, {
    fontSize: opts.fontSize ?? 12,
    fontWeight: opts.fontWeight ?? "600",
    fill: opts.fill ?? FIGURE_COLORS.ink,
    anchor: opts.anchor ?? "middle",
    halo: true,
  });
}

function evalCurve(
  expr: "poly2" | "sin" | "cos" | "exp" | "log" | "reciprocal",
  x: number,
  a: number,
  b: number | undefined,
  c: number | undefined,
): number | null {
  const cVal = c ?? 0;
  let y: number;
  switch (expr) {
    case "poly2": {
      const bVal = b ?? 0;
      y = a * x * x + bVal * x + cVal;
      break;
    }
    case "sin": {
      const bVal = b ?? 1;
      y = a * Math.sin(bVal * x) + cVal;
      break;
    }
    case "cos": {
      const bVal = b ?? 1;
      y = a * Math.cos(bVal * x) + cVal;
      break;
    }
    case "exp": {
      const bVal = b ?? 1;
      const exponent = clamp(bVal * x, -40, 40);
      y = a * Math.exp(exponent) + cVal;
      break;
    }
    case "log": {
      if (x <= 1e-6) return null;
      if (b !== undefined && b > 0 && Math.abs(b - 1) > 1e-3) {
        y = (a * Math.log(x)) / Math.log(b) + cVal;
      } else {
        y = a * Math.log(x) + cVal;
      }
      break;
    }
    case "reciprocal": {
      const shift = b ?? 0;
      const denom = x - shift;
      if (Math.abs(denom) < 1e-3) return null;
      y = a / denom + cVal;
      break;
    }
    default:
      return assertNever(expr);
  }
  return Number.isFinite(y) ? y : null;
}

/** 绘制全部 18 种标准学科元件（以本地原点 `(0, 0)` 为中心）。 */
function renderComponentLocal(part: CustomComponentPart): readonly string[] {
  const ink = FIGURE_COLORS.ink;
  const muted = FIGURE_COLORS.muted;
  const white = FIGURE_COLORS.white;
  const accentFill = FIGURE_COLORS.accentFill;
  const blockFill = FIGURE_COLORS.blockFill;

  switch (part) {
    case "resistor":
      return [
        svgLine(-32, 0, -20, 0, { stroke: ink, strokeWidth: 1.8 }),
        svgLine(20, 0, 32, 0, { stroke: ink, strokeWidth: 1.8 }),
        `<rect x="-20" y="-8" width="40" height="16" fill="${white}" stroke="${ink}" stroke-width="1.8" rx="1"/>`,
      ];

    case "bulb": {
      const r = 13;
      const d = r * Math.SQRT1_2;
      return [
        svgLine(-28, 0, -r, 0, { stroke: ink, strokeWidth: 1.8 }),
        svgLine(r, 0, 28, 0, { stroke: ink, strokeWidth: 1.8 }),
        svgCircle(0, 0, r, { fill: white, stroke: ink, strokeWidth: 1.8 }),
        svgLine(-d, -d, d, d, { stroke: ink, strokeWidth: 1.5 }),
        svgLine(-d, d, d, -d, { stroke: ink, strokeWidth: 1.5 }),
      ];
    }

    case "battery":
      return [
        svgLine(-26, 0, -5, 0, { stroke: ink, strokeWidth: 1.8 }),
        svgLine(5, 0, 26, 0, { stroke: ink, strokeWidth: 1.8 }),
        svgLine(-5, -15, -5, 15, { stroke: ink, strokeWidth: 1.8 }),
        svgLine(5, -8, 5, 8, { stroke: ink, strokeWidth: 3.4 }),
        svgText(-13, -11, "+", { fontSize: 11, fontWeight: "700", fill: ink }),
        svgText(13, -11, "-", { fontSize: 11, fontWeight: "700", fill: ink }),
      ];

    case "switch":
      return [
        svgLine(-26, 0, -14, 0, { stroke: ink, strokeWidth: 1.8 }),
        svgLine(14, 0, 26, 0, { stroke: ink, strokeWidth: 1.8 }),
        svgLine(-12, -1, 11, -13, { stroke: ink, strokeWidth: 2 }),
        svgCircle(-14, 0, 2.8, { fill: white, stroke: ink, strokeWidth: 1.6 }),
        svgCircle(14, 0, 2.8, { fill: white, stroke: ink, strokeWidth: 1.6 }),
      ];

    case "ammeter":
      return [
        svgLine(-28, 0, -14, 0, { stroke: ink, strokeWidth: 1.8 }),
        svgLine(14, 0, 28, 0, { stroke: ink, strokeWidth: 1.8 }),
        svgCircle(0, 0, 14, { fill: white, stroke: ink, strokeWidth: 1.8 }),
        svgText(0, 1, "A", { fontSize: 13, fontWeight: "700", fill: ink }),
      ];

    case "voltmeter":
      return [
        svgLine(-28, 0, -14, 0, { stroke: ink, strokeWidth: 1.8 }),
        svgLine(14, 0, 28, 0, { stroke: ink, strokeWidth: 1.8 }),
        svgCircle(0, 0, 14, { fill: white, stroke: ink, strokeWidth: 1.8 }),
        svgText(0, 1, "V", { fontSize: 13, fontWeight: "700", fill: ink }),
      ];

    case "convex_lens":
      return [
        svgPath("M 0 -30 Q 10 0 0 30 Q -10 0 0 -30 Z", {
          fill: accentFill,
          stroke: FIGURE_COLORS.accent,
          strokeWidth: 1.8,
        }),
        svgPath("M -6 -24 L 0 -32 L 6 -24", { stroke: FIGURE_COLORS.accent, strokeWidth: 1.6 }),
        svgPath("M -6 24 L 0 32 L 6 24", { stroke: FIGURE_COLORS.accent, strokeWidth: 1.6 }),
      ];

    case "concave_lens":
      return [
        svgPath("M -8 -30 L 8 -30 Q 2 0 8 30 L -8 30 Q -2 0 -8 -30 Z", {
          fill: accentFill,
          stroke: FIGURE_COLORS.accent,
          strokeWidth: 1.8,
        }),
        svgPath("M -6 -34 L 0 -28 L 6 -34", { stroke: FIGURE_COLORS.accent, strokeWidth: 1.5 }),
        svgPath("M -6 34 L 0 28 L 6 34", { stroke: FIGURE_COLORS.accent, strokeWidth: 1.5 }),
      ];

    case "mirror": {
      const out: string[] = [
        svgLine(0, -28, 0, 28, { stroke: ink, strokeWidth: 2.4 }),
      ];
      for (let y = -24; y <= 24; y += 8) {
        out.push(svgLine(0, y, 7, y - 5, { stroke: muted, strokeWidth: 1.2 }));
      }
      return out;
    }

    case "prism":
      return [
        svgPolygon(
          [
            { x: 0, y: -24 },
            { x: -24, y: 18 },
            { x: 24, y: 18 },
          ],
          { fill: accentFill, stroke: ink, strokeWidth: 1.8 },
        ),
      ];

    case "pulley":
      return [
        svgLine(0, -22, 0, 0, { stroke: ink, strokeWidth: 1.8 }),
        svgLine(-10, -22, 10, -22, { stroke: ink, strokeWidth: 2.2 }),
        svgCircle(0, 0, 14, { fill: blockFill, stroke: ink, strokeWidth: 1.8 }),
        svgCircle(0, 0, 3, { fill: ink }),
      ];

    case "spring":
      return [
        svgLine(-32, 0, -22, 0, { stroke: ink, strokeWidth: 1.8 }),
        svgPath(
          "M -22 0 L -18 -8 L -11 8 L -4 -8 L 3 8 L 10 -8 L 17 8 L 22 0",
          { stroke: ink, strokeWidth: 1.8 },
        ),
        svgLine(22, 0, 32, 0, { stroke: ink, strokeWidth: 1.8 }),
      ];

    case "beaker":
      return [
        svgPath("M -18 4 L -18 20 L 18 20 L 18 4 Z", { fill: accentFill, stroke: "none" }),
        svgLine(-18, 4, 18, 4, { stroke: FIGURE_COLORS.accent, strokeWidth: 1.2, dashArray: "3 2" }),
        svgPath("M -22 -18 L -18 -14 L -18 20 L 18 20 L 18 -18", {
          stroke: ink,
          strokeWidth: 1.8,
        }),
      ];

    case "flask":
      return [
        svgPath("M -15 8 A 16 16 0 1 0 15 8 Z", { fill: accentFill, stroke: "none" }),
        svgLine(-14, 8, 14, 8, { stroke: FIGURE_COLORS.accent, strokeWidth: 1.2 }),
        svgPath(
          "M -7 -24 L -5 -22 L -5 -8 A 16 16 0 1 0 5 -8 L 5 -22 L 7 -24",
          { stroke: ink, strokeWidth: 1.8 },
        ),
      ];

    case "funnel":
      return [
        svgPath("M -18 -18 L 18 -18 L 3 2 L 3 22 L -3 19 L -3 2 Z", {
          fill: white,
          stroke: ink,
          strokeWidth: 1.8,
        }),
      ];

    case "burner":
      return [
        svgPath("M 0 -22 Q 6 -13 0 -7 Q -6 -13 0 -22 Z", {
          fill: accentFill,
          stroke: FIGURE_COLORS.accent,
          strokeWidth: 1.4,
        }),
        `<rect x="-4" y="-7" width="8" height="8" fill="${blockFill}" stroke="${ink}" stroke-width="1.5"/>`,
        svgPolygon(
          [
            { x: -13, y: 1 },
            { x: 13, y: 1 },
            { x: 18, y: 18 },
            { x: -18, y: 18 },
          ],
          { fill: white, stroke: ink, strokeWidth: 1.8 },
        ),
      ];

    case "test_tube":
      return [
        svgPath("M -7 2 L -7 14 A 7 7 0 0 0 7 14 L 7 2 Z", { fill: accentFill, stroke: "none" }),
        svgLine(-7, 2, 7, 2, { stroke: FIGURE_COLORS.accent, strokeWidth: 1.2 }),
        svgPath("M -9 -22 L -7 -20 L -7 14 A 7 7 0 0 0 7 14 L 7 -20 L 9 -22", {
          stroke: ink,
          strokeWidth: 1.8,
        }),
      ];

    case "gas_jar":
      return [
        svgLine(-16, -21, 16, -21, { stroke: muted, strokeWidth: 2 }),
        svgPath("M -12 -19 L -12 -14 L -16 -10 L -16 20 L 16 20 L 16 -10 L 12 -14 L 12 -19", {
          fill: white,
          stroke: ink,
          strokeWidth: 1.8,
        }),
      ];

    default:
      return assertNever(part);
  }
}

function renderPrimitive(
  prim: Readonly<CustomPrimitive>,
  mapper: CoordinateMapper,
  body: string[],
  warnings: string[],
): void {
  switch (prim.kind) {
    case "point": {
      const pt = mapper.toSvg(prim.x, prim.y);
      const style =
        prim.style === "open"
          ? { fill: FIGURE_COLORS.white, stroke: FIGURE_COLORS.accent, strokeWidth: 2 }
          : { fill: FIGURE_COLORS.ink, stroke: FIGURE_COLORS.white, strokeWidth: 1.2 };
      body.push(svgCircle(pt.x, pt.y, 3.8, style));
      if (prim.label !== undefined) {
        body.push(clampedLabel(pt.x + 10, pt.y - 10, prim.label, { anchor: "start" }));
      }
      break;
    }

    case "segment": {
      const p1 = mapper.toSvg(prim.from[0], prim.from[1]);
      const p2 = mapper.toSvg(prim.to[0], prim.to[1]);
      const delta = vecSub(p2, p1);
      const dist = vecLen(delta);
      if (dist < 1e-3) {
        warnings.push("存在零长度线段，已跳过绘制");
        break;
      }
      const stroke = prim.emphasize === true ? FIGURE_COLORS.accent : FIGURE_COLORS.ink;
      const strokeWidth = prim.emphasize === true ? 2.4 : 1.6;
      const dashArray = prim.dashed === true ? "5 4" : undefined;
      const style = {
        stroke,
        strokeWidth,
        ...(dashArray === undefined ? {} : { dashArray }),
      };

      const arrow = prim.arrow ?? "none";
      if (arrow === "none") {
        body.push(svgLine(p1.x, p1.y, p2.x, p2.y, style));
      } else if (arrow === "end") {
        body.push(...svgArrow(p1, p2, { ...style, headLength: 8.5, headHalfWidth: 3.6 }));
      } else {
        const dir = vecScale(delta, 1 / dist);
        const headLen = Math.min(8.5, dist * 0.35);
        const startShaft = vecAdd(p1, vecScale(dir, headLen * 0.8));
        const endShaft = vecSub(p2, vecScale(dir, headLen * 0.8));
        body.push(svgLine(startShaft.x, startShaft.y, endShaft.x, endShaft.y, style));
        body.push(svgArrowhead(p2, dir, stroke, headLen, 3.6));
        body.push(svgArrowhead(p1, vecScale(dir, -1), stroke, headLen, 3.6));
      }

      if (prim.label !== undefined) {
        const mid = vecScale(vecAdd(p1, p2), 0.5);
        const perp = vecUnit(vecPerp(delta));
        const normal = perp.y > 0 ? vecScale(perp, -1) : perp;
        const labelPos = vecAdd(mid, vecScale(normal, 12));
        body.push(clampedLabel(labelPos.x, labelPos.y, prim.label, { fill: stroke }));
      }
      break;
    }

    case "polyline": {
      const pts = prim.points.map((pt) => mapper.toSvg(pt[0], pt[1]));
      const fill = resolveFill(prim.fill);
      const dashArray = prim.dashed === true ? "5 4" : undefined;
      if (prim.closed === true) {
        body.push(
          svgPolygon(pts, {
            fill,
            stroke: FIGURE_COLORS.ink,
            strokeWidth: 1.8,
            ...(dashArray === undefined ? {} : { dashArray }),
          }),
        );
      } else {
        if (fill !== "none" && pts.length >= 3) {
          body.push(svgPolygon(pts, { fill, stroke: "none" }));
        }
        body.push(
          svgPolyline(pts, {
            stroke: FIGURE_COLORS.ink,
            strokeWidth: 1.8,
            ...(dashArray === undefined ? {} : { dashArray }),
          }),
        );
      }

      if (prim.label !== undefined && pts.length > 0) {
        let sumX = 0;
        let sumY = 0;
        for (const pt of pts) {
          sumX += pt.x;
          sumY += pt.y;
        }
        body.push(clampedLabel(sumX / pts.length, sumY / pts.length - 8, prim.label));
      }
      break;
    }

    case "circle": {
      const center = mapper.toSvg(prim.cx, prim.cy);
      const rx = clamp(Math.max(0.5, prim.r * mapper.scaleX), 0.5, MAX_SVG_COORD);
      const ry = clamp(Math.max(0.5, prim.r * mapper.scaleY), 0.5, MAX_SVG_COORD);
      const fill = prim.fill === "light" ? FIGURE_COLORS.accentFill : "none";
      const dashAttr = prim.dashed === true ? ' stroke-dasharray="5 4"' : "";

      if (Math.abs(rx - ry) < 0.5) {
        body.push(
          `<circle cx="${fmt(center.x)}" cy="${fmt(center.y)}" r="${fmt(rx)}" fill="${fill}" stroke="${FIGURE_COLORS.ink}" stroke-width="1.8"${dashAttr}/>`,
        );
      } else {
        body.push(
          `<ellipse cx="${fmt(center.x)}" cy="${fmt(center.y)}" rx="${fmt(rx)}" ry="${fmt(ry)}" fill="${fill}" stroke="${FIGURE_COLORS.ink}" stroke-width="1.8"${dashAttr}/>`,
        );
      }

      if (prim.label !== undefined) {
        body.push(clampedLabel(center.x, center.y - ry - 10, prim.label));
      }
      break;
    }

    case "arc": {
      const spanDeg = prim.endDeg - prim.startDeg;
      const steps = Math.max(12, Math.min(72, Math.ceil(Math.abs(spanDeg) / 5)));
      const pts: Point2D[] = [];
      for (let i = 0; i <= steps; i += 1) {
        const deg = prim.startDeg + (spanDeg * i) / steps;
        const rad = (deg * Math.PI) / 180;
        const lx = prim.cx + prim.r * Math.cos(rad);
        const ly = prim.cy + prim.r * Math.sin(rad);
        pts.push(mapper.toSvg(lx, ly));
      }
      const dashArray = prim.dashed === true ? "5 4" : undefined;
      body.push(
        svgPolyline(pts, {
          stroke: FIGURE_COLORS.ink,
          strokeWidth: 1.8,
          ...(dashArray === undefined ? {} : { dashArray }),
        }),
      );
      if (prim.label !== undefined) {
        const midRad = (((prim.startDeg + prim.endDeg) / 2) * Math.PI) / 180;
        const lp = mapper.toSvg(
          prim.cx + prim.r * 1.18 * Math.cos(midRad),
          prim.cy + prim.r * 1.18 * Math.sin(midRad),
        );
        body.push(clampedLabel(lp.x, lp.y, prim.label));
      }
      break;
    }

    case "curve": {
      const ySpan = Math.max(1, mapper.yMax - mapper.yMin);
      const yLo = mapper.yMin - ySpan * 2.5;
      const yHi = mapper.yMax + ySpan * 2.5;
      const maxJumpY = ySpan * 1.8;

      const runs: Point2D[][] = [];
      let current: Point2D[] = [];
      let prevLogicalY: number | null = null;

      for (let i = 0; i <= CURVE_SAMPLES; i += 1) {
        const x = prim.xStart + ((prim.xEnd - prim.xStart) * i) / CURVE_SAMPLES;
        const y = evalCurve(prim.expr, x, prim.a, prim.b, prim.c);
        if (y === null || y < yLo || y > yHi) {
          if (current.length >= 2) runs.push(current);
          current = [];
          prevLogicalY = null;
          continue;
        }
        if (prevLogicalY !== null && Math.abs(y - prevLogicalY) > maxJumpY) {
          if (current.length >= 2) runs.push(current);
          current = [];
        }
        current.push(mapper.toSvg(x, y));
        prevLogicalY = y;
      }
      if (current.length >= 2) runs.push(current);

      const dashArray = prim.dashed === true ? "5 4" : undefined;
      if (runs.length > 0) {
        const pathCommands: string[] = [];
        for (const run of runs) {
          const first = run[0];
          if (first === undefined) continue;
          let prevX = fmt(first.x);
          let prevY = fmt(first.y);
          pathCommands.push(`M ${prevX} ${prevY}`);
          for (let j = 1; j < run.length; j += 1) {
            const pt = run[j];
            if (pt === undefined) continue;
            const curX = fmt(pt.x);
            const curY = fmt(pt.y);
            if (curX === prevX && curY === prevY) continue;
            pathCommands.push(`L ${curX} ${curY}`);
            prevX = curX;
            prevY = curY;
          }
        }
        if (pathCommands.length > 0) {
          body.push(
            svgPath(pathCommands.join(" "), {
              stroke: FIGURE_COLORS.accent,
              strokeWidth: 2.2,
              clipPath: PLOT_CLIP_ID,
              ...(dashArray === undefined ? {} : { dashArray }),
            }),
          );
        }
      }

      if (prim.label !== undefined) {
        let anchorPt: Point2D | undefined;
        for (let r = runs.length - 1; r >= 0 && anchorPt === undefined; r -= 1) {
          const run = runs[r];
          if (run === undefined) continue;
          for (let j = run.length - 1; j >= 0; j -= 1) {
            const pt = run[j];
            if (
              pt !== undefined &&
              pt.x >= mapper.plotLeft + 10 &&
              pt.x <= mapper.plotRight - 10 &&
              pt.y >= mapper.plotTop + 10 &&
              pt.y <= mapper.plotBottom - 10
            ) {
              anchorPt = pt;
              break;
            }
          }
        }
        if (anchorPt !== undefined) {
          body.push(
            clampedLabel(anchorPt.x - 6, anchorPt.y - 12, prim.label, {
              fill: FIGURE_COLORS.accent,
              anchor: anchorPt.x > mapper.plotRight - 70 ? "end" : "start",
            }),
          );
        }
      }
      break;
    }

    case "rect": {
      const sw = clamp(Math.max(1, prim.width * mapper.scaleX), 1, MAX_SVG_COORD);
      const sh = clamp(Math.max(1, prim.height * mapper.scaleY), 1, MAX_SVG_COORD);
      const topLeft =
        mapper.system === "cartesian"
          ? mapper.toSvg(prim.x, prim.y + prim.height)
          : mapper.toSvg(prim.x, prim.y);
      const cx = topLeft.x + sw / 2;
      const cy = topLeft.y + sh / 2;
      const fill = resolveFill(prim.fill);
      const dashAttr = prim.dashed === true ? ' stroke-dasharray="5 4"' : "";
      const rotateAttr =
        prim.rotateDeg !== undefined && Math.abs(prim.rotateDeg) > 1e-6
          ? ` transform="rotate(${fmt(prim.rotateDeg)} ${fmt(cx)} ${fmt(cy)})"`
          : "";

      body.push(
        `<rect x="${fmt(topLeft.x)}" y="${fmt(topLeft.y)}" width="${fmt(sw)}" height="${fmt(sh)}" fill="${fill}" stroke="${FIGURE_COLORS.ink}" stroke-width="1.8"${dashAttr}${rotateAttr}/>`,
      );
      if (prim.label !== undefined) {
        const labelY = sh >= 22 ? cy : topLeft.y - 10;
        body.push(clampedLabel(cx, labelY, prim.label));
      }
      break;
    }

    case "angle_mark": {
      const v = mapper.toSvg(prim.vertex[0], prim.vertex[1]);
      const p1 = mapper.toSvg(prim.arm1[0], prim.arm1[1]);
      const p2 = mapper.toSvg(prim.arm2[0], prim.arm2[1]);
      const d1 = vecSub(p1, v);
      const d2 = vecSub(p2, v);
      if (vecLen(d1) < 1e-3 || vecLen(d2) < 1e-3) {
        warnings.push("角标记存在重合顶点与边端点，已跳过");
        break;
      }
      const u1 = vecUnit(d1);
      const u2 = vecUnit(d2);

      if (prim.rightAngle === true) {
        body.push(svgRightAngleMark(v, u1, u2, 11, FIGURE_COLORS.accent));
      } else {
        const a1 = Math.atan2(u1.y, u1.x);
        let delta = Math.atan2(u2.y, u2.x) - a1;
        while (delta <= -Math.PI) delta += Math.PI * 2;
        while (delta > Math.PI) delta -= Math.PI * 2;
        const arcR = 16;
        const steps = 16;
        const arcPts: Point2D[] = [];
        for (let i = 0; i <= steps; i += 1) {
          const ang = a1 + (delta * i) / steps;
          arcPts.push({
            x: v.x + arcR * Math.cos(ang),
            y: v.y + arcR * Math.sin(ang),
          });
        }
        body.push(svgPolyline(arcPts, { stroke: FIGURE_COLORS.accent, strokeWidth: 1.4 }));
      }

      if (prim.label !== undefined) {
        const bisectorSum = vecAdd(u1, u2);
        const bisector = vecLen(bisectorSum) < 1e-4 ? vecPerp(u1) : vecUnit(bisectorSum);
        const labelPos = vecAdd(v, vecScale(bisector, 26));
        body.push(clampedLabel(labelPos.x, labelPos.y, prim.label, { fill: FIGURE_COLORS.accent, fontSize: 11 }));
      }
      break;
    }

    case "component": {
      const pos = mapper.toSvg(prim.x, prim.y);
      const scale = prim.scale ?? 1;
      const rotateDeg = prim.rotateDeg ?? 0;
      const transforms = [`translate(${fmt(pos.x)} ${fmt(pos.y)})`];
      if (Math.abs(rotateDeg) > 1e-6) transforms.push(`rotate(${fmt(rotateDeg)})`);
      if (Math.abs(scale - 1) > 1e-6) transforms.push(`scale(${fmt(scale)})`);
      const inner = renderComponentLocal(prim.part).join("\n");
      body.push(`<g transform="${transforms.join(" ")}">\n${inner}\n</g>`);

      if (prim.label !== undefined) {
        const offsetY = 26 * scale;
        const labelY = pos.y + offsetY > FIGURE_HEIGHT - 12 ? pos.y - offsetY : pos.y + offsetY;
        body.push(clampedLabel(pos.x, labelY, prim.label, { fontSize: 11.5 }));
      }
      break;
    }

    case "note": {
      const pos = mapper.toSvg(prim.x, prim.y);
      body.push(
        clampedLabel(pos.x, pos.y, prim.text, {
          fontSize: 12,
          fontWeight: "600",
          fill: FIGURE_COLORS.ink,
          anchor: prim.align ?? "middle",
        }),
      );
      break;
    }

    default:
      return assertNever(prim);
  }
}

export function renderCustom(spec: Readonly<CustomFigureSpec>): FigureRenderOutput {
  const warnings: string[] = [];
  const mapper = buildMapper(spec);
  const defs: string[] = [];
  const body: string[] = [];

  const needsHatch = spec.primitives.some(
    (prim) => (prim.kind === "polyline" || prim.kind === "rect") && prim.fill === "hatch",
  );
  if (needsHatch) {
    defs.push(
      `<pattern id="${HATCH_PATTERN_ID}" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">` +
        `<line x1="0" y1="0" x2="0" y2="8" stroke="${FIGURE_COLORS.grid}" stroke-width="1.6"/>` +
        "</pattern>",
    );
  }

  const needsClip = spec.primitives.some((prim) => prim.kind === "curve");
  if (needsClip) {
    defs.push(
      `<clipPath id="${PLOT_CLIP_ID}"><rect x="${fmt(mapper.plotLeft)}" y="${fmt(mapper.plotTop)}" width="${fmt(mapper.plotRight - mapper.plotLeft)}" height="${fmt(mapper.plotBottom - mapper.plotTop)}"/></clipPath>`,
    );
  }

  if (spec.title !== undefined && spec.title.length > 0) {
    body.push(
      svgText(FIGURE_WIDTH / 2, 14, spec.title, {
        fontSize: 12.5,
        fontWeight: "700",
        fill: FIGURE_COLORS.ink,
        anchor: "middle",
        halo: true,
      }),
    );
  }

  if (spec.coordinateSystem === "cartesian") {
    drawCartesianGridAndAxes(body, spec, mapper);
  }

  for (const prim of spec.primitives) {
    renderPrimitive(prim, mapper, body, warnings);
  }

  return {
    svg: svgDocument(body, defs),
    width: FIGURE_WIDTH,
    height: FIGURE_HEIGHT,
    warnings,
  };
}
