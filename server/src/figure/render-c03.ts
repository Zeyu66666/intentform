/**
 * C03：滴定装置确定性 SVG 渲染器。
 *
 * 包含：
 * - 酸式滴定管（玻璃活塞）或碱式滴定管（橡胶管 + 玻璃珠）
 * - 滴定管标准刻度（0 刻度在上，50 刻度在下）与凹液面 `readingMl`
 * - 铁架台蝴蝶夹与下方锥形瓶（待测液）
 * - 可选右侧高清放大局部刻度框（`showZoomScale === true`），凹液面最低点齐平精准刻度数值
 */

import type { C03FigureSpec } from "@intentform/schema";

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
  svgPolygon,
  svgText,
  type FigureRenderOutput,
} from "./svg-primitives.ts";

export function renderC03(spec: Readonly<C03FigureSpec>): FigureRenderOutput {
  const warnings: string[] = [];
  const body: string[] = [];

  const showZoom = spec.showZoomScale === true;
  const showMeniscus = spec.showMeniscus !== false;
  const showStand = spec.showStand !== false;
  const reading = clamp(spec.readingMl ?? 20, 0, 50);

  const buretteX = showZoom ? 196 : 276;
  const standX = buretteX - 78;
  const tableY = 312;

  // 滴定管几何（0 mL 在顶部 y=52，50 mL 在底部 y=182）
  const tubeHalfW = 8;
  const tubeTopY = 36;
  const scaleTopY = 52;
  const scaleBotY = 182;
  const tubeBotY = 194;
  const meniscusY = scaleTopY + (reading / 50) * (scaleBotY - scaleTopY);

  // 1. 实验台基准线
  body.push(svgLine(36, tableY, showZoom ? 316 : 520, tableY, { stroke: FIGURE_COLORS.grid, strokeWidth: 1.5 }));

  // 2. 铁架台与蝴蝶夹
  if (showStand) {
    body.push(
      svgPolygon(
        [
          { x: standX - 24, y: 304 },
          { x: buretteX + 54, y: 304 },
          { x: buretteX + 54, y: tableY },
          { x: standX - 24, y: tableY },
        ],
        { fill: FIGURE_COLORS.blockFill, stroke: FIGURE_COLORS.ink, strokeWidth: 1.6 },
      ),
    );
    body.push(
      svgPolygon(
        [
          { x: standX - 3, y: 38 },
          { x: standX + 3, y: 38 },
          { x: standX + 3, y: 304 },
          { x: standX - 3, y: 304 },
        ],
        { fill: FIGURE_COLORS.blockFill, stroke: FIGURE_COLORS.ink, strokeWidth: 1.5 },
      ),
    );
    // 蝴蝶夹横杆与夹口（y = 110）
    body.push(
      svgPolygon(
        [
          { x: standX - 7, y: 104 },
          { x: standX + 8, y: 104 },
          { x: standX + 8, y: 116 },
          { x: standX - 7, y: 116 },
        ],
        { fill: FIGURE_COLORS.muted, stroke: FIGURE_COLORS.ink, strokeWidth: 1.2 },
      ),
    );
    body.push(svgLine(standX + 8, 110, buretteX - tubeHalfW - 2, 110, { stroke: FIGURE_COLORS.ink, strokeWidth: 2.8 }));
    body.push(
      svgPath(
        `M ${fmt(buretteX - tubeHalfW - 3)} ${fmt(103)} L ${fmt(buretteX - tubeHalfW - 3)} ${fmt(117)}`,
        { stroke: FIGURE_COLORS.ink, strokeWidth: 2.4 },
      ),
    );
  }

  // 3. 滴定管内标准液柱 + 凹液面
  body.push(
    svgPolygon(
      [
        { x: buretteX - tubeHalfW + 1, y: meniscusY },
        { x: buretteX + tubeHalfW - 1, y: meniscusY },
        { x: buretteX + tubeHalfW - 1, y: tubeBotY },
        { x: buretteX - tubeHalfW + 1, y: tubeBotY },
      ],
      { fill: FIGURE_COLORS.accentFill, stroke: "none" },
    ),
  );
  if (showMeniscus) {
    // 凹液面最低点齐平 meniscusY
    body.push(
      svgPath(
        `M ${fmt(buretteX - tubeHalfW + 1)} ${fmt(meniscusY - 3)} Q ${fmt(buretteX)} ${fmt(meniscusY + 3)} ${fmt(buretteX + tubeHalfW - 1)} ${fmt(meniscusY - 3)}`,
        { stroke: FIGURE_COLORS.accent, strokeWidth: 1.8 },
      ),
    );
  } else {
    body.push(
      svgLine(buretteX - tubeHalfW + 1, meniscusY, buretteX + tubeHalfW - 1, meniscusY, {
        stroke: FIGURE_COLORS.accent,
        strokeWidth: 1.6,
      }),
    );
  }

  // 4. 滴定管管壁与主刻度（0..50）
  body.push(
    svgPath(
      `M ${fmt(buretteX - tubeHalfW - 2)} ${fmt(tubeTopY)} L ${fmt(buretteX - tubeHalfW)} ${fmt(tubeTopY + 4)} L ${fmt(buretteX - tubeHalfW)} ${fmt(tubeBotY)}`,
      { stroke: FIGURE_COLORS.ink, strokeWidth: 1.8 },
    ),
  );
  body.push(
    svgPath(
      `M ${fmt(buretteX + tubeHalfW + 2)} ${fmt(tubeTopY)} L ${fmt(buretteX + tubeHalfW)} ${fmt(tubeTopY + 4)} L ${fmt(buretteX + tubeHalfW)} ${fmt(tubeBotY)}`,
      { stroke: FIGURE_COLORS.ink, strokeWidth: 1.8 },
    ),
  );
  for (let ml = 0; ml <= 50; ml += 5) {
    const ty = scaleTopY + (ml / 50) * (scaleBotY - scaleTopY);
    const isMajor = ml % 10 === 0;
    const tickLen = isMajor ? 6 : 3.5;
    body.push(
      svgLine(buretteX + tubeHalfW - tickLen, ty, buretteX + tubeHalfW, ty, {
        stroke: FIGURE_COLORS.ink,
        strokeWidth: isMajor ? 1.2 : 0.9,
      }),
    );
    if (isMajor) {
      body.push(
        svgText(buretteX + tubeHalfW + 4, ty, String(ml), {
          fontSize: 9.5,
          fill: FIGURE_COLORS.muted,
          anchor: "start",
        }),
      );
    }
  }

  // 5. 酸式（玻璃活塞）vs 碱式（橡胶管+玻璃珠）下端控制阀
  const tipY = 236;
  if (spec.buretteType === "acid") {
    // 玻璃缩口 -> 活塞腔 -> 尖嘴
    body.push(svgLine(buretteX - tubeHalfW, tubeBotY, buretteX - 4, 204, { stroke: FIGURE_COLORS.ink, strokeWidth: 1.8 }));
    body.push(svgLine(buretteX + tubeHalfW, tubeBotY, buretteX + 4, 204, { stroke: FIGURE_COLORS.ink, strokeWidth: 1.8 }));
    // 玻璃活塞横栓与手柄
    body.push(
      svgPolygon(
        [
          { x: buretteX - 11, y: 204 },
          { x: buretteX + 11, y: 204 },
          { x: buretteX + 11, y: 214 },
          { x: buretteX - 11, y: 214 },
        ],
        { fill: FIGURE_COLORS.surface, stroke: FIGURE_COLORS.ink, strokeWidth: 1.6 },
      ),
    );
    body.push(
      svgPolygon(
        [
          { x: buretteX + 11, y: 202 },
          { x: buretteX + 19, y: 200 },
          { x: buretteX + 19, y: 218 },
          { x: buretteX + 11, y: 216 },
        ],
        { fill: FIGURE_COLORS.blockFill, stroke: FIGURE_COLORS.ink, strokeWidth: 1.5 },
      ),
    );
    body.push(svgLine(buretteX - 3.5, 214, buretteX - 1.5, tipY, { stroke: FIGURE_COLORS.ink, strokeWidth: 1.7 }));
    body.push(svgLine(buretteX + 3.5, 214, buretteX + 1.5, tipY, { stroke: FIGURE_COLORS.ink, strokeWidth: 1.7 }));
    body.push(
      svgText(buretteX + 26, 209, "玻璃活塞", {
        fontSize: 11,
        fontWeight: "600",
        fill: FIGURE_COLORS.muted,
        anchor: "start",
        halo: true,
      }),
    );
  } else {
    // 碱式滴定管：橡胶管 + 内部玻璃珠 + 尖嘴玻璃管
    body.push(svgLine(buretteX - tubeHalfW, tubeBotY, buretteX - 5, 200, { stroke: FIGURE_COLORS.ink, strokeWidth: 1.8 }));
    body.push(svgLine(buretteX + tubeHalfW, tubeBotY, buretteX + 5, 200, { stroke: FIGURE_COLORS.ink, strokeWidth: 1.8 }));
    body.push(
      svgPolygon(
        [
          { x: buretteX - 5.5, y: 200 },
          { x: buretteX + 5.5, y: 200 },
          { x: buretteX + 5.5, y: 222 },
          { x: buretteX - 5.5, y: 222 },
        ],
        { fill: FIGURE_COLORS.muted, stroke: FIGURE_COLORS.ink, strokeWidth: 1.5 },
      ),
    );
    // 橡胶管内玻璃珠
    body.push(
      svgCircle(buretteX, 211, 4.2, {
        fill: FIGURE_COLORS.white,
        stroke: FIGURE_COLORS.ink,
        strokeWidth: 1.4,
      }),
    );
    body.push(svgLine(buretteX - 3.5, 222, buretteX - 1.5, tipY, { stroke: FIGURE_COLORS.ink, strokeWidth: 1.7 }));
    body.push(svgLine(buretteX + 3.5, 222, buretteX + 1.5, tipY, { stroke: FIGURE_COLORS.ink, strokeWidth: 1.7 }));
    body.push(
      svgText(buretteX + 14, 211, "橡胶管与玻璃珠", {
        fontSize: 11,
        fontWeight: "600",
        fill: FIGURE_COLORS.muted,
        anchor: "start",
        halo: true,
      }),
    );
  }

  // 下滴液滴
  body.push(svgCircle(buretteX, tipY + 8, 2.2, { fill: FIGURE_COLORS.accent }));

  // 6. 锥形瓶与待测液
  const flaskNeckTopY = 242;
  const flaskNeckBotY = 260;
  const flaskBotY = 303;
  const neckHw = 12;
  const baseHw = 40;
  const analyteY = 280;
  const ratio = (analyteY - flaskNeckBotY) / (flaskBotY - flaskNeckBotY);
  const analyteHw = neckHw + ratio * (baseHw - neckHw) - 1.5;

  body.push(
    svgPolygon(
      [
        { x: buretteX - analyteHw, y: analyteY },
        { x: buretteX + analyteHw, y: analyteY },
        { x: buretteX + baseHw - 2, y: flaskBotY - 1 },
        { x: buretteX - baseHw + 2, y: flaskBotY - 1 },
      ],
      { fill: FIGURE_COLORS.accentFill, stroke: "none" },
    ),
  );
  body.push(
    svgLine(buretteX - analyteHw, analyteY, buretteX + analyteHw, analyteY, {
      stroke: FIGURE_COLORS.accent,
      strokeWidth: 1.4,
    }),
  );
  body.push(
    svgPath(
      `M ${fmt(buretteX - neckHw - 2)} ${fmt(flaskNeckTopY)} L ${fmt(buretteX - neckHw)} ${fmt(flaskNeckBotY)} L ${fmt(buretteX - baseHw)} ${fmt(flaskBotY - 4)} Q ${fmt(buretteX - baseHw)} ${fmt(flaskBotY)} ${fmt(buretteX - baseHw + 5)} ${fmt(flaskBotY)} L ${fmt(buretteX + baseHw - 5)} ${fmt(flaskBotY)} Q ${fmt(buretteX + baseHw)} ${fmt(flaskBotY)} ${fmt(buretteX + baseHw)} ${fmt(flaskBotY - 4)} L ${fmt(buretteX + neckHw)} ${fmt(flaskNeckBotY)} L ${fmt(buretteX + neckHw + 2)} ${fmt(flaskNeckTopY)}`,
      { stroke: FIGURE_COLORS.ink, strokeWidth: 2 },
    ),
  );

  // 7. 器材与试剂标签
  const typeTitle = spec.buretteType === "acid" ? "酸式滴定管" : "碱式滴定管";
  const titrantText = spec.titrantLabel ?? typeTitle;
  body.push(
    svgText(buretteX, 20, `${typeTitle}${spec.titrantLabel !== undefined ? `（${spec.titrantLabel}）` : ""}`, {
      fontSize: 13,
      fontWeight: "700",
      fill: FIGURE_COLORS.ink,
    }),
  );
  if (spec.titrantLabel !== undefined) {
    body.push(
      svgText(buretteX - 16, 74, titrantText, {
        fontSize: 11,
        fontWeight: "600",
        fill: FIGURE_COLORS.accent,
        anchor: "end",
        halo: true,
      }),
    );
  }
  const analyteText = spec.analyteLabel ?? "待测液";
  body.push(
    svgText(buretteX + baseHw + 8, 286, analyteText, {
      fontSize: 12,
      fontWeight: "600",
      fill: FIGURE_COLORS.ink,
      anchor: "start",
      halo: true,
    }),
  );
  body.push(svgLine(buretteX + baseHw - 6, 286, buretteX + baseHw + 5, 286, { stroke: FIGURE_COLORS.muted, strokeWidth: 1.1 }));

  if (!showZoom && spec.readingMl !== undefined) {
    body.push(
      svgText(buretteX + 34, meniscusY, `${reading.toFixed(2)} mL`, {
        fontSize: 12,
        fontWeight: "700",
        fill: FIGURE_COLORS.accent,
        anchor: "start",
        halo: true,
      }),
    );
    body.push(
      svgLine(buretteX + tubeHalfW + 18, meniscusY, buretteX + 31, meniscusY, {
        stroke: FIGURE_COLORS.accent,
        strokeWidth: 1.2,
        dashArray: "3 2",
      }),
    );
  }

  // 8. 右侧高清放大局部刻度框（showZoomScale === true）
  if (showZoom) {
    const boxX = 338;
    const boxY = 40;
    const boxW = 198;
    const boxH = 258;

    // 虚线连接主滴定管凹液面与放大框
    body.push(
      svgLine(buretteX + tubeHalfW + 2, meniscusY - 8, boxX, boxY + 24, {
        stroke: FIGURE_COLORS.muted,
        strokeWidth: 1.1,
        dashArray: "4 3",
      }),
    );
    body.push(
      svgLine(buretteX + tubeHalfW + 2, meniscusY + 8, boxX, boxY + boxH - 24, {
        stroke: FIGURE_COLORS.muted,
        strokeWidth: 1.1,
        dashArray: "4 3",
      }),
    );

    // 放大框外框
    body.push(
      svgPolygon(
        [
          { x: boxX, y: boxY },
          { x: boxX + boxW, y: boxY },
          { x: boxX + boxW, y: boxY + boxH },
          { x: boxX, y: boxY + boxH },
        ],
        { fill: FIGURE_COLORS.white, stroke: FIGURE_COLORS.ink, strokeWidth: 1.6 },
      ),
    );
    body.push(
      svgText(boxX + boxW / 2, boxY + 18, "局部放大刻度 (mL)", {
        fontSize: 12,
        fontWeight: "700",
        fill: FIGURE_COLORS.ink,
      }),
    );

    // 2.0 mL 放大窗口，确保读数落于视野中部且在 [0, 50] 内
    const windowStart = clamp(Math.round(reading * 2) / 2 - 1, 0, 48);
    const windowSpan = 2;
    const zTopY = boxY + 42;
    const zBotY = boxY + boxH - 36;
    const zSpanY = zBotY - zTopY;
    const zLeftX = boxX + 38;
    const zRightX = boxX + 106;
    const zCenterX = (zLeftX + zRightX) / 2;

    const zoomMeniscusY = zTopY + ((reading - windowStart) / windowSpan) * zSpanY;

    // 放大管内液体填充（凹液面最低点严格齐平 zoomMeniscusY）
    const meniscusRise = 9;
    if (showMeniscus) {
      body.push(
        svgPath(
          `M ${fmt(zLeftX + 1)} ${fmt(zoomMeniscusY - meniscusRise)} Q ${fmt(zCenterX)} ${fmt(zoomMeniscusY + meniscusRise)} ${fmt(zRightX - 1)} ${fmt(zoomMeniscusY - meniscusRise)} L ${fmt(zRightX - 1)} ${fmt(zBotY + 8)} L ${fmt(zLeftX + 1)} ${fmt(zBotY + 8)} Z`,
          { fill: FIGURE_COLORS.accentFill, stroke: "none" },
        ),
      );
      body.push(
        svgPath(
          `M ${fmt(zLeftX + 1)} ${fmt(zoomMeniscusY - meniscusRise)} Q ${fmt(zCenterX)} ${fmt(zoomMeniscusY + meniscusRise)} ${fmt(zRightX - 1)} ${fmt(zoomMeniscusY - meniscusRise)}`,
          { stroke: FIGURE_COLORS.accent, strokeWidth: 2.2 },
        ),
      );
    } else {
      body.push(
        svgPolygon(
          [
            { x: zLeftX + 1, y: zoomMeniscusY },
            { x: zRightX - 1, y: zoomMeniscusY },
            { x: zRightX - 1, y: zBotY + 8 },
            { x: zLeftX + 1, y: zBotY + 8 },
          ],
          { fill: FIGURE_COLORS.accentFill, stroke: "none" },
        ),
      );
      body.push(svgLine(zLeftX + 1, zoomMeniscusY, zRightX - 1, zoomMeniscusY, { stroke: FIGURE_COLORS.accent, strokeWidth: 2 }));
    }

    // 放大管壁
    body.push(svgLine(zLeftX, zTopY - 8, zLeftX, zBotY + 8, { stroke: FIGURE_COLORS.ink, strokeWidth: 2 }));
    body.push(svgLine(zRightX, zTopY - 8, zRightX, zBotY + 8, { stroke: FIGURE_COLORS.ink, strokeWidth: 2 }));

    // 0.1 mL 精细刻度线（向下递增）
    for (let step = 0; step <= 20; step += 1) {
      const val = windowStart + step * 0.1;
      const tenth = Math.round(val * 10);
      const ty = zTopY + (step / 20) * zSpanY;
      const isInteger = tenth % 10 === 0;
      const isHalf = !isInteger && tenth % 5 === 0;
      const tickW = isInteger ? 26 : isHalf ? 18 : 11;
      body.push(
        svgLine(zLeftX, ty, zLeftX + tickW, ty, {
          stroke: FIGURE_COLORS.ink,
          strokeWidth: isInteger ? 1.6 : isHalf ? 1.2 : 0.9,
        }),
      );
      if (isInteger) {
        body.push(
          svgText(zLeftX - 6, ty, fmtNum(val), {
            fontSize: 11,
            fontWeight: "700",
            fill: FIGURE_COLORS.ink,
            anchor: "end",
          }),
        );
      }
    }

    // 凹液面最低点水平平视读数基准线
    body.push(
      svgLine(zLeftX - 2, zoomMeniscusY, boxX + boxW - 10, zoomMeniscusY, {
        stroke: FIGURE_COLORS.accent,
        strokeWidth: 1.4,
        dashArray: "4 3",
      }),
    );
    body.push(svgCircle(zCenterX, zoomMeniscusY, 2.5, { fill: FIGURE_COLORS.accent }));
    body.push(
      svgText(boxX + boxW - 12, zoomMeniscusY - 12, `${reading.toFixed(2)} mL`, {
        fontSize: 12,
        fontWeight: "700",
        fill: FIGURE_COLORS.accent,
        anchor: "end",
        halo: true,
      }),
    );
    body.push(
      svgText(boxX + boxW / 2, boxY + boxH - 12, "视线与凹液面最低点相切", {
        fontSize: 10.5,
        fill: FIGURE_COLORS.muted,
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
