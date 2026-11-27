/**
 * P09：液体压强与浮力确定性 SVG 渲染器。
 *
 * 特性：
 * - 敞口烧杯容器、桌面阴影线、`liquidLevel` 液面波纹与液面三角记号、`liquidLabel`
 * - 精准呈现 4 种物块沉浮状态：
 *   - `floating`（漂浮于液面）
 *   - `suspended`（悬浮于液体中部）
 *   - `sinking`（沉底紧贴杯底）
 *   - `submerged_tethered`（浸没水中并由细线竖直系于杯底）
 * - 支持绘制非重叠受力矢量箭头（`G`、`F_buoy`、`N`、`T`）
 * - 支持右侧深度标尺线（`depthMarkers`，如 `h1`/`h2`）
 */

import type { P09FigureSpec } from "@intentform/schema";

import {
  clamp,
  FIGURE_COLORS,
  FIGURE_HEIGHT,
  FIGURE_WIDTH,
  fmt,
  svgArrow,
  svgCircle,
  svgDocument,
  svgLine,
  svgPath,
  svgText,
  type FigureRenderOutput,
  type Point2D,
} from "./svg-primitives.ts";

type FluidForce = NonNullable<P09FigureSpec["forces"]>[number];

const BEAKER_LEFT = 140;
const BEAKER_RIGHT = 380;
const BEAKER_TOP = 54;
const BEAKER_BOTTOM = 294;
const BEAKER_WIDTH = BEAKER_RIGHT - BEAKER_LEFT;
const BEAKER_HEIGHT = BEAKER_BOTTOM - BEAKER_TOP;

const FORCE_DISPLAY: Readonly<Record<FluidForce, string>> = {
  G: "G",
  F_buoy: "F浮",
  N: "N",
  T: "T",
};

