/**
 * P04：杠杆与定/动滑轮确定性 SVG 渲染器。
 *
 * 特性：
 * - `lever`：支点三角底座、支持任意倾角 `tiltDeg` 的平衡杠杆、左右竖直受力箭头、
 *   垂直力臂虚线与直角记号
 * - `fixed_pulley`：顶部固定天花板与支架、定滑轮、绕绳、重物及可调拉力方向角
 * - `movable_pulley`：天花板定端绕绳、动滑轮与挂钩重物、上拉绳及方向角
 */

import type { P04FigureSpec } from "@intentform/schema";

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
  vecPerp,
  vecScale,
  vecSub,
  type FigureRenderOutput,
  type Point2D,
} from "./svg-primitives.ts";

/** 绘制带斜线阴影的天花板或支撑底座横梁。 */
function drawHatchedSurface(
  body: string[],
  x1: number,
  x2: number,
  y: number,
  hatchUp: boolean,
): void {
  body.push(svgLine(x1, y, x2, y, { stroke: FIGURE_COLORS.ink, strokeWidth: 2.2 }));
  const dirY = hatchUp ? -10 : 10;
  const dirX = hatchUp ? 7 : -7;
  for (let gx = x1 + 8; gx <= x2 - 8; gx += 16) {
    body.push(svgLine(gx, y, gx + dirX, y + dirY, { stroke: FIGURE_COLORS.muted, strokeWidth: 1.1 }));
  }
}

