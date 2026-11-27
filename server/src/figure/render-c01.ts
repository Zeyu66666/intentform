/**
 * C01：过滤装置确定性 SVG 渲染器（一贴二低三靠）。
 *
 * 包含：
 * - 铁架台底座、立柱与铁圈（`showStand !== false`）
 * - 漏斗与内贴滤纸锥（滤纸边缘低于漏斗边缘，液面低于滤纸边缘）
 * - 上方倾倒烧杯与引流玻璃棒（轻靠三层滤纸处；`showGlassRod === false` 时支持纠错演示）
 * - 下方承接烧杯（漏斗下端尖口紧靠烧杯内壁）、液面与流向箭头
 */

import type { C01FigureSpec } from "@intentform/schema";

import {
  clamp,
  FIGURE_COLORS,
  FIGURE_HEIGHT,
  FIGURE_WIDTH,
  fmt,
  svgArrow,
  svgDocument,
  svgLine,
  svgPath,
  svgPolygon,
  svgText,
  type FigureRenderOutput,
} from "./svg-primitives.ts";

function leaderLabel(
  anchorX: number,
  anchorY: number,
  labelX: number,
  labelY: number,
  text: string,
  side: "left" | "right" = "right",
): readonly string[] {
  const elbowX = side === "right" ? labelX - 10 : labelX + 10;
  return [
    svgPath(
      `M ${fmt(anchorX)} ${fmt(anchorY)} L ${fmt(elbowX)} ${fmt(labelY)} L ${fmt(labelX)} ${fmt(labelY)}`,
      { stroke: FIGURE_COLORS.muted, strokeWidth: 1.1 },
    ),
    svgText(side === "right" ? labelX + 5 : labelX - 5, labelY, text, {
      fontSize: 12,
      fontWeight: "600",
      fill: FIGURE_COLORS.ink,
      anchor: side === "right" ? "start" : "end",
      halo: true,
    }),
  ];
}

