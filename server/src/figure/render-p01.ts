/**
 * P01：基础串并联电路确定性 SVG 渲染器。
 *
 * 特性：
 * - 正交导线回路、标准电池符号（长细正极 + 短粗负极与正负极标注）
 * - 支持串联（series）与并联（parallel，含支路节点圆点）两种拓扑
 * - 支持定值电阻（规范矩形）、灯泡（圆圈内叉）、开关（闭合/断开斜面触点）
 * - 可选主开关、自定义电源标签与电流方向箭头
 */

import type { P01FigureSpec } from "@intentform/schema";

import {
  FIGURE_COLORS,
  FIGURE_HEIGHT,
  FIGURE_WIDTH,
  fmt,
  svgArrowhead,
  svgCircle,
  svgDocument,
  svgLine,
  svgText,
  type FigureRenderOutput,
  type Point2D,
} from "./svg-primitives.ts";

type ComponentSpec = P01FigureSpec["components"][number];

const WIRE_WIDTH = 2;

/** 绘制水平电池符号（左正长细、右负短粗），返回左右接线端点 x 坐标。 */
function drawBattery(
  body: string[],
  cx: number,
  cy: number,
  label: string | undefined,
): readonly [number, number] {
  const gap = 11;
  const posX = cx - gap / 2;
  const negX = cx + gap / 2;
  // 正极长细竖线
  body.push(svgLine(posX, cy - 17, posX, cy + 17, { stroke: FIGURE_COLORS.ink, strokeWidth: 2 }));
  // 负极短粗竖线
  body.push(svgLine(negX, cy - 9, negX, cy + 9, { stroke: FIGURE_COLORS.ink, strokeWidth: 3.6 }));
  // 正负极符号
  body.push(svgText(posX - 10, cy - 13, "+", { fontSize: 12, fontWeight: "700", fill: FIGURE_COLORS.ink }));
  body.push(svgText(negX + 10, cy - 13, "−", { fontSize: 12, fontWeight: "700", fill: FIGURE_COLORS.ink }));
  if (label !== undefined) {
    body.push(
      svgText(cx, cy + 30, label, {
        fontSize: 12,
        fontWeight: "600",
        fill: FIGURE_COLORS.ink,
        halo: true,
      }),
    );
  }
  return [posX, negX];
}

/** 绘制水平单刀开关符号，返回左右接线端点 x 坐标。 */
function drawSwitch(
  body: string[],
  cx: number,
  cy: number,
  closed: boolean,
  label: string,
  labelOffsetY: number,
): readonly [number, number] {
  const halfSpan = 18;
  const x1 = cx - halfSpan;
  const x2 = cx + halfSpan;
  if (closed) {
    body.push(svgLine(x1 + 3, cy, x2 - 3, cy - 2, { stroke: FIGURE_COLORS.ink, strokeWidth: 2.2 }));
  } else {
    body.push(svgLine(x1 + 2.5, cy - 1.5, x2 - 4, cy - 17, { stroke: FIGURE_COLORS.ink, strokeWidth: 2.2 }));
  }
  body.push(svgCircle(x1, cy, 3.2, { fill: FIGURE_COLORS.white, stroke: FIGURE_COLORS.ink, strokeWidth: 1.8 }));
  body.push(svgCircle(x2, cy, 3.2, { fill: FIGURE_COLORS.white, stroke: FIGURE_COLORS.ink, strokeWidth: 1.8 }));
  body.push(
    svgText(cx, cy + labelOffsetY, label, {
      fontSize: 12,
      fontWeight: "600",
      fill: FIGURE_COLORS.ink,
      halo: true,
    }),
  );
  return [x1 - 3.2, x2 + 3.2];
}