function renderLever(spec: Readonly<P04FigureSpec>, body: string[]): void {
  const leftVal = spec.leftArm ?? 3;
  const rightVal = spec.rightArm ?? 2;
  const tiltDeg = spec.tiltDeg ?? 0;
  const rad = (tiltDeg * Math.PI) / 180;
  const showArms = spec.showArms !== false;

  // 按实际力臂比例映射到画布宽度内（保底可见长度）
  const totalVal = Math.max(0.5, leftVal + rightVal);
  const totalPx = 330;
  const leftPx = clamp((leftVal / totalVal) * totalPx, 72, 240);
  const rightPx = clamp((rightVal / totalVal) * totalPx, 72, 240);

  const fx = clamp(FIGURE_WIDTH / 2 + (leftPx - rightPx) / 2, 140, 420);
  const fy = 166;
  const fulcrum: Point2D = { x: fx, y: fy };

  // 沿杠杆向右单位向量（tiltDeg > 0 时右端抬高）
  const uBar: Point2D = { x: Math.cos(rad), y: -Math.sin(rad) };
  const uBarNormal: Point2D = { x: -uBar.y, y: uBar.x }; // 指向杠杆下方

  const pLeft = vecSub(fulcrum, vecScale(uBar, leftPx));
  const pRight = vecAdd(fulcrum, vecScale(uBar, rightPx));

  // 1. 支点底座与三角形支架
  const baseY = fy + 44;
  drawHatchedSurface(body, fx - 54, fx + 54, baseY, false);
  body.push(
    svgPolygon(
      [
        { x: fx, y: fy + 3 },
        { x: fx - 18, y: baseY },
        { x: fx + 18, y: baseY },
      ],
      { fill: FIGURE_COLORS.blockFill, stroke: FIGURE_COLORS.ink, strokeWidth: 1.8 },
    ),
  );

  // 2. 杠杆主体（带厚度的旋转矩形）
  const halfThick = 4.2;
  const off = vecScale(uBarNormal, halfThick);
  const corners: readonly Point2D[] = [
    vecSub(pLeft, off),
    vecSub(pRight, off),
    vecAdd(pRight, off),
    vecAdd(pLeft, off),
  ];
  body.push(svgPolygon(corners, { fill: FIGURE_COLORS.surface, stroke: FIGURE_COLORS.ink, strokeWidth: 2 }));

  // 支点转轴与端点标记
  body.push(svgCircle(fx, fy, 4, { fill: FIGURE_COLORS.ink }));
  body.push(svgCircle(pLeft.x, pLeft.y, 3.2, { fill: FIGURE_COLORS.ink }));
  body.push(svgCircle(pRight.x, pRight.y, 3.2, { fill: FIGURE_COLORS.ink }));
  body.push(
    svgText(fx, fy - 18, spec.fulcrumLabel ?? "O", {
      fontSize: 13,
      fontStyle: "italic",
      fontWeight: "700",
      fill: FIGURE_COLORS.ink,
      halo: true,
    }),
  );

  // 3. 左右受力箭头（竖直向下）
  const arrowLen = 78;
  const leftTip: Point2D = { x: pLeft.x, y: clamp(pLeft.y + arrowLen, 30, FIGURE_HEIGHT - 26) };
  const rightTip: Point2D = { x: pRight.x, y: clamp(pRight.y + arrowLen, 30, FIGURE_HEIGHT - 26) };

  body.push(
    ...svgArrow(pLeft, leftTip, {
      stroke: FIGURE_COLORS.accent,
      strokeWidth: 2.3,
      headLength: 9,
      headHalfWidth: 4,
    }),
  );
  body.push(
    svgText(clamp(leftTip.x - 16, 22, FIGURE_WIDTH - 22), leftTip.y - 6, spec.leftForceLabel ?? "F1", {
      fontSize: 13,
      fontWeight: "700",
      fill: FIGURE_COLORS.accent,
      anchor: "end",
      halo: true,
    }),
  );

  body.push(
    ...svgArrow(pRight, rightTip, {
      stroke: FIGURE_COLORS.accent,
      strokeWidth: 2.3,
      headLength: 9,
      headHalfWidth: 4,
    }),
  );
  body.push(
    svgText(clamp(rightTip.x + 16, 22, FIGURE_WIDTH - 22), rightTip.y - 6, spec.rightForceLabel ?? "F2", {
      fontSize: 13,
      fontWeight: "700",
      fill: FIGURE_COLORS.accent,
      anchor: "start",
      halo: true,
    }),
  );

  // 4. 可选力臂辅助线与直角记号
  if (showArms) {
    if (Math.abs(tiltDeg) < 0.5) {
      // 水平杠杆：在杆上方绘制力臂标注线并在端点处标直角记号
      const dimY = fy - 42;
      body.push(svgLine(pLeft.x, fy - 6, pLeft.x, dimY - 4, { stroke: FIGURE_COLORS.muted, strokeWidth: 1.2, dashArray: "4 3" }));
      body.push(svgLine(fx, fy - 24, fx, dimY - 4, { stroke: FIGURE_COLORS.muted, strokeWidth: 1.2, dashArray: "4 3" }));
      body.push(svgLine(pRight.x, fy - 6, pRight.x, dimY - 4, { stroke: FIGURE_COLORS.muted, strokeWidth: 1.2, dashArray: "4 3" }));

      body.push(svgLine(pLeft.x, dimY, fx, dimY, { stroke: FIGURE_COLORS.muted, strokeWidth: 1.3, dashArray: "5 4" }));
      body.push(svgLine(fx, dimY, pRight.x, dimY, { stroke: FIGURE_COLORS.muted, strokeWidth: 1.3, dashArray: "5 4" }));

      body.push(svgRightAngleMark(pLeft, { x: 1, y: 0 }, { x: 0, y: 1 }, 9, FIGURE_COLORS.muted));
      body.push(svgRightAngleMark(pRight, { x: -1, y: 0 }, { x: 0, y: 1 }, 9, FIGURE_COLORS.muted));

      body.push(
        svgText((pLeft.x + fx) / 2, dimY - 12, `L1 = ${fmtNum(leftVal)}`, {
          fontSize: 11,
          fontWeight: "600",
          fill: FIGURE_COLORS.muted,
          halo: true,
        }),
      );
      body.push(
        svgText((fx + pRight.x) / 2, dimY - 12, `L2 = ${fmtNum(rightVal)}`, {
          fontSize: 11,
          fontWeight: "600",
          fill: FIGURE_COLORS.muted,
          halo: true,
        }),
      );
    } else {
      // 倾斜杠杆：从支点 O 向两侧竖直力的作用线作水平垂线即为力臂 L1、L2
      const footLeft: Point2D = { x: pLeft.x, y: fy };
      const footRight: Point2D = { x: pRight.x, y: fy };

      // 力的作用线竖直虚延长线（连接受力点到垂足）
      body.push(svgLine(pLeft.x, pLeft.y, footLeft.x, footLeft.y, { stroke: FIGURE_COLORS.muted, strokeWidth: 1.2, dashArray: "4 4" }));
      body.push(svgLine(pRight.x, pRight.y, footRight.x, footRight.y, { stroke: FIGURE_COLORS.muted, strokeWidth: 1.2, dashArray: "4 4" }));

      // 力臂水平虚线
      body.push(svgLine(fx, fy, footLeft.x, footLeft.y, { stroke: FIGURE_COLORS.muted, strokeWidth: 1.4, dashArray: "5 4" }));
      body.push(svgLine(fx, fy, footRight.x, footRight.y, { stroke: FIGURE_COLORS.muted, strokeWidth: 1.4, dashArray: "5 4" }));

      // 垂足直角记号
      const leftVertDir: Point2D = pLeft.y >= fy ? { x: 0, y: 1 } : { x: 0, y: -1 };
      const rightVertDir: Point2D = pRight.y >= fy ? { x: 0, y: 1 } : { x: 0, y: -1 };
      body.push(svgRightAngleMark(footLeft, { x: 1, y: 0 }, leftVertDir, 9, FIGURE_COLORS.muted));
      body.push(svgRightAngleMark(footRight, { x: -1, y: 0 }, rightVertDir, 9, FIGURE_COLORS.muted));

      const leftLabelOffsetY = pLeft.y >= fy ? -12 : 14;
      const rightLabelOffsetY = pRight.y >= fy ? -12 : 14;
      body.push(
        svgText((fx + footLeft.x) / 2, fy + leftLabelOffsetY, `L1 (${fmtNum(leftVal)})`, {
          fontSize: 11,
          fontWeight: "600",
          fill: FIGURE_COLORS.muted,
          halo: true,
        }),
      );
      body.push(
        svgText((fx + footRight.x) / 2, fy + rightLabelOffsetY, `L2 (${fmtNum(rightVal)})`, {
          fontSize: 11,
          fontWeight: "600",
          fill: FIGURE_COLORS.muted,
          halo: true,
        }),
      );
    }
  }
}

