/** 确定性二次函数图。点、辅助线和坐标文字分别控制。 */
import type { M01FigureSpec } from "@intentform/schema";
import { autoVerticalRange, cartesian } from "./cartesian.ts";
import {
  clamp, FIGURE_COLORS, FIGURE_HEIGHT, FIGURE_WIDTH, svgCircle, svgDocument,
  svgLine, svgPolyline, type FigureRenderOutput,
} from "./svg-primitives.ts";

const SAMPLES = 240;
function display(value: number): string {
  const rounded = Number(value.toPrecision(6));
  return Math.abs(rounded - value) > 1e-10 ? "≈" + String(rounded) : String(rounded);
}

export function renderM01(spec: Readonly<M01FigureSpec>): FigureRenderOutput {
  const warnings: string[] = [];
  const { a, b, c, xMin, xMax } = spec;
  const f = (x: number): number => (a * x + b) * x + c;
  const vx = -b / (2 * a);
  const vy = f(vx);
  const visibleX = (x: number): boolean => x >= xMin && x <= xMax;
  const values = [f(xMin), f(xMax)];
  if (visibleX(vx)) values.push(vy);
  const points = spec.highlightPoints ?? [];
  const { yMin, yMax } = autoVerticalRange(spec, [...values, ...points.filter(p => visibleX(p.x)).map(p => p.y)]);
  const visible = (x: number, y: number): boolean => visibleX(x) && y >= yMin && y <= yMax;
  const plot = cartesian({ xMin, xMax, yMin, yMax }, "m01-clip");
  const { sx, sy, body, defs, labels } = plot;
  const annotate = spec.showCoordinates !== false;
  const ink = FIGURE_COLORS.ink;

  if (spec.showAxisOfSymmetry && visibleX(vx)) {
    const x = sx(vx);
    body.push(svgLine(x, plot.top, x, plot.bottom, {
      stroke: ink, strokeWidth: 1.15, dashArray: "5 4", clipPath: "m01-clip",
    }));
    if (annotate) {
      const value = display(vx);
      labels.label(value.startsWith("≈") ? "x " + value : "x = " + value,
        [[x + 34, plot.top + 10], [x - 34, plot.top + 10], [x + 34, plot.top + 32]]);
    }
  }
  // 在可见横区间内采样，补入顶点和裁剪交点，避免窄视窗略过极值或折断曲线。
  if (Math.min(...values) > yMax || Math.max(...values) < yMin) {
    warnings.push("曲线位于纵轴显示范围外，请调整范围");
  } else {
    const dx = Math.sqrt(Math.max(0, ((a > 0 ? yMax : yMin) - vy) / a));
    const lo = Math.max(xMin, vx - dx);
    const hi = Math.min(xMax, vx + dx);
    const xs = Array.from({ length: SAMPLES + 1 }, (_, i) => lo + (hi - lo) * (i / SAMPLES));
    if (visibleX(vx)) xs.push(vx);
    const hole = ((a > 0 ? yMin : yMax) - vy) / a;
    if (hole > 0) {
      for (const x of [vx - Math.sqrt(hole), vx + Math.sqrt(hole)]) if (visibleX(x)) xs.push(x);
    }
    const span = yMax - yMin;
    body.push(svgPolyline(xs.sort((a, b) => a - b).map(x => ({
      x: sx(x), y: sy(clamp(f(x), yMin - span, yMax + span)),
    })), { stroke: ink, strokeWidth: 2, clipPath: "m01-clip" }));
  }

  const marks: { x: number; y: number; text: string; direction: number }[] = [];
  function mark(x: number, y: number, direction: number, name?: string): void {
    if (!visible(x, y)) return;
    const px = sx(x);
    const py = sy(y);
    const text = name ?? `(${display(x)}, ${display(y)})`;
    if (marks.some(m => m.text === text && Math.hypot(m.x - px, m.y - py) < 0.5)) return;
    body.push(svgCircle(px, py, name ? 3.1 : 2.8, name
      ? { fill: FIGURE_COLORS.white, stroke: ink, strokeWidth: 1.6 } : { fill: ink }));
    labels.reserve(px, py);
    marks.push({ x: px, y: py, text, direction });
  }
  if (spec.showVertex) {
    if (!visible(vx, vy)) warnings.push("抛物线顶点位于当前视口范围外，未在图内标出");
    else mark(vx, vy, Math.sign(a));
  }
  if (spec.showRoots && plot.hasY) {
    const d = b * b - 4 * a * c;
    const eps = Number.EPSILON * 8 * (Math.abs(b * b) + Math.abs(4 * a * c));
    if (d > eps) {
      const q = -0.5 * (b + (b < 0 ? -1 : 1) * Math.sqrt(d));
      for (const root of [q / a, c / q].sort((l, r) => l - r)) mark(root, 0, -Math.sign(a));
    } else if (Math.abs(d) <= eps && !spec.showVertex) mark(vx, 0, -Math.sign(a));
  }
  if (spec.showYIntercept && plot.hasX) mark(0, c, -1);
  for (const point of points) {
    if (!visible(point.x, point.y)) warnings.push(annotate ? `高亮点 ${point.label} 超出视口范围` : "高亮点超出视口范围");
    else mark(point.x, point.y, -1, point.label);
  }
  if (annotate) {
    for (const m of marks) {
      if (!labels.near(m.x, m.y, m.text, m.direction)) warnings.push("标注过密，已略去重叠文字");
    }
  }
  plot.finish();
  return { svg: svgDocument(body, defs), width: FIGURE_WIDTH, height: FIGURE_HEIGHT, warnings };
}
