/**
 * M07：圆与切线确定性 SVG 渲染器。
 *
 * 特性：
 * - 自适应等比例居中圆与圆心 `O`
 * - 按 `angleDeg`（数学标准逆时针角）精确在圆周标记点并径向外推标签防压线
 * - 支持弦、过切点的切线（含半径与切线垂直的直角小方框记号）及可选圆心角弧线与度数标注
 */

import type { M07FigureSpec } from "@intentform/schema";

import {
  clamp,
  FIGURE_COLORS,
  FIGURE_HEIGHT,
  FIGURE_WIDTH,
  fmt,
  fmtNum,
  svgCircle,
  svgDocument,
  svgLine,
  svgPath,
  svgRightAngleMark,
  svgText,
  vecAdd,
  vecScale,
  vecSub,
  vecUnit,
  type FigureRenderOutput,
  type Point2D,
} from "./svg-primitives.ts";

interface CirclePointWorld {
  readonly label: string;
  readonly angleRad: number;
  readonly world: Point2D;
  readonly radialWorld: Point2D;
}

function drawArcBetweenDirs(
  center: Point2D,
  dir1: Point2D,
  dir2: Point2D,
  radius: number,
  stroke: string,
): string {
  const u1 = vecUnit(dir1);
  const u2 = vecUnit(dir2);
  const start = vecAdd(center, vecScale(u1, radius));
  const end = vecAdd(center, vecScale(u2, radius));
  const cross = u1.x * u2.y - u1.y * u2.x;
  const sweepFlag = cross >= 0 ? 1 : 0;
  return svgPath(
    `M ${fmt(start.x)} ${fmt(start.y)} A ${fmt(radius)} ${fmt(radius)} 0 0 ${String(sweepFlag)} ${fmt(end.x)} ${fmt(end.y)}`,
    { stroke, strokeWidth: 1.5 },
  );
}