function renderFixedPulley(spec: Readonly<P04FigureSpec>, body: string[]): void {
  const cx = 264;
  const ceilingY = 38;
  const cy = 112;
  const r = 30;
  const pullAngleDeg = spec.pullAngleDeg ?? 0;
  const alpha = (pullAngleDeg * Math.PI) / 180;

  // 1. 顶部固定横梁与吊架
  drawHatchedSurface(body, cx - 108, cx + 108, ceilingY, true);
  body.push(svgLine(cx - 8, ceilingY, cx - 5, cy - 4, { stroke: FIGURE_COLORS.ink, strokeWidth: 2 }));
  body.push(svgLine(cx + 8, ceilingY, cx + 5, cy - 4, { stroke: FIGURE_COLORS.ink, strokeWidth: 2 }));

  // 2. 绕绳路径（左竖直段 + 上圆弧 + 右拉力段）
  const leftTan: Point2D = { x: cx - r, y: cy };
  const uPull: Point2D = { x: Math.sin(alpha), y: Math.cos(alpha) };
  const uRad: Point2D = { x: Math.cos(alpha), y: -Math.sin(alpha) };
  const rightTan: Point2D = vecAdd({ x: cx, y: cy }, vecScale(uRad, r));

  const loadW = 54;
  const loadH = 44;
  const loadTopY = 232;
  body.push(svgLine(leftTan.x, leftTan.y, leftTan.x, loadTopY, { stroke: FIGURE_COLORS.ink, strokeWidth: 2 }));
  body.push(
    svgPath(
      `M ${fmt(leftTan.x)} ${fmt(leftTan.y)} A ${fmt(r)} ${fmt(r)} 0 0 1 ${fmt(rightTan.x)} ${fmt(rightTan.y)}`,
      { stroke: FIGURE_COLORS.ink, strokeWidth: 2 },
    ),
  );

  // 拉力绳与箭头
  const ropeLen = 126;
  const rawPullEnd = vecAdd(rightTan, vecScale(uPull, ropeLen));
  const pullEnd: Point2D = {
    x: clamp(rawPullEnd.x, 36, FIGURE_WIDTH - 42),
    y: clamp(rawPullEnd.y, 44, FIGURE_HEIGHT - 28),
  };
  body.push(
    ...svgArrow(rightTan, pullEnd, {
      stroke: FIGURE_COLORS.accent,
      strokeWidth: 2.3,
      headLength: 9,
      headHalfWidth: 4,
    }),
  );

  const perpPull = vecPerp(uPull);
  body.push(
    svgText(
      clamp(pullEnd.x + uPull.x * 14 - perpPull.x * 12, 24, FIGURE_WIDTH - 24),
      clamp(pullEnd.y + uPull.y * 14 - perpPull.y * 12, 20, FIGURE_HEIGHT - 16),
      spec.rightForceLabel ?? "F",
      { fontSize: 13, fontWeight: "700", fill: FIGURE_COLORS.accent, halo: true },
    ),
  );

  // 偏转角度标注
  if (pullAngleDeg > 2) {
    const refEndY = Math.min(FIGURE_HEIGHT - 30, rightTan.y + 84);
    body.push(svgLine(rightTan.x, rightTan.y, rightTan.x, refEndY, { stroke: FIGURE_COLORS.muted, strokeWidth: 1.2, dashArray: "5 4" }));
    const arcR = 34;
    const arcStart: Point2D = { x: rightTan.x, y: rightTan.y + arcR };
    const arcEnd: Point2D = vecAdd(rightTan, vecScale(uPull, arcR));
    body.push(
      svgPath(
        `M ${fmt(arcStart.x)} ${fmt(arcStart.y)} A ${fmt(arcR)} ${fmt(arcR)} 0 0 0 ${fmt(arcEnd.x)} ${fmt(arcEnd.y)}`,
        { stroke: FIGURE_COLORS.muted, strokeWidth: 1.3 },
      ),
    );
    const halfA = alpha / 2;
    body.push(
      svgText(rightTan.x + (arcR + 18) * Math.sin(halfA), rightTan.y + (arcR + 18) * Math.cos(halfA), `${fmtNum(pullAngleDeg)}°`, {
        fontSize: 11,
        fill: FIGURE_COLORS.muted,
        halo: true,
      }),
    );
  }

  // 3. 定滑轮轮体与中心轴
  body.push(svgCircle(cx, cy, r, { fill: FIGURE_COLORS.blockFill, stroke: FIGURE_COLORS.ink, strokeWidth: 2 }));
  body.push(svgCircle(cx, cy, r - 6, { fill: "none", stroke: FIGURE_COLORS.muted, strokeWidth: 1.1 }));
  body.push(svgCircle(cx, cy, 4.2, { fill: FIGURE_COLORS.ink }));
  body.push(svgLine(cx, ceilingY, cx, cy, { stroke: FIGURE_COLORS.ink, strokeWidth: 2 }));

  // 4. 重物块
  body.push(
    `<rect x="${fmt(leftTan.x - loadW / 2)}" y="${fmt(loadTopY)}" width="${fmt(loadW)}" height="${fmt(loadH)}" fill="${FIGURE_COLORS.blockFill}" stroke="${FIGURE_COLORS.ink}" stroke-width="2" rx="2"/>`,
  );
  body.push(
    svgText(leftTan.x, loadTopY + loadH / 2, spec.loadLabel ?? "G", {
      fontSize: 13,
      fontWeight: "700",
      fill: FIGURE_COLORS.ink,
    }),
  );
}

