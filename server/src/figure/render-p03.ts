/**
 * P03：斜面与受力分析确定性 SVG 渲染器。
 *
 * 特性：
 * - 地面与斜线阴影纹、几何倾角精确的直角三角斜面与倾角弧 `θ`
 * - 可选粗糙摩擦表面短斜线纹、可选沿斜面正交虚线坐标系
 * - 贴合斜面的物块矩形与质心圆点、7 种精准方向力矢量箭头及防重叠标签排版
 */

import type { P03FigureSpec } from "@intentform/schema";

import {
  clamp,
  FIGURE_COLORS,
  FIGURE_HEIGHT,
  FIGURE_WIDTH,
  fmt,
  fmtNum,
  svgArrow,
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
  type FigureRenderOutput,
  type Point2D,
} from "./svg-primitives.ts";

type ForceSpec = P03FigureSpec["forces"][number];

function forceDirectionVector(force: Readonly<ForceSpec>, thetaRad: number): Point2D {
  const cosT = Math.cos(thetaRad);
  const sinT = Math.sin(thetaRad);
  switch (force.direction) {
    case "down":
      return { x: 0, y: 1 };
    case "normal_up":
      return { x: -sinT, y: -cosT };
    case "up_slope":
      return { x: cosT, y: -sinT };
    case "down_slope":
      return { x: -cosT, y: sinT };
    case "horizontal_right":
      return { x: 1, y: 0 };
    case "horizontal_left":
      return { x: -1, y: 0 };
    case "custom": {
      const rad = ((force.customAngleDeg ?? 0) * Math.PI) / 180;
      return { x: Math.cos(rad), y: -Math.sin(rad) };
    }
  }
}

