/**
 * C05：基础分离与浓缩确定性 SVG 渲染器（分液漏斗 / 蒸发皿）。
 *
 * 支持两种操作模式：
 * - `separatory_funnel`：铁架台铁圈托住梨形分液漏斗、上玻璃塞、下旋塞、两相清晰分界面、上下层标签与承接烧杯
 * - `evaporation`：三脚架/泥三角 + 蒸发皿 + 溶液与析出晶体点 + 蒸汽波纹 + 可选搅拌玻璃棒 + 可选酒精灯
 */

import type { C05FigureSpec } from "@intentform/schema";

import {
  FIGURE_COLORS,
  FIGURE_HEIGHT,
  FIGURE_WIDTH,
  fmt,
  svgCircle,
  svgDocument,
  svgLine,
  svgPath,
  svgPolygon,
  svgText,
  type FigureRenderOutput,
} from "./svg-primitives.ts";

function leader(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  text: string,
  side: "left" | "right" = "right",
): readonly string[] {
  const elbowX = side === "right" ? x2 - 10 : x2 + 10;
  return [
    svgPath(`M ${fmt(x1)} ${fmt(y1)} L ${fmt(elbowX)} ${fmt(y2)} L ${fmt(x2)} ${fmt(y2)}`, {
      stroke: FIGURE_COLORS.muted,
      strokeWidth: 1.1,
    }),
    svgText(side === "right" ? x2 + 5 : x2 - 5, y2, text, {
      fontSize: 12,
      fontWeight: "600",
      fill: FIGURE_COLORS.ink,
      anchor: side === "right" ? "start" : "end",
      halo: true,
    }),
  ];
}

