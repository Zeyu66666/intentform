/**
 * C02：蒸馏装置确定性 SVG 渲染器。
 *
 * 包含：
 * - 加热源：酒精灯（`alcohol_lamp`）/ 本生灯（`burner`）/ 水浴加热（`water_bath`）
 * - 铁架台支撑蒸馏烧瓶（圆底 + 液体 + 沸石 + 支管）
 * - 温度计（`branch` 水银球位于支管口处 vs `liquid` 伸入液面下的纠错演示）
 * - 李比希直形冷凝管（`bottom_in_top_out` 下进上出 vs `top_in_bottom_out` 反向）
 * - 牛角管与锥形瓶接收器及关键器材标注
 */

import type { C02FigureSpec } from "@intentform/schema";

import {
  FIGURE_COLORS,
  FIGURE_HEIGHT,
  FIGURE_WIDTH,
  fmt,
  svgArrow,
  svgCircle,
  svgDocument,
  svgLine,
  svgPath,
  svgPolygon,
  svgText,
  vecAdd,
  vecPerp,
  vecScale,
  vecSub,
  vecUnit,
  type FigureRenderOutput,
  type Point2D,
} from "./svg-primitives.ts";

function drawFlame(cx: number, baseY: number, height: number): readonly string[] {
  const topY = baseY - height;
  const halfW = height * 0.34;
  return [
    svgPath(
      `M ${fmt(cx)} ${fmt(topY)} C ${fmt(cx + halfW)} ${fmt(baseY - height * 0.45)}, ${fmt(cx + halfW)} ${fmt(baseY - 2)}, ${fmt(cx)} ${fmt(baseY)} C ${fmt(cx - halfW)} ${fmt(baseY - 2)}, ${fmt(cx - halfW)} ${fmt(baseY - height * 0.45)}, ${fmt(cx)} ${fmt(topY)} Z`,
      { fill: FIGURE_COLORS.surface, stroke: FIGURE_COLORS.ink, strokeWidth: 1.4 },
    ),
    svgPath(
      `M ${fmt(cx)} ${fmt(baseY - height * 0.56)} C ${fmt(cx + halfW * 0.48)} ${fmt(baseY - height * 0.28)}, ${fmt(cx + halfW * 0.42)} ${fmt(baseY - 2)}, ${fmt(cx)} ${fmt(baseY - 1)} C ${fmt(cx - halfW * 0.42)} ${fmt(baseY - 2)}, ${fmt(cx - halfW * 0.48)} ${fmt(baseY - height * 0.28)}, ${fmt(cx)} ${fmt(baseY - height * 0.56)} Z`,
      { fill: FIGURE_COLORS.blockFill, stroke: FIGURE_COLORS.muted, strokeWidth: 1 },
    ),
  ];
}

function drawAlcoholLamp(cx: number, baseY: number, compact: boolean): readonly string[] {
  const parts: string[] = [];
  const bodyH = compact ? 28 : 34;
  const topY = baseY - bodyH;
  const topHw = compact ? 14 : 17;
  const botHw = compact ? 22 : 26;
  const flameH = compact ? 18 : 22;

  // 灯身
  parts.push(
    svgPolygon(
      [
        { x: cx - topHw, y: topY },
        { x: cx + topHw, y: topY },
        { x: cx + botHw, y: baseY },
        { x: cx - botHw, y: baseY },
      ],
      { fill: FIGURE_COLORS.white, stroke: FIGURE_COLORS.ink, strokeWidth: 1.7 },
    ),
  );
  // 酒精液面
  parts.push(
    svgPolygon(
      [
        { x: cx - topHw - 4, y: topY + bodyH * 0.45 },
        { x: cx + topHw + 4, y: topY + bodyH * 0.45 },
        { x: cx + botHw - 1, y: baseY - 1 },
        { x: cx - botHw + 1, y: baseY - 1 },
      ],
      { fill: FIGURE_COLORS.accentFill, stroke: "none" },
    ),
  );
  // 灯颈与灯芯
  parts.push(
    svgPolygon(
      [
        { x: cx - 6, y: topY - 6 },
        { x: cx + 6, y: topY - 6 },
        { x: cx + 7, y: topY },
        { x: cx - 7, y: topY },
      ],
      { fill: FIGURE_COLORS.blockFill, stroke: FIGURE_COLORS.ink, strokeWidth: 1.3 },
    ),
  );
  parts.push(svgLine(cx, topY - 10, cx, topY - 6, { stroke: FIGURE_COLORS.ink, strokeWidth: 2 }));
  parts.push(...drawFlame(cx, topY - 10, flameH));
  return parts;
}

