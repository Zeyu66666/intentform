/**
 * P02：混联与测量电路确定性 SVG 渲染器。
 *
 * 支持 4 种经典测量与混联变体：
 * - `series_parallel`：串并联混联电路
 * - `volt_amp_internal`：伏安法测电阻（电流表内接，V 跨接 Rx 与 A）
 * - `volt_amp_external`：伏安法测电阻（电流表外接，V 仅跨接 Rx）
 * - `sliding_rheostat`：滑动变阻器分压/测控电路（带滑片箭头 P）
 */

import type { P02FigureSpec } from "@intentform/schema";

import {
  FIGURE_COLORS,
  FIGURE_HEIGHT,
  FIGURE_WIDTH,
  fmt,
  svgArrow,
  svgCircle,
  svgDocument,
  svgLine,
  svgText,
  type FigureRenderOutput,
} from "./svg-primitives.ts";

const WIRE_WIDTH = 2;

function drawBattery(
  body: string[],
  cx: number,
  cy: number,
  label: string,
): readonly [number, number] {
  const gap = 10;
  const posX = cx - gap / 2;
  const negX = cx + gap / 2;
  body.push(svgLine(posX, cy - 16, posX, cy + 16, { stroke: FIGURE_COLORS.ink, strokeWidth: 2 }));
  body.push(svgLine(negX, cy - 8, negX, cy + 8, { stroke: FIGURE_COLORS.ink, strokeWidth: 3.5 }));
  body.push(svgText(posX - 9, cy - 12, "+", { fontSize: 11, fontWeight: "700", fill: FIGURE_COLORS.ink }));
  body.push(svgText(negX + 9, cy - 12, "−", { fontSize: 11, fontWeight: "700", fill: FIGURE_COLORS.ink }));
  body.push(
    svgText(cx, cy + 28, label, {
      fontSize: 12,
      fontWeight: "600",
      fill: FIGURE_COLORS.ink,
      halo: true,
    }),
  );
  return [posX, negX];
}

function drawSwitch(
  body: string[],
  cx: number,
  cy: number,
  closed: boolean,
): readonly [number, number] {
  const halfSpan = 16;
  const x1 = cx - halfSpan;
  const x2 = cx + halfSpan;
  if (closed) {
    body.push(svgLine(x1 + 3, cy, x2 - 3, cy - 2, { stroke: FIGURE_COLORS.ink, strokeWidth: 2.2 }));
  } else {
    body.push(svgLine(x1 + 2.5, cy - 1.5, x2 - 4, cy - 16, { stroke: FIGURE_COLORS.ink, strokeWidth: 2.2 }));
  }
  body.push(svgCircle(x1, cy, 3, { fill: FIGURE_COLORS.white, stroke: FIGURE_COLORS.ink, strokeWidth: 1.8 }));
  body.push(svgCircle(x2, cy, 3, { fill: FIGURE_COLORS.white, stroke: FIGURE_COLORS.ink, strokeWidth: 1.8 }));
  body.push(
    svgText(cx, cy + 24, "S", {
      fontSize: 12,
      fontWeight: "600",
      fill: FIGURE_COLORS.ink,
      halo: true,
    }),
  );
  return [x1 - 3, x2 + 3];
}

function drawResistor(
  body: string[],
  cx: number,
  cy: number,
  label: string,
  width = 54,
  height = 20,
  labelAbove = true,
): readonly [number, number] {
  const x1 = cx - width / 2;
  const x2 = cx + width / 2;
  body.push(
    `<rect x="${fmt(x1)}" y="${fmt(cy - height / 2)}" width="${fmt(width)}" height="${fmt(height)}" fill="${FIGURE_COLORS.white}" stroke="${FIGURE_COLORS.ink}" stroke-width="2" rx="1"/>`,
  );
  const labelY = labelAbove ? cy - height / 2 - 11 : cy + height / 2 + 14;
  body.push(
    svgText(cx, labelY, label, {
      fontSize: 12,
      fontWeight: "600",
      fill: FIGURE_COLORS.ink,
      halo: true,
    }),
  );
  return [x1, x2];
}