function renderSeparatoryFunnel(spec: Readonly<C05FigureSpec>): readonly string[] {
  const body: string[] = [];
  const upperLabel = spec.upperLayerLabel ?? "上层液体";
  const lowerLabel = spec.lowerLayerLabel ?? "下层液体";
  const tableY = 312;
  const cx = 276;

  // 实验台基准线
  body.push(svgLine(54, tableY, 496, tableY, { stroke: FIGURE_COLORS.grid, strokeWidth: 1.5 }));

  // 铁架台底座 + 立柱 + 铁圈（承托梨形分液漏斗）
  body.push(
    svgPolygon(
      [
        { x: 96, y: 304 },
        { x: 256, y: 304 },
        { x: 256, y: tableY },
        { x: 96, y: tableY },
      ],
      { fill: FIGURE_COLORS.blockFill, stroke: FIGURE_COLORS.ink, strokeWidth: 1.6 },
    ),
  );
  body.push(
    svgPolygon(
      [
        { x: 122, y: 38 },
        { x: 128, y: 38 },
        { x: 128, y: 304 },
        { x: 122, y: 304 },
      ],
      { fill: FIGURE_COLORS.blockFill, stroke: FIGURE_COLORS.ink, strokeWidth: 1.5 },
    ),
  );
  const ringY = 166;
  body.push(
    svgPolygon(
      [
        { x: 117, y: ringY - 6 },
        { x: 135, y: ringY - 6 },
        { x: 135, y: ringY + 6 },
        { x: 117, y: ringY + 6 },
      ],
      { fill: FIGURE_COLORS.muted, stroke: FIGURE_COLORS.ink, strokeWidth: 1.2 },
    ),
  );
  body.push(svgLine(135, ringY, cx - 26, ringY, { stroke: FIGURE_COLORS.ink, strokeWidth: 3 }));
  body.push(
    svgPath(`M ${fmt(cx - 26)} ${fmt(ringY)} Q ${fmt(cx)} ${fmt(ringY + 7)} ${fmt(cx + 26)} ${fmt(ringY)}`, {
      stroke: FIGURE_COLORS.ink,
      strokeWidth: 2.8,
    }),
  );

  // 承接烧杯（漏斗下端紧靠烧杯内壁）
  const recvLeft = 204;
  const recvRight = 286;
  const recvTopY = 232;
  const recvBotY = 304;
  const recvLiqY = 278;

  body.push(
    svgPolygon(
      [
        { x: recvLeft + 2, y: recvLiqY },
        { x: recvRight - 2, y: recvLiqY },
        { x: recvRight - 2, y: recvBotY - 2 },
        { x: recvLeft + 2, y: recvBotY - 2 },
      ],
      { fill: FIGURE_COLORS.accentFill, stroke: "none" },
    ),
  );
  body.push(svgLine(recvLeft + 2, recvLiqY, recvRight - 2, recvLiqY, { stroke: FIGURE_COLORS.accent, strokeWidth: 1.4 }));
  body.push(
    svgPath(
      `M ${fmt(recvLeft - 5)} ${fmt(recvTopY)} L ${fmt(recvLeft)} ${fmt(recvTopY + 7)} L ${fmt(recvLeft)} ${fmt(recvBotY - 5)} Q ${fmt(recvLeft)} ${fmt(recvBotY)} ${fmt(recvLeft + 6)} ${fmt(recvBotY)} L ${fmt(recvRight - 6)} ${fmt(recvBotY)} Q ${fmt(recvRight)} ${fmt(recvBotY)} ${fmt(recvRight)} ${fmt(recvBotY - 5)} L ${fmt(recvRight)} ${fmt(recvTopY)}`,
      { stroke: FIGURE_COLORS.ink, strokeWidth: 2 },
    ),
  );

  // 梨形分液漏斗两相液体填充（上层 y=104..140 浅灰斜纹感，下层 y=140..188 浅蓝）
  // 梨形外轮廓近似：颈部 y=66..80 (hw=9)，最宽处 y=114 (hw=42)，界面 y=140 (hw=34)，锥底 y=188 (hw=6)
  body.push(
    svgPath(
      `M ${fmt(cx - 39)} ${fmt(104)} C ${fmt(cx - 43)} ${fmt(118)}, ${fmt(cx - 40)} ${fmt(130)}, ${fmt(cx - 34)} ${fmt(140)} L ${fmt(cx + 34)} ${fmt(140)} C ${fmt(cx + 40)} ${fmt(130)}, ${fmt(cx + 43)} ${fmt(118)}, ${fmt(cx + 39)} ${fmt(104)} Z`,
      { fill: FIGURE_COLORS.blockFill, stroke: "none" },
    ),
  );
  // 上层液体斜线纹理（黑白打印清晰区分两相）
  for (let hx = cx - 28; hx <= cx + 28; hx += 12) {
    body.push(svgLine(hx - 6, 136, hx + 8, 108, { stroke: FIGURE_COLORS.grid, strokeWidth: 1.1 }));
  }

  // 下层液体填充
  body.push(
    svgPath(
      `M ${fmt(cx - 34)} ${fmt(140)} L ${fmt(cx - 6)} ${fmt(188)} L ${fmt(cx + 6)} ${fmt(188)} L ${fmt(cx + 34)} ${fmt(140)} Z`,
      { fill: FIGURE_COLORS.accentFill, stroke: "none" },
    ),
  );

  // 上层液面与清晰两相分界面
  body.push(svgLine(cx - 39, 104, cx + 39, 104, { stroke: FIGURE_COLORS.muted, strokeWidth: 1.4 }));
  body.push(svgLine(cx - 34, 140, cx + 34, 140, { stroke: FIGURE_COLORS.ink, strokeWidth: 2 }));

  // 梨形分液漏斗玻璃外壳
  body.push(
    svgPath(
      `M ${fmt(cx - 10)} ${fmt(62)} L ${fmt(cx - 9)} ${fmt(80)} C ${fmt(cx - 34)} ${fmt(88)}, ${fmt(cx - 44)} ${fmt(108)}, ${fmt(cx - 34)} ${fmt(140)} L ${fmt(cx - 5.5)} ${fmt(188)} L ${fmt(cx - 5.5)} ${fmt(242)} L ${fmt(cx + 5.5)} ${fmt(248)} L ${fmt(cx + 5.5)} ${fmt(188)} L ${fmt(cx + 34)} ${fmt(140)} C ${fmt(cx + 44)} ${fmt(108)}, ${fmt(cx + 34)} ${fmt(88)}, ${fmt(cx + 9)} ${fmt(80)} L ${fmt(cx + 10)} ${fmt(62)}`,
      { stroke: FIGURE_COLORS.ink, strokeWidth: 2 },
    ),
  );

  // 上部玻璃塞（略留通气槽）
  body.push(
    svgPolygon(
      [
        { x: cx - 12, y: 42 },
        { x: cx + 12, y: 42 },
        { x: cx + 8, y: 66 },
        { x: cx - 8, y: 66 },
      ],
      { fill: FIGURE_COLORS.surface, stroke: FIGURE_COLORS.ink, strokeWidth: 1.6 },
    ),
  );
  body.push(svgLine(cx - 14, 42, cx + 14, 42, { stroke: FIGURE_COLORS.ink, strokeWidth: 2.2 }));

  // 下部旋塞与手柄
  body.push(
    svgPolygon(
      [
        { x: cx - 12, y: 194 },
        { x: cx + 12, y: 194 },
        { x: cx + 12, y: 204 },
        { x: cx - 12, y: 204 },
      ],
      { fill: FIGURE_COLORS.surface, stroke: FIGURE_COLORS.ink, strokeWidth: 1.6 },
    ),
  );
  body.push(
    svgPolygon(
      [
        { x: cx + 12, y: 192 },
        { x: cx + 22, y: 190 },
        { x: cx + 22, y: 208 },
        { x: cx + 12, y: 206 },
      ],
      { fill: FIGURE_COLORS.blockFill, stroke: FIGURE_COLORS.ink, strokeWidth: 1.5 },
    ),
  );

  // 滴液
  body.push(svgCircle(cx + 2, 256, 2.2, { fill: FIGURE_COLORS.accent }));
  body.push(svgCircle(cx + 2, 267, 2.2, { fill: FIGURE_COLORS.accent }));

  // 右侧清晰引导标注
  body.push(...leader(cx + 11, 52, 382, 52, "玻璃塞", "right"));
  body.push(...leader(cx + 38, 120, 382, 108, upperLabel, "right"));
  body.push(...leader(cx + 34, 140, 382, 144, "分液界面", "right"));
  body.push(...leader(cx + 20, 166, 382, 180, lowerLabel, "right"));
  body.push(...leader(cx + 22, 200, 382, 218, "旋塞", "right"));
  body.push(...leader(recvRight, 268, 382, 268, "烧杯", "right"));

  // 左侧标注分液漏斗与铁架台
  body.push(...leader(cx - 38, 114, 188, 92, "分液漏斗", "left"));
  body.push(...leader(122, 214, 96, 214, "铁架台", "left"));

  body.push(
    svgText(FIGURE_WIDTH / 2, 20, "分液装置示意图", {
      fontSize: 14,
      fontWeight: "700",
      fill: FIGURE_COLORS.ink,
    }),
  );

  return body;
}