export function renderC01(spec: Readonly<C01FigureSpec>): FigureRenderOutput {
  const warnings: string[] = [];
  const body: string[] = [];

  const showStand = spec.showStand !== false;
  const showGlassRod = spec.showGlassRod !== false;
  const showFlowArrow = spec.showFlowArrow !== false;
  const liquidLevel = clamp(spec.liquidLevel ?? 0.55, 0.2, 0.85);

  const funnelLabel = spec.labels?.funnel ?? "漏斗";
  const rodLabel = spec.labels?.rod ?? "玻璃棒";
  const beakerLabel = spec.labels?.beaker ?? "烧杯";
  const filterPaperLabel = spec.labels?.filterPaper ?? "滤纸";

  if (!showGlassRod) {
    warnings.push("未绘制引流玻璃棒（过滤操作缺少引流步骤）");
  }

  // 关键几何锚点（560×340）
  const tableY = 312;
  const funnelCx = 290;
  const funnelTopY = 122;
  const funnelTopHw = 44;
  const funnelNeckY = 186;
  const funnelNeckHw = 5.5;
  const funnelStemBottomY = 236;

  // 承接烧杯：内右壁在 x = 300，使漏斗下端斜切尖口紧靠烧杯内壁（三靠）
  const recvLeft = 212;
  const recvRight = 300;
  const recvTopY = 216;
  const recvBottomY = 304;
  const recvLiquidY = 266;

  // 1. 实验台基准线
  body.push(svgLine(56, tableY, 476, tableY, { stroke: FIGURE_COLORS.grid, strokeWidth: 1.5 }));

  // 2. 铁架台（底座 + 立柱 + 铁夹 + 铁圈）
  if (showStand) {
    // 底座
    body.push(
      svgPolygon(
        [
          { x: 96, y: 304 },
          { x: 258, y: 304 },
          { x: 258, y: tableY },
          { x: 96, y: tableY },
        ],
        { fill: FIGURE_COLORS.blockFill, stroke: FIGURE_COLORS.ink, strokeWidth: 1.8 },
      ),
    );
    // 立柱
    body.push(
      svgPolygon(
        [
          { x: 122, y: 40 },
          { x: 129, y: 40 },
          { x: 129, y: 304 },
          { x: 122, y: 304 },
        ],
        { fill: FIGURE_COLORS.blockFill, stroke: FIGURE_COLORS.ink, strokeWidth: 1.6 },
      ),
    );
    // 十字夹与铁圈横杆（高度 y = 166）
    const ringY = 166;
    body.push(
      svgPolygon(
        [
          { x: 117, y: ringY - 6 },
          { x: 136, y: ringY - 6 },
          { x: 136, y: ringY + 6 },
          { x: 117, y: ringY + 6 },
        ],
        { fill: FIGURE_COLORS.muted, stroke: FIGURE_COLORS.ink, strokeWidth: 1.2 },
      ),
    );
    body.push(svgLine(136, ringY, 260, ringY, { stroke: FIGURE_COLORS.ink, strokeWidth: 3.2 }));
    // 铁圈托住漏斗外锥面
    body.push(
      svgPath(
        `M ${fmt(260)} ${fmt(ringY)} Q ${fmt(funnelCx)} ${fmt(ringY + 8)} ${fmt(324)} ${fmt(ringY)}`,
        { stroke: FIGURE_COLORS.ink, strokeWidth: 3 },
      ),
    );
    body.push(
      svgText(86, 178, "铁架台", {
        fontSize: 12,
        fontWeight: "600",
        fill: FIGURE_COLORS.muted,
        anchor: "end",
        halo: true,
      }),
    );
    body.push(svgLine(92, 178, 120, 178, { stroke: FIGURE_COLORS.muted, strokeWidth: 1.1 }));
  }

  // 3. 下方承接烧杯与滤液
  body.push(
    svgPolygon(
      [
        { x: recvLeft + 2, y: recvLiquidY },
        { x: recvRight - 2, y: recvLiquidY },
        { x: recvRight - 2, y: recvBottomY - 2 },
        { x: recvLeft + 2, y: recvBottomY - 2 },
      ],
      { fill: FIGURE_COLORS.accentFill, stroke: "none" },
    ),
  );
  body.push(
    svgPath(
      `M ${fmt(recvLeft + 2)} ${fmt(recvLiquidY)} Q ${fmt((recvLeft + recvRight) / 2)} ${fmt(recvLiquidY - 2.5)} ${fmt(recvRight - 2)} ${fmt(recvLiquidY)}`,
      { stroke: FIGURE_COLORS.accent, strokeWidth: 1.4 },
    ),
  );
  // 烧杯玻璃轮廓（左上带小倾倒嘴）
  body.push(
    svgPath(
      `M ${fmt(recvLeft - 5)} ${fmt(recvTopY)} L ${fmt(recvLeft)} ${fmt(recvTopY + 7)} L ${fmt(recvLeft)} ${fmt(recvBottomY - 6)} Q ${fmt(recvLeft)} ${fmt(recvBottomY)} ${fmt(recvLeft + 6)} ${fmt(recvBottomY)} L ${fmt(recvRight - 6)} ${fmt(recvBottomY)} Q ${fmt(recvRight)} ${fmt(recvBottomY)} ${fmt(recvRight)} ${fmt(recvBottomY - 6)} L ${fmt(recvRight)} ${fmt(recvTopY)}`,
      { stroke: FIGURE_COLORS.ink, strokeWidth: 2 },
    ),
  );

  // 4. 漏斗内部滤纸锥与待过滤液体（二低：滤纸边缘低于漏斗口，液面低于滤纸边缘）
  const paperTopY = funnelTopY + 8; // 130（低于漏斗上沿 122）
  const paperTipY = funnelNeckY - 3; // 183
  const coneSlope = (funnelTopHw - funnelNeckHw) / (funnelNeckY - funnelTopY);
  const paperTopHw = funnelTopHw - (paperTopY - funnelTopY) * coneSlope - 2;

  const liquidY = paperTipY - liquidLevel * (paperTipY - (paperTopY + 6));
  const liquidHw = Math.max(4, funnelNeckHw + (paperTipY - liquidY) * coneSlope - 2.2);

  // 待滤液填充
  body.push(
    svgPolygon(
      [
        { x: funnelCx - liquidHw, y: liquidY },
        { x: funnelCx + liquidHw, y: liquidY },
        { x: funnelCx + 2.5, y: paperTipY },
        { x: funnelCx - 2.5, y: paperTipY },
      ],
      { fill: FIGURE_COLORS.accentFill, stroke: "none" },
    ),
  );
  body.push(
    svgLine(funnelCx - liquidHw, liquidY, funnelCx + liquidHw, liquidY, {
      stroke: FIGURE_COLORS.accent,
      strokeWidth: 1.5,
    }),
  );

  // 滤纸双边轮廓 + 三层滤纸折痕线（右侧）
  body.push(
    svgPath(
      `M ${fmt(funnelCx - paperTopHw)} ${fmt(paperTopY)} L ${fmt(funnelCx)} ${fmt(paperTipY)} L ${fmt(funnelCx + paperTopHw)} ${fmt(paperTopY)}`,
      { stroke: FIGURE_COLORS.muted, strokeWidth: 1.5, dashArray: "4 2" },
    ),
  );
  body.push(
    svgPath(
      `M ${fmt(funnelCx - paperTopHw)} ${fmt(paperTopY)} Q ${fmt(funnelCx)} ${fmt(paperTopY - 4)} ${fmt(funnelCx + paperTopHw)} ${fmt(paperTopY)}`,
      { stroke: FIGURE_COLORS.muted, strokeWidth: 1.2, dashArray: "3 2" },
    ),
  );
  // 三层滤纸侧提示折线
  body.push(
    svgLine(funnelCx + paperTopHw * 0.45, paperTopY + 1, funnelCx + 1.5, paperTipY - 2, {
      stroke: FIGURE_COLORS.muted,
      strokeWidth: 1,
      opacity: 0.75,
    }),
  );

  // 5. 漏斗玻璃外形（下端斜切紧贴烧杯内右壁 x = recvRight - 1.5）
  const stemRightX = recvRight - 1.5;
  const stemLeftX = stemRightX - 9;
  body.push(
    svgPath(
      `M ${fmt(funnelCx - funnelTopHw)} ${fmt(funnelTopY)} L ${fmt(stemLeftX)} ${fmt(funnelNeckY)} L ${fmt(stemLeftX)} ${fmt(funnelStemBottomY - 6)} L ${fmt(stemRightX)} ${fmt(funnelStemBottomY)} L ${fmt(stemRightX)} ${fmt(funnelNeckY)} L ${fmt(funnelCx + funnelTopHw)} ${fmt(funnelTopY)}`,
      { stroke: FIGURE_COLORS.ink, strokeWidth: 2 },
    ),
  );
  body.push(
    svgPath(
      `M ${fmt(funnelCx - funnelTopHw)} ${fmt(funnelTopY)} Q ${fmt(funnelCx)} ${fmt(funnelTopY + 5)} ${fmt(funnelCx + funnelTopHw)} ${fmt(funnelTopY)}`,
      { stroke: FIGURE_COLORS.ink, strokeWidth: 1.5 },
    ),
  );

  // 6. 上方倾倒烧杯（倾斜约 32°，烧杯口靠向玻璃棒）
  const pourSpoutX = 232;
  const pourSpoutY = 82;
  // 倾斜烧杯四个角（局部矩形旋转后坐标，纯确定性常量）
  const pRimRight = { x: pourSpoutX, y: pourSpoutY };
  const pRimLeft = { x: 186, y: 46 };
  const pBotLeft = { x: 148, y: 94 };
  const pBotRight = { x: 194, y: 130 };
  // 倾倒烧杯内液体（水平液面接近杯口）
  body.push(
    svgPolygon(
      [
        { x: 162, y: 78 },
        { x: 224, y: 78 },
        pBotRight,
        pBotLeft,
      ],
      { fill: FIGURE_COLORS.accentFill, stroke: "none" },
    ),
  );
  body.push(svgLine(162, 78, 224, 78, { stroke: FIGURE_COLORS.accent, strokeWidth: 1.4 }));
  body.push(
    svgPath(
      `M ${fmt(pRimLeft.x)} ${fmt(pRimLeft.y)} L ${fmt(pBotLeft.x)} ${fmt(pBotLeft.y)} L ${fmt(pBotRight.x)} ${fmt(pBotRight.y)} L ${fmt(pRimRight.x)} ${fmt(pRimRight.y)}`,
      { stroke: FIGURE_COLORS.ink, strokeWidth: 2 },
    ),
  );

  // 7. 引流玻璃棒与液流（三靠：烧杯口靠玻璃棒，玻璃棒斜靠三层滤纸一侧）
  if (showGlassRod) {
    const rodTop = { x: 230, y: 74 };
    const rodBot = { x: funnelCx + 21, y: 151 };
    const dx = rodBot.x - rodTop.x;
    const dy = rodBot.y - rodTop.y;
    const len = Math.hypot(dx, dy);
    const nx = (-dy / len) * 2.2;
    const ny = (dx / len) * 2.2;
    body.push(
      svgPolygon(
        [
          { x: rodTop.x + nx, y: rodTop.y + ny },
          { x: rodTop.x - nx, y: rodTop.y - ny },
          { x: rodBot.x - nx, y: rodBot.y - ny },
          { x: rodBot.x + nx, y: rodBot.y + ny },
        ],
        { fill: FIGURE_COLORS.white, stroke: FIGURE_COLORS.ink, strokeWidth: 1.5 },
      ),
    );
    // 沿玻璃棒流下的液流线
    body.push(
      svgPath(
        `M ${fmt(pourSpoutX)} ${fmt(pourSpoutY)} L ${fmt(rodBot.x - 4)} ${fmt(rodBot.y - 3)}`,
        { stroke: FIGURE_COLORS.accent, strokeWidth: 2.2, opacity: 0.85 },
      ),
    );
    if (showFlowArrow) {
      body.push(
        ...svgArrow(
          { x: 248, y: 92 },
          { x: 274, y: 115 },
          { stroke: FIGURE_COLORS.accent, strokeWidth: 1.7, headLength: 7, headHalfWidth: 3.2 },
        ),
      );
    }
  } else {
    // 纠错演示：无玻璃棒时液体直接倾倒落入漏斗
    body.push(
      svgPath(
        `M ${fmt(pourSpoutX)} ${fmt(pourSpoutY)} Q ${fmt(266)} ${fmt(92)} ${fmt(funnelCx - 6)} ${fmt(liquidY)}`,
        { stroke: FIGURE_COLORS.accent, strokeWidth: 2.2, dashArray: "5 3" },
      ),
    );
    if (showFlowArrow) {
      body.push(
        ...svgArrow(
          { x: 256, y: 90 },
          { x: 276, y: 120 },
          { stroke: FIGURE_COLORS.accent, strokeWidth: 1.7, headLength: 7, headHalfWidth: 3.2 },
        ),
      );
    }
  }

  // 8. 漏斗下端沿烧杯内壁流下的滤液箭头
  if (showFlowArrow) {
    body.push(
      ...svgArrow(
        { x: stemRightX - 2, y: funnelStemBottomY + 2 },
        { x: stemRightX - 2, y: recvLiquidY - 4 },
        { stroke: FIGURE_COLORS.accent, strokeWidth: 1.8, headLength: 7, headHalfWidth: 3.2 },
      ),
    );
  }

  // 9. 右侧规范器材标注（整齐无重叠）
  if (showGlassRod) {
    body.push(...leaderLabel(266, 108, 396, 84, rodLabel, "right"));
  }
  body.push(...leaderLabel(funnelCx + paperTopHw * 0.72, paperTopY + 12, 396, 134, filterPaperLabel, "right"));
  body.push(...leaderLabel(funnelCx + 24, 174, 396, 184, funnelLabel, "right"));
  body.push(...leaderLabel(recvRight, 258, 396, 258, beakerLabel, "right"));

  // 顶部简洁标题
  body.push(
    svgText(FIGURE_WIDTH / 2, 22, "过滤装置示意图", {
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
