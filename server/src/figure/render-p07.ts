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

import { motionViewport, type P07FigureSpec } from "@intentform/schema";

import { plotLabels, ticks } from "./cartesian.ts";
import {
  clamp,
  FIGURE_COLORS,
  FIGURE_HEIGHT,
  FIGURE_WIDTH,
  fmt,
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

function classifySegment(
  graphType: P07FigureSpec["graphType"],
  y1: number,
  y2: number,
): string {
  const dy = y2 - y1;
  if (graphType === "v-t") {
    if (dy === 0) {
      return y1 === 0 ? "静止" : "匀速";
    }
    if (y1 >= 0 && y2 >= 0) {
      return dy > 0 ? "匀加速" : "匀减速";
    }
    if (y1 <= 0 && y2 <= 0) {
      return dy < 0 ? "反向加速" : "反向减速";
    }
    return "先减速后反向加速";
  }
  // x-t
  if (dy === 0) return "静止";
  return dy > 0 ? "正向匀速" : "反向匀速";
}

export function renderP07(spec: Readonly<P07FigureSpec>): FigureRenderOutput {
  const warnings: string[] = [];
  const sortedPoints = [...spec.points].sort((a, b) => a[0] - b[0]);

  const { tMax, yMin, yMax } = motionViewport(sortedPoints);
  const tMin = 0;
  const labels = plotLabels();
  const tSpan = tMax - tMin;
  const ySpan = yMax - yMin;

  const toSvgX = (t: number): number => PLOT_LEFT + ((t - tMin) / tSpan) * PLOT_WIDTH;
  const toSvgY = (v: number): number => PLOT_BOTTOM - ((v - yMin) / ySpan) * PLOT_HEIGHT;

  const defs: string[] = [
    `<clipPath id="p07-clip"><rect x="${fmt(PLOT_LEFT)}" y="${fmt(PLOT_TOP)}" width="${fmt(PLOT_WIDTH)}" height="${fmt(PLOT_HEIGHT)}"/></clipPath>`,
    `<pattern id="p07-area-hatch" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="8" stroke="${FIGURE_COLORS.accent}" stroke-width="1" opacity="0.35"/></pattern>`,
  ];
  const body: string[] = [];

  // 次要刻度淡化；折点在横纵两轴的投影优先，防止学生只能从示意图猜数。
  const tTicks = ticks(tMin, tMax, 7);
  const yTicks = ticks(yMin, yMax, 6);
  for (const t of tTicks) {
    const x = toSvgX(t);
    body.push(svgLine(x, PLOT_TOP, x, PLOT_BOTTOM, { stroke: FIGURE_COLORS.grid, strokeWidth: 0.6, opacity: 0.65 }));
  }
  for (const v of yTicks) {
    const y = toSvgY(v);
    body.push(svgLine(PLOT_LEFT, y, PLOT_RIGHT, y, { stroke: FIGURE_COLORS.grid, strokeWidth: 0.6, opacity: 0.65 }));
  }

  // 2. 可选面积阴影（在折线与坐标轴下方绘制，正负穿越自动拆分）
  const zeroY = toSvgY(0);
  if (spec.showArea && spec.graphType === "x-t") warnings.push("位置时间图的面积不代表位移，未绘制阴影");
  if (spec.showArea && spec.graphType === "v-t") {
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

  labels.label("O", [[yAxisX - 12, zeroY + 15]], { fontStyle: "italic" });
  labels.reserve(PLOT_RIGHT + 4, zeroY + 14, 13);
  const svgPts: Point2D[] = sortedPoints.map(([t, v]) => ({ x: toSvgX(t), y: toSvgY(v) }));
  for (const p of svgPts) labels.reserve(p.x, p.y, 5);
  function scaleLabels(values: number[], key: number[], horizontal: boolean): void {
    const positions: number[] = [];
    for (const value of new Set([...key, ...values])) {
      if (value === 0) continue;
      const pos = horizontal ? toSvgX(value) : toSvgY(value);
      const important = key.includes(value);
      if (positions.some(prev => Math.abs(pos-prev) < (important ? 3 : 18))) continue;
      const style = { fontSize: 12, fill: important ? FIGURE_COLORS.ink : FIGURE_COLORS.muted };
      const text = String(value);
      const dx = Math.max(16, text.length * 3.9 + 12);
      const placed = horizontal
        ? labels.label(text, [[pos,zeroY+16],[pos,zeroY-16]], style)
        : labels.label(text, [[yAxisX-dx,pos],[yAxisX+dx,pos]], style);
      if (placed) {
        positions.push(pos);
        body.push(horizontal
          ? svgLine(pos,zeroY,pos,zeroY-4,{strokeWidth:1})
          : svgLine(yAxisX,pos,yAxisX+4,pos,{strokeWidth:1}));
      }
    }
  }
  scaleLabels(tTicks, sortedPoints.map(p => p[0]), true);
  scaleLabels(yTicks, sortedPoints.map(p => p[1]), false);
  const projection = { stroke: FIGURE_COLORS.muted, strokeWidth: 1, dashArray: "4 4", opacity: 0.8 };
  for (const p of svgPts) {
    if (Math.abs(p.y - zeroY) < 1 || Math.abs(p.x - yAxisX) < 1) continue;
    body.push(svgLine(p.x, p.y, p.x, zeroY, projection));
    body.push(svgLine(p.x, p.y, yAxisX, p.y, projection));
  }

  // 4. 实心点代表已知时刻的值。避免把阶段交接误读成空心端点。
  body.push(
    svgPolyline(svgPts, {
      stroke: FIGURE_COLORS.ink,
      strokeWidth: 2.3,
      clipPath: "p07-clip",
    }),
  );

  for (const p of svgPts) {
    body.push(svgCircle(p.x, p.y, 3.4, { fill: FIGURE_COLORS.ink }));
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
      if (!labels.label(tag, [[lx, ly], [midX, midY + 22], [midX, midY - 22]], { fontWeight: "600" })) {
        warnings.push("阶段标注过密，请增大相邻折点的时间间隔");
      }
    }
  }
  const lastSvg = svgPts.at(-1);
  if (spec.seriesLabel && lastSvg && !/^[vx]\(t\)$/u.test(spec.seriesLabel)) {
    labels.near(lastSvg.x, lastSvg.y, spec.seriesLabel);
  }
  body.push(...labels.lines);
  return {
    svg: svgDocument(body, defs),
    width: FIGURE_WIDTH,
    height: FIGURE_HEIGHT,
    warnings,
  };
}