function renderEvaporation(spec: Readonly<C05FigureSpec>): readonly string[] {
  const body: string[] = [];
  const showGlassRod = spec.showGlassRod !== false;
  const showBurner = spec.showBurner !== false;
  const soluteLabel = spec.soluteLabel ?? "溶液与析出晶体";

  const tableY = 310;
  const cx = 276;
  const ringY = 188;

  // 实验台基准线
  body.push(svgLine(54, tableY, 504, tableY, { stroke: FIGURE_COLORS.grid, strokeWidth: 1.5 }));

  // 1. 三脚架与泥三角
  // 三脚架顶环横梁
  body.push(svgLine(cx - 66, ringY, cx + 66, ringY, { stroke: FIGURE_COLORS.ink, strokeWidth: 3.4 }));
  // 三条支撑脚
  body.push(svgLine(cx - 56, ringY, cx - 88, tableY, { stroke: FIGURE_COLORS.ink, strokeWidth: 3 }));
  body.push(svgLine(cx + 56, ringY, cx + 88, tableY, { stroke: FIGURE_COLORS.ink, strokeWidth: 3 }));
  body.push(svgLine(cx, ringY + 2, cx, tableY - 48, { stroke: FIGURE_COLORS.muted, strokeWidth: 2, dashArray: "4 3" }));
  // 泥三角陶瓷管节
  body.push(
    svgPolygon(
      [
        { x: cx - 50, y: ringY - 6 },
        { x: cx + 50, y: ringY - 6 },
        { x: cx + 50, y: ringY },
        { x: cx - 50, y: ringY },
      ],
      { fill: FIGURE_COLORS.surface, stroke: FIGURE_COLORS.ink, strokeWidth: 1.4 },
    ),
  );

  // 2. 蒸发皿（浅弧瓷皿，左侧带小嘴）+ 内部液体 + 析出晶体点
  const dishRimY = 144;
  const dishHalfW = 66;
  const dishBotY = 184;
  const liqY = 158;

  // 内部溶液填充
  body.push(
    svgPath(
      `M ${fmt(cx - 56)} ${fmt(liqY)} Q ${fmt(cx)} ${fmt(dishBotY + 14)} ${fmt(cx + 56)} ${fmt(liqY)} Z`,
      { fill: FIGURE_COLORS.accentFill, stroke: "none" },
    ),
  );
  body.push(svgLine(cx - 56, liqY, cx + 56, liqY, { stroke: FIGURE_COLORS.accent, strokeWidth: 1.6 }));

  // 析出晶体颗粒（确定性分布的小方块/圆点）
  const crystals: readonly { readonly x: number; readonly y: number }[] = [
    { x: cx - 34, y: 169 },
    { x: cx - 22, y: 175 },
    { x: cx - 8, y: 178 },
    { x: cx + 6, y: 177 },
    { x: cx + 20, y: 174 },
    { x: cx + 33, y: 168 },
    { x: cx - 14, y: 166 },
    { x: cx + 14, y: 165 },
  ];
  for (const pt of crystals) {
    body.push(
      svgPolygon(
        [
          { x: pt.x, y: pt.y - 2.6 },
          { x: pt.x + 2.6, y: pt.y },
          { x: pt.x, y: pt.y + 2.6 },
          { x: pt.x - 2.6, y: pt.y },
        ],
        { fill: FIGURE_COLORS.ink, stroke: "none" },
      ),
    );
  }

  // 蒸发皿瓷壁外轮廓
  body.push(
    svgPath(
      `M ${fmt(cx - dishHalfW - 6)} ${fmt(dishRimY)} L ${fmt(cx - dishHalfW)} ${fmt(dishRimY + 5)} Q ${fmt(cx - 48)} ${fmt(dishBotY)} ${fmt(cx)} ${fmt(dishBotY)} Q ${fmt(cx + 48)} ${fmt(dishBotY)} ${fmt(cx + dishHalfW)} ${fmt(dishRimY + 5)} L ${fmt(cx + dishHalfW + 3)} ${fmt(dishRimY)}`,
      { stroke: FIGURE_COLORS.ink, strokeWidth: 2.2 },
    ),
  );
  // 皿口椭圆弧线
  body.push(
    svgPath(
      `M ${fmt(cx - dishHalfW)} ${fmt(dishRimY + 3)} Q ${fmt(cx)} ${fmt(dishRimY - 6)} ${fmt(cx + dishHalfW)} ${fmt(dishRimY + 3)}`,
      { stroke: FIGURE_COLORS.muted, strokeWidth: 1.2 },
    ),
  );

  // 上升水蒸气波纹
  for (const sx of [cx - 32, cx - 4, cx + 24]) {
    body.push(
      svgPath(
        `M ${fmt(sx)} ${fmt(132)} Q ${fmt(sx - 6)} ${fmt(118)} ${fmt(sx)} ${fmt(104)} Q ${fmt(sx + 6)} ${fmt(92)} ${fmt(sx)} ${fmt(80)}`,
        { stroke: FIGURE_COLORS.muted, strokeWidth: 1.3, dashArray: "3 3" },
      ),
    );
  }

  // 3. 可选搅拌玻璃棒
  if (showGlassRod) {
    const rodTop = { x: cx + 62, y: 62 };
    const rodBot = { x: cx - 10, y: 170 };
    const dx = rodBot.x - rodTop.x;
    const dy = rodBot.y - rodTop.y;
    const len = Math.hypot(dx, dy);
    const nx = (-dy / len) * 2.4;
    const ny = (dx / len) * 2.4;
    body.push(
      svgPolygon(
        [
          { x: rodTop.x + nx, y: rodTop.y + ny },
          { x: rodTop.x - nx, y: rodTop.y - ny },
          { x: rodBot.x - nx, y: rodBot.y - ny },
          { x: rodBot.x + nx, y: rodBot.y + ny },
        ],
        { fill: FIGURE_COLORS.white, stroke: FIGURE_COLORS.ink, strokeWidth: 1.6 },
      ),
    );
    // 顶部圆形搅拌方向指示弧
    body.push(
      svgPath(
        `M ${fmt(rodTop.x - 16)} ${fmt(rodTop.y + 8)} A 16 7 0 1 1 ${fmt(rodTop.x + 14)} ${fmt(rodTop.y + 10)}`,
        { stroke: FIGURE_COLORS.accent, strokeWidth: 1.4, dashArray: "3 2" },
      ),
    );
    body.push(...leader(cx + 34, 102, 412, 86, "玻璃棒（不断搅拌）", "right"));
  }

  // 4. 可选酒精灯加热源
  if (showBurner) {
    const lampTopY = 268;
    body.push(
      svgPolygon(
        [
          { x: cx - 22, y: lampTopY },
          { x: cx + 22, y: lampTopY },
          { x: cx + 34, y: tableY },
          { x: cx - 34, y: tableY },
        ],
        { fill: FIGURE_COLORS.white, stroke: FIGURE_COLORS.ink, strokeWidth: 1.8 },
      ),
    );
    body.push(
      svgPolygon(
        [
          { x: cx - 26, y: lampTopY + 18 },
          { x: cx + 26, y: lampTopY + 18 },
          { x: cx + 32, y: tableY - 2 },
          { x: cx - 32, y: tableY - 2 },
        ],
        { fill: FIGURE_COLORS.accentFill, stroke: "none" },
      ),
    );
    body.push(
      svgPolygon(
        [
          { x: cx - 7, y: lampTopY - 8 },
          { x: cx + 7, y: lampTopY - 8 },
          { x: cx + 8, y: lampTopY },
          { x: cx - 8, y: lampTopY },
        ],
        { fill: FIGURE_COLORS.blockFill, stroke: FIGURE_COLORS.ink, strokeWidth: 1.4 },
      ),
    );
    body.push(svgLine(cx, lampTopY - 14, cx, lampTopY - 8, { stroke: FIGURE_COLORS.ink, strokeWidth: 2 }));
    // 外焰与内焰
    const flameBase = lampTopY - 14;
    const flameTop = flameBase - 36;
    body.push(
      svgPath(
        `M ${fmt(cx)} ${fmt(flameTop)} C ${fmt(cx + 15)} ${fmt(flameBase - 16)}, ${fmt(cx + 14)} ${fmt(flameBase - 2)}, ${fmt(cx)} ${fmt(flameBase)} C ${fmt(cx - 14)} ${fmt(flameBase - 2)}, ${fmt(cx - 15)} ${fmt(flameBase - 16)}, ${fmt(cx)} ${fmt(flameTop)} Z`,
        { fill: FIGURE_COLORS.surface, stroke: FIGURE_COLORS.ink, strokeWidth: 1.5 },
      ),
    );
    body.push(
      svgPath(
        `M ${fmt(cx)} ${fmt(flameBase - 20)} C ${fmt(cx + 7)} ${fmt(flameBase - 10)}, ${fmt(cx + 6)} ${fmt(flameBase - 2)}, ${fmt(cx)} ${fmt(flameBase - 1)} C ${fmt(cx - 6)} ${fmt(flameBase - 2)}, ${fmt(cx - 7)} ${fmt(flameBase - 10)}, ${fmt(cx)} ${fmt(flameBase - 20)} Z`,
        { fill: FIGURE_COLORS.blockFill, stroke: FIGURE_COLORS.muted, strokeWidth: 1 },
      ),
    );
    body.push(...leader(cx + 30, 286, 412, 286, "酒精灯", "right"));
  }

  // 5. 器材与体系标注
  body.push(...leader(cx - dishHalfW, 152, 156, 134, "蒸发皿", "left"));
  body.push(...leader(cx - 72, 246, 156, 246, "三脚架与泥三角", "left"));
  body.push(...leader(cx + 46, 168, 412, 166, soluteLabel, "right"));

  body.push(
    svgText(FIGURE_WIDTH / 2, 20, "蒸发浓缩结晶装置示意图", {
      fontSize: 14,
      fontWeight: "700",
      fill: FIGURE_COLORS.ink,
    }),
  );

  return body;
}

export function renderC05(spec: Readonly<C05FigureSpec>): FigureRenderOutput {
  const warnings: string[] = [];
  const body =
    spec.operation === "separatory_funnel"
      ? renderSeparatoryFunnel(spec)
      : renderEvaporation(spec);

  return {
    svg: svgDocument(body),
    width: FIGURE_WIDTH,
    height: FIGURE_HEIGHT,
    warnings,
  };
}