function drawBurner(cx: number, baseY: number): readonly string[] {
  const parts: string[] = [];
  // 底座
  parts.push(
    svgPolygon(
      [
        { x: cx - 22, y: baseY - 6 },
        { x: cx + 22, y: baseY - 6 },
        { x: cx + 26, y: baseY },
        { x: cx - 26, y: baseY },
      ],
      { fill: FIGURE_COLORS.blockFill, stroke: FIGURE_COLORS.ink, strokeWidth: 1.6 },
    ),
  );
  // 金属灯管
  parts.push(
    svgPolygon(
      [
        { x: cx - 5, y: baseY - 46 },
        { x: cx + 5, y: baseY - 46 },
        { x: cx + 6, y: baseY - 6 },
        { x: cx - 6, y: baseY - 6 },
      ],
      { fill: FIGURE_COLORS.surface, stroke: FIGURE_COLORS.ink, strokeWidth: 1.6 },
    ),
  );
  // 进气口
  parts.push(svgCircle(cx, baseY - 16, 2.5, { fill: FIGURE_COLORS.muted }));
  parts.push(...drawFlame(cx, baseY - 46, 24));
  return parts;
}

export function renderC02(spec: Readonly<C02FigureSpec>): FigureRenderOutput {
  const warnings: string[] = [];
  const body: string[] = [];

  const heatSource = spec.heatSource ?? "alcohol_lamp";
  const flaskLabel = spec.labels?.flask ?? "蒸馏烧瓶";
  const thermoLabel = spec.labels?.thermometer ?? "温度计";
  const condenserLabel = spec.labels?.condenser ?? "直形冷凝管";
  const receiverLabel = spec.labels?.receiver ?? "锥形瓶";

  if (spec.thermometerPosition === "liquid") {
    warnings.push("温度计水银球伸入液面以下（非标准蒸馏测温位置）");
  }
  if (spec.condenserFlow === "top_in_bottom_out") {
    warnings.push("冷凝水采用上进下出（逆向非标准冷却流向）");
  }

  const tableY = 312;
  const flaskCx = 132;
  const flaskCy = heatSource === "water_bath" ? 182 : 190;
  const flaskR = 32;
  const neckHalfW = 8;
  const neckTopY = 82;
  const branchY = 114;

  // 1. 实验台基准线
  body.push(svgLine(24, tableY, 536, tableY, { stroke: FIGURE_COLORS.grid, strokeWidth: 1.5 }));

  // 2. 左侧铁架台（支撑蒸馏烧瓶）
  body.push(
    svgPolygon(
      [
        { x: 34, y: 304 },
        { x: 96, y: 304 },
        { x: 96, y: tableY },
        { x: 34, y: tableY },
      ],
      { fill: FIGURE_COLORS.blockFill, stroke: FIGURE_COLORS.ink, strokeWidth: 1.6 },
    ),
  );
  body.push(
    svgPolygon(
      [
        { x: 52, y: 52 },
        { x: 58, y: 52 },
        { x: 58, y: 304 },
        { x: 52, y: 304 },
      ],
      { fill: FIGURE_COLORS.blockFill, stroke: FIGURE_COLORS.ink, strokeWidth: 1.5 },
    ),
  );
  // 烧瓶颈夹
  body.push(svgLine(58, 98, flaskCx - neckHalfW, 98, { stroke: FIGURE_COLORS.ink, strokeWidth: 2.6 }));
  body.push(
    svgPolygon(
      [
        { x: 48, y: 93 },
        { x: 63, y: 93 },
        { x: 63, y: 103 },
        { x: 48, y: 103 },
      ],
      { fill: FIGURE_COLORS.muted, stroke: FIGURE_COLORS.ink, strokeWidth: 1.2 },
    ),
  );

  // 3. 石棉网、加热源（含可选水浴烧杯）
  const gauzeY = heatSource === "water_bath" ? 244 : 226;
  // 铁圈撑起石棉网
  body.push(svgLine(58, gauzeY + 2, 92, gauzeY + 2, { stroke: FIGURE_COLORS.ink, strokeWidth: 2.4 }));
  body.push(svgLine(92, gauzeY, 172, gauzeY, { stroke: FIGURE_COLORS.ink, strokeWidth: 2.4 }));
  body.push(svgLine(98, gauzeY + 3, 166, gauzeY + 3, { stroke: FIGURE_COLORS.muted, strokeWidth: 1.3, dashArray: "3 2" }));

  if (heatSource === "water_bath") {
    // 水浴烧杯包覆蒸馏烧瓶下半部
    const bathLeft = 88;
    const bathRight = 176;
    const bathTopY = 172;
    const bathWaterY = 186;
    body.push(
      svgPolygon(
        [
          { x: bathLeft + 2, y: bathWaterY },
          { x: bathRight - 2, y: bathWaterY },
          { x: bathRight - 2, y: gauzeY - 2 },
          { x: bathLeft + 2, y: gauzeY - 2 },
        ],
        { fill: FIGURE_COLORS.accentFill, stroke: "none", opacity: 0.7 },
      ),
    );
    body.push(
      svgPath(
        `M ${fmt(bathLeft)} ${fmt(bathTopY)} L ${fmt(bathLeft)} ${fmt(gauzeY - 1)} L ${fmt(bathRight)} ${fmt(gauzeY - 1)} L ${fmt(bathRight)} ${fmt(bathTopY)}`,
        { stroke: FIGURE_COLORS.ink, strokeWidth: 1.8 },
      ),
    );
    body.push(
      svgText(176, 236, "水浴", {
        fontSize: 11,
        fontWeight: "600",
        fill: FIGURE_COLORS.accent,
        anchor: "start",
        halo: true,
      }),
    );
    body.push(...drawAlcoholLamp(flaskCx, tableY, true));
  } else if (heatSource === "burner") {
    body.push(...drawBurner(flaskCx, tableY));
  } else {
    body.push(...drawAlcoholLamp(flaskCx, tableY, false));
  }

  // 4. 蒸馏烧瓶（圆底 + 液面 + 沸石 + 瓶颈 + 支管）
  const liquidTopY = flaskCy + 4;
  const dyLiq = liquidTopY - flaskCy;
  const chordHalfW = Math.sqrt(Math.max(0, flaskR * flaskR - dyLiq * dyLiq)) - 1.5;

  // 圆底白底（盖住水浴背景）
  body.push(svgCircle(flaskCx, flaskCy, flaskR, { fill: FIGURE_COLORS.white, stroke: FIGURE_COLORS.ink, strokeWidth: 2 }));
  // 烧瓶内待蒸馏液体（精确弦弓形）
  body.push(
    svgPath(
      `M ${fmt(flaskCx - chordHalfW)} ${fmt(liquidTopY)} A ${fmt(flaskR - 1.5)} ${fmt(flaskR - 1.5)} 0 0 0 ${fmt(flaskCx + chordHalfW)} ${fmt(liquidTopY)} Z`,
      { fill: FIGURE_COLORS.accentFill, stroke: "none" },
    ),
  );
  body.push(
    svgLine(flaskCx - chordHalfW, liquidTopY, flaskCx + chordHalfW, liquidTopY, {
      stroke: FIGURE_COLORS.accent,
      strokeWidth: 1.5,
    }),
  );
  // 沸石颗粒
  body.push(svgCircle(flaskCx - 8, flaskCy + flaskR - 7, 2.2, { fill: FIGURE_COLORS.muted }));
  body.push(svgCircle(flaskCx + 4, flaskCy + flaskR - 6, 2.2, { fill: FIGURE_COLORS.muted }));
  body.push(svgCircle(flaskCx + 11, flaskCy + flaskR - 9, 1.9, { fill: FIGURE_COLORS.muted }));

  // 瓶颈（擦除圆底上交界线）
  const neckJoinY = flaskCy - Math.sqrt(flaskR * flaskR - neckHalfW * neckHalfW);
  body.push(
    svgPolygon(
      [
        { x: flaskCx - neckHalfW + 1, y: neckTopY },
        { x: flaskCx + neckHalfW - 1, y: neckTopY },
        { x: flaskCx + neckHalfW - 1, y: neckJoinY + 3 },
        { x: flaskCx - neckHalfW + 1, y: neckJoinY + 3 },
      ],
      { fill: FIGURE_COLORS.white, stroke: "none" },
    ),
  );
  body.push(svgLine(flaskCx - neckHalfW, neckTopY, flaskCx - neckHalfW, neckJoinY, { stroke: FIGURE_COLORS.ink, strokeWidth: 2 }));
  body.push(svgLine(flaskCx + neckHalfW, neckTopY, flaskCx + neckHalfW, branchY - 3, { stroke: FIGURE_COLORS.ink, strokeWidth: 2 }));
  body.push(svgLine(flaskCx + neckHalfW, branchY + 4, flaskCx + neckHalfW, neckJoinY, { stroke: FIGURE_COLORS.ink, strokeWidth: 2 }));

  // 橡皮塞
  body.push(
    svgPolygon(
      [
        { x: flaskCx - neckHalfW - 2, y: neckTopY - 7 },
        { x: flaskCx + neckHalfW + 2, y: neckTopY - 7 },
        { x: flaskCx + neckHalfW, y: neckTopY + 5 },
        { x: flaskCx - neckHalfW, y: neckTopY + 5 },
      ],
      { fill: FIGURE_COLORS.blockFill, stroke: FIGURE_COLORS.ink, strokeWidth: 1.5 },
    ),
  );

  // 5. 温度计（水银球位置精确区分 branch vs liquid）
  const bulbY = spec.thermometerPosition === "branch" ? branchY + 1 : liquidTopY + 13;
  const thermoTopY = 28;
  body.push(
    svgPolygon(
      [
        { x: flaskCx - 2, y: thermoTopY },
        { x: flaskCx + 2, y: thermoTopY },
        { x: flaskCx + 2, y: bulbY - 3 },
        { x: flaskCx - 2, y: bulbY - 3 },
      ],
      { fill: FIGURE_COLORS.white, stroke: FIGURE_COLORS.ink, strokeWidth: 1.2 },
    ),
  );
  // 内部水银柱
  body.push(svgLine(flaskCx, thermoTopY + 18, flaskCx, bulbY, { stroke: FIGURE_COLORS.accent, strokeWidth: 1.4 }));
  // 刻度短线
  for (let ty = thermoTopY + 8; ty <= neckTopY - 12; ty += 7) {
    body.push(svgLine(flaskCx + 2, ty, flaskCx + 5.5, ty, { stroke: FIGURE_COLORS.muted, strokeWidth: 0.9 }));
  }
  // 水银球
  body.push(
    svgCircle(flaskCx, bulbY, 3.8, {
      fill: FIGURE_COLORS.accent,
      stroke: FIGURE_COLORS.ink,
      strokeWidth: 1.2,
    }),
  );

  // 6. 支管 + 李比希直形冷凝管
  const condStart: Point2D = { x: 204, y: 138 };
  const condEnd: Point2D = { x: 396, y: 206 };
  const condDir = vecUnit(vecSub(condEnd, condStart));
  const condNormal = vecPerp(condDir); // 指向右下方（或左上方，取绝对方向确定上下）
  // 保证 upNormal 指向画布上方（y < 0），downNormal 指向画布下方（y > 0）
  const upNormal: Point2D = condNormal.y < 0 ? condNormal : { x: -condNormal.x, y: -condNormal.y };
  const downNormal: Point2D = { x: -upNormal.x, y: -upNormal.y };

  // 蒸馏烧瓶支管连接到冷凝管入口
  const branchTopStart: Point2D = { x: flaskCx + neckHalfW, y: branchY - 3 };
  const branchBotStart: Point2D = { x: flaskCx + neckHalfW, y: branchY + 4 };
  const innerHalfW = 3.5;
  const jacketHalfW = 12;

  const pInnerStartTop = vecAdd(condStart, vecScale(upNormal, innerHalfW));
  const pInnerStartBot = vecAdd(condStart, vecScale(downNormal, innerHalfW));
  const pInnerEndTop = vecAdd(condEnd, vecScale(upNormal, innerHalfW));
  const pInnerEndBot = vecAdd(condEnd, vecScale(downNormal, innerHalfW));

  // 支管上下壁
  body.push(svgLine(branchTopStart.x, branchTopStart.y, pInnerStartTop.x, pInnerStartTop.y, { stroke: FIGURE_COLORS.ink, strokeWidth: 1.8 }));
  body.push(svgLine(branchBotStart.x, branchBotStart.y, pInnerStartBot.x, pInnerStartBot.y, { stroke: FIGURE_COLORS.ink, strokeWidth: 1.8 }));

  // 冷凝管水套（沿中心线 12%..88%）
  const condLen = Math.hypot(condEnd.x - condStart.x, condEnd.y - condStart.y);
  const jStart = vecAdd(condStart, vecScale(condDir, condLen * 0.1));
  const jEnd = vecAdd(condStart, vecScale(condDir, condLen * 0.9));

  const j1 = vecAdd(jStart, vecScale(upNormal, jacketHalfW));
  const j2 = vecAdd(jEnd, vecScale(upNormal, jacketHalfW));
  const j3 = vecAdd(jEnd, vecScale(downNormal, jacketHalfW));
  const j4 = vecAdd(jStart, vecScale(downNormal, jacketHalfW));

  // 水套浅蓝冷却水背景
  body.push(svgPolygon([j1, j2, j3, j4], { fill: FIGURE_COLORS.accentFill, stroke: FIGURE_COLORS.ink, strokeWidth: 1.8 }));
  // 内管白底与管壁（贯穿水套）
  body.push(
    svgPolygon([pInnerStartTop, pInnerEndTop, pInnerEndBot, pInnerStartBot], {
      fill: FIGURE_COLORS.white,
      stroke: "none",
    }),
  );
  body.push(svgLine(pInnerStartTop.x, pInnerStartTop.y, pInnerEndTop.x, pInnerEndTop.y, { stroke: FIGURE_COLORS.ink, strokeWidth: 1.6 }));
  body.push(svgLine(pInnerStartBot.x, pInnerStartBot.y, pInnerEndBot.x, pInnerEndBot.y, { stroke: FIGURE_COLORS.ink, strokeWidth: 1.6 }));

  // 胶塞衔接处（支管进冷凝管处）
  const stopperA = vecAdd(condStart, vecScale(upNormal, 6.5));
  const stopperB = vecAdd(vecAdd(condStart, vecScale(condDir, 10)), vecScale(upNormal, 6.5));
  const stopperC = vecAdd(vecAdd(condStart, vecScale(condDir, 10)), vecScale(downNormal, 6.5));
  const stopperD = vecAdd(condStart, vecScale(downNormal, 6.5));
  body.push(svgPolygon([stopperA, stopperB, stopperC, stopperD], { fill: FIGURE_COLORS.blockFill, stroke: FIGURE_COLORS.ink, strokeWidth: 1.2 }));

  // 冷凝管支撑铁架台（中部）
  const condMid = vecAdd(condStart, vecScale(condDir, condLen * 0.5));
  body.push(svgLine(condMid.x, condMid.y + jacketHalfW + 1, condMid.x, 304, { stroke: FIGURE_COLORS.muted, strokeWidth: 3 }));
  body.push(
    svgPolygon(
      [
        { x: condMid.x - 24, y: 304 },
        { x: condMid.x + 24, y: 304 },
        { x: condMid.x + 24, y: tableY },
        { x: condMid.x - 24, y: tableY },
      ],
      { fill: FIGURE_COLORS.blockFill, stroke: FIGURE_COLORS.ink, strokeWidth: 1.4 },
    ),
  );

  // 上水口（靠左高处）与下水口（靠右低处）
  const upperPortBase = vecAdd(vecAdd(jStart, vecScale(condDir, 16)), vecScale(upNormal, jacketHalfW));
  const upperPortTip = vecAdd(upperPortBase, vecScale(upNormal, 14));
  const lowerPortBase = vecAdd(vecAdd(jEnd, vecScale(condDir, -16)), vecScale(downNormal, jacketHalfW));
  const lowerPortTip = vecAdd(lowerPortBase, vecScale(downNormal, 14));

  body.push(svgLine(upperPortBase.x - 3, upperPortBase.y, upperPortTip.x - 3, upperPortTip.y, { stroke: FIGURE_COLORS.ink, strokeWidth: 1.6 }));
  body.push(svgLine(upperPortBase.x + 3, upperPortBase.y, upperPortTip.x + 3, upperPortTip.y, { stroke: FIGURE_COLORS.ink, strokeWidth: 1.6 }));
  body.push(svgLine(lowerPortBase.x - 3, lowerPortBase.y, lowerPortTip.x - 3, lowerPortTip.y, { stroke: FIGURE_COLORS.ink, strokeWidth: 1.6 }));
  body.push(svgLine(lowerPortBase.x + 3, lowerPortBase.y, lowerPortTip.x + 3, lowerPortTip.y, { stroke: FIGURE_COLORS.ink, strokeWidth: 1.6 }));

  // 冷凝水流向箭头
  if (spec.condenserFlow === "bottom_in_top_out") {
    // 下进上出
    body.push(
      ...svgArrow(
        vecAdd(lowerPortTip, vecScale(downNormal, 26)),
        vecAdd(lowerPortTip, vecScale(downNormal, 3)),
        { stroke: FIGURE_COLORS.accent, strokeWidth: 2, headLength: 8, headHalfWidth: 3.5 },
      ),
    );
    body.push(
      ...svgArrow(
        vecAdd(upperPortTip, vecScale(upNormal, 3)),
        vecAdd(upperPortTip, vecScale(upNormal, 26)),
        { stroke: FIGURE_COLORS.accent, strokeWidth: 2, headLength: 8, headHalfWidth: 3.5 },
      ),
    );
    body.push(
      svgText(lowerPortTip.x - 6, lowerPortTip.y + 38, "冷水进", {
        fontSize: 11,
        fontWeight: "600",
        fill: FIGURE_COLORS.accent,
        halo: true,
      }),
    );
    body.push(
      svgText(upperPortTip.x + 4, upperPortTip.y - 34, "温水出", {
        fontSize: 11,
        fontWeight: "600",
        fill: FIGURE_COLORS.accent,
        halo: true,
      }),
    );
  } else {
    // 上进下出（纠错演示）
    body.push(
      ...svgArrow(
        vecAdd(upperPortTip, vecScale(upNormal, 26)),
        vecAdd(upperPortTip, vecScale(upNormal, 3)),
        { stroke: FIGURE_COLORS.accent, strokeWidth: 2, headLength: 8, headHalfWidth: 3.5 },
      ),
    );
    body.push(
      ...svgArrow(
        vecAdd(lowerPortTip, vecScale(downNormal, 3)),
        vecAdd(lowerPortTip, vecScale(downNormal, 26)),
        { stroke: FIGURE_COLORS.accent, strokeWidth: 2, headLength: 8, headHalfWidth: 3.5 },
      ),
    );
    body.push(
      svgText(upperPortTip.x + 4, upperPortTip.y - 34, "水进", {
        fontSize: 11,
        fontWeight: "600",
        fill: FIGURE_COLORS.accent,
        halo: true,
      }),
    );
    body.push(
      svgText(lowerPortTip.x - 6, lowerPortTip.y + 38, "水出", {
        fontSize: 11,
        fontWeight: "600",
        fill: FIGURE_COLORS.accent,
        halo: true,
      }),
    );
  }

  // 7. 牛角管与锥形瓶接收器（敞口防密闭升压）
  const recvCx = 456;
  const recvNeckTopY = 224;
  const recvNeckBotY = 248;
  const recvBotY = 310;
  const recvNeckHw = 11;
  const recvBaseHw = 36;

  // 牛角管弯头
  body.push(
    svgPath(
      `M ${fmt(pInnerEndTop.x)} ${fmt(pInnerEndTop.y)} Q ${fmt(recvCx + 4)} ${fmt(208)} ${fmt(recvCx + 3.5)} ${fmt(236)}`,
      { stroke: FIGURE_COLORS.ink, strokeWidth: 1.8 },
    ),
  );
  body.push(
    svgPath(
      `M ${fmt(pInnerEndBot.x)} ${fmt(pInnerEndBot.y)} Q ${fmt(recvCx - 4)} ${fmt(214)} ${fmt(recvCx - 3.5)} ${fmt(236)}`,
      { stroke: FIGURE_COLORS.ink, strokeWidth: 1.8 },
    ),
  );
  // 滴落液滴
  body.push(svgCircle(recvCx, 250, 2.2, { fill: FIGURE_COLORS.accent }));

  // 锥形瓶内馏分液体
  const distLiqY = 286;
  const distRatio = (distLiqY - recvNeckBotY) / (recvBotY - recvNeckBotY);
  const distHw = recvNeckHw + distRatio * (recvBaseHw - recvNeckHw) - 1.5;
  body.push(
    svgPolygon(
      [
        { x: recvCx - distHw, y: distLiqY },
        { x: recvCx + distHw, y: distLiqY },
        { x: recvCx + recvBaseHw - 2, y: recvBotY - 1 },
        { x: recvCx - recvBaseHw + 2, y: recvBotY - 1 },
      ],
      { fill: FIGURE_COLORS.accentFill, stroke: "none" },
    ),
  );
  body.push(
    svgLine(recvCx - distHw, distLiqY, recvCx + distHw, distLiqY, {
      stroke: FIGURE_COLORS.accent,
      strokeWidth: 1.4,
    }),
  );

  // 锥形瓶外壳
  body.push(
    svgPath(
      `M ${fmt(recvCx - recvNeckHw - 2)} ${fmt(recvNeckTopY)} L ${fmt(recvCx - recvNeckHw)} ${fmt(recvNeckBotY)} L ${fmt(recvCx - recvBaseHw)} ${fmt(recvBotY - 4)} Q ${fmt(recvCx - recvBaseHw)} ${fmt(recvBotY)} ${fmt(recvCx - recvBaseHw + 5)} ${fmt(recvBotY)} L ${fmt(recvCx + recvBaseHw - 5)} ${fmt(recvBotY)} Q ${fmt(recvCx + recvBaseHw)} ${fmt(recvBotY)} ${fmt(recvCx + recvBaseHw)} ${fmt(recvBotY - 4)} L ${fmt(recvCx + recvNeckHw)} ${fmt(recvNeckBotY)} L ${fmt(recvCx + recvNeckHw + 2)} ${fmt(recvNeckTopY)}`,
      { stroke: FIGURE_COLORS.ink, strokeWidth: 2 },
    ),
  );

  // 8. 器材标注
  body.push(svgLine(flaskCx + 4, 46, 178, 46, { stroke: FIGURE_COLORS.muted, strokeWidth: 1.1 }));
  body.push(
    svgText(182, 46, thermoLabel, {
      fontSize: 12,
      fontWeight: "600",
      fill: FIGURE_COLORS.ink,
      anchor: "start",
      halo: true,
    }),
  );
  body.push(
    svgText(86, 152, flaskLabel, {
      fontSize: 12,
      fontWeight: "600",
      fill: FIGURE_COLORS.ink,
      anchor: "end",
      halo: true,
    }),
  );
  body.push(svgLine(88, 152, flaskCx - 22, 166, { stroke: FIGURE_COLORS.muted, strokeWidth: 1.1 }));
  body.push(
    svgText(344, 128, condenserLabel, {
      fontSize: 12,
      fontWeight: "600",
      fill: FIGURE_COLORS.ink,
      halo: true,
    }),
  );
  body.push(svgLine(344, 136, 326, 166, { stroke: FIGURE_COLORS.muted, strokeWidth: 1.1 }));
  body.push(
    svgText(466, 188, "牛角管", {
      fontSize: 11,
      fontWeight: "600",
      fill: FIGURE_COLORS.muted,
      halo: true,
    }),
  );
  body.push(svgLine(452, 194, 434, 210, { stroke: FIGURE_COLORS.muted, strokeWidth: 1.1 }));
  body.push(
    svgText(506, 274, receiverLabel, {
      fontSize: 12,
      fontWeight: "600",
      fill: FIGURE_COLORS.ink,
      anchor: "start",
      halo: true,
    }),
  );
  body.push(svgLine(502, 274, recvCx + 24, 274, { stroke: FIGURE_COLORS.muted, strokeWidth: 1.1 }));

  // 顶部标题
  body.push(
    svgText(FIGURE_WIDTH / 2, 18, "蒸馏装置示意图", {
      fontSize: 14,
      fontWeight: "700",
      fill: FIGURE_COLORS.ink,
    }),
  );

  return {
    svg: svgDocument(body),
    width: FIGURE_WIDTH,
    height: FIGURE_HEIGHT,
    warnings,
  };
}