function renderMovablePulley(spec: Readonly<P04FigureSpec>, body: string[]): void {
  const cx = 276;
  const ceilingY = 38;
  const cy = 186;
  const r = 28;
  const pullAngleDeg = spec.pullAngleDeg ?? 0;
  const alpha = (pullAngleDeg * Math.PI) / 180;

  // 1. 顶部天花板与左固定端
  drawHatchedSurface(body, cx - 115, cx + 115, ceilingY, true);
  const leftTan: Point2D = { x: cx - r, y: cy };
  body.push(svgCircle(leftTan.x, ceilingY, 3.8, { fill: FIGURE_COLORS.ink }));
  body.push(svgLine(leftTan.x, ceilingY, leftTan.x, leftTan.y, { stroke: FIGURE_COLORS.ink, strokeWidth: 2 }));

  // 2. 右上拉绳与绕轮底部圆弧
  const uPull: Point2D = { x: Math.sin(alpha), y: -Math.cos(alpha) };
  const uRad: Point2D = { x: Math.cos(alpha), y: Math.sin(alpha) };
  const rightTan: Point2D = vecAdd({ x: cx, y: cy }, vecScale(uRad, r));

  body.push(
    svgPath(
      `M ${fmt(leftTan.x)} ${fmt(leftTan.y)} A ${fmt(r)} ${fmt(r)} 0 0 0 ${fmt(rightTan.x)} ${fmt(rightTan.y)}`,
      { stroke: FIGURE_COLORS.ink, strokeWidth: 2 },
    ),
  );

  const ropeLen = 122;
  const rawPullEnd = vecAdd(rightTan, vecScale(uPull, ropeLen));
  const pullEnd: Point2D = {
    x: clamp(rawPullEnd.x, 40, FIGURE_WIDTH - 42),
    y: clamp(rawPullEnd.y, ceilingY + 18, FIGURE_HEIGHT - 28),
  };
  body.push(
    ...svgArrow(rightTan, pullEnd, {
      stroke: FIGURE_COLORS.accent,
      strokeWidth: 2.3,
      headLength: 9,
      headHalfWidth: 4,
    }),
  );
  body.push(
    svgText(
      clamp(pullEnd.x + 16, 24, FIGURE_WIDTH - 22),
      clamp(pullEnd.y + 4, 24, FIGURE_HEIGHT - 20),
      spec.rightForceLabel ?? "F",
      { fontSize: 13, fontWeight: "700", fill: FIGURE_COLORS.accent, anchor: "start", halo: true },
    ),
  );

  if (pullAngleDeg > 2) {
    const refTopY = Math.max(ceilingY + 14, rightTan.y - 84);
    body.push(svgLine(rightTan.x, rightTan.y, rightTan.x, refTopY, { stroke: FIGURE_COLORS.muted, strokeWidth: 1.2, dashArray: "5 4" }));
    const arcR = 34;
    const arcStart: Point2D = { x: rightTan.x, y: rightTan.y - arcR };
    const arcEnd: Point2D = vecAdd(rightTan, vecScale(uPull, arcR));
    body.push(
      svgPath(
        `M ${fmt(arcStart.x)} ${fmt(arcStart.y)} A ${fmt(arcR)} ${fmt(arcR)} 0 0 1 ${fmt(arcEnd.x)} ${fmt(arcEnd.y)}`,
        { stroke: FIGURE_COLORS.muted, strokeWidth: 1.3 },
      ),
    );
    const halfA = alpha / 2;
    body.push(
      svgText(rightTan.x + (arcR + 18) * Math.sin(halfA), rightTan.y - (arcR + 18) * Math.cos(halfA), `${fmtNum(pullAngleDeg)}°`, {
        fontSize: 11,
        fill: FIGURE_COLORS.muted,
        halo: true,
      }),
    );
  }

  // 3. 动滑轮轮体、挂钩与下方重物
  body.push(svgCircle(cx, cy, r, { fill: FIGURE_COLORS.blockFill, stroke: FIGURE_COLORS.ink, strokeWidth: 2 }));
  body.push(svgCircle(cx, cy, r - 6, { fill: "none", stroke: FIGURE_COLORS.muted, strokeWidth: 1.1 }));
  body.push(svgCircle(cx, cy, 4.2, { fill: FIGURE_COLORS.ink }));

  const loadW = 56;
  const loadH = 44;
  const loadTopY = cy + r + 24;
  body.push(svgLine(cx, cy, cx, loadTopY, { stroke: FIGURE_COLORS.ink, strokeWidth: 2.2 }));
  body.push(
    `<rect x="${fmt(cx - loadW / 2)}" y="${fmt(loadTopY)}" width="${fmt(loadW)}" height="${fmt(loadH)}" fill="${FIGURE_COLORS.blockFill}" stroke="${FIGURE_COLORS.ink}" stroke-width="2" rx="2"/>`,
  );
  body.push(
    svgText(cx, loadTopY + loadH / 2, spec.loadLabel ?? "G", {
      fontSize: 13,
      fontWeight: "700",
      fill: FIGURE_COLORS.ink,
    }),
  );
}

export function renderP04(spec: Readonly<P04FigureSpec>): FigureRenderOutput {
  const warnings: string[] = [];
  const body: string[] = [];

  if (spec.mechanism === "lever") {
    renderLever(spec, body);
  } else if (spec.mechanism === "fixed_pulley") {
    renderFixedPulley(spec, body);
  } else {
    renderMovablePulley(spec, body);
  }

  return {
    svg: svgDocument(body),
    width: FIGURE_WIDTH,
    height: FIGURE_HEIGHT,
    warnings,
  };
}
