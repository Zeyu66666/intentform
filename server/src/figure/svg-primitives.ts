/**
 * 确定性 SVG 基础图元与几何工具（零第三方依赖）。
 *
 * 所有数值坐标统一经 `fmt` 格式化（消除 `-0` 与浮点尾噪），所有文本经 `escapeXml` 转义，
 * 保证同参数二次渲染 100% 字节级一致，且黑白打印高对比可读。
 */

export const FIGURE_WIDTH = 560;
export const FIGURE_HEIGHT = 340;

export const FIGURE_COLORS = {
  ink: "#111827",
  muted: "#4b5563",
  grid: "#cbd5e1",
  accent: "#1d4ed8",
  accentFill: "#eff6ff",
  surface: "#f8fafc",
  blockFill: "#f1f5f9",
  white: "#ffffff",
} as const;

export const FIGURE_FONT_FAMILY = "ui-sans-serif, system-ui, -apple-system, sans-serif";

export interface Point2D {
  readonly x: number;
  readonly y: number;
}

export interface FigureRenderOutput {
  readonly svg: string;
  readonly width: number;
  readonly height: number;
  readonly warnings: readonly string[];
}

/** XML 字符转义：防止题干/标签中的 `<`、`>`、`&`、引号破坏 SVG 结构或注入标签。 */
export function escapeXml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

/** 固定 2 位小数的确定性坐标格式，归零 `-0` 并截断乘法溢出。 */
export function fmt(value: number): string {
  if (!Number.isFinite(value)) return "0";
  const rounded = Math.round(value * 100) / 100;
  if (!Number.isFinite(rounded) || Object.is(rounded, -0) || Math.abs(rounded) < 1e-9) return "0";
  return String(rounded);
}

