import type { P06FigureSpec } from "./figure.ts";

/** 斯涅尔定律。临界时折射角为 90°，超过临界角才没有折射光线。 */
export function refractionAngle(
  conditions: Readonly<Pick<P06FigureSpec,"incidentAngleDeg"|"n1"|"n2">>,
): number | undefined {
  const sine = conditions.n1 * Math.sin(conditions.incidentAngleDeg * Math.PI / 180) / conditions.n2;
  // 只容纳浮点运算的末位误差，不能把接近临界角的实际折射当成全反射。
  const epsilon = Number.EPSILON * 8;
  if (sine > 1 + epsilon) return undefined;
  return sine >= 1 - epsilon ? 90 : Math.asin(sine) * 180 / Math.PI;
}