/** 绘制水平负载器件（定值电阻 / 灯泡 / 开关），返回左右接线端点 x 坐标。 */
function drawComponent(
  body: string[],
  comp: Readonly<ComponentSpec>,
  cx: number,
  cy: number,
  compact: boolean,
): readonly [number, number] {
  if (comp.kind === "resistor") {
    const w = compact ? 44 : 52;
    const h = compact ? 16 : 20;
    const x1 = cx - w / 2;
    const x2 = cx + w / 2;
    body.push(
      `<rect x="${fmt(x1)}" y="${fmt(cy - h / 2)}" width="${fmt(w)}" height="${fmt(h)}" fill="${FIGURE_COLORS.white}" stroke="${FIGURE_COLORS.ink}" stroke-width="2" rx="1"/>`,
    );
    body.push(
      svgText(cx, cy - h / 2 - 11, comp.label, {
        fontSize: compact ? 11 : 12,
        fontWeight: "600",
        fill: FIGURE_COLORS.ink,
        halo: true,
      }),
    );
    return [x1, x2];
  }

  if (comp.kind === "bulb") {
    const r = compact ? 13 : 16;
    const d = r * Math.SQRT1_2;
    body.push(svgCircle(cx, cy, r, { fill: FIGURE_COLORS.white, stroke: FIGURE_COLORS.ink, strokeWidth: 2 }));
    body.push(svgLine(cx - d, cy - d, cx + d, cy + d, { stroke: FIGURE_COLORS.ink, strokeWidth: 1.7 }));
    body.push(svgLine(cx - d, cy + d, cx + d, cy - d, { stroke: FIGURE_COLORS.ink, strokeWidth: 1.7 }));
    body.push(
      svgText(cx, cy - r - 11, comp.label, {
        fontSize: compact ? 11 : 12,
        fontWeight: "600",
        fill: FIGURE_COLORS.ink,
        halo: true,
      }),
    );
    return [cx - r, cx + r];
  }

  return drawSwitch(body, cx, cy, comp.closed !== false, comp.label, compact ? -20 : -22);
}

/** 在导线上绘制电流方向箭头及标签 I。 */
function drawCurrentMarker(body: string[], pos: Point2D, unitDir: Point2D, labelOffset: Point2D): void {
  body.push(svgArrowhead(pos, unitDir, FIGURE_COLORS.accent, 9, 4.2));
  body.push(
    svgText(pos.x + labelOffset.x, pos.y + labelOffset.y, "I", {
      fontSize: 12,
      fontStyle: "italic",
      fontWeight: "700",
      fill: FIGURE_COLORS.accent,
      halo: true,
    }),
  );
}

/** 绘制底部电源与可选主开关支路。 */
function drawBottomBranch(
  body: string[],
  leftX: number,
  rightX: number,
  bottomY: number,
  spec: Readonly<P01FigureSpec>,
): void {
  const showMainSwitch = spec.showSwitch !== false;
  const sourceLabel = spec.sourceLabel ?? "E";

  if (showMainSwitch) {
    const batX = leftX + (rightX - leftX) * 0.34;
    const swX = leftX + (rightX - leftX) * 0.68;
    const [batL, batR] = drawBattery(body, batX, bottomY, sourceLabel);
    const [swL, swR] = drawSwitch(body, swX, bottomY, spec.switchClosed !== false, "S", 24);
    body.push(svgLine(leftX, bottomY, batL, bottomY, { stroke: FIGURE_COLORS.ink, strokeWidth: WIRE_WIDTH }));
    body.push(svgLine(batR, bottomY, swL, bottomY, { stroke: FIGURE_COLORS.ink, strokeWidth: WIRE_WIDTH }));
    body.push(svgLine(swR, bottomY, rightX, bottomY, { stroke: FIGURE_COLORS.ink, strokeWidth: WIRE_WIDTH }));
  } else {
    const batX = (leftX + rightX) / 2;
    const [batL, batR] = drawBattery(body, batX, bottomY, sourceLabel);
    body.push(svgLine(leftX, bottomY, batL, bottomY, { stroke: FIGURE_COLORS.ink, strokeWidth: WIRE_WIDTH }));
    body.push(svgLine(batR, bottomY, rightX, bottomY, { stroke: FIGURE_COLORS.ink, strokeWidth: WIRE_WIDTH }));
  }
}

