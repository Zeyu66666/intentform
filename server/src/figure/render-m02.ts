/**
 * M02：一次与分段函数确定性 SVG 渲染器。
 *
 * 特性：
 * - 笛卡尔坐标系（整洁刻度数字、带箭头 x/y 轴与原点 O）
 * - 各分段线性精确裁剪在绘图框内（Liang-Barsky 参数裁剪）
 * - 分段起止端点自动绘制空心圆（`fill="#ffffff"`）或实心圆（`fill="#111827"`）
 * - 支持自定义高亮标注点与自适应纵轴范围
 */

import type { M02FigureSpec } from "@intentform/schema";

import { autoVerticalRange, cartesian } from "./cartesian.ts";
import {
  FIGURE_COLORS, FIGURE_HEIGHT, FIGURE_WIDTH, svgCircle, svgDocument,
  svgPolyline, type FigureRenderOutput, type Point2D,
} from "./svg-primitives.ts";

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

interface EndpointMarker {
  readonly x: number;
  readonly y: number;
  readonly open: boolean;
}

export function renderM02(spec: Readonly<M02FigureSpec>): FigureRenderOutput {
  const warnings: string[] = [];
  const { xMin, xMax } = spec;
  const values: number[] = [];
  for (const seg of spec.segments) {
    const start = Math.max(seg.xStart, xMin);
    const end = Math.min(seg.xEnd, xMax);
    if (start <= end) values.push(seg.k * start + seg.b, seg.k * end + seg.b);
  }
  for (const pt of spec.highlightPoints ?? []) if (pt.x >= xMin && pt.x <= xMax) values.push(pt.y);
  const { yMin, yMax } = autoVerticalRange(spec, values);
  const { sx: toSvgX, sy: toSvgY, body, defs, labels, finish } =
    cartesian({ xMin, xMax, yMin, yMax }, "m02-clip");

  // 2. 各分段线性采样与绘图框裁剪（纯黑实线 1.9px）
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
          stroke: FIGURE_COLORS.ink,
          strokeWidth: 1.9,
          clipPath: "m02-clip",
        }),
      );
    } else {
      warnings.push(`分段 ${String(idx + 1)} 位于当前视口范围外`);
    }

    if (!seg.extendsLeft && inBox(seg.xStart, yStart)) {
      endpoints.push({ x: seg.xStart, y: yStart, open: seg.startOpen === true });
    }
    if (!seg.extendsRight && inBox(seg.xEnd, yEnd)) {
      endpoints.push({ x: seg.xEnd, y: yEnd, open: seg.endOpen === true });
    }
  }

  // 3. 分段端点：先绘制空心圆，再绘制实心圆（同一点处实心优先覆盖，跳跃间断点清晰可辨）
  for (const ep of endpoints) labels.reserve(toSvgX(ep.x), toSvgY(ep.y));
  const unique = endpoints.filter((ep, i) => !endpoints.some((other, j) =>
    (j < i || (ep.open && !other.open)) && Math.abs(ep.x - other.x) < 1e-10 &&
    Math.abs(ep.y - other.y) < 1e-10 && (ep.open || !other.open)));
  const openEndpoints = unique.filter((ep) => ep.open);
  const closedEndpoints = unique.filter((ep) => !ep.open);

  for (const ep of openEndpoints) {
    body.push(
      svgCircle(toSvgX(ep.x), toSvgY(ep.y), 3.2, {
        fill: FIGURE_COLORS.white,
        stroke: FIGURE_COLORS.ink,
        strokeWidth: 1.6,
      }),
    );
  }
  for (const ep of closedEndpoints) {
    body.push(
      svgCircle(toSvgX(ep.x), toSvgY(ep.y), 3.2, {
        fill: FIGURE_COLORS.ink,
        stroke: FIGURE_COLORS.white,
        strokeWidth: 1.2,
      }),
    );
  }

  // 4. 高亮标注点
  if (spec.highlightPoints !== undefined) {
    for (const pt of spec.highlightPoints) {
      if (!inBox(pt.x, pt.y)) {
        warnings.push(`高亮点 ${pt.label} 超出视口范围`);
        continue;
      }
      const px = toSvgX(pt.x);
      const py = toSvgY(pt.y);
      body.push(
        svgCircle(px, py, 2.8, {
          fill: FIGURE_COLORS.white,
          stroke: FIGURE_COLORS.ink,
          strokeWidth: 1.6,
        }),
      );
      labels.reserve(px, py);
      if (!labels.near(px, py, pt.label)) warnings.push("标注过密，已略去重叠文字");
    }
  }
  finish();

  return {
    svg: svgDocument(body, defs),
    width: FIGURE_WIDTH,
    height: FIGURE_HEIGHT,
    warnings,
  };
}
