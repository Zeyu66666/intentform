/**
 * C04：气体收集装置确定性 SVG 渲染器。
 *
 * 支持 3 种标准化学气体收集方式：
 * - `water_displacement`：排水法（水槽 + 倒扣集气瓶 + 导气管 + 上升气泡）
 * - `upward_air`：向上排空气法（正立集气瓶 + 毛玻璃片 + `deep` 插至瓶底 / `shallow` 仅到瓶口）
 * - `downward_air`：向下排空气法（铁架台固定倒立集气瓶 + `deep` 插至瓶底 / `shallow` 仅到瓶口）
 */

import type { C04FigureSpec } from "@intentform/schema";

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
  type FigureRenderOutput,
} from "./svg-primitives.ts";

function renderWaterDisplacement(gasLabel: string): readonly string[] {
  const body: string[] = [];
  const tableY = 308;

  // 实验台
  body.push(svgLine(36, tableY, 524, tableY, { stroke: FIGURE_COLORS.grid, strokeWidth: 1.5 }));

  // 水槽（x=156..444, y=184..306）
  const troughL = 156;
  const troughR = 444;
  const troughTopY = 184;
  const troughBotY = 306;
  const waterY = 214;

  // 水槽内水体
  body.push(
    svgPolygon(
      [
        { x: troughL + 2, y: waterY },
        { x: troughR - 2, y: waterY },
        { x: troughR - 2, y: troughBotY - 2 },
        { x: troughL + 2, y: troughBotY - 2 },
      ],
      { fill: FIGURE_COLORS.accentFill, stroke: "none" },
    ),
  );
  // 水槽水面波纹
  body.push(
    svgPath(
      `M ${fmt(troughL + 2)} ${fmt(waterY)} Q ${fmt(202)} ${fmt(waterY - 3)} ${fmt(248)} ${fmt(waterY)} M ${fmt(352)} ${fmt(waterY)} Q ${fmt(398)} ${fmt(waterY - 3)} ${fmt(troughR - 2)} ${fmt(waterY)}`,
      { stroke: FIGURE_COLORS.accent, strokeWidth: 1.5 },
    ),
  );

  // 倒扣集气瓶（居中 x=300，瓶口 y=274 浸没在水面以下）
  const jarCx = 300;
  const jarHw = 46;
  const jarNeckHw = 30;
  const jarTopY = 74;
  const jarShoulderY = 98;
  const jarMouthY = 274;
  const gasWaterY = 158;

  // 集气瓶上半部已收集气体区（白底高对比）
  body.push(
    svgPath(
      `M ${fmt(jarCx - jarHw + 2)} ${fmt(gasWaterY)} L ${fmt(jarCx - jarHw + 2)} ${fmt(jarShoulderY)} Q ${fmt(jarCx - jarHw + 2)} ${fmt(jarTopY + 2)} ${fmt(jarCx - jarHw + 16)} ${fmt(jarTopY + 2)} L ${fmt(jarCx + jarHw - 16)} ${fmt(jarTopY + 2)} Q ${fmt(jarCx + jarHw - 2)} ${fmt(jarTopY + 2)} ${fmt(jarCx + jarHw - 2)} ${fmt(jarShoulderY)} L ${fmt(jarCx + jarHw - 2)} ${fmt(gasWaterY)} Z`,
      { fill: FIGURE_COLORS.white, stroke: "none" },
    ),
  );
  // 集气瓶下半部残留水柱
  body.push(
    svgPolygon(
      [
        { x: jarCx - jarHw + 2, y: gasWaterY },
        { x: jarCx + jarHw - 2, y: gasWaterY },
        { x: jarCx + jarHw - 2, y: jarMouthY - 14 },
        { x: jarCx + jarNeckHw - 2, y: jarMouthY },
        { x: jarCx - jarNeckHw + 2, y: jarMouthY },
        { x: jarCx - jarHw + 2, y: jarMouthY - 14 },
      ],
      { fill: FIGURE_COLORS.accentFill, stroke: "none" },
    ),
  );
  // 瓶内气液界面波浪线
  body.push(
    svgPath(
      `M ${fmt(jarCx - jarHw + 2)} ${fmt(gasWaterY)} Q ${fmt(jarCx - 16)} ${fmt(gasWaterY - 3)} ${fmt(jarCx)} ${fmt(gasWaterY)} Q ${fmt(jarCx + 16)} ${fmt(gasWaterY + 3)} ${fmt(jarCx + jarHw - 2)} ${fmt(gasWaterY)}`,
      { stroke: FIGURE_COLORS.accent, strokeWidth: 1.6 },
    ),
  );

  // 集气瓶外轮廓（瓶底在上、瓶口在下敞开）
  body.push(
    svgPath(
      `M ${fmt(jarCx - jarNeckHw)} ${fmt(jarMouthY)} L ${fmt(jarCx - jarNeckHw)} ${fmt(jarMouthY - 10)} L ${fmt(jarCx - jarHw)} ${fmt(jarMouthY - 22)} L ${fmt(jarCx - jarHw)} ${fmt(jarShoulderY)} Q ${fmt(jarCx - jarHw)} ${fmt(jarTopY)} ${fmt(jarCx - jarHw + 16)} ${fmt(jarTopY)} L ${fmt(jarCx + jarHw - 16)} ${fmt(jarTopY)} Q ${fmt(jarCx + jarHw)} ${fmt(jarTopY)} ${fmt(jarCx + jarHw)} ${fmt(jarShoulderY)} L ${fmt(jarCx + jarHw)} ${fmt(jarMouthY - 22)} L ${fmt(jarCx + jarNeckHw)} ${fmt(jarMouthY - 10)} L ${fmt(jarCx + jarNeckHw)} ${fmt(jarMouthY)}`,
      { stroke: FIGURE_COLORS.ink, strokeWidth: 2 },
    ),
  );

  // 水槽外轮廓
  body.push(
    svgPath(
      `M ${fmt(troughL)} ${fmt(troughTopY)} L ${fmt(troughL)} ${fmt(troughBotY)} L ${fmt(troughR)} ${fmt(troughBotY)} L ${fmt(troughR)} ${fmt(troughTopY)}`,
      { stroke: FIGURE_COLORS.ink, strokeWidth: 2.2 },
    ),
  );

  // 导气管：从左侧引入，弯折绕过水槽壁伸至倒扣集气瓶口下缘
  const tubePathOuter =
    "M 62 128 L 122 128 Q 134 128 134 142 L 134 274 Q 134 290 152 290 L 284 290 Q 296 290 296 276 L 296 260";
  body.push(svgPath(tubePathOuter, { stroke: FIGURE_COLORS.ink, strokeWidth: 6.5 }));
  body.push(svgPath(tubePathOuter, { stroke: FIGURE_COLORS.white, strokeWidth: 3.2 }));

  // 进气方向箭头
  body.push(
    ...svgArrow(
      { x: 68, y: 114 },
      { x: 112, y: 114 },
      { stroke: FIGURE_COLORS.accent, strokeWidth: 1.8, headLength: 8, headHalfWidth: 3.5 },
    ),
  );
  body.push(
    svgText(90, 100, "气体通入", {
      fontSize: 11,
      fontWeight: "600",
      fill: FIGURE_COLORS.accent,
      halo: true,
    }),
  );

  // 上升气泡（确定性坐标）
  const bubbles: readonly { readonly x: number; readonly y: number; readonly r: number }[] = [
    { x: 296, y: 248, r: 3.2 },
    { x: 292, y: 232, r: 3.8 },
    { x: 302, y: 215, r: 4.2 },
    { x: 294, y: 196, r: 4.6 },
    { x: 301, y: 176, r: 5.0 },
  ];
  for (const b of bubbles) {
    body.push(svgCircle(b.x, b.y, b.r, { fill: FIGURE_COLORS.white, stroke: FIGURE_COLORS.accent, strokeWidth: 1.4 }));
  }

  // 瓶内气体标注
  body.push(
    svgText(jarCx, 118, gasLabel, {
      fontSize: 15,
      fontWeight: "700",
      fill: FIGURE_COLORS.ink,
      halo: true,
    }),
  );

  // 器材引导标注
  body.push(svgLine(jarCx + jarHw, 112, 412, 112, { stroke: FIGURE_COLORS.muted, strokeWidth: 1.1 }));
  body.push(svgText(418, 112, "集气瓶", { fontSize: 12, fontWeight: "600", fill: FIGURE_COLORS.ink, anchor: "start" }));
  body.push(svgLine(troughR, 254, 466, 254, { stroke: FIGURE_COLORS.muted, strokeWidth: 1.1 }));
  body.push(svgText(472, 254, "水槽", { fontSize: 12, fontWeight: "600", fill: FIGURE_COLORS.ink, anchor: "start" }));
  body.push(svgLine(134, 212, 108, 212, { stroke: FIGURE_COLORS.muted, strokeWidth: 1.1 }));
  body.push(svgText(102, 212, "导气管", { fontSize: 12, fontWeight: "600", fill: FIGURE_COLORS.ink, anchor: "end" }));
  body.push(svgText(392, 240, "水", { fontSize: 12, fill: FIGURE_COLORS.accent, fontWeight: "600" }));

  body.push(
    svgText(FIGURE_WIDTH / 2, 24, "排水法收集气体装置", {
      fontSize: 14,
      fontWeight: "700",
      fill: FIGURE_COLORS.ink,
    }),
  );

  return body;
}