/** 面向读者的简洁数学刻度格式（去无意义尾零并截断乘法溢出）。 */
export function fmtNum(value: number): string {
  if (!Number.isFinite(value)) return "0";
  const rounded = Math.round(value * 100) / 100;
  if (!Number.isFinite(rounded) || Object.is(rounded, -0) || Math.abs(rounded) < 1e-9) return "0";
  return String(rounded);
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function vecAdd(a: Point2D, b: Point2D): Point2D {
  return { x: a.x + b.x, y: a.y + b.y };
}

export function vecSub(a: Point2D, b: Point2D): Point2D {
  return { x: a.x - b.x, y: a.y - b.y };
}

export function vecScale(v: Point2D, s: number): Point2D {
  return { x: v.x * s, y: v.y * s };
}

export function vecLen(v: Point2D): number {
  return Math.hypot(v.x, v.y);
}

export function vecUnit(v: Point2D): Point2D {
  const len = Math.hypot(v.x, v.y);
  if (len < 1e-9) return { x: 1, y: 0 };
  return { x: v.x / len, y: v.y / len };
}

/** 逆时针旋转 90° 的垂直向量。 */
export function vecPerp(v: Point2D): Point2D {
  return { x: -v.y, y: v.x };
}

export function dot(a: Point2D, b: Point2D): number {
  return a.x * b.x + a.y * b.y;
}

/** 选择 1 / 2 / 5 × 10^k 风格的整洁坐标刻度步长。 */
export function niceStep(span: number, targetTicks: number): number {
  if (!Number.isFinite(span) || span <= 0) return 1;
  const rough = span / Math.max(1, targetTicks);
  const power = Math.pow(10, Math.floor(Math.log10(rough)));
  const fraction = rough / power;
  let nice = 1;
  if (fraction <= 1.2) nice = 1;
  else if (fraction <= 2.5) nice = 2;
  else if (fraction <= 6) nice = 5;
  else nice = 10;
  return nice * power;
}

export interface StrokeStyle {
  readonly stroke?: string;
  readonly strokeWidth?: number;
  readonly dashArray?: string;
  readonly opacity?: number;
  readonly clipPath?: string;
}

export function svgLine(x1: number, y1: number, x2: number, y2: number, style: StrokeStyle = {}): string {
  const attrs = [
    `x1="${fmt(x1)}"`,
    `y1="${fmt(y1)}"`,
    `x2="${fmt(x2)}"`,
    `y2="${fmt(y2)}"`,
    `stroke="${style.stroke ?? FIGURE_COLORS.ink}"`,
    `stroke-width="${fmt(style.strokeWidth ?? 1.5)}"`,
    'stroke-linecap="round"',
  ];
  if (style.dashArray !== undefined) attrs.push(`stroke-dasharray="${style.dashArray}"`);
  if (style.opacity !== undefined) attrs.push(`opacity="${fmt(style.opacity)}"`);
  if (style.clipPath !== undefined) attrs.push(`clip-path="url(#${style.clipPath})"`);
  return `<line ${attrs.join(" ")}/>`;
}

export function svgPolyline(points: readonly Point2D[], style: StrokeStyle = {}): string {
  const encoded = points.map((pt) => `${fmt(pt.x)},${fmt(pt.y)}`).join(" ");
  const attrs = [
    `points="${encoded}"`,
    'fill="none"',
    `stroke="${style.stroke ?? FIGURE_COLORS.ink}"`,
    `stroke-width="${fmt(style.strokeWidth ?? 2)}"`,
    'stroke-linecap="round"',
    'stroke-linejoin="round"',
  ];
  if (style.dashArray !== undefined) attrs.push(`stroke-dasharray="${style.dashArray}"`);
  if (style.opacity !== undefined) attrs.push(`opacity="${fmt(style.opacity)}"`);
  if (style.clipPath !== undefined) attrs.push(`clip-path="url(#${style.clipPath})"`);
  return `<polyline ${attrs.join(" ")}/>`;
}

export function svgPolygon(
  points: readonly Point2D[],
  style: StrokeStyle & { readonly fill?: string } = {},
): string {
  const encoded = points.map((pt) => `${fmt(pt.x)},${fmt(pt.y)}`).join(" ");
  const attrs = [
    `points="${encoded}"`,
    `fill="${style.fill ?? "none"}"`,
    `stroke="${style.stroke ?? "none"}"`,
  ];
  if (style.stroke !== undefined && style.stroke !== "none") {
    attrs.push(`stroke-width="${fmt(style.strokeWidth ?? 1.8)}"`, 'stroke-linejoin="round"');
  }
  if (style.dashArray !== undefined) attrs.push(`stroke-dasharray="${style.dashArray}"`);
  if (style.opacity !== undefined) attrs.push(`opacity="${fmt(style.opacity)}"`);
  return `<polygon ${attrs.join(" ")}/>`;
}

export function svgPath(
  d: string,
  style: StrokeStyle & { readonly fill?: string } = {},
): string {
  const attrs = [
    `d="${d}"`,
    `fill="${style.fill ?? "none"}"`,
    `stroke="${style.stroke ?? FIGURE_COLORS.ink}"`,
    `stroke-width="${fmt(style.strokeWidth ?? 1.5)}"`,
    'stroke-linecap="round"',
    'stroke-linejoin="round"',
  ];
  if (style.dashArray !== undefined) attrs.push(`stroke-dasharray="${style.dashArray}"`);
  if (style.opacity !== undefined) attrs.push(`opacity="${fmt(style.opacity)}"`);
  if (style.clipPath !== undefined) attrs.push(`clip-path="url(#${style.clipPath})"`);
  return `<path ${attrs.join(" ")}/>`;
}

export function svgCircle(
  cx: number,
  cy: number,
  r: number,
  style: { readonly fill?: string; readonly stroke?: string; readonly strokeWidth?: number } = {},
): string {
  const attrs = [
    `cx="${fmt(cx)}"`,
    `cy="${fmt(cy)}"`,
    `r="${fmt(r)}"`,
    `fill="${style.fill ?? FIGURE_COLORS.ink}"`,
  ];
  if (style.stroke !== undefined) {
    attrs.push(`stroke="${style.stroke}"`, `stroke-width="${fmt(style.strokeWidth ?? 1.5)}"`);
  }
  return `<circle ${attrs.join(" ")}/>`;
}

export interface TextStyle {
  readonly fontSize?: number;
  readonly fontWeight?: "normal" | "600" | "700";
  readonly fontStyle?: "normal" | "italic";
  readonly fill?: string;
  readonly anchor?: "start" | "middle" | "end";
  readonly baseline?: "auto" | "middle" | "hanging";
  readonly halo?: boolean;
}

export function svgText(x: number, y: number, content: string, style: TextStyle = {}): string {
  const attrs = [
    `x="${fmt(x)}"`,
    `y="${fmt(y)}"`,
    `font-family="${FIGURE_FONT_FAMILY}"`,
    `font-size="${fmt(style.fontSize ?? 13)}"`,
    `fill="${style.fill ?? FIGURE_COLORS.ink}"`,
    `text-anchor="${style.anchor ?? "middle"}"`,
    `dominant-baseline="${style.baseline ?? "middle"}"`,
  ];
  if (style.fontWeight !== undefined && style.fontWeight !== "normal") {
    attrs.push(`font-weight="${style.fontWeight}"`);
  }
  if (style.fontStyle !== undefined && style.fontStyle !== "normal") {
    attrs.push(`font-style="${style.fontStyle}"`);
  }
  if (style.halo === true) {
    attrs.push('paint-order="stroke"', 'stroke="#ffffff"', 'stroke-width="3.5"', 'stroke-linejoin="round"');
  }
  return `<text ${attrs.join(" ")}>${escapeXml(content)}</text>`;
}

/** 显式多边形箭头：避免不同浏览器/Canvas 光栅化对 SVG `<marker>` 继承色的差异。 */
export function svgArrowhead(
  tip: Point2D,
  unitDir: Point2D,
  color: string,
  length = 9,
  halfWidth = 4,
): string {
  const base = vecSub(tip, vecScale(unitDir, length));
  const perp = vecPerp(unitDir);
  const left = vecAdd(base, vecScale(perp, halfWidth));
  const right = vecSub(base, vecScale(perp, halfWidth));
  return svgPolygon([tip, left, right], { fill: color, stroke: "none" });
}

/** 带箭头的线段（杆身自动缩进至箭头底边，避免圆头盖过尖端）。 */
export function svgArrow(
  from: Point2D,
  to: Point2D,
  opts: StrokeStyle & { readonly headLength?: number; readonly headHalfWidth?: number } = {},
): readonly string[] {
  const delta = vecSub(to, from);
  const len = vecLen(delta);
  if (len < 1e-3) return [];
  const dir = vecScale(delta, 1 / len);
  const color = opts.stroke ?? FIGURE_COLORS.ink;
  const headLen = Math.min(opts.headLength ?? 9, len * 0.45);
  const headHalfW = opts.headHalfWidth ?? 4;
  const shaftEnd = vecSub(to, vecScale(dir, headLen * 0.8));
  return [
    svgLine(from.x, from.y, shaftEnd.x, shaftEnd.y, { ...opts, stroke: color }),
    svgArrowhead(to, dir, color, headLen, headHalfW),
  ];
}

/** 在指定点按方向绘制一个小直角正方形记号。 */
export function svgRightAngleMark(
  corner: Point2D,
  dir1: Point2D,
  dir2: Point2D,
  size = 10,
  stroke: string = FIGURE_COLORS.muted,
): string {
  const u1 = vecUnit(dir1);
  const u2 = vecUnit(dir2);
  const p1 = vecAdd(corner, vecScale(u1, size));
  const p2 = vecAdd(p1, vecScale(u2, size));
  const p3 = vecAdd(corner, vecScale(u2, size));
  return svgPath(
    `M ${fmt(p1.x)} ${fmt(p1.y)} L ${fmt(p2.x)} ${fmt(p2.y)} L ${fmt(p3.x)} ${fmt(p3.y)}`,
    { stroke, strokeWidth: 1.3 },
  );
}

/** 统一封装白底 560×340 SVG 根文档。 */
export function svgDocument(body: readonly string[], defs: readonly string[] = []): string {
  const parts: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${String(FIGURE_WIDTH)} ${String(FIGURE_HEIGHT)}" width="${String(FIGURE_WIDTH)}" height="${String(FIGURE_HEIGHT)}" role="img">`,
  ];
  if (defs.length > 0) {
    parts.push("<defs>", ...defs, "</defs>");
  }
  parts.push('<rect width="100%" height="100%" fill="#ffffff"/>');
  parts.push(...body);
  parts.push("</svg>");
  return parts.join("\n");
}