export function renderM07(spec: Readonly<M07FigureSpec>): FigureRenderOutput {
  const warnings: string[] = [];
  const R = spec.radius;

  // 1. 在世界坐标系（圆心在原点）构建点与切线，用于计算完整包围盒
  const pointMap = new Map<string, CirclePointWorld>();
  const orderedPoints: CirclePointWorld[] = [];

  for (const pt of spec.points) {
    const angleRad = (pt.angleDeg * Math.PI) / 180;
    const radialWorld: Point2D = { x: Math.cos(angleRad), y: Math.sin(angleRad) };
    const world: Point2D = { x: R * radialWorld.x, y: R * radialWorld.y };
    const entry: CirclePointWorld = { label: pt.label, angleRad, world, radialWorld };
    pointMap.set(pt.label, entry);
    orderedPoints.push(entry);
  }

  let minX = -R;
  let maxX = R;
  let minY = -R;
  let maxY = R;
  const expandBox = (p: Point2D): void => {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  };

  interface TangentGeomWorld {
    readonly at: CirclePointWorld;
    readonly p1: Point2D;
    readonly p2: Point2D;
    readonly showRightAngle: boolean;
  }

  const tangentsWorld: TangentGeomWorld[] = [];
  if (spec.tangents !== undefined) {
    for (const tan of spec.tangents) {
      const target = pointMap.get(tan.atLabel);
      if (target === undefined) {
        warnings.push(`切点 "${tan.atLabel}" 未在 points 中定义，已忽略该切线`);
        continue;
      }
      const tanDirWorld: Point2D = { x: -target.radialWorld.y, y: target.radialWorld.x };
      const halfLen = (tan.length ?? R * 1.8) / 2;
      const p1 = vecSub(target.world, vecScale(tanDirWorld, halfLen));
      const p2 = vecAdd(target.world, vecScale(tanDirWorld, halfLen));
      expandBox(p1);
      expandBox(p2);
      tangentsWorld.push({
        at: target,
        p1,
        p2,
        showRightAngle: tan.showRightAngle !== false,
      });
    }
  }

  // 2. 自适应等比例缩放居中
  const worldW = Math.max(1, maxX - minX);
  const worldH = Math.max(1, maxY - minY);
  const padX = 64;
  const padY = 44;
  const scale = Math.min((FIGURE_WIDTH - padX * 2) / worldW, (FIGURE_HEIGHT - padY * 2) / worldH);
  const midX = (minX + maxX) / 2;
  const midY = (minY + maxY) / 2;

  const toSvg = (p: Point2D): Point2D => ({
    x: FIGURE_WIDTH / 2 + (p.x - midX) * scale,
    y: FIGURE_HEIGHT / 2 - (p.y - midY) * scale,
  });

  const centerSvg = toSvg({ x: 0, y: 0 });
  const radiusSvg = R * scale;
  const body: string[] = [];

  // 3. 主圆
  body.push(
    svgCircle(centerSvg.x, centerSvg.y, radiusSvg, {
      fill: FIGURE_COLORS.surface,
      stroke: FIGURE_COLORS.ink,
      strokeWidth: 2.2,
    }),
  );

  // 4. 可选圆心角（含两条半径虚线、圆弧与夹角度数）
  const drawnRadii = new Set<string>();
  if (spec.showCentralAngle !== undefined) {
    const [l1, l2] = spec.showCentralAngle;
    const p1 = pointMap.get(l1);
    const p2 = pointMap.get(l2);
    if (p1 === undefined || p2 === undefined || l1 === l2) {
      warnings.push(`圆心角 ["${l1}", "${l2}"] 引用无效，已跳过`);
    } else {
      const s1 = toSvg(p1.world);
      const s2 = toSvg(p2.world);
      body.push(
        svgLine(centerSvg.x, centerSvg.y, s1.x, s1.y, {
          stroke: FIGURE_COLORS.muted,
          strokeWidth: 1.5,
          dashArray: "5 4",
        }),
      );
      body.push(
        svgLine(centerSvg.x, centerSvg.y, s2.x, s2.y, {
          stroke: FIGURE_COLORS.muted,
          strokeWidth: 1.5,
          dashArray: "5 4",
        }),
      );
      drawnRadii.add(l1);
      drawnRadii.add(l2);

      const d1 = vecUnit(vecSub(s1, centerSvg));
      const d2 = vecUnit(vecSub(s2, centerSvg));
      const cosAngle = clamp(d1.x * d2.x + d1.y * d2.y, -1, 1);
      const angleDeg = (Math.acos(cosAngle) * 180) / Math.PI;
      const arcRadius = clamp(radiusSvg * 0.25, 16, 30);

      if (Math.abs(angleDeg - 90) < 0.5) {
        body.push(svgRightAngleMark(centerSvg, d1, d2, 11, FIGURE_COLORS.accent));
      } else if (angleDeg > 1 && angleDeg < 179) {
        body.push(drawArcBetweenDirs(centerSvg, d1, d2, arcRadius, FIGURE_COLORS.accent));
      }

      const bisectorRaw = vecAdd(d1, d2);
      const bisectorLen = Math.hypot(bisectorRaw.x, bisectorRaw.y);
      const bisector =
        bisectorLen > 1e-4 ? vecScale(bisectorRaw, 1 / bisectorLen) : { x: -d1.y, y: d1.x };
      const labelPos = vecAdd(centerSvg, vecScale(bisector, arcRadius + 16));
      body.push(
        svgText(
          clamp(labelPos.x, 18, FIGURE_WIDTH - 18),
          clamp(labelPos.y, 16, FIGURE_HEIGHT - 16),
          `${fmtNum(angleDeg)}°`,
          {
            fontSize: 11.5,
            fontWeight: "600",
            fill: FIGURE_COLORS.accent,
            halo: true,
          },
        ),
      );
    }
  }

  // 5. 弦线段
  if (spec.chords !== undefined) {
    for (const [l1, l2] of spec.chords) {
      const p1 = pointMap.get(l1);
      const p2 = pointMap.get(l2);
      if (p1 === undefined || p2 === undefined || l1 === l2) {
        warnings.push(`弦 ["${l1}", "${l2}"] 引用无效，已跳过`);
        continue;
      }
      const s1 = toSvg(p1.world);
      const s2 = toSvg(p2.world);
      body.push(svgLine(s1.x, s1.y, s2.x, s2.y, { stroke: FIGURE_COLORS.ink, strokeWidth: 1.9 }));
    }
  }

  // 6. 切线与半径垂直直角方标
  for (const tan of tangentsWorld) {
    const atSvg = toSvg(tan.at.world);
    const p1Svg = toSvg(tan.p1);
    const p2Svg = toSvg(tan.p2);

    if (tan.showRightAngle) {
      if (!drawnRadii.has(tan.at.label)) {
        body.push(
          svgLine(centerSvg.x, centerSvg.y, atSvg.x, atSvg.y, {
            stroke: FIGURE_COLORS.muted,
            strokeWidth: 1.5,
            dashArray: "5 4",
          }),
        );
        drawnRadii.add(tan.at.label);
      }
      const dirToCenter = vecUnit(vecSub(centerSvg, atSvg));
      const dirAlongTan = vecUnit(vecSub(p2Svg, atSvg));
      body.push(svgRightAngleMark(atSvg, dirToCenter, dirAlongTan, 10, FIGURE_COLORS.accent));
    }

    body.push(
      svgLine(p1Svg.x, p1Svg.y, p2Svg.x, p2Svg.y, {
        stroke: FIGURE_COLORS.accent,
        strokeWidth: 2.1,
      }),
    );
  }

  // 7. 圆心点与圆心标签
  if (spec.showCenter !== false) {
    body.push(svgCircle(centerSvg.x, centerSvg.y, 3.2, { fill: FIGURE_COLORS.ink }));
    const centerLabel = spec.centerLabel ?? "O";
    body.push(
      svgText(
        clamp(centerSvg.x - 13, 16, FIGURE_WIDTH - 16),
        clamp(centerSvg.y + 13, 16, FIGURE_HEIGHT - 16),
        centerLabel,
        {
          fontSize: 13.5,
          fontStyle: "italic",
          fontWeight: "700",
          fill: FIGURE_COLORS.ink,
          halo: true,
        },
      ),
    );
  }

  // 8. 圆周点与径向外推标签
  for (const pt of orderedPoints) {
    const ptSvg = toSvg(pt.world);
    const outwardSvg: Point2D = { x: pt.radialWorld.x, y: -pt.radialWorld.y };
    const labelPos = vecAdd(ptSvg, vecScale(outwardSvg, 18));
    body.push(
      svgCircle(ptSvg.x, ptSvg.y, 3.6, {
        fill: FIGURE_COLORS.ink,
        stroke: FIGURE_COLORS.white,
        strokeWidth: 1.3,
      }),
    );
    body.push(
      svgText(
        clamp(labelPos.x, 16, FIGURE_WIDTH - 16),
        clamp(labelPos.y, 16, FIGURE_HEIGHT - 16),
        pt.label,
        {
          fontSize: 13.5,
          fontWeight: "700",
          fill: FIGURE_COLORS.ink,
          halo: true,
        },
      ),
    );
  }

  return {
    svg: svgDocument(body),
    width: FIGURE_WIDTH,
    height: FIGURE_HEIGHT,
    warnings,
  };
}