function drawMeter(
  body: string[],
  cx: number,
  cy: number,
  symbol: string,
): readonly [number, number] {
  const r = 16;
  body.push(svgCircle(cx, cy, r, { fill: FIGURE_COLORS.white, stroke: FIGURE_COLORS.accent, strokeWidth: 2 }));
  body.push(
    svgText(cx, cy + 0.5, symbol, {
      fontSize: 13,
      fontWeight: "700",
      fill: FIGURE_COLORS.accent,
    }),
  );
  return [cx - r, cx + r];
}

/** 绘制限流式滑动变阻器（两端串联接入，滑片 P 从右侧引出）。 */
function drawSeriesRheostat(
  body: string[],
  cx: number,
  cy: number,
  label: string,
): readonly [number, number] {
  const w = 68;
  const h = 18;
  const x1 = cx - w / 2;
  const x2 = cx + w / 2;
  const wiperX = cx + 4;
  const topY = cy - h / 2;

  body.push(
    `<rect x="${fmt(x1)}" y="${fmt(topY)}" width="${fmt(w)}" height="${fmt(h)}" fill="${FIGURE_COLORS.white}" stroke="${FIGURE_COLORS.ink}" stroke-width="2" rx="1"/>`,
  );
  // 滑片箭头指向电阻体上缘
  body.push(
    ...svgArrow(
      { x: wiperX, y: topY - 18 },
      { x: wiperX, y: topY - 1 },
      { stroke: FIGURE_COLORS.ink, strokeWidth: 1.8, headLength: 7, headHalfWidth: 3.4 },
    ),
  );
  // 滑片横连至右接线柱
  body.push(svgLine(wiperX, topY - 18, x2 + 12, topY - 18, { stroke: FIGURE_COLORS.ink, strokeWidth: WIRE_WIDTH }));
  body.push(svgLine(x2 + 12, topY - 18, x2 + 12, cy, { stroke: FIGURE_COLORS.ink, strokeWidth: WIRE_WIDTH }));
  body.push(svgText(wiperX - 10, topY - 16, "P", { fontSize: 11, fontWeight: "700", fill: FIGURE_COLORS.ink, halo: true }));
  body.push(svgText(cx, cy + h / 2 + 14, label, { fontSize: 12, fontWeight: "600", fill: FIGURE_COLORS.ink, halo: true }));
  return [x1, x2 + 12];
}

function drawBottomPowerRail(
  body: string[],
  leftX: number,
  rightX: number,
  bottomY: number,
  spec: Readonly<P02FigureSpec>,
  includeSeriesRheostat: boolean,
): void {
  const sourceLabel = spec.sourceLabel ?? "E";
  const closed = spec.switchClosed !== false;

  if (includeSeriesRheostat) {
    const batX = leftX + (rightX - leftX) * 0.22;
    const swX = leftX + (rightX - leftX) * 0.48;
    const rhX = leftX + (rightX - leftX) * 0.77;
    const [batL, batR] = drawBattery(body, batX, bottomY, sourceLabel);
    const [swL, swR] = drawSwitch(body, swX, bottomY, closed);
    const [rhL, rhR] = drawSeriesRheostat(body, rhX, bottomY, "R");
    body.push(svgLine(leftX, bottomY, batL, bottomY, { stroke: FIGURE_COLORS.ink, strokeWidth: WIRE_WIDTH }));
    body.push(svgLine(batR, bottomY, swL, bottomY, { stroke: FIGURE_COLORS.ink, strokeWidth: WIRE_WIDTH }));
    body.push(svgLine(swR, bottomY, rhL, bottomY, { stroke: FIGURE_COLORS.ink, strokeWidth: WIRE_WIDTH }));
    body.push(svgLine(rhR, bottomY, rightX, bottomY, { stroke: FIGURE_COLORS.ink, strokeWidth: WIRE_WIDTH }));
  } else {
    const batX = leftX + (rightX - leftX) * 0.34;
    const swX = leftX + (rightX - leftX) * 0.68;
    const [batL, batR] = drawBattery(body, batX, bottomY, sourceLabel);
    const [swL, swR] = drawSwitch(body, swX, bottomY, closed);
    body.push(svgLine(leftX, bottomY, batL, bottomY, { stroke: FIGURE_COLORS.ink, strokeWidth: WIRE_WIDTH }));
    body.push(svgLine(batR, bottomY, swL, bottomY, { stroke: FIGURE_COLORS.ink, strokeWidth: WIRE_WIDTH }));
    body.push(svgLine(swR, bottomY, rightX, bottomY, { stroke: FIGURE_COLORS.ink, strokeWidth: WIRE_WIDTH }));
  }
}

