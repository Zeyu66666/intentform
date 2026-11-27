/**
 * P07：运动图像（x-t / v-t）确定性 SVG 渲染器。
 *
 * 特性：
 * - 带时间单位（timeUnit）与纵轴单位（valueUnit）的直角坐标系、网格与整洁刻度
 * - 支持正负纵轴数值与自动包含零轴
 * - 分段折线与折点标记
 * - 可选 `showArea`（v-t 曲线与时间轴围成面积斜线/浅灰填充，正负穿越自动拆分避免扭结）
 * - 可选 `annotateSegments`（自动标注匀速/加速/减速/静止等运动阶段）与 `seriesLabel`
 */

import type { P07FigureSpec } from "@intentform/schema";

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
  svgPolygon,
  svgPolyline,
  svgText,
  vecPerp,
  vecSub,
  vecUnit,
  type FigureRenderOutput,
  type Point2D,
} from "./svg-primitives.ts";

const PLOT_LEFT = 64;
const PLOT_RIGHT = 504;
const PLOT_TOP = 36;
const PLOT_BOTTOM = 290;
const PLOT_WIDTH = PLOT_RIGHT - PLOT_LEFT;
const PLOT_HEIGHT = PLOT_BOTTOM - PLOT_TOP;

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

function classifySegment(
  graphType: P07FigureSpec["graphType"],
  y1: number,
  y2: number,
): string {
  const dy = y2 - y1;
  if (graphType === "v-t") {
    if (Math.abs(dy) < 1e-6) {
      return Math.abs(y1) < 1e-6 ? "静止" : "匀速";
    }
    if (y1 >= 0 && y2 >= 0) {
      return dy > 0 ? "匀加速" : "匀减速";
    }
    if (y1 <= 0 && y2 <= 0) {
      return dy < 0 ? "反向加速" : "反向减速";
    }
    return dy > 0 ? "正加速度" : "负加速度";
  }
  // x-t
  if (Math.abs(dy) < 1e-6) return "静止";
  return dy > 0 ? "正向匀速" : "反向匀速";
}

