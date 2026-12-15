/** 教师运动图的编辑、投影与分段验算。折线只能在给定时域内求值。 */
import { LIMITS } from "./constants.ts";
import type { P07FigureSpec } from "./figure.ts";

export type MotionPoint = readonly [number, number];
export interface MotionViewport {
  readonly tMax: number;
  readonly yMin: number;
  readonly yMax: number;
}

export function motionViewport(points: readonly MotionPoint[]): MotionViewport {
  const values = points.map(p => p[1]);
  const lo = Math.min(0, ...values);
  const hi = Math.max(0, ...values);
  const span = hi - lo || 2;
  return {
    tMax: (Math.max(0,...points.map(p => p[0])) || 5) * 1.12,
    yMin: lo === 0 && hi > 0 ? 0 : lo - (lo === hi ? 1 : 0.14) * span,
    yMax: hi + (lo === hi ? 1 : 0.18) * span,
  };
}

/** 切换的是图线的物理意义，不能把速度单位、分段面积或旧的序列名带到位置图。 */
export function switchMotionType(spec: Readonly<P07FigureSpec>, graphType: P07FigureSpec["graphType"]): P07FigureSpec {
  if (spec.graphType === graphType) return spec;
  const time = spec.timeUnit ?? "s";
  const length = spec.valueUnit?.split("/")[0] ?? "m";
  return {
    ...spec, graphType, valueUnit: graphType === "x-t" ? length : length + "/" + time,
    showArea: false, annotateSegments: false, seriesLabel: graphType === "x-t" ? "x(t)" : "v(t)",
  };
}

export function dragMotionPoint(
  points: readonly MotionPoint[], index: number, t: number, y: number,
): [number, number][] {
  const minT = index ? (points[index - 1]?.[0] ?? 0) + 0.01 : 0;
  const maxT = (points[index + 1]?.[0] ?? LIMITS.motionTimeMax + 0.01) - 0.01;
  const snap = (v: number, min: number, max: number): number => Math.min(max, Math.max(min, Math.round(v * 100) / 100));
  return points.map(([x, v], i) => i === index && Number.isFinite(t) && Number.isFinite(y)
    ? [minT > maxT ? x : snap(t, minT, maxT), snap(y, -LIMITS.motionValueMax, LIMITS.motionValueMax)] : [x,v]);
}

export function insertMotionPoint(points: readonly MotionPoint[], after: number): [number, number][] | null {
  const current = points[after];
  const next = points[after + 1];
  if (!current || points.length >= LIMITS.motionPointsMax) return null;
  const t = next ? (current[0] + next[0]) / 2 : Math.min(current[0] + 1, LIMITS.motionTimeMax);
  if (t <= current[0] || (next && t >= next[0])) return null;
  const point: [number, number] = [t, next ? (current[1] + next[1]) / 2 : current[1]];
  const result: [number, number][] = points.map(([x, y]) => [x,y]);
  result.splice(after + 1, 0, point);
  return result;
}

export interface MotionCheck {
  readonly segments: readonly {
    readonly start: number; readonly end: number; readonly slope: number;
    readonly displacement: number; readonly distance: number; readonly reversal?: number;
  }[];
  readonly displacement: number;
  readonly distance: number;
  readonly unit: string;
  readonly slopeUnit: string;
}

/** v-t 分段有向梯形积分，过零段分为两个三角形求路程。x-t 用相邻坐标差。 */
export function analyzeMotion(spec: Readonly<P07FigureSpec>): MotionCheck | undefined {
  const t = spec.timeUnit ?? "s";
  const u = spec.valueUnit ?? (spec.graphType === "v-t" ? "m/s" : "m");
  const velocity = spec.graphType === "v-t";
  const [length, time, extra] = u.split("/");
  if (!length || !/^(?:mm|cm|m|km)$/u.test(length) || extra !== undefined ||
      !/^(?:ms|s|min|h)$/u.test(t) || (velocity ? time !== t : time !== undefined)) return undefined;
  const segments: MotionCheck["segments"][number][] = [];
  let displacement = 0;
  let distance = 0;
  for (const [i, [start, a]] of spec.points.entries()) {
    const next = spec.points[i+1];
    if (!next) break;
    const [end, b] = next;
    const duration = end - start;
    if (duration <= 0) return undefined;
    const slope = (b-a)/duration;
    const area = velocity ? (a+b)*duration/2 : b-a;
    const reversal = velocity && a*b < 0 ? start - a/slope : undefined;
    const travel = reversal === undefined ? Math.abs(area)
      : (Math.abs(a)*(reversal-start)+Math.abs(b)*(end-reversal))/2;
    if (![slope,area,travel].every(Number.isFinite)) return undefined;
    segments.push({ start, end, slope, displacement: area, distance: travel,
      ...(reversal === undefined ? {} : { reversal }) });
    displacement += area;
    distance += travel;
  }
  if (!segments.length) return undefined;
  return { segments, displacement, distance, unit: length, slopeUnit: velocity ? u+"²" : u+"/"+t };
}