function renderUpwardAir(gasLabel: string, tubeDepth: "deep" | "shallow"): readonly string[] {
  const body: string[] = [];
  const tableY = 304;
  const jarCx = 304;
  const jarHw = 48;
  const jarNeckHw = 30;
  const jarMouthY = 92;
  const jarShoulderY = 122;
  const jarBotY = 302;

  // 实验台
  body.push(svgLine(56, tableY, 504, tableY, { stroke: FIGURE_COLORS.grid, strokeWidth: 1.5 }));

  // 集气瓶底部较重气体浅底填充
  const gasTopY = tubeDepth === "deep" ? 186 : 234;
  body.push(
    svgPolygon(
      [
        { x: jarCx - jarHw + 2, y: gasTopY },
        { x: jarCx + jarHw - 2, y: gasTopY },
        { x: jarCx + jarHw - 2, y: jarBotY - 2 },
        { x: jarCx - jarHw + 2, y: jarBotY - 2 },
      ],
      { fill: FIGURE_COLORS.accentFill, stroke: "none", opacity: 0.85 },
    ),
  );

  // 正立集气瓶外轮廓
  body.push(
    svgPath(
      `M ${fmt(jarCx - jarNeckHw - 3)} ${fmt(jarMouthY)} L ${fmt(jarCx - jarNeckHw)} ${fmt(jarMouthY + 12)} L ${fmt(jarCx - jarHw)} ${fmt(jarShoulderY)} L ${fmt(jarCx - jarHw)} ${fmt(jarBotY - 8)} Q ${fmt(jarCx - jarHw)} ${fmt(jarBotY)} ${fmt(jarCx - jarHw + 10)} ${fmt(jarBotY)} L ${fmt(jarCx + jarHw - 10)} ${fmt(jarBotY)} Q ${fmt(jarCx + jarHw)} ${fmt(jarBotY)} ${fmt(jarCx + jarHw)} ${fmt(jarBotY - 8)} L ${fmt(jarCx + jarHw)} ${fmt(jarShoulderY)} L ${fmt(jarCx + jarNeckHw)} ${fmt(jarMouthY + 12)} L ${fmt(jarCx + jarNeckHw + 3)} ${fmt(jarMouthY)}`,
      { stroke: FIGURE_COLORS.ink, strokeWidth: 2 },
    ),
  );

  // 毛玻璃片（盖在瓶口上方，留出导管空隙）
  body.push(
    svgPolygon(
      [
        { x: jarCx - jarNeckHw - 12, y: jarMouthY - 5 },
        { x: jarCx - 6, y: jarMouthY - 5 },
        { x: jarCx - 6, y: jarMouthY - 1 },
        { x: jarCx - jarNeckHw - 12, y: jarMouthY - 1 },
      ],
      { fill: FIGURE_COLORS.blockFill, stroke: FIGURE_COLORS.ink, strokeWidth: 1.2 },
    ),
  );
  body.push(
    svgPolygon(
      [
        { x: jarCx + 6, y: jarMouthY - 5 },
        { x: jarCx + jarNeckHw + 12, y: jarMouthY - 5 },
        { x: jarCx + jarNeckHw + 12, y: jarMouthY - 1 },
        { x: jarCx + 6, y: jarMouthY - 1 },
      ],
      { fill: FIGURE_COLORS.blockFill, stroke: FIGURE_COLORS.ink, strokeWidth: 1.2 },
    ),
  );

  // 导气管：deep 伸至瓶底（y=286），shallow 仅伸至瓶口（y=124）
  const tubeEndY = tubeDepth === "deep" ? jarBotY - 16 : jarMouthY + 34;
  const tubePath = `M 94 64 L 290 64 Q 304 64 304 78 L 304 ${fmt(tubeEndY)}`;
  body.push(svgPath(tubePath, { stroke: FIGURE_COLORS.ink, strokeWidth: 6.5 }));
  body.push(svgPath(tubePath, { stroke: FIGURE_COLORS.white, strokeWidth: 3.2 }));

  // 进气箭头
  body.push(
    ...svgArrow(
      { x: 112, y: 50 },
      { x: 174, y: 50 },
      { stroke: FIGURE_COLORS.accent, strokeWidth: 1.8, headLength: 8, headHalfWidth: 3.5 },
    ),
  );
  body.push(svgText(143, 38, "气体通入", { fontSize: 11, fontWeight: "600", fill: FIGURE_COLORS.accent }));

  // 瓶口向上排出空气的虚线箭头
  body.push(
    ...svgArrow(
      { x: jarCx + 18, y: jarMouthY + 18 },
      { x: jarCx + 18, y: jarMouthY - 26 },
      { stroke: FIGURE_COLORS.muted, strokeWidth: 1.5, dashArray: "4 3", headLength: 7, headHalfWidth: 3 },
    ),
  );
  body.push(
    svgText(jarCx + 28, jarMouthY - 22, "空气向上排出", {
      fontSize: 11,
      fill: FIGURE_COLORS.muted,
      anchor: "start",
      halo: true,
    }),
  );

  // 气体标签
  body.push(
    svgText(jarCx, tubeDepth === "deep" ? 236 : 264, gasLabel, {
      fontSize: 15,
      fontWeight: "700",
      fill: FIGURE_COLORS.ink,
      halo: true,
    }),
  );

  // 器材标注
  body.push(svgLine(jarCx + jarNeckHw + 12, jarMouthY - 3, 412, 92, { stroke: FIGURE_COLORS.muted, strokeWidth: 1.1 }));
  body.push(svgText(418, 92, "毛玻璃片", { fontSize: 12, fontWeight: "600", fill: FIGURE_COLORS.ink, anchor: "start" }));
  body.push(svgLine(jarCx + jarHw, 194, 412, 194, { stroke: FIGURE_COLORS.muted, strokeWidth: 1.1 }));
  body.push(svgText(418, 194, "集气瓶", { fontSize: 12, fontWeight: "600", fill: FIGURE_COLORS.ink, anchor: "start" }));
  body.push(svgLine(226, 64, 226, 98, { stroke: FIGURE_COLORS.muted, strokeWidth: 1.1 }));
  body.push(svgText(226, 112, "导气管", { fontSize: 12, fontWeight: "600", fill: FIGURE_COLORS.ink }));

  body.push(
    svgText(FIGURE_WIDTH / 2, 22, "向上排空气法收集气体装置", {
      fontSize: 14,
      fontWeight: "700",
      fill: FIGURE_COLORS.ink,
    }),
  );

  return body;
}

