/**
 * M06：三角形与辅助线确定性 SVG 渲染器。
 *
 * 特性：
 * - 等比例自适应缩放填满画布（保持角度与直角几何精确）
 * - 顶点标签沿外角平分线方向偏移，绝不压线
 * - 支持高（含垂足直角方标及钝角延长虚线）、中线（等分短记号）、
 *   角平分线（等角双弧）、垂直平分线、普通连线，以及可选直角标、边长标与角标
 */

import type { M06FigureSpec } from "@intentform/schema";

import {
  clamp,
  dot,
  FIGURE_COLORS,
  FIGURE_HEIGHT,
  FIGURE_WIDTH,
  fmt,
  svgCircle,
  svgDocument,
  svgLine,
  svgPath,
  svgPolygon,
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

type VertexKey = "A" | "B" | "C";

function oppositeOf(v: VertexKey): readonly [VertexKey, VertexKey] {
  switch (v) {
    case "A":
      return ["B", "C"];
    case "B":
      return ["C", "A"];
    case "C":
      return ["A", "B"];
  }
}

function projectOntoLine(p: Point2D, a: Point2D, b: Point2D): { readonly foot: Point2D; readonly t: number } {
  const ab = vecSub(b, a);
  const lenSq = dot(ab, ab);
  if (lenSq < 1e-9) return { foot: a, t: 0 };
  const t = dot(vecSub(p, a), ab) / lenSq;
  return { foot: vecAdd(a, vecScale(ab, t)), t };
}

function drawEqualTicks(a: Point2D, b: Point2D, count = 1): readonly string[] {
  const mid = vecScale(vecAdd(a, b), 0.5);
  const dir = vecUnit(vecSub(b, a));
  const normal = vecPerp(dir);
  const out: string[] = [];
  const halfLen = 5;
  const spacing = 4;
  for (let i = 0; i < count; i += 1) {
    const offset = (i - (count - 1) / 2) * spacing;
    const center = vecAdd(mid, vecScale(dir, offset));
    const p1 = vecAdd(center, vecScale(normal, halfLen));
    const p2 = vecSub(center, vecScale(normal, halfLen));
    out.push(svgLine(p1.x, p1.y, p2.x, p2.y, { stroke: FIGURE_COLORS.muted, strokeWidth: 1.3 }));
  }
  return out;
}

function drawAngleArc(
  vertex: Point2D,
  dir1: Point2D,
  dir2: Point2D,
  radius: number,
  stroke: string = FIGURE_COLORS.muted,
): string {
  const u1 = vecUnit(dir1);
  const u2 = vecUnit(dir2);
  const start = vecAdd(vertex, vecScale(u1, radius));
  const end = vecAdd(vertex, vecScale(u2, radius));
  const cross = u1.x * u2.y - u1.y * u2.x;
  const sweepFlag = cross >= 0 ? 1 : 0;
  return svgPath(
    `M ${fmt(start.x)} ${fmt(start.y)} A ${fmt(radius)} ${fmt(radius)} 0 0 ${String(sweepFlag)} ${fmt(end.x)} ${fmt(end.y)}`,
    { stroke, strokeWidth: 1.3 },
  );
}

export function renderM06(spec: Readonly<M06FigureSpec>): FigureRenderOutput {
  const warnings: string[] = [];
  const world: Readonly<Record<VertexKey, Point2D>> = {
    A: { x: spec.vertices.A[0], y: spec.vertices.A[1] },
    B: { x: spec.vertices.B[0], y: spec.vertices.B[1] },
    C: { x: spec.vertices.C[0], y: spec.vertices.C[1] },
  };

  // 先在世界坐标收集所有关键点（含钝角三角形高线的外部垂足），确保自适应缩放不裁切
  const bboxPoints: Point2D[] = [world.A, world.B, world.C];
  if (spec.auxiliaryLines !== undefined) {
    for (const aux of spec.auxiliaryLines) {
      if (aux.kind === "altitude") {
        const [k1, k2] = oppositeOf(aux.fromVertex);
        const { foot } = projectOntoLine(world[aux.fromVertex], world[k1], world[k2]);
        bboxPoints.push(foot);
      }
    }
  }

  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const pt of bboxPoints) {
    if (pt.x < minX) minX = pt.x;
    if (pt.x > maxX) maxX = pt.x;
    if (pt.y < minY) minY = pt.y;
    if (pt.y > maxY) maxY = pt.y;
  }

  const worldW = Math.max(0.5, maxX - minX);
  const worldH = Math.max(0.5, maxY - minY);
  const padX = 86;
  const padY = 54;
  const availW = FIGURE_WIDTH - padX * 2;
  const availH = FIGURE_HEIGHT - padY * 2;
  const scale = Math.min(availW / worldW, availH / worldH);
  const midX = (minX + maxX) / 2;
  const midY = (minY + maxY) / 2;

  const toSvg = (p: Point2D): Point2D => ({
    x: FIGURE_WIDTH / 2 + (p.x - midX) * scale,
    y: FIGURE_HEIGHT / 2 - (p.y - midY) * scale,
  });

  const pts: Readonly<Record<VertexKey, Point2D>> = {
    A: toSvg(world.A),
    B: toSvg(world.B),
    C: toSvg(world.C),
  };

  const body: string[] = [];

  // 1. 三角形主体
  body.push(
    svgPolygon([pts.A, pts.B, pts.C], {
      fill: FIGURE_COLORS.surface,
      stroke: FIGURE_COLORS.ink,
      strokeWidth: 2.2,
    }),
  );

  // 2. 辅助线
  let hasAltitudeFoot = false;
  if (spec.auxiliaryLines !== undefined) {
    for (const aux of spec.auxiliaryLines) {
      const vPt = pts[aux.fromVertex];
      const [k1, k2] = oppositeOf(aux.fromVertex);
      const p1 = pts[k1];
      const p2 = pts[k2];
      const dashed = aux.dashed ?? true;
      const dashArray = dashed ? "5 4" : undefined;

      switch (aux.kind) {
        case "altitude": {
          hasAltitudeFoot = true;
          const { foot, t } = projectOntoLine(vPt, p1, p2);
          // 垂足落在线段延长线上时，补画虚延长线
          if (t < 0) {
            body.push(svgLine(p1.x, p1.y, foot.x, foot.y, { stroke: FIGURE_COLORS.muted, strokeWidth: 1.3, dashArray: "4 4" }));
          } else if (t > 1) {
            body.push(svgLine(p2.x, p2.y, foot.x, foot.y, { stroke: FIGURE_COLORS.muted, strokeWidth: 1.3, dashArray: "4 4" }));
          }
          body.push(
            svgLine(vPt.x, vPt.y, foot.x, foot.y, {
              stroke: FIGURE_COLORS.accent,
              strokeWidth: 1.8,
              ...(dashArray === undefined ? {} : { dashArray }),
            }),
          );
          const dirToV = vecUnit(vecSub(vPt, foot));
          const dirAlongSide = vecLen(vecSub(p2, foot)) >= vecLen(vecSub(p1, foot))
            ? vecUnit(vecSub(p2, foot))
            : vecUnit(vecSub(p1, foot));
          body.push(svgRightAngleMark(foot, dirToV, dirAlongSide, 10, FIGURE_COLORS.accent));
          body.push(svgCircle(foot.x, foot.y, 2.8, { fill: FIGURE_COLORS.accent }));
          if (aux.footLabel !== undefined) {
            const labelPos = vecAdd(foot, vecScale(dirToV, -16));
            body.push(
              svgText(clamp(labelPos.x, 18, FIGURE_WIDTH - 18), clamp(labelPos.y, 18, FIGURE_HEIGHT - 16), aux.footLabel, {
                fontSize: 13,
                fontWeight: "600",
                fill: FIGURE_COLORS.accent,
                halo: true,
              }),
            );
          }
          break;
        }

        case "median": {
          const mid = vecScale(vecAdd(p1, p2), 0.5);
          body.push(
            svgLine(vPt.x, vPt.y, mid.x, mid.y, {
              stroke: FIGURE_COLORS.accent,
              strokeWidth: 1.8,
              ...(dashArray === undefined ? {} : { dashArray }),
            }),
          );
          body.push(...drawEqualTicks(p1, mid, 1));
          body.push(...drawEqualTicks(mid, p2, 1));
          body.push(svgCircle(mid.x, mid.y, 2.8, { fill: FIGURE_COLORS.accent }));
          if (aux.footLabel !== undefined) {
            const away = vecUnit(vecSub(mid, vPt));
            const labelPos = vecAdd(mid, vecScale(away, 16));
            body.push(
              svgText(clamp(labelPos.x, 18, FIGURE_WIDTH - 18), clamp(labelPos.y, 18, FIGURE_HEIGHT - 16), aux.footLabel, {
                fontSize: 13,
                fontWeight: "600",
                fill: FIGURE_COLORS.accent,
                halo: true,
              }),
            );
          }
          break;
        }

        case "angle_bisector": {
          const d1 = vecLen(vecSub(p1, vPt));
          const d2 = vecLen(vecSub(p2, vPt));
          const ratio = d1 / Math.max(1e-6, d1 + d2);
          const foot = vecAdd(p1, vecScale(vecSub(p2, p1), ratio));
          body.push(
            svgLine(vPt.x, vPt.y, foot.x, foot.y, {
              stroke: FIGURE_COLORS.accent,
              strokeWidth: 1.8,
              ...(dashArray === undefined ? {} : { dashArray }),
            }),
          );
          const u1 = vecUnit(vecSub(p1, vPt));
          const u2 = vecUnit(vecSub(p2, vPt));
          const uMid = vecUnit(vecSub(foot, vPt));
          body.push(drawAngleArc(vPt, u1, uMid, 20, FIGURE_COLORS.accent));
          body.push(drawAngleArc(vPt, uMid, u2, 24, FIGURE_COLORS.accent));
          body.push(svgCircle(foot.x, foot.y, 2.8, { fill: FIGURE_COLORS.accent }));
          if (aux.footLabel !== undefined) {
            const away = vecUnit(vecSub(foot, vPt));
            const labelPos = vecAdd(foot, vecScale(away, 16));
            body.push(
              svgText(clamp(labelPos.x, 18, FIGURE_WIDTH - 18), clamp(labelPos.y, 18, FIGURE_HEIGHT - 16), aux.footLabel, {
                fontSize: 13,
                fontWeight: "600",
                fill: FIGURE_COLORS.accent,
                halo: true,
              }),
            );
          }
          break;
        }

        case "perpendicular_bisector": {
          const mid = vecScale(vecAdd(p1, p2), 0.5);
          const sideDir = vecUnit(vecSub(p2, p1));
          let normal = vecPerp(sideDir);
          if (dot(normal, vecSub(vPt, mid)) < 0) {
            normal = vecScale(normal, -1);
          }
          const span = Math.max(48, vecLen(vecSub(vPt, mid)) * 0.9);
          const start = vecSub(mid, vecScale(normal, 32));
          const end = vecAdd(mid, vecScale(normal, span));
          body.push(
            svgLine(
              clamp(start.x, 16, FIGURE_WIDTH - 16),
              clamp(start.y, 16, FIGURE_HEIGHT - 16),
              clamp(end.x, 16, FIGURE_WIDTH - 16),
              clamp(end.y, 16, FIGURE_HEIGHT - 16),
              {
                stroke: FIGURE_COLORS.accent,
                strokeWidth: 1.8,
                ...(dashArray === undefined ? {} : { dashArray }),
              },
            ),
          );
          body.push(svgRightAngleMark(mid, normal, sideDir, 10, FIGURE_COLORS.accent));
          body.push(...drawEqualTicks(p1, mid, 2));
          body.push(...drawEqualTicks(mid, p2, 2));
          body.push(svgCircle(mid.x, mid.y, 2.8, { fill: FIGURE_COLORS.accent }));
          if (aux.footLabel !== undefined) {
            const labelPos = vecSub(mid, vecScale(normal, 16));
            body.push(
              svgText(clamp(labelPos.x, 18, FIGURE_WIDTH - 18), clamp(labelPos.y, 18, FIGURE_HEIGHT - 16), aux.footLabel, {
                fontSize: 13,
                fontWeight: "600",
                fill: FIGURE_COLORS.accent,
                halo: true,
              }),
            );
          }
          break;
        }

        case "segment": {
          const mid = vecScale(vecAdd(p1, p2), 0.5);
          body.push(
            svgLine(vPt.x, vPt.y, mid.x, mid.y, {
              stroke: FIGURE_COLORS.accent,
              strokeWidth: 1.8,
              ...(dashArray === undefined ? {} : { dashArray }),
            }),
          );
          body.push(svgCircle(mid.x, mid.y, 2.8, { fill: FIGURE_COLORS.accent }));
          if (aux.footLabel !== undefined) {
            const away = vecUnit(vecSub(mid, vPt));
            const labelPos = vecAdd(mid, vecScale(away, 16));
            body.push(
              svgText(clamp(labelPos.x, 18, FIGURE_WIDTH - 18), clamp(labelPos.y, 18, FIGURE_HEIGHT - 16), aux.footLabel, {
                fontSize: 13,
                fontWeight: "600",
                fill: FIGURE_COLORS.accent,
                halo: true,
              }),
            );
          }
          break;
        }
      }
    }
  }

  // 3. 可选直角标记
  if (spec.rightAngleAt !== undefined) {
    if (spec.rightAngleAt === "foot") {
      if (!hasAltitudeFoot) {
        warnings.push("指定了 rightAngleAt=\"foot\"，但未配置高线（altitude）");
      }
    } else {
      const corner = pts[spec.rightAngleAt];
      const [k1, k2] = oppositeOf(spec.rightAngleAt);
      const u1 = vecUnit(vecSub(pts[k1], corner));
      const u2 = vecUnit(vecSub(pts[k2], corner));
      body.push(svgRightAngleMark(corner, u1, u2, 12, FIGURE_COLORS.ink));
    }
  }

  // 4. 边长标注（外法线方向偏移，远离对顶点）
  if (spec.sideLabels !== undefined) {
    const sides: readonly {
      readonly key: "AB" | "BC" | "CA";
      readonly p1: Point2D;
      readonly p2: Point2D;
      readonly opp: Point2D;
    }[] = [
      { key: "AB", p1: pts.A, p2: pts.B, opp: pts.C },
      { key: "BC", p1: pts.B, p2: pts.C, opp: pts.A },
      { key: "CA", p1: pts.C, p2: pts.A, opp: pts.B },
    ];
    for (const side of sides) {
      const text = spec.sideLabels[side.key];
      if (text === undefined) continue;
      const mid = vecScale(vecAdd(side.p1, side.p2), 0.5);
      let normal = vecPerp(vecUnit(vecSub(side.p2, side.p1)));
      if (dot(normal, vecSub(side.opp, mid)) > 0) {
        normal = vecScale(normal, -1);
      }
      const pos = vecAdd(mid, vecScale(normal, 16));
      body.push(
        svgText(clamp(pos.x, 20, FIGURE_WIDTH - 20), clamp(pos.y, 16, FIGURE_HEIGHT - 16), text, {
          fontSize: 12,
          fill: FIGURE_COLORS.muted,
          halo: true,
        }),
      );
    }
  }

  // 5. 角标注
  if (spec.angleLabels !== undefined) {
    for (const ang of spec.angleLabels) {
      const vPt = pts[ang.vertex];
      const [k1, k2] = oppositeOf(ang.vertex);
      const u1 = vecUnit(vecSub(pts[k1], vPt));
      const u2 = vecUnit(vecSub(pts[k2], vPt));
      body.push(drawAngleArc(vPt, u1, u2, 22, FIGURE_COLORS.muted));
      const bisector = vecUnit(vecAdd(u1, u2));
      const pos = vecAdd(vPt, vecScale(bisector, 35));
      body.push(
        svgText(clamp(pos.x, 20, FIGURE_WIDTH - 20), clamp(pos.y, 16, FIGURE_HEIGHT - 16), ang.text, {
          fontSize: 12,
          fill: FIGURE_COLORS.ink,
          halo: true,
        }),
      );
    }
  }

  // 6. 顶点圆点与外角平分线方向标签
  const vertexLabels: Readonly<Record<VertexKey, string>> = {
    A: spec.labels?.A ?? "A",
    B: spec.labels?.B ?? "B",
    C: spec.labels?.C ?? "C",
  };
  const vertexOrder: readonly VertexKey[] = ["A", "B", "C"];
  for (const key of vertexOrder) {
    const vPt = pts[key];
    const [k1, k2] = oppositeOf(key);
    const u1 = vecUnit(vecSub(pts[k1], vPt));
    const u2 = vecUnit(vecSub(pts[k2], vPt));
    const internal = vecAdd(u1, u2);
    const outward = vecLen(internal) < 1e-6 ? vecPerp(u1) : vecScale(vecUnit(internal), -1);
    const pos = vecAdd(vPt, vecScale(outward, 18));
    body.push(svgCircle(vPt.x, vPt.y, 3, { fill: FIGURE_COLORS.ink }));
    body.push(
      svgText(clamp(pos.x, 16, FIGURE_WIDTH - 16), clamp(pos.y, 16, FIGURE_HEIGHT - 16), vertexLabels[key], {
        fontSize: 14,
        fontWeight: "700",
        fill: FIGURE_COLORS.ink,
        halo: true,
      }),
    );
  }

  return {
    svg: svgDocument(body),
    width: FIGURE_WIDTH,
    height: FIGURE_HEIGHT,
    warnings,
  };
}