export function renderP01(spec: Readonly<P01FigureSpec>): FigureRenderOutput {
  const warnings: string[] = [];
  const body: string[] = [];
  const count = spec.components.length;

  if (spec.topology === "series") {
    const leftX = 78;
    const rightX = 482;
    const topY = 104;
    const bottomY = 252;
    const compact = count >= 4;

    // 左右竖直导线
    body.push(svgLine(leftX, topY, leftX, bottomY, { stroke: FIGURE_COLORS.ink, strokeWidth: WIRE_WIDTH }));
    body.push(svgLine(rightX, topY, rightX, bottomY, { stroke: FIGURE_COLORS.ink, strokeWidth: WIRE_WIDTH }));

    // 顶部串联支路
    const usableStart = leftX + 18;
    const usableEnd = rightX - 18;
    const step = (usableEnd - usableStart) / Math.max(1, count);
    let cursorX = leftX;

    for (let i = 0; i < count; i += 1) {
      const comp = spec.components[i];
      if (comp === undefined) continue;
      const cx = usableStart + step * (i + 0.5);
      const [compL, compR] = drawComponent(body, comp, cx, topY, compact);
      body.push(svgLine(cursorX, topY, compL, topY, { stroke: FIGURE_COLORS.ink, strokeWidth: WIRE_WIDTH }));
      cursorX = compR;
    }
    body.push(svgLine(cursorX, topY, rightX, topY, { stroke: FIGURE_COLORS.ink, strokeWidth: WIRE_WIDTH }));

    // 底部电源与主开关
    drawBottomBranch(body, leftX, rightX, bottomY, spec);

    if (spec.showCurrentArrow === true) {
      drawCurrentMarker(body, { x: leftX, y: (topY + bottomY) / 2 - 4 }, { x: 0, y: -1 }, { x: -16, y: 0 });
      drawCurrentMarker(body, { x: rightX, y: (topY + bottomY) / 2 + 4 }, { x: 0, y: 1 }, { x: 16, y: 0 });
    }
  } else {
    // 并联拓扑
    if (count < 2) {
      warnings.push("并联电路仅包含 1 个器件，已按单支路回路绘制");
    }
    const leftX = 74;
    const rightX = 486;
    const busLeftX = 148;
    const busRightX = 412;
    const bottomY = 278;
    const compact = count >= 4;

    const topBranchY = count >= 4 ? 52 : count === 3 ? 62 : 82;
    const bottomBranchY = count >= 4 ? 212 : count === 3 ? 198 : 182;
    const branchYs: number[] = [];
    for (let i = 0; i < count; i += 1) {
      const ratio = count === 1 ? 0.5 : i / (count - 1);
      branchYs.push(topBranchY + (bottomBranchY - topBranchY) * ratio);
    }
    const firstBranchY = branchYs[0] ?? 120;
    const lastBranchY = branchYs[branchYs.length - 1] ?? 180;
    const midBusY = (firstBranchY + lastBranchY) / 2;

    // 外圈干路导线
    body.push(svgLine(leftX, midBusY, leftX, bottomY, { stroke: FIGURE_COLORS.ink, strokeWidth: WIRE_WIDTH }));
    body.push(svgLine(leftX, midBusY, busLeftX, midBusY, { stroke: FIGURE_COLORS.ink, strokeWidth: WIRE_WIDTH }));
    body.push(svgLine(rightX, midBusY, rightX, bottomY, { stroke: FIGURE_COLORS.ink, strokeWidth: WIRE_WIDTH }));
    body.push(svgLine(busRightX, midBusY, rightX, midBusY, { stroke: FIGURE_COLORS.ink, strokeWidth: WIRE_WIDTH }));

    // 左右垂直汇流母线
    if (count >= 2) {
      body.push(svgLine(busLeftX, firstBranchY, busLeftX, lastBranchY, { stroke: FIGURE_COLORS.ink, strokeWidth: WIRE_WIDTH }));
      body.push(svgLine(busRightX, firstBranchY, busRightX, lastBranchY, { stroke: FIGURE_COLORS.ink, strokeWidth: WIRE_WIDTH }));
      // 干路汇流节点圆点
      body.push(svgCircle(busLeftX, midBusY, 3.5, { fill: FIGURE_COLORS.ink }));
      body.push(svgCircle(busRightX, midBusY, 3.5, { fill: FIGURE_COLORS.ink }));
    }

    // 各并联支路
    const centerX = (busLeftX + busRightX) / 2;
    for (let i = 0; i < count; i += 1) {
      const comp = spec.components[i];
      const by = branchYs[i];
      if (comp === undefined || by === undefined) continue;
      const [compL, compR] = drawComponent(body, comp, centerX, by, compact);
      body.push(svgLine(busLeftX, by, compL, by, { stroke: FIGURE_COLORS.ink, strokeWidth: WIRE_WIDTH }));
      body.push(svgLine(compR, by, busRightX, by, { stroke: FIGURE_COLORS.ink, strokeWidth: WIRE_WIDTH }));
      if (count >= 2) {
        body.push(svgCircle(busLeftX, by, 3.2, { fill: FIGURE_COLORS.ink }));
        body.push(svgCircle(busRightX, by, 3.2, { fill: FIGURE_COLORS.ink }));
      }
    }

    // 底部电源与主开关
    drawBottomBranch(body, leftX, rightX, bottomY, spec);

    if (spec.showCurrentArrow === true) {
      drawCurrentMarker(body, { x: leftX, y: (midBusY + bottomY) / 2 }, { x: 0, y: -1 }, { x: -16, y: 0 });
      drawCurrentMarker(body, { x: (leftX + busLeftX) / 2 + 4, y: midBusY }, { x: 1, y: 0 }, { x: 0, y: -14 });
    }
  }

  return {
    svg: svgDocument(body),
    width: FIGURE_WIDTH,
    height: FIGURE_HEIGHT,
    warnings,
  };
}
