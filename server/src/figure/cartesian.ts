/** 数学与运动图共用的等比例线性映射、刻度和文字避让。所有位置以 SVG 视口像素计。 */
import {
  clamp, FIGURE_COLORS, FIGURE_HEIGHT, FIGURE_WIDTH, fmt, niceStep,
  svgArrow, svgLine, svgText, type TextStyle,
} from "./svg-primitives.ts";

const LEFT = 54;
const RIGHT = 524;
const TOP = 30;
const BOTTOM = 303;
const WIDTH = RIGHT - LEFT;
const HEIGHT = BOTTOM - TOP;

interface Range { readonly yMin?: number | undefined; readonly yMax?: number | undefined }
interface Bounds { readonly xMin: number; readonly xMax: number; readonly yMin: number; readonly yMax: number }

/** 单独给定某个边界时保持该边界，用数据跨度扩展另一侧，不能颠倒坐标。 */
export function autoVerticalRange(range: Range, values: readonly number[]): Pick<Bounds, "yMin" | "yMax"> {
  if (range.yMin !== undefined && range.yMax !== undefined) return { yMin: range.yMin, yMax: range.yMax };
  let lo = values.length ? Math.min(...values) : -4;
  let hi = values.length ? Math.max(...values) : 4;
  const span = Math.max(1, hi - lo);
  if (lo > 0 && lo < span * 0.8) lo = 0;
  if (hi < 0 && -hi < span * 0.8) hi = 0;
  const pad = Math.max(0.6, (hi - lo) * 0.15);
  const yMin = range.yMin ?? Math.min(Math.floor(lo - pad), (range.yMax ?? Infinity) - 1);
  return { yMin, yMax: range.yMax ?? Math.max(Math.ceil(hi + pad), yMin + 1) };
}

/** 只迭代有限次，窄视口与浮点舍入也不能令步进停在同一点。 */
export function ticks(min: number, max: number, target: number): number[] {
  const step = niceStep(max - min, target);
  if (!(step > 0) || !Number.isFinite(step)) return [];
  const first = Math.ceil(min / step - 1e-10);
  const out: number[] = [];
  for (let i = 0; i < 2 * target + 3; i++) {
    const v = Number(((first + i) * step).toPrecision(12));
    if (v > max + step * 1e-8) break;
    if (v !== 0 && v >= min - step * 1e-8 && v !== out.at(-1)) out.push(v);
  }
  return out;
}

interface Box { x: number; y: number; w: number; h: number }
const intersects = (a: Box, b: Box): boolean =>
  Math.abs(a.x - b.x) < a.w + b.w + 2 && Math.abs(a.y - b.y) < a.h + b.h + 2;

/** 先占用点、轴名与关键标签，再尝试普通刻度。候选全部碰撞时不叠印。 */
export function plotLabels() {
  const boxes: Box[] = [];
  const lines: string[] = [];
  function reserve(x: number, y: number, radius = 4): void {
    boxes.push({ x, y, w: radius, h: radius });
  }
  function label(
    text: string, candidates: readonly (readonly [number, number])[], style: TextStyle = {},
  ): boolean {
    const size = style.fontSize ?? 12;
    const width = [...text].reduce((sum, ch) => sum + (/[^\x00-\x7f]/u.test(ch) ? 1 : 0.61), 0);
    const w = width * size / 2 + 2;
    const h = size * 0.6 + 1;
    for (const [cx, cy] of candidates) {
      const x = clamp(cx, w + 3, FIGURE_WIDTH - w - 3);
      const y = clamp(cy, h + 3, FIGURE_HEIGHT - h - 3);
      const box = { x, y, w, h };
      if (boxes.some((b) => intersects(box, b))) continue;
      boxes.push(box);
      lines.push(svgText(x, y, text, { fontSize: size, halo: true, ...style, anchor: "middle" }));
      return true;
    }
    return false;
  }
  function near(x: number, y: number, text: string, direction = -1): boolean {
    const dx = Math.max(23, [...text].length * 4.5 + 10);
    const d = 18 * direction;
    return label(text, [
      [x, y + d], [x + dx, y + d], [x - dx, y + d], [x, y - d],
      [x + dx, y - d], [x - dx, y - d], [x + dx, y], [x - dx, y],
      [x, y + 2 * d], [x, y - 2 * d],
    ], { fontWeight: "600" });
  }
  return { label, near, reserve, lines };
}

export function cartesian(bounds: Bounds, clip: string) {
  const { xMin, xMax, yMin, yMax } = bounds;
  const sx = (x: number): number => LEFT + WIDTH * ((x - xMin) / (xMax - xMin));
  const sy = (y: number): number => BOTTOM - HEIGHT * ((y - yMin) / (yMax - yMin));
  const hasX = xMin <= 0 && xMax >= 0;
  const hasY = yMin <= 0 && yMax >= 0;
  const x0 = hasX ? sx(0) : LEFT;
  const y0 = hasY ? sy(0) : BOTTOM;
  const defs = [`<clipPath id="${clip}"><rect x="${fmt(LEFT)}" y="${fmt(TOP)}" width="${fmt(WIDTH)}" height="${fmt(HEIGHT)}"/></clipPath>`];
  const body: string[] = [];
  const labels = plotLabels();
  const axis = { stroke: FIGURE_COLORS.ink, strokeWidth: 1.45, headLength: 8, headHalfWidth: 3.5 };
  const ruler = { strokeWidth: 0.85, dashArray: "3 4" };
  const variable = { fontSize: 14, fontStyle: "italic", fontWeight: "600" } as const;
  // 原点不在视口时只画虚线标尺，无原点也无虚构的零轴箭头。
  if (hasY) body.push(...svgArrow({ x: LEFT - 6, y: y0 }, { x: RIGHT + 14, y: y0 }, axis));
  else body.push(svgLine(LEFT, y0, RIGHT, y0, ruler));
  if (hasX) body.push(...svgArrow({ x: x0, y: BOTTOM + 6 }, { x: x0, y: TOP - 10 }, axis));
  else body.push(svgLine(x0, TOP, x0, BOTTOM, ruler));
  labels.label("x", [[547, y0]], variable);
  labels.label("y", [[x0, 11]], variable);
  if (hasX && hasY) labels.label("O", [[x0 - 13, y0 + 15], [x0 + 13, y0 + 15]], { fontStyle: "italic" });
  function finish(): void {
    const tick = { strokeWidth: 1 };
    for (const t of ticks(xMin, xMax, 8)) {
      const x = sx(t);
      if (hasX && Math.abs(x - x0) < 5) continue;
      body.push(svgLine(x, y0, x, y0 - 4, tick));
      labels.label(String(t), [[x, y0 + 15], [x, y0 - 15]], { fontSize: 11.5 });
    }
    for (const t of ticks(yMin, yMax, 6)) {
      const y = sy(t);
      if (hasY && Math.abs(y - y0) < 5) continue;
      body.push(svgLine(x0, y, x0 + 4, y, tick));
      const dx = 8 + 3.6 * String(t).length;
      labels.label(String(t), [[x0 - dx, y], [x0 + dx, y]], { fontSize: 11.5 });
    }
    body.push(...labels.lines);
  }
  return { sx, sy, hasX, hasY, defs, body, labels, finish, top: TOP, bottom: BOTTOM };
}