export function renderP02(spec: Readonly<P02FigureSpec>): FigureRenderOutput {
  const warnings: string[] = [];
  const body: string[] = [];
  const ammeterText = spec.meterLabels?.ammeter ?? "A";
  const voltmeterText = spec.meterLabels?.voltmeter ?? "V";
  const r0 = spec.resistorLabels[0] ?? "R1";
  const r1 = spec.resistorLabels[1];
  const r2 = spec.resistorLabels[2];

  if (spec.variant === "volt_amp_internal") {
    const leftX = 76;
    const rightX = 484;
    const topY = 136;
    const voltY = 56;
    const bottomY = 266;
    const j1X = 148;
    const j2X = 414;
    const showA = spec.showAmmeter !== false;
    const showV = spec.showVoltmeter !== false;
    const showRh = spec.showRheostat !== false;

    // 外框竖直导线
    body.push(svgLine(leftX, topY, leftX, bottomY, { stroke: FIGURE_COLORS.ink, strokeWidth: WIRE_WIDTH }));
    body.push(svgLine(rightX, topY, rightX, bottomY, { stroke: FIGURE_COLORS.ink, strokeWidth: WIRE_WIDTH }));

    // 主测试支路：Rx 与 A 串联
    const rxCenterX = showA ? 232 : 281;
    const [rxL, rxR] = drawResistor(body, rxCenterX, topY, r0, 56, 20, false);
    body.push(svgLine(leftX, topY, rxL, topY, { stroke: FIGURE_COLORS.ink, strokeWidth: WIRE_WIDTH }));
    if (showA) {
      const [aL, aR] = drawMeter(body, 344, topY, ammeterText);
      body.push(svgLine(rxR, topY, aL, topY, { stroke: FIGURE_COLORS.ink, strokeWidth: WIRE_WIDTH }));
      body.push(svgLine(aR, topY, rightX, topY, { stroke: FIGURE_COLORS.ink, strokeWidth: WIRE_WIDTH }));
    } else {
      body.push(svgLine(rxR, topY, rightX, topY, { stroke: FIGURE_COLORS.ink, strokeWidth: WIRE_WIDTH }));
    }

    // 电压表跨接 Rx + A 整体（内接法核心特征）
    if (showV) {
      const [vL, vR] = drawMeter(body, (j1X + j2X) / 2, voltY, voltmeterText);
      body.push(svgLine(j1X, topY, j1X, voltY, { stroke: FIGURE_COLORS.ink, strokeWidth: WIRE_WIDTH }));
      body.push(svgLine(j1X, voltY, vL, voltY, { stroke: FIGURE_COLORS.ink, strokeWidth: WIRE_WIDTH }));
      body.push(svgLine(vR, voltY, j2X, voltY, { stroke: FIGURE_COLORS.ink, strokeWidth: WIRE_WIDTH }));
      body.push(svgLine(j2X, voltY, j2X, topY, { stroke: FIGURE_COLORS.ink, strokeWidth: WIRE_WIDTH }));
      body.push(svgCircle(j1X, topY, 3.5, { fill: FIGURE_COLORS.ink }));
      body.push(svgCircle(j2X, topY, 3.5, { fill: FIGURE_COLORS.ink }));
    }

    drawBottomPowerRail(body, leftX, rightX, bottomY, spec, showRh);
  } else if (spec.variant === "volt_amp_external") {
    const leftX = 76;
    const rightX = 484;
    const topY = 136;
    const voltY = 56;
    const bottomY = 266;
    const j1X = 144;
    const j2X = 312;
    const showA = spec.showAmmeter !== false;
    const showV = spec.showVoltmeter !== false;
    const showRh = spec.showRheostat !== false;

    body.push(svgLine(leftX, topY, leftX, bottomY, { stroke: FIGURE_COLORS.ink, strokeWidth: WIRE_WIDTH }));
    body.push(svgLine(rightX, topY, rightX, bottomY, { stroke: FIGURE_COLORS.ink, strokeWidth: WIRE_WIDTH }));

    // Rx 在电压表内，A 在电压表右侧外接
    const [rxL, rxR] = drawResistor(body, (j1X + j2X) / 2, topY, r0, 56, 20, false);
    body.push(svgLine(leftX, topY, rxL, topY, { stroke: FIGURE_COLORS.ink, strokeWidth: WIRE_WIDTH }));

    if (showA) {
      const [aL, aR] = drawMeter(body, 396, topY, ammeterText);
      body.push(svgLine(rxR, topY, aL, topY, { stroke: FIGURE_COLORS.ink, strokeWidth: WIRE_WIDTH }));
      body.push(svgLine(aR, topY, rightX, topY, { stroke: FIGURE_COLORS.ink, strokeWidth: WIRE_WIDTH }));
    } else {
      body.push(svgLine(rxR, topY, rightX, topY, { stroke: FIGURE_COLORS.ink, strokeWidth: WIRE_WIDTH }));
    }

    // 电压表仅跨接 Rx 两端（外接法核心特征）
    if (showV) {
      const [vL, vR] = drawMeter(body, (j1X + j2X) / 2, voltY, voltmeterText);
      body.push(svgLine(j1X, topY, j1X, voltY, { stroke: FIGURE_COLORS.ink, strokeWidth: WIRE_WIDTH }));
      body.push(svgLine(j1X, voltY, vL, voltY, { stroke: FIGURE_COLORS.ink, strokeWidth: WIRE_WIDTH }));
      body.push(svgLine(vR, voltY, j2X, voltY, { stroke: FIGURE_COLORS.ink, strokeWidth: WIRE_WIDTH }));
      body.push(svgLine(j2X, voltY, j2X, topY, { stroke: FIGURE_COLORS.ink, strokeWidth: WIRE_WIDTH }));
      body.push(svgCircle(j1X, topY, 3.5, { fill: FIGURE_COLORS.ink }));
      body.push(svgCircle(j2X, topY, 3.5, { fill: FIGURE_COLORS.ink }));
    }

    drawBottomPowerRail(body, leftX, rightX, bottomY, spec, showRh);
  } else if (spec.variant === "sliding_rheostat") {
    // 滑动变阻器分压式经典接线
    const leftX = 76;
    const rightX = 484;
    const loadY = 114;
    const voltY = 46;
    const rhY = 198;
    const bottomY = 278;
    const tapLeftX = 128;
    const wiperX = 330;
    const rhBoxX = 206;
    const rhBoxW = 152;
    const rhBoxH = 20;
    const showA = spec.showAmmeter !== false;
    const showV = spec.showVoltmeter !== false;
    const rhLabel = r1 ?? "R";

    // 左右主干导线
    body.push(svgLine(leftX, rhY, leftX, bottomY, { stroke: FIGURE_COLORS.ink, strokeWidth: WIRE_WIDTH }));
    body.push(svgLine(rightX, rhY, rightX, bottomY, { stroke: FIGURE_COLORS.ink, strokeWidth: WIRE_WIDTH }));

    // 滑动变阻器整段接入左右主干（分压接法）
    body.push(svgLine(leftX, rhY, rhBoxX, rhY, { stroke: FIGURE_COLORS.ink, strokeWidth: WIRE_WIDTH }));
    body.push(svgLine(rhBoxX + rhBoxW, rhY, rightX, rhY, { stroke: FIGURE_COLORS.ink, strokeWidth: WIRE_WIDTH }));
    body.push(
      `<rect x="${fmt(rhBoxX)}" y="${fmt(rhY - rhBoxH / 2)}" width="${fmt(rhBoxW)}" height="${fmt(rhBoxH)}" fill="${FIGURE_COLORS.white}" stroke="${FIGURE_COLORS.ink}" stroke-width="2" rx="1"/>`,
    );
    body.push(svgText(rhBoxX + rhBoxW / 2, rhY + rhBoxH / 2 + 15, rhLabel, { fontSize: 12, fontWeight: "600", fill: FIGURE_COLORS.ink, halo: true }));
    body.push(svgCircle(tapLeftX, rhY, 3.5, { fill: FIGURE_COLORS.ink }));

    // 滑片 P 箭头指向电阻体上缘
    body.push(
      ...svgArrow(
        { x: wiperX, y: loadY },
        { x: wiperX, y: rhY - rhBoxH / 2 - 1 },
        { stroke: FIGURE_COLORS.ink, strokeWidth: 2, headLength: 8, headHalfWidth: 3.8 },
      ),
    );
    body.push(svgText(wiperX + 14, rhY - rhBoxH / 2 - 16, "P", { fontSize: 12, fontWeight: "700", fill: FIGURE_COLORS.ink, halo: true }));

    // 上方负载支路：左端 tapLeftX -> Rx -> 可选 A -> 滑片 wiperX
    body.push(svgLine(tapLeftX, rhY, tapLeftX, loadY, { stroke: FIGURE_COLORS.ink, strokeWidth: WIRE_WIDTH }));
    const rxCenterX = showA ? 204 : 228;
    const [rxL, rxR] = drawResistor(body, rxCenterX, loadY, r0, 52, 20, false);
    body.push(svgLine(tapLeftX, loadY, rxL, loadY, { stroke: FIGURE_COLORS.ink, strokeWidth: WIRE_WIDTH }));
    if (showA) {
      const [aL, aR] = drawMeter(body, 286, loadY, ammeterText);
      body.push(svgLine(rxR, loadY, aL, loadY, { stroke: FIGURE_COLORS.ink, strokeWidth: WIRE_WIDTH }));
      body.push(svgLine(aR, loadY, wiperX, loadY, { stroke: FIGURE_COLORS.ink, strokeWidth: WIRE_WIDTH }));
    } else {
      body.push(svgLine(rxR, loadY, wiperX, loadY, { stroke: FIGURE_COLORS.ink, strokeWidth: WIRE_WIDTH }));
    }

    // 可选电压表跨接负载 Rx
    if (showV) {
      const vLeftX = rxL - 16;
      const vRightX = rxR + 16;
      const [vL, vR] = drawMeter(body, rxCenterX, voltY, voltmeterText);
      body.push(svgLine(vLeftX, loadY, vLeftX, voltY, { stroke: FIGURE_COLORS.ink, strokeWidth: WIRE_WIDTH }));
      body.push(svgLine(vLeftX, voltY, vL, voltY, { stroke: FIGURE_COLORS.ink, strokeWidth: WIRE_WIDTH }));
      body.push(svgLine(vR, voltY, vRightX, voltY, { stroke: FIGURE_COLORS.ink, strokeWidth: WIRE_WIDTH }));
      body.push(svgLine(vRightX, voltY, vRightX, loadY, { stroke: FIGURE_COLORS.ink, strokeWidth: WIRE_WIDTH }));
      body.push(svgCircle(vLeftX, loadY, 3.2, { fill: FIGURE_COLORS.ink }));
      body.push(svgCircle(vRightX, loadY, 3.2, { fill: FIGURE_COLORS.ink }));
    }

    drawBottomPowerRail(body, leftX, rightX, bottomY, spec, false);
  } else {
    // series_parallel（混联电路）
    const leftX = 72;
    const rightX = 488;
    const mainY = 140;
    const topBranchY = 98;
    const botBranchY = 182;
    const bottomY = 274;
    const showA = spec.showAmmeter !== false;
    const showV = spec.showVoltmeter === true;
    const showRh = spec.showRheostat === true;

    body.push(svgLine(leftX, mainY, leftX, bottomY, { stroke: FIGURE_COLORS.ink, strokeWidth: WIRE_WIDTH }));
    body.push(svgLine(rightX, mainY, rightX, bottomY, { stroke: FIGURE_COLORS.ink, strokeWidth: WIRE_WIDTH }));

    if (r1 !== undefined && r2 !== undefined) {
      // 3 电阻经典混联：R1 串联 + (R2 // R3)
      const busL = 296;
      const busR = 446;
      let cursorX = leftX;
      if (showA) {
        const [aL, aR] = drawMeter(body, 132, mainY, ammeterText);
        body.push(svgLine(cursorX, mainY, aL, mainY, { stroke: FIGURE_COLORS.ink, strokeWidth: WIRE_WIDTH }));
        cursorX = aR;
      }
      const r0X = showA ? 224 : 184;
      const [r0L, r0R] = drawResistor(body, r0X, mainY, r0, 52, 20, true);
      body.push(svgLine(cursorX, mainY, r0L, mainY, { stroke: FIGURE_COLORS.ink, strokeWidth: WIRE_WIDTH }));
      body.push(svgLine(r0R, mainY, busL, mainY, { stroke: FIGURE_COLORS.ink, strokeWidth: WIRE_WIDTH }));

      // 并联块 (R2 // R3)
      body.push(svgLine(busL, topBranchY, busL, botBranchY, { stroke: FIGURE_COLORS.ink, strokeWidth: WIRE_WIDTH }));
      body.push(svgLine(busR, topBranchY, busR, botBranchY, { stroke: FIGURE_COLORS.ink, strokeWidth: WIRE_WIDTH }));
      body.push(svgLine(busR, mainY, rightX, mainY, { stroke: FIGURE_COLORS.ink, strokeWidth: WIRE_WIDTH }));
      body.push(svgCircle(busL, mainY, 3.5, { fill: FIGURE_COLORS.ink }));
      body.push(svgCircle(busR, mainY, 3.5, { fill: FIGURE_COLORS.ink }));

      const parMidX = (busL + busR) / 2;
      const [r1L, r1R] = drawResistor(body, parMidX, topBranchY, r1, 52, 18, true);
      body.push(svgLine(busL, topBranchY, r1L, topBranchY, { stroke: FIGURE_COLORS.ink, strokeWidth: WIRE_WIDTH }));
      body.push(svgLine(r1R, topBranchY, busR, topBranchY, { stroke: FIGURE_COLORS.ink, strokeWidth: WIRE_WIDTH }));

      const [r2L, r2R] = drawResistor(body, parMidX, botBranchY, r2, 52, 18, false);
      body.push(svgLine(busL, botBranchY, r2L, botBranchY, { stroke: FIGURE_COLORS.ink, strokeWidth: WIRE_WIDTH }));
      body.push(svgLine(r2R, botBranchY, busR, botBranchY, { stroke: FIGURE_COLORS.ink, strokeWidth: WIRE_WIDTH }));

      if (showV) {
        const voltY = 42;
        const [vL, vR] = drawMeter(body, parMidX, voltY, voltmeterText);
        body.push(svgLine(busL, topBranchY, busL, voltY, { stroke: FIGURE_COLORS.ink, strokeWidth: WIRE_WIDTH }));
        body.push(svgLine(busL, voltY, vL, voltY, { stroke: FIGURE_COLORS.ink, strokeWidth: WIRE_WIDTH }));
        body.push(svgLine(vR, voltY, busR, voltY, { stroke: FIGURE_COLORS.ink, strokeWidth: WIRE_WIDTH }));
        body.push(svgLine(busR, voltY, busR, topBranchY, { stroke: FIGURE_COLORS.ink, strokeWidth: WIRE_WIDTH }));
        body.push(svgCircle(busL, topBranchY, 3.2, { fill: FIGURE_COLORS.ink }));
        body.push(svgCircle(busR, topBranchY, 3.2, { fill: FIGURE_COLORS.ink }));
      }
    } else if (r1 !== undefined) {
      // 2 电阻混联：R1 // R2 并联块 + 干路电流表（及可选底部滑变器串联）
      const busL = showA ? 228 : 168;
      const busR = 432;
      let cursorX = leftX;
      if (showA) {
        const [aL, aR] = drawMeter(body, 148, mainY, ammeterText);
        body.push(svgLine(cursorX, mainY, aL, mainY, { stroke: FIGURE_COLORS.ink, strokeWidth: WIRE_WIDTH }));
        cursorX = aR;
      }
      body.push(svgLine(cursorX, mainY, busL, mainY, { stroke: FIGURE_COLORS.ink, strokeWidth: WIRE_WIDTH }));
      body.push(svgLine(busL, topBranchY, busL, botBranchY, { stroke: FIGURE_COLORS.ink, strokeWidth: WIRE_WIDTH }));
      body.push(svgLine(busR, topBranchY, busR, botBranchY, { stroke: FIGURE_COLORS.ink, strokeWidth: WIRE_WIDTH }));
      body.push(svgLine(busR, mainY, rightX, mainY, { stroke: FIGURE_COLORS.ink, strokeWidth: WIRE_WIDTH }));
      body.push(svgCircle(busL, mainY, 3.5, { fill: FIGURE_COLORS.ink }));
      body.push(svgCircle(busR, mainY, 3.5, { fill: FIGURE_COLORS.ink }));

      const parMidX = (busL + busR) / 2;
      const [r0L, r0R] = drawResistor(body, parMidX, topBranchY, r0, 56, 18, true);
      body.push(svgLine(busL, topBranchY, r0L, topBranchY, { stroke: FIGURE_COLORS.ink, strokeWidth: WIRE_WIDTH }));
      body.push(svgLine(r0R, topBranchY, busR, topBranchY, { stroke: FIGURE_COLORS.ink, strokeWidth: WIRE_WIDTH }));

      const [r1L, r1R] = drawResistor(body, parMidX, botBranchY, r1, 56, 18, false);
      body.push(svgLine(busL, botBranchY, r1L, botBranchY, { stroke: FIGURE_COLORS.ink, strokeWidth: WIRE_WIDTH }));
      body.push(svgLine(r1R, botBranchY, busR, botBranchY, { stroke: FIGURE_COLORS.ink, strokeWidth: WIRE_WIDTH }));

      if (showV) {
        const voltY = 42;
        const [vL, vR] = drawMeter(body, parMidX, voltY, voltmeterText);
        body.push(svgLine(busL, topBranchY, busL, voltY, { stroke: FIGURE_COLORS.ink, strokeWidth: WIRE_WIDTH }));
        body.push(svgLine(busL, voltY, vL, voltY, { stroke: FIGURE_COLORS.ink, strokeWidth: WIRE_WIDTH }));
        body.push(svgLine(vR, voltY, busR, voltY, { stroke: FIGURE_COLORS.ink, strokeWidth: WIRE_WIDTH }));
        body.push(svgLine(busR, voltY, busR, topBranchY, { stroke: FIGURE_COLORS.ink, strokeWidth: WIRE_WIDTH }));
        body.push(svgCircle(busL, topBranchY, 3.2, { fill: FIGURE_COLORS.ink }));
        body.push(svgCircle(busR, topBranchY, 3.2, { fill: FIGURE_COLORS.ink }));
      }
    } else {
      warnings.push("混联电路仅提供了 1 个电阻标签，已退化为单电阻测量回路");
      const [r0L, r0R] = drawResistor(body, 280, mainY, r0, 56, 20, true);
      body.push(svgLine(leftX, mainY, r0L, mainY, { stroke: FIGURE_COLORS.ink, strokeWidth: WIRE_WIDTH }));
      body.push(svgLine(r0R, mainY, rightX, mainY, { stroke: FIGURE_COLORS.ink, strokeWidth: WIRE_WIDTH }));
    }

    drawBottomPowerRail(body, leftX, rightX, bottomY, spec, showRh);
  }

  return {
    svg: svgDocument(body),
    width: FIGURE_WIDTH,
    height: FIGURE_HEIGHT,
    warnings,
  };
}
