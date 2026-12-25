import type { Point2D } from "./svg-primitives.ts";

/** Liang-Barsky 线段裁剪，非有限坐标表示曲线间断。 */
export function clipSegment(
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

/** 把曲线裁剪成视口内的连续折线，间断处单独起笔。 */
export function buildClippedPolylines(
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