export function renderP07(spec: Readonly<P07FigureSpec>): FigureRenderOutput {
  const warnings: string[] = [];
  const sortedPoints = [...spec.points].sort((a, b) => a[0] - b[0]);

  const firstPt = sortedPoints[0];
  const lastPt = sortedPoints[sortedPoints.length - 1];
  const rawTMin = firstPt !== undefined ? firstPt[0] : 0;
  const rawTMax = lastPt !== undefined ? lastPt[0] : 10;

  let tMin = rawTMin > 0 && rawTMin <= (rawTMax - rawTMin) * 0.6 ? 0 : Math.min(0, rawTMin);
  let tMax = rawTMax;
  if (tMax <= tMin) {
    warnings.push("时间坐标跨度为零，已自动扩展横轴范围");
    tMax = tMin + 5;
  }
  const tPad = (tMax - tMin) * 0.08;
  tMax += tPad;
  if (tMin > 0) tMin = 0;

  let rawYMin = 0;
  let rawYMax = 0;
  for (const pt of sortedPoints) {
    if (pt[1] < rawYMin) rawYMin = pt[1];
    if (pt[1] > rawYMax) rawYMax = pt[1];
  }
  if (Math.abs(rawYMax - rawYMin) < 1e-6) {
    const expand = Math.max(2, Math.abs(rawYMax) * 0.4);
    rawYMin = Math.min(0, rawYMin - expand);
    rawYMax = Math.max(expand, rawYMax + expand);
  }
  const yRawSpan = Math.max(1, rawYMax - rawYMin);
  const yMin = rawYMin < 0 ? rawYMin - yRawSpan * 0.16 : 0;
  const yMax = rawYMax > 0 ? rawYMax + yRawSpan * 0.16 : yRawSpan * 0.2;

  const tSpan = tMax - tMin;
  const ySpan = yMax - yMin;

  const toSvgX = (t: number): number => PLOT_LEFT + ((t - tMin) / tSpan) * PLOT_WIDTH;
  const toSvgY = (v: number): number => PLOT_BOTTOM - ((v - yMin) / ySpan) * PLOT_HEIGHT;

  const defs: string[] = [
    `<clipPath id="p07-clip"><rect x="${fmt(PLOT_LEFT)}" y="${fmt(PLOT_TOP)}" width="${fmt(PLOT_WIDTH)}" height="${fmt(PLOT_HEIGHT)}"/></clipPath>`,
    `<pattern id="p07-area-hatch" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="8" stroke="${FIGURE_COLORS.accent}" stroke-width="1" opacity="0.35"/></pattern>`,
  ];
  const body: string[] = [];

  // 1. 网格线与外框
  const tStep = niceStep(tSpan, 7);
  const yStep = niceStep(ySpan, 6);
  const tTicks = generateTicks(tMin, tMax - tPad * 0.2, tStep);
  const yTicks = generateTicks(yMin, yMax, yStep);

  for (const t of tTicks) {
    const sx = toSvgX(t);
    body.push(svgLine(sx, PLOT_TOP, sx, PLOT_BOTTOM, { stroke: FIGURE_COLORS.grid, strokeWidth: 0.9 }));
  }
  for (const y of yTicks) {
    const sy = toSvgY(y);
    body.push(svgLine(PLOT_LEFT, sy, PLOT_RIGHT, sy, { stroke: FIGURE_COLORS.grid, strokeWidth: 0.9 }));
  }
  body.push(
    `<rect x="${fmt(PLOT_LEFT)}" y="${fmt(PLOT_TOP)}" width="${fmt(PLOT_WIDTH)}" height="${fmt(PLOT_HEIGHT)}" fill="none" stroke="${FIGURE_COLORS.grid}" stroke-width="1"/>`,
  );

  // 2. 可选面积阴影（在折线与坐标轴下方绘制，正负穿越自动拆分）
  const zeroY = toSvgY(0);
  if (spec.showArea === true) {
    if (spec.graphType === "x-t") {
      warnings.push("x-t 图像下方阴影面积不代表位移，已按请求绘制参考填充");
    }
    for (let i = 0; i < sortedPoints.length - 1; i += 1) {
      const p1 = sortedPoints[i];
      const p2 = sortedPoints[i + 1];
      if (p1 === undefined || p2 === undefined) continue;
      const [t1, v1] = p1;
      const [t2, v2] = p2;
      const crossesZero = (v1 > 0 && v2 < 0) || (v1 < 0 && v2 > 0);

      const drawTrapezoid = (ta: number, va: number, tb: number, vb: number): void => {
        const poly: readonly Point2D[] = [
          { x: toSvgX(ta), y: zeroY },
          { x: toSvgX(ta), y: toSvgY(va) },
          { x: toSvgX(tb), y: toSvgY(vb) },
          { x: toSvgX(tb), y: zeroY },
        ];
        body.push(svgPolygon(poly, { fill: FIGURE_COLORS.accentFill, opacity: 0.85 }));
        body.push(svgPolygon(poly, { fill: "url(#p07-area-hatch)" }));
      };

      if (crossesZero && Math.abs(v2 - v1) > 1e-9) {
        const tZero = t1 + ((0 - v1) / (v2 - v1)) * (t2 - t1);
        drawTrapezoid(t1, v1, tZero, 0);
        drawTrapezoid(tZero, 0, t2, v2);
      } else {
        drawTrapezoid(t1, v1, t2, v2);
      }
    }
  }

  // 3. 坐标轴与单位标签
  const yAxisX = toSvgX(0);
  const timeUnit = spec.timeUnit ?? "s";
  const valueUnit = spec.valueUnit ?? (spec.graphType === "x-t" ? "m" : "m/s");
  const valueSym = spec.graphType === "x-t" ? "x" : "v";

  body.push(
    ...svgArrow(
      { x: PLOT_LEFT - 4, y: zeroY },
      { x: PLOT_RIGHT + 18, y: zeroY },
      { stroke: FIGURE_COLORS.ink, strokeWidth: 1.7, headLength: 8, headHalfWidth: 3.6 },
    ),
  );
  body.push(
    svgText(PLOT_RIGHT + 20, zeroY + 14, `t/${timeUnit}`, {
      fontSize: 12,
      fontStyle: "italic",
      fontWeight: "600",
      fill: FIGURE_COLORS.ink,
      anchor: "end",
      halo: true,
    }),
  );

  body.push(
    ...svgArrow(
      { x: yAxisX, y: PLOT_BOTTOM + 6 },
      { x: yAxisX, y: PLOT_TOP - 16 },
      { stroke: FIGURE_COLORS.ink, strokeWidth: 1.7, headLength: 8, headHalfWidth: 3.6 },
    ),
  );
  body.push(
    svgText(yAxisX + 10, PLOT_TOP - 16, `${valueSym}/(${valueUnit})`, {
      fontSize: 12,
      fontStyle: "italic",
      fontWeight: "600",
      fill: FIGURE_COLORS.ink,
      anchor: "start",
      halo: true,
    }),
  );

  // 刻度与数字
  for (const t of tTicks) {
    if (Math.abs(t) < 1e-9) continue;
    const sx = toSvgX(t);
    body.push(svgLine(sx, zeroY - 3, sx, zeroY + 3, { stroke: FIGURE_COLORS.ink, strokeWidth: 1.2 }));
    const labelY = zeroY + 16 > FIGURE_HEIGHT - 10 ? zeroY - 13 : zeroY + 16;
    body.push(svgText(sx, labelY, fmtNum(t), { fontSize: 11, fill: FIGURE_COLORS.muted, halo: true }));
  }
  for (const y of yTicks) {
    if (Math.abs(y) < 1e-9) continue;
    const sy = toSvgY(y);
    body.push(svgLine(yAxisX - 3, sy, yAxisX + 3, sy, { stroke: FIGURE_COLORS.ink, strokeWidth: 1.2 }));
    body.push(svgText(yAxisX - 10, sy, fmtNum(y), { fontSize: 11, fill: FIGURE_COLORS.muted, anchor: "end", halo: true }));
  }
  body.push(
    svgText(yAxisX - 10, zeroY + 14, "O", {
      fontSize: 12,
      fontStyle: "italic",
      fill: FIGURE_COLORS.ink,
      anchor: "end",
      halo: true,
    }),
  );

  // 4. 分段折线与折点
  const svgPts: Point2D[] = sortedPoints.map(([t, v]) => ({ x: toSvgX(t), y: toSvgY(v) }));
  body.push(
    svgPolyline(svgPts, {
      stroke: FIGURE_COLORS.accent,
      strokeWidth: 2.5,
      clipPath: "p07-clip",
    }),
  );

  for (let i = 0; i < sortedPoints.length; i += 1) {
    const pt = sortedPoints[i];
    const spt = svgPts[i];
    if (pt === undefined || spt === undefined) continue;
    // 关键折点虚线投影到 t 轴（非起点且非落在 t 轴上）
    if (i > 0 && Math.abs(pt[1]) > 1e-6) {
      body.push(
        svgLine(spt.x, spt.y, spt.x, zeroY, {
          stroke: FIGURE_COLORS.muted,
          strokeWidth: 1,
          dashArray: "3 3",
          opacity: 0.7,
        }),
      );
    }
    body.push(
      svgCircle(spt.x, spt.y, 3.8, {
        fill: FIGURE_COLORS.white,
        stroke: FIGURE_COLORS.accent,
        strokeWidth: 2,
      }),
    );
  }

  // 5. 可选分段标签
  if (spec.annotateSegments === true) {
    for (let i = 0; i < sortedPoints.length - 1; i += 1) {
      const p1 = sortedPoints[i];
      const p2 = sortedPoints[i + 1];
      const s1 = svgPts[i];
      const s2 = svgPts[i + 1];
      if (p1 === undefined || p2 === undefined || s1 === undefined || s2 === undefined) continue;
      const tag = classifySegment(spec.graphType, p1[1], p2[1]);
      const midX = (s1.x + s2.x) / 2;
      const midY = (s1.y + s2.y) / 2;
      const segUnit = vecUnit(vecSub(s2, s1));
      const normal = vecPerp(segUnit);
      // 尽量偏向线段上方放置标签
      const upSign = normal.y <= 0 ? 1 : -1;
      const lx = clamp(midX + normal.x * upSign * 14, PLOT_LEFT + 28, PLOT_RIGHT - 28);
      const ly = clamp(midY + normal.y * upSign * 14, PLOT_TOP + 14, PLOT_BOTTOM - 14);
      body.push(
        svgText(lx, ly, tag, {
          fontSize: 11,
          fontWeight: "600",
          fill: FIGURE_COLORS.ink,
          halo: true,
        }),
      );
    }
  }

  // 6. 可选图线名称
  if (spec.seriesLabel !== undefined) {
    const lastSvg = svgPts[svgPts.length - 1] ?? { x: PLOT_RIGHT - 40, y: PLOT_TOP + 20 };
    const lx = clamp(lastSvg.x - 6, PLOT_LEFT + 44, PLOT_RIGHT - 16);
    const ly = clamp(lastSvg.y - 16, PLOT_TOP + 14, PLOT_BOTTOM - 16);
    body.push(
      svgText(lx, ly, spec.seriesLabel, {
        fontSize: 12,
        fontWeight: "700",
        fill: FIGURE_COLORS.accent,
        anchor: "end",
        halo: true,
      }),
    );
  }

  return {
    svg: svgDocument(body, defs),
    width: FIGURE_WIDTH,
    height: FIGURE_HEIGHT,
    warnings,
  };
}