export function renderP09(spec: Readonly<P09FigureSpec>): FigureRenderOutput {
  const warnings: string[] = [];
  const body: string[] = [];

  // 1. 支撑桌面与斜线阴影纹
  body.push(svgLine(68, BEAKER_BOTTOM + 2, 470, BEAKER_BOTTOM + 2, { stroke: FIGURE_COLORS.ink, strokeWidth: 2 }));
  for (let gx = 78; gx <= 462; gx += 18) {
    body.push(svgLine(gx, BEAKER_BOTTOM + 2, gx - 8, BEAKER_BOTTOM + 12, { stroke: FIGURE_COLORS.muted, strokeWidth: 1.1 }));
  }

  // 2. 液体填充区域与液面波线
  const liquidH = BEAKER_HEIGHT * clamp(spec.liquidLevel, 0.3, 0.9);
  const liquidTopY = BEAKER_BOTTOM - liquidH;

  body.push(
    `<rect x="${fmt(BEAKER_LEFT + 1)}" y="${fmt(liquidTopY)}" width="${fmt(BEAKER_WIDTH - 2)}" height="${fmt(liquidH)}" fill="${FIGURE_COLORS.accentFill}"/>`,
  );

  // 液内短横虚线水纹（保证黑白打印也清晰辨识液面以下区域）
  const rippleRows = Math.max(2, Math.floor(liquidH / 34));
  for (let row = 1; row <= rippleRows; row += 1) {
    const ry = liquidTopY + (liquidH * row) / (rippleRows + 1);
    const offset = row % 2 === 0 ? 18 : 8;
    body.push(
      svgLine(BEAKER_LEFT + offset, ry, BEAKER_LEFT + 52 + offset, ry, {
        stroke: FIGURE_COLORS.grid,
        strokeWidth: 1.2,
      }),
    );
    body.push(
      svgLine(BEAKER_RIGHT - 56 - offset, ry, BEAKER_RIGHT - offset, ry, {
        stroke: FIGURE_COLORS.grid,
        strokeWidth: 1.2,
      }),
    );
  }

  // 顶部液面微浪线
  const waveSegs = 6;
  const segW = BEAKER_WIDTH / waveSegs;
  const waveParts: string[] = [`M ${fmt(BEAKER_LEFT)} ${fmt(liquidTopY)}`];
  for (let i = 0; i < waveSegs; i += 1) {
    const sx = BEAKER_LEFT + i * segW;
    const ctrlY = i % 2 === 0 ? liquidTopY - 2.5 : liquidTopY + 2.5;
    waveParts.push(`Q ${fmt(sx + segW / 2)} ${fmt(ctrlY)} ${fmt(sx + segW)} ${fmt(liquidTopY)}`);
  }
  body.push(svgPath(waveParts.join(" "), { stroke: FIGURE_COLORS.accent, strokeWidth: 1.8 }));

  // 液面三角标号 ▽
  const markX = BEAKER_LEFT + 26;
  body.push(
    svgPath(
      `M ${fmt(markX - 5)} ${fmt(liquidTopY - 7)} L ${fmt(markX + 5)} ${fmt(liquidTopY - 7)} L ${fmt(markX)} ${fmt(liquidTopY - 1)} Z`,
      { fill: FIGURE_COLORS.accent, stroke: FIGURE_COLORS.accent, strokeWidth: 1 },
    ),
  );
  body.push(svgLine(markX - 7, liquidTopY + 4, markX + 7, liquidTopY + 4, { stroke: FIGURE_COLORS.accent, strokeWidth: 1.1 }));

  // 液体名称标签
  body.push(
    svgText(BEAKER_LEFT + 16, BEAKER_BOTTOM - 16, spec.liquidLabel ?? "液体", {
      fontSize: 12,
      fontWeight: "600",
      fill: FIGURE_COLORS.muted,
      anchor: "start",
      halo: true,
    }),
  );

  // 3. 敞口烧杯外壁（带顶部微外翻杯口）
  const beakerPath = [
    `M ${fmt(BEAKER_LEFT - 8)} ${fmt(BEAKER_TOP)}`,
    `L ${fmt(BEAKER_LEFT)} ${fmt(BEAKER_TOP + 6)}`,
    `L ${fmt(BEAKER_LEFT)} ${fmt(BEAKER_BOTTOM - 6)}`,
    `Q ${fmt(BEAKER_LEFT)} ${fmt(BEAKER_BOTTOM)} ${fmt(BEAKER_LEFT + 6)} ${fmt(BEAKER_BOTTOM)}`,
    `L ${fmt(BEAKER_RIGHT - 6)} ${fmt(BEAKER_BOTTOM)}`,
    `Q ${fmt(BEAKER_RIGHT)} ${fmt(BEAKER_BOTTOM)} ${fmt(BEAKER_RIGHT)} ${fmt(BEAKER_BOTTOM - 6)}`,
    `L ${fmt(BEAKER_RIGHT)} ${fmt(BEAKER_TOP + 6)}`,
    `L ${fmt(BEAKER_RIGHT + 8)} ${fmt(BEAKER_TOP)}`,
  ].join(" ");
  body.push(svgPath(beakerPath, { stroke: FIGURE_COLORS.ink, strokeWidth: 2.3 }));

  // 4. 物块定位（按 objectState 严格排布）
  const blockW = 58;
  const blockH = 44;
  const objX = (BEAKER_LEFT + BEAKER_RIGHT) / 2;
  let objCenterY: number;

  if (spec.objectState === "floating") {
    // 漂浮：约 60% 浸没液面以下，40% 露出液面之上
    objCenterY = clamp(liquidTopY + blockH * 0.1, BEAKER_TOP + blockH / 2 + 4, BEAKER_BOTTOM - blockH / 2 - 14);
  } else if (spec.objectState === "suspended") {
    // 悬浮：完全浸没且不接触杯底
    const minCy = liquidTopY + blockH / 2 + 12;
    const maxCy = BEAKER_BOTTOM - blockH / 2 - 16;
    if (minCy > maxCy) {
      warnings.push("液面偏低，悬浮物块与液面/杯底间距已自动紧凑适配");
      objCenterY = (liquidTopY + BEAKER_BOTTOM) / 2;
    } else {
      objCenterY = (minCy + maxCy) / 2;
    }
  } else if (spec.objectState === "sinking") {
    // 沉底：底面紧贴烧杯底面
    objCenterY = BEAKER_BOTTOM - blockH / 2 - 1;
  } else {
    // submerged_tethered：完全浸没水中并由细线拉住系于杯底
    const minCy = liquidTopY + blockH / 2 + 10;
    const maxCy = BEAKER_BOTTOM - blockH / 2 - 28;
    if (minCy > maxCy) {
      warnings.push("液面偏低，系绳浸没物块高度已自动紧凑适配");
      objCenterY = Math.max(liquidTopY + blockH / 2 + 4, BEAKER_BOTTOM - blockH / 2 - 18);
    } else {
      objCenterY = minCy + (maxCy - minCy) * 0.45;
    }
    // 底部系绳与锚点
    const blockBottomY = objCenterY + blockH / 2;
    body.push(svgLine(objX, blockBottomY, objX, BEAKER_BOTTOM, { stroke: FIGURE_COLORS.ink, strokeWidth: 1.7 }));
    body.push(svgCircle(objX, BEAKER_BOTTOM - 1, 3.2, { fill: FIGURE_COLORS.ink }));
  }

  // 绘制物块矩形、质心与名称
  body.push(
    `<rect x="${fmt(objX - blockW / 2)}" y="${fmt(objCenterY - blockH / 2)}" width="${fmt(blockW)}" height="${fmt(blockH)}" fill="${FIGURE_COLORS.blockFill}" stroke="${FIGURE_COLORS.ink}" stroke-width="2" rx="2"/>`,
  );
  body.push(svgCircle(objX, objCenterY, 3, { fill: FIGURE_COLORS.ink }));

  if (spec.objectLabel !== undefined) {
    body.push(
      svgText(objX - blockW / 2 + 11, objCenterY - blockH / 2 + 12, spec.objectLabel, {
        fontSize: 12,
        fontWeight: "700",
        fill: FIGURE_COLORS.ink,
        anchor: "start",
        halo: true,
      }),
    );
  }

  // 5. 受力矢量箭头（上向力 F_buoy/N 与下向力 G/T 分列防重叠）
  const forces = spec.forces ?? [];
  const upForces: FluidForce[] = forces.filter((f) => f === "F_buoy" || f === "N");
  const downForces: FluidForce[] = forces.filter((f) => f === "G" || f === "T");

  for (let idx = 0; idx < upForces.length; idx += 1) {
    const f = upForces[idx];
    if (f === undefined) continue;
    const xShift = upForces.length === 2 ? (idx === 0 ? -11 : 11) : 0;
    const arrowLen = f === "F_buoy" ? 72 : 56;
    const start: Point2D = {
      x: objX + xShift,
      y: f === "N" ? objCenterY + blockH / 2 : objCenterY,
    };
    const end: Point2D = {
      x: objX + xShift,
      y: clamp(start.y - arrowLen, 20, start.y - 26),
    };
    body.push(
      ...svgArrow(start, end, {
        stroke: FIGURE_COLORS.accent,
        strokeWidth: 2.2,
        headLength: 8.5,
        headHalfWidth: 3.8,
      }),
    );
    const labelSide = xShift < 0 ? -10 : 12;
    const anchor = xShift < 0 ? "end" : "start";
    body.push(
      svgText(end.x + labelSide, end.y + 4, FORCE_DISPLAY[f], {
        fontSize: 12,
        fontWeight: "700",
        fill: FIGURE_COLORS.accent,
        anchor,
        halo: true,
      }),
    );
  }

  for (let idx = 0; idx < downForces.length; idx += 1) {
    const f = downForces[idx];
    if (f === undefined) continue;
    const xShift = downForces.length === 2 ? (idx === 0 ? -11 : 11) : 0;
    const arrowLen = f === "G" ? 68 : 52;
    const start: Point2D = {
      x: objX + xShift,
      y: f === "T" ? objCenterY + blockH / 2 : objCenterY,
    };
    const end: Point2D = {
      x: objX + xShift,
      y: clamp(start.y + arrowLen, start.y + 24, FIGURE_HEIGHT - 16),
    };
    body.push(
      ...svgArrow(start, end, {
        stroke: FIGURE_COLORS.ink,
        strokeWidth: 2.2,
        headLength: 8.5,
        headHalfWidth: 3.8,
      }),
    );
    const labelSide = xShift < 0 ? -10 : 12;
    const anchor = xShift < 0 ? "end" : "start";
    body.push(
      svgText(end.x + labelSide, end.y - 4, FORCE_DISPLAY[f], {
        fontSize: 12,
        fontWeight: "700",
        fill: FIGURE_COLORS.ink,
        anchor,
        halo: true,
      }),
    );
  }

  // 6. 可选深度标尺线（右侧标尺）
  const markers = spec.depthMarkers ?? [];
  if (markers.length > 0) {
    const sortedMarkers = [...markers].sort((a, b) => a.depthRatio - b.depthRatio);
    const lastDimX = BEAKER_RIGHT + 26 + (sortedMarkers.length - 1) * 34;

    // 液面基准水平虚线
    body.push(
      svgLine(BEAKER_RIGHT, liquidTopY, Math.min(FIGURE_WIDTH - 14, lastDimX + 10), liquidTopY, {
        stroke: FIGURE_COLORS.muted,
        strokeWidth: 1.2,
        dashArray: "4 3",
      }),
    );

    for (let idx = 0; idx < sortedMarkers.length; idx += 1) {
      const marker = sortedMarkers[idx];
      if (marker === undefined) continue;
      const dimX = Math.min(FIGURE_WIDTH - 24, BEAKER_RIGHT + 26 + idx * 34);
      const markerY = liquidTopY + liquidH * clamp(marker.depthRatio, 0.05, 0.98);

      // 杯内参考点与水平虚线
      body.push(svgCircle(BEAKER_RIGHT - 22, markerY, 2.8, { fill: FIGURE_COLORS.muted }));
      body.push(
        svgLine(BEAKER_RIGHT - 22, markerY, dimX + 6, markerY, {
          stroke: FIGURE_COLORS.muted,
          strokeWidth: 1.2,
          dashArray: "4 3",
        }),
      );

      // 竖直双向深度标尺箭头
      if (markerY - liquidTopY > 18) {
        body.push(
          ...svgArrow(
            { x: dimX, y: (liquidTopY + markerY) / 2 },
            { x: dimX, y: liquidTopY },
            { stroke: FIGURE_COLORS.muted, strokeWidth: 1.3, headLength: 6.5, headHalfWidth: 3 },
          ),
        );
        body.push(
          ...svgArrow(
            { x: dimX, y: (liquidTopY + markerY) / 2 },
            { x: dimX, y: markerY },
            { stroke: FIGURE_COLORS.muted, strokeWidth: 1.3, headLength: 6.5, headHalfWidth: 3 },
          ),
        );
      } else {
        body.push(svgLine(dimX, liquidTopY, dimX, markerY, { stroke: FIGURE_COLORS.muted, strokeWidth: 1.3 }));
      }

      body.push(
        svgText(dimX + 10, (liquidTopY + markerY) / 2, marker.label, {
          fontSize: 11,
          fontWeight: "600",
          fill: FIGURE_COLORS.ink,
          anchor: "start",
          halo: true,
        }),
      );
    }
  }

  return {
    svg: svgDocument(body),
    width: FIGURE_WIDTH,
    height: FIGURE_HEIGHT,
    warnings,
  };
}