export function renderP03(spec: Readonly<P03FigureSpec>): FigureRenderOutput {
  const warnings: string[] = [];
  const thetaRad = (spec.angleDeg * Math.PI) / 180;
  const cosT = Math.cos(thetaRad);
  const sinT = Math.sin(thetaRad);
  const tanT = Math.tan(thetaRad);

  // 根据倾角自适应确定斜面底边与高度（保持几何角度严格等于 angleDeg）
  const maxBase = 300;
  const maxHeight = 165;
  let baseLen = Math.min(maxBase, maxHeight / tanT);
  let inclineH = baseLen * tanT;
  if (inclineH < 52) {
    inclineH = 52;
    baseLen = Math.min(340, inclineH / tanT);
    inclineH = baseLen * tanT;
  }

  const groundY = 290;
  const leftX = (FIGURE_WIDTH - baseLen) / 2 - 10;
  const rightX = leftX + baseLen;
  const topY = groundY - inclineH;

  const pLeft: Point2D = { x: leftX, y: groundY };
  const pRight: Point2D = { x: rightX, y: groundY };
  const pTop: Point2D = { x: rightX, y: topY };

  // 沿斜面向上单位向量 & 垂直斜面向上单位向量（SVG 坐标 Y 向下）
  const uSlope: Point2D = { x: cosT, y: -sinT };
  const uNormal: Point2D = { x: -sinT, y: -cosT };

  const body: string[] = [];

  // 1. 地面与斜线阴影纹
  const groundStart = 42;
  const groundEnd = FIGURE_WIDTH - 42;
  body.push(svgLine(groundStart, groundY, groundEnd, groundY, { stroke: FIGURE_COLORS.ink, strokeWidth: 2 }));
  for (let gx = groundStart + 8; gx <= groundEnd - 8; gx += 18) {
    body.push(svgLine(gx, groundY, gx - 8, groundY + 10, { stroke: FIGURE_COLORS.muted, strokeWidth: 1.1 }));
  }

  // 2. 斜面直角三角形
  body.push(
    svgPolygon([pLeft, pRight, pTop], {
      fill: FIGURE_COLORS.surface,
      stroke: FIGURE_COLORS.ink,
      strokeWidth: 2,
    }),
  );
  body.push(svgRightAngleMark(pRight, { x: -1, y: 0 }, { x: 0, y: -1 }, 11, FIGURE_COLORS.muted));

  // 3. 可选粗糙摩擦表面短斜线纹
  if (spec.showFrictionSurface === true) {
    const hypLen = Math.hypot(baseLen, inclineH);
    const count = Math.max(6, Math.floor(hypLen / 18));
    for (let i = 1; i < count; i += 1) {
      const dist = (hypLen * i) / count;
      const onSlope = vecAdd(pLeft, vecScale(uSlope, dist));
      // 短纹朝斜面向内略偏左
      const tickEnd = vecAdd(onSlope, vecAdd(vecScale(uNormal, -8), vecScale(uSlope, -5)));
      body.push(svgLine(onSlope.x, onSlope.y, tickEnd.x, tickEnd.y, { stroke: FIGURE_COLORS.muted, strokeWidth: 1.1 }));
    }
  }

  // 4. 倾角圆弧与标签
  if (spec.showAngleLabel !== false) {
    const arcR = clamp(baseLen * 0.2, 26, 44);
    const arcStart: Point2D = { x: pLeft.x + arcR, y: pLeft.y };
    const arcEnd: Point2D = { x: pLeft.x + arcR * cosT, y: pLeft.y - arcR * sinT };
    body.push(
      svgPath(
        `M ${fmt(arcStart.x)} ${fmt(arcStart.y)} A ${fmt(arcR)} ${fmt(arcR)} 0 0 0 ${fmt(arcEnd.x)} ${fmt(arcEnd.y)}`,
        { stroke: FIGURE_COLORS.muted, strokeWidth: 1.4 },
      ),
    );
    const halfAngle = thetaRad / 2;
    const labelR = arcR + 18;
    const lx = pLeft.x + labelR * Math.cos(halfAngle);
    const ly = pLeft.y - labelR * Math.sin(halfAngle);
    body.push(
      svgText(lx, ly, `${fmtNum(spec.angleDeg)}°`, {
        fontSize: 12,
        fill: FIGURE_COLORS.ink,
        anchor: "start",
        halo: true,
      }),
    );
  }

  // 5. 物块贴合斜面（放在斜面中点偏上一点，留出下方重力箭头空间）
  const hypLen = Math.hypot(baseLen, inclineH);
  const blockW = 58;
  const blockH = 34;
  const contactCenter = vecAdd(pLeft, vecScale(uSlope, hypLen * 0.54));
  const com = vecAdd(contactCenter, vecScale(uNormal, blockH / 2));

  const halfW = vecScale(uSlope, blockW / 2);
  const halfH = vecScale(uNormal, blockH / 2);
  const c1 = vecSub(vecSub(com, halfW), halfH);
  const c2 = vecSub(vecAdd(com, halfW), halfH);
  const c3 = vecAdd(vecAdd(com, halfW), halfH);
  const c4 = vecAdd(vecSub(com, halfW), halfH);

  // 可选沿斜面正交虚线轴
  if (spec.showAxes === true) {
    const axisHalf = 112;
    const xA = vecSub(com, vecScale(uSlope, axisHalf));
    const xB = vecAdd(com, vecScale(uSlope, axisHalf));
    const yA = vecSub(com, vecScale(uNormal, axisHalf * 0.8));
    const yB = vecAdd(com, vecScale(uNormal, axisHalf * 0.95));
    body.push(
      svgLine(clamp(xA.x, 18, FIGURE_WIDTH - 18), clamp(xA.y, 18, FIGURE_HEIGHT - 18), clamp(xB.x, 18, FIGURE_WIDTH - 18), clamp(xB.y, 18, FIGURE_HEIGHT - 18), {
        stroke: FIGURE_COLORS.muted,
        strokeWidth: 1.2,
        dashArray: "5 4",
      }),
    );
    body.push(
      svgLine(clamp(yA.x, 18, FIGURE_WIDTH - 18), clamp(yA.y, 18, FIGURE_HEIGHT - 18), clamp(yB.x, 18, FIGURE_WIDTH - 18), clamp(yB.y, 18, FIGURE_HEIGHT - 18), {
        stroke: FIGURE_COLORS.muted,
        strokeWidth: 1.2,
        dashArray: "5 4",
      }),
    );
    body.push(
      svgText(clamp(xB.x + 10, 18, FIGURE_WIDTH - 18), clamp(xB.y, 16, FIGURE_HEIGHT - 16), "x", {
        fontSize: 12,
        fontStyle: "italic",
        fill: FIGURE_COLORS.muted,
        halo: true,
      }),
    );
    body.push(
      svgText(clamp(yB.x, 18, FIGURE_WIDTH - 18), clamp(yB.y - 10, 16, FIGURE_HEIGHT - 16), "y", {
        fontSize: 12,
        fontStyle: "italic",
        fill: FIGURE_COLORS.muted,
        halo: true,
      }),
    );
  }

  body.push(
    svgPolygon([c1, c2, c3, c4], {
      fill: FIGURE_COLORS.blockFill,
      stroke: FIGURE_COLORS.ink,
      strokeWidth: 2,
    }),
  );
  body.push(svgCircle(com.x, com.y, 3.2, { fill: FIGURE_COLORS.ink }));

  if (spec.blockLabel !== undefined) {
    const blPos = vecAdd(com, vecAdd(vecScale(uSlope, -blockW * 0.22), vecScale(uNormal, blockH * 0.16)));
    body.push(
      svgText(blPos.x, blPos.y, spec.blockLabel, {
        fontSize: 12,
        fontWeight: "600",
        fill: FIGURE_COLORS.muted,
        halo: true,
      }),
    );
  }

  // 6. 受力矢量与防重叠标签
  const baseArrowLen = 74;
  const placedLabels: Point2D[] = [];

  for (const force of spec.forces) {
    const dir = forceDirectionVector(force, thetaRad);
    const desiredLen = baseArrowLen * (force.magnitude ?? 1);
    const rawTip = vecAdd(com, vecScale(dir, desiredLen));
    const tip: Point2D = {
      x: clamp(rawTip.x, 26, FIGURE_WIDTH - 26),
      y: clamp(rawTip.y, 24, FIGURE_HEIGHT - 22),
    };
    const actualLen = vecLen(vecSub(tip, com));
    if (actualLen < desiredLen - 12) {
      warnings.push(`力 ${force.label} 长度超出画布边缘，已自动截断适配`);
    }

    const color = force.dashed === true ? FIGURE_COLORS.muted : FIGURE_COLORS.accent;
    body.push(
      ...svgArrow(com, tip, {
        stroke: color,
        strokeWidth: 2.2,
        ...(force.dashed === true ? { dashArray: "5 4" } : {}),
        headLength: 9,
        headHalfWidth: 4,
      }),
    );

    // 避让已摆放的标签
    const perp = vecPerp(dir);
    let labelPos: Point2D = {
      x: clamp(tip.x + dir.x * 14 + perp.x * 4, 22, FIGURE_WIDTH - 22),
      y: clamp(tip.y + dir.y * 14 + perp.y * 4, 18, FIGURE_HEIGHT - 16),
    };
    const offsets = [0, 16, -16, 28, -28];
    for (const shift of offsets) {
      const candidate: Point2D = {
        x: clamp(tip.x + dir.x * 14 + perp.x * shift, 22, FIGURE_WIDTH - 22),
        y: clamp(tip.y + dir.y * 14 + perp.y * shift, 18, FIGURE_HEIGHT - 16),
      };
      const overlaps = placedLabels.some((prev) => vecLen(vecSub(prev, candidate)) < 22);
      if (!overlaps) {
        labelPos = candidate;
        break;
      }
    }
    placedLabels.push(labelPos);

    body.push(
      svgText(labelPos.x, labelPos.y, force.label, {
        fontSize: 13,
        fontWeight: "700",
        fill: color,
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