function renderDownwardAir(gasLabel: string, tubeDepth: "deep" | "shallow"): readonly string[] {
  const body: string[] = [];
  const tableY = 310;
  const jarCx = 316;
  const jarHw = 46;
  const jarNeckHw = 28;
  const jarTopY = 58;
  const jarShoulderY = 216;
  const jarMouthY = 246;

  // 实验台
  body.push(svgLine(48, tableY, 512, tableY, { stroke: FIGURE_COLORS.grid, strokeWidth: 1.5 }));

  // 左侧铁架台固定倒立集气瓶
  body.push(
    svgPolygon(
      [
        { x: 132, y: 302 },
        { x: 244, y: 302 },
        { x: 244, y: tableY },
        { x: 132, y: tableY },
      ],
      { fill: FIGURE_COLORS.blockFill, stroke: FIGURE_COLORS.ink, strokeWidth: 1.6 },
    ),
  );
  body.push(
    svgPolygon(
      [
        { x: 158, y: 48 },
        { x: 164, y: 48 },
        { x: 164, y: 302 },
        { x: 158, y: 302 },
      ],
      { fill: FIGURE_COLORS.blockFill, stroke: FIGURE_COLORS.ink, strokeWidth: 1.5 },
    ),
  );
  // 铁夹横臂夹持集气瓶中部
  body.push(svgLine(164, 152, jarCx - jarHw, 152, { stroke: FIGURE_COLORS.ink, strokeWidth: 2.8 }));
  body.push(
    svgPolygon(
      [
        { x: 153, y: 146 },
        { x: 169, y: 146 },
        { x: 169, y: 158 },
        { x: 153, y: 158 },
      ],
      { fill: FIGURE_COLORS.muted, stroke: FIGURE_COLORS.ink, strokeWidth: 1.2 },
    ),
  );

  // 倒立集气瓶顶部较轻气体浅底填充
  const gasBotY = tubeDepth === "deep" ? 168 : 126;
  body.push(
    svgPolygon(
      [
        { x: jarCx - jarHw + 2, y: jarTopY + 4 },
        { x: jarCx + jarHw - 2, y: jarTopY + 4 },
        { x: jarCx + jarHw - 2, y: gasBotY },
        { x: jarCx - jarHw + 2, y: gasBotY },
      ],
      { fill: FIGURE_COLORS.accentFill, stroke: "none", opacity: 0.85 },
    ),
  );

  // 倒立集气瓶外轮廓（瓶底在上、瓶口朝下）
  body.push(
    svgPath(
      `M ${fmt(jarCx - jarNeckHw - 3)} ${fmt(jarMouthY)} L ${fmt(jarCx - jarNeckHw)} ${fmt(jarMouthY - 12)} L ${fmt(jarCx - jarHw)} ${fmt(jarShoulderY)} L ${fmt(jarCx - jarHw)} ${fmt(jarTopY + 8)} Q ${fmt(jarCx - jarHw)} ${fmt(jarTopY)} ${fmt(jarCx - jarHw + 10)} ${fmt(jarTopY)} L ${fmt(jarCx + jarHw - 10)} ${fmt(jarTopY)} Q ${fmt(jarCx + jarHw)} ${fmt(jarTopY)} ${fmt(jarCx + jarHw)} ${fmt(jarTopY + 8)} L ${fmt(jarCx + jarHw)} ${fmt(jarShoulderY)} L ${fmt(jarCx + jarNeckHw)} ${fmt(jarMouthY - 12)} L ${fmt(jarCx + jarNeckHw + 3)} ${fmt(jarMouthY)}`,
      { stroke: FIGURE_COLORS.ink, strokeWidth: 2 },
    ),
  );

  // 导气管：从左下方通入并向上伸入倒立集气瓶
  // deep 伸至瓶底（上方 y=74），shallow 仅伸至瓶口附近（y=214）
  const tubeEndY = tubeDepth === "deep" ? jarTopY + 18 : jarMouthY - 32;
  const tubePath = `M 76 280 L 302 280 Q 316 280 316 266 L 316 ${fmt(tubeEndY)}`;
  body.push(svgPath(tubePath, { stroke: FIGURE_COLORS.ink, strokeWidth: 6.5 }));
  body.push(svgPath(tubePath, { stroke: FIGURE_COLORS.white, strokeWidth: 3.2 }));

  // 进气箭头
  body.push(
    ...svgArrow(
      { x: 76, y: 266 },
      { x: 130, y: 266 },
      { stroke: FIGURE_COLORS.accent, strokeWidth: 1.8, headLength: 8, headHalfWidth: 3.5 },
    ),
  );
  body.push(svgText(103, 253, "气体通入", { fontSize: 11, fontWeight: "600", fill: FIGURE_COLORS.accent }));

  // 空气向下排出箭头
  body.push(
    ...svgArrow(
      { x: jarCx + 18, y: jarMouthY - 16 },
      { x: jarCx + 18, y: jarMouthY + 34 },
      { stroke: FIGURE_COLORS.muted, strokeWidth: 1.5, dashArray: "4 3", headLength: 7, headHalfWidth: 3 },
    ),
  );
  body.push(
    svgText(jarCx + 28, jarMouthY + 26, "空气向下排出", {
      fontSize: 11,
      fill: FIGURE_COLORS.muted,
      anchor: "start",
      halo: true,
    }),
  );

  // 瓶内气体标注
  body.push(
    svgText(jarCx, 108, gasLabel, {
      fontSize: 15,
      fontWeight: "700",
      fill: FIGURE_COLORS.ink,
      halo: true,
    }),
  );

  // 器材标注
  body.push(svgLine(jarCx + jarHw, 128, 420, 128, { stroke: FIGURE_COLORS.muted, strokeWidth: 1.1 }));
  body.push(svgText(426, 128, "集气瓶", { fontSize: 12, fontWeight: "600", fill: FIGURE_COLORS.ink, anchor: "start" }));
  body.push(svgLine(158, 104, 124, 104, { stroke: FIGURE_COLORS.muted, strokeWidth: 1.1 }));
  body.push(svgText(118, 104, "铁架台", { fontSize: 12, fontWeight: "600", fill: FIGURE_COLORS.ink, anchor: "end" }));
  body.push(svgText(254, 294, "导气管", { fontSize: 12, fontWeight: "600", fill: FIGURE_COLORS.ink }));

  body.push(
    svgText(FIGURE_WIDTH / 2, 22, "向下排空气法收集气体装置", {
      fontSize: 14,
      fontWeight: "700",
      fill: FIGURE_COLORS.ink,
    }),
  );

  return body;
}

export function renderC04(spec: Readonly<C04FigureSpec>): FigureRenderOutput {
  const warnings: string[] = [];
  const gasLabel = spec.gasLabel ?? "收集气体";
  const tubeDepth = spec.tubeDepth ?? "deep";

  let body: readonly string[];
  switch (spec.method) {
    case "water_displacement":
      body = renderWaterDisplacement(gasLabel);
      break;
    case "upward_air":
      if (tubeDepth === "shallow") {
        warnings.push("向上排空气法导气管未伸至集气瓶底（浅插演示）");
      }
      body = renderUpwardAir(gasLabel, tubeDepth);
      break;
    case "downward_air":
      if (tubeDepth === "shallow") {
        warnings.push("向下排空气法导气管未伸至集气瓶底（浅插演示）");
      }
      body = renderDownwardAir(gasLabel, tubeDepth);
      break;
  }

  return {
    svg: svgDocument(body),
    width: FIGURE_WIDTH,
    height: FIGURE_HEIGHT,
    warnings,
  };
}
