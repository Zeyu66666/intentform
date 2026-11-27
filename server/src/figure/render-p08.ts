/**
 * P08：磁场方向确定性 SVG 渲染器。
 *
 * 支持 3 类磁场源：
 * - `bar_magnet`：条形磁铁（N/S 极区分、水平/竖直摆放、周围对称磁感线）
 * - `straight_wire`：通电直导线（上/下/入纸 ⊗/出纸 ⊙ 与同心圆/透视椭圆磁感线）
 * - `solenoid`：通电螺线管（绕线圆柱 + 外部与内部磁感线）
 *
 * 防泄题红线（`hideFieldDirection === true`）：
 * - 严禁绘制任何磁感线方向箭头（零方向 `<polygon>`）
 * - 严禁绘制小磁针涂黑 N 极指向与 N/S 针尖标识（仅留对称空白菱形轮廓）
 * - 螺线管隐藏 N/S 磁极答案，并在 `warnings` 中明确记录防泄题状态
 */

import type { P08FigureSpec } from "@intentform/schema";

import {
  FIGURE_COLORS,
  FIGURE_HEIGHT,
  FIGURE_WIDTH,
  fmt,
  svgArrowhead,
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

/**
 * 绘制小磁针。
 * - `hideDirection === false`：N 极半边涂黑（`ink`）指向 `unitDir`，S 极半边留白。
 * - `hideDirection === true`：严禁涂黑与 N/S 标注，仅绘对称空白菱形轮廓。
 */
function drawCompass(
  body: string[],
  center: Point2D,
  unitDir: Point2D,
  hideDirection: boolean,
): void {
  const dir = vecUnit(unitDir);
  const perp = vecPerp(dir);
  const outerR = 20;
  const halfLen = 14;
  const halfW = 5;

  body.push(
    svgCircle(center.x, center.y, outerR, {
      fill: FIGURE_COLORS.white,
      stroke: FIGURE_COLORS.ink,
      strokeWidth: 1.5,
    }),
  );

  const tipN = vecAdd(center, vecScale(dir, halfLen));
  const tipS = vecSub(center, vecScale(dir, halfLen));
  const sideL = vecAdd(center, vecScale(perp, halfW));
  const sideR = vecSub(center, vecScale(perp, halfW));

  if (hideDirection) {
    // 防泄题：仅留对称空白菱形轮廓，无涂黑指向，不使用 <polygon>
    const d = [
      `M ${fmt(tipN.x)} ${fmt(tipN.y)}`,
      `L ${fmt(sideL.x)} ${fmt(sideL.y)}`,
      `L ${fmt(tipS.x)} ${fmt(tipS.y)}`,
      `L ${fmt(sideR.x)} ${fmt(sideR.y)} Z`,
    ].join(" ");
    body.push(svgPath(d, { fill: FIGURE_COLORS.white, stroke: FIGURE_COLORS.ink, strokeWidth: 1.5 }));
  } else {
    // N 极半边涂黑，S 极半边白色
    body.push(
      svgPolygon([tipN, sideL, sideR], {
        fill: FIGURE_COLORS.ink,
        stroke: FIGURE_COLORS.ink,
        strokeWidth: 1.2,
      }),
    );
    body.push(
      svgPolygon([tipS, sideL, sideR], {
        fill: FIGURE_COLORS.white,
        stroke: FIGURE_COLORS.ink,
        strokeWidth: 1.2,
      }),
    );
  }
  body.push(svgCircle(center.x, center.y, 2, { fill: FIGURE_COLORS.white, stroke: FIGURE_COLORS.ink, strokeWidth: 1 }));
}

/** 仅在未启用防泄题模式时绘制磁感线方向箭头。 */
function pushFieldArrow(
  body: string[],
  pos: Point2D,
  unitDir: Point2D,
  hideDirection: boolean,
): void {
  if (hideDirection) return;
  body.push(svgArrowhead(pos, vecUnit(unitDir), FIGURE_COLORS.accent, 8.5, 3.8));
}

/** 开放式 V 形电流方向记号（用于直导线电流标注，不产生实心三角形）。 */
function drawOpenCurrentChevron(body: string[], tip: Point2D, unitDir: Point2D): void {
  const dir = vecUnit(unitDir);
  const perp = vecPerp(dir);
  const back = vecSub(tip, vecScale(dir, 9));
  const left = vecAdd(back, vecScale(perp, 5));
  const right = vecSub(back, vecScale(perp, 5));
  body.push(
    svgPath(
      `M ${fmt(left.x)} ${fmt(left.y)} L ${fmt(tip.x)} ${fmt(tip.y)} L ${fmt(right.x)} ${fmt(right.y)}`,
      { stroke: FIGURE_COLORS.ink, strokeWidth: 2.2 },
    ),
  );
}

function renderBarMagnet(spec: Readonly<P08FigureSpec>, body: string[], hideDirection: boolean): void {
  const cx = FIGURE_WIDTH / 2;
  const cy = FIGURE_HEIGHT / 2;
  const isNS = spec.polarity !== "SN";
  const isVertical = spec.orientation === "vertical";
  const showLines = spec.showFieldLines !== false;
  const fieldStyle = hideDirection
    ? { stroke: FIGURE_COLORS.accent, strokeWidth: 1.5, dashArray: "6 4" }
    : { stroke: FIGURE_COLORS.accent, strokeWidth: 1.5 };

  if (!isVertical) {
    // 水平条形磁铁
    const magW = 152;
    const magH = 44;
    const xL = cx - magW / 2;
    const xR = cx + magW / 2;
    const yT = cy - magH / 2;
    const extDirX = isNS ? 1 : -1; // 外部磁感线 N -> S 的水平方向

    if (showLines) {
      // 上下两对对称闭合偶极子磁感线
      const loops = [
        { peakY: 78, ctrlX: 118, endOffsetY: 10 },
        { peakY: 36, ctrlX: 175, endOffsetY: 16 },
      ];
      for (const loop of loops) {
        // 上弧
        const topD = `M ${fmt(xL)} ${fmt(cy - loop.endOffsetY)} C ${fmt(xL - loop.ctrlX * 0.48)} ${fmt(loop.peakY)}, ${fmt(xR + loop.ctrlX * 0.48)} ${fmt(loop.peakY)}, ${fmt(xR)} ${fmt(cy - loop.endOffsetY)}`;
        body.push(svgPath(topD, fieldStyle));
        // 计算三次贝塞尔 t=0.5 处顶点 y（对称情形 y(0.5) = 0.25*y0 + 0.75*ctrlY）
        const midTopY = 0.25 * (cy - loop.endOffsetY) + 0.75 * loop.peakY;
        pushFieldArrow(body, { x: cx, y: midTopY }, { x: extDirX, y: 0 }, hideDirection);

        // 下弧
        const botPeakY = FIGURE_HEIGHT - loop.peakY;
        const botD = `M ${fmt(xL)} ${fmt(cy + loop.endOffsetY)} C ${fmt(xL - loop.ctrlX * 0.48)} ${fmt(botPeakY)}, ${fmt(xR + loop.ctrlX * 0.48)} ${fmt(botPeakY)}, ${fmt(xR)} ${fmt(cy + loop.endOffsetY)}`;
        body.push(svgPath(botD, fieldStyle));
        const midBotY = 0.25 * (cy + loop.endOffsetY) + 0.75 * botPeakY;
        pushFieldArrow(body, { x: cx, y: midBotY }, { x: extDirX, y: 0 }, hideDirection);
      }

      // 左右轴向开放磁感线
      body.push(svgLine(54, cy, xL, cy, fieldStyle));
      body.push(svgLine(xR, cy, FIGURE_WIDTH - 54, cy, fieldStyle));
      // 左端：若左为 N 极则向左出（-1, 0），若左为 S 极则向右入（+1, 0）
      pushFieldArrow(body, { x: (54 + xL) / 2, y: cy }, { x: isNS ? -1 : 1, y: 0 }, hideDirection);
      // 右端：若右为 S 极则向左入（-1, 0），若右为 N 极则向右出（+1, 0）
      pushFieldArrow(body, { x: (xR + FIGURE_WIDTH - 54) / 2, y: cy }, { x: isNS ? -1 : 1, y: 0 }, hideDirection);
    }

    // 磁铁主体
    const leftIsN = isNS;
    body.push(
      `<rect x="${fmt(xL)}" y="${fmt(yT)}" width="${fmt(magW / 2)}" height="${fmt(magH)}" fill="${leftIsN ? FIGURE_COLORS.blockFill : FIGURE_COLORS.white}" stroke="${FIGURE_COLORS.ink}" stroke-width="2"/>`,
    );
    body.push(
      `<rect x="${fmt(cx)}" y="${fmt(yT)}" width="${fmt(magW / 2)}" height="${fmt(magH)}" fill="${leftIsN ? FIGURE_COLORS.white : FIGURE_COLORS.blockFill}" stroke="${FIGURE_COLORS.ink}" stroke-width="2"/>`,
    );
    body.push(svgText(xL + magW / 4, cy, leftIsN ? "N" : "S", { fontSize: 16, fontWeight: "700", fill: FIGURE_COLORS.ink }));
    body.push(svgText(cx + magW / 4, cy, leftIsN ? "S" : "N", { fontSize: 16, fontWeight: "700", fill: FIGURE_COLORS.ink }));

    if (spec.showCompass === true) {
      drawCompass(body, { x: cx, y: 52 }, { x: extDirX, y: 0 }, hideDirection);
    }
  } else {
    // 竖直条形磁铁
    const magW = 46;
    const magH = 144;
    const xL = cx - magW / 2;
    const yT = cy - magH / 2;
    const yB = cy + magH / 2;
    const extDirY = isNS ? 1 : -1; // 上 N 下 S 时，外部磁感线向下（+1）

    if (showLines) {
      const loops = [
        { peakX: 168, endOffsetX: 10 },
        { peakX: 102, endOffsetX: 16 },
      ];
      for (const loop of loops) {
        const leftD = `M ${fmt(cx - loop.endOffsetX)} ${fmt(yT)} C ${fmt(loop.peakX)} ${fmt(yT - 55)}, ${fmt(loop.peakX)} ${fmt(yB + 55)}, ${fmt(cx - loop.endOffsetX)} ${fmt(yB)}`;
        body.push(svgPath(leftD, fieldStyle));
        const midLeftX = 0.25 * (cx - loop.endOffsetX) + 0.75 * loop.peakX;
        pushFieldArrow(body, { x: midLeftX, y: cy }, { x: 0, y: extDirY }, hideDirection);

        const rightPeakX = FIGURE_WIDTH - loop.peakX;
        const rightD = `M ${fmt(cx + loop.endOffsetX)} ${fmt(yT)} C ${fmt(rightPeakX)} ${fmt(yT - 55)}, ${fmt(rightPeakX)} ${fmt(yB + 55)}, ${fmt(cx + loop.endOffsetX)} ${fmt(yB)}`;
        body.push(svgPath(rightD, fieldStyle));
        const midRightX = 0.25 * (cx + loop.endOffsetX) + 0.75 * rightPeakX;
        pushFieldArrow(body, { x: midRightX, y: cy }, { x: 0, y: extDirY }, hideDirection);
      }

      body.push(svgLine(cx, 26, cx, yT, fieldStyle));
      body.push(svgLine(cx, yB, cx, FIGURE_HEIGHT - 26, fieldStyle));
      pushFieldArrow(body, { x: cx, y: (26 + yT) / 2 }, { x: 0, y: isNS ? -1 : 1 }, hideDirection);
      pushFieldArrow(body, { x: cx, y: (yB + FIGURE_HEIGHT - 26) / 2 }, { x: 0, y: isNS ? -1 : 1 }, hideDirection);
    }

    const topIsN = isNS;
    body.push(
      `<rect x="${fmt(xL)}" y="${fmt(yT)}" width="${fmt(magW)}" height="${fmt(magH / 2)}" fill="${topIsN ? FIGURE_COLORS.blockFill : FIGURE_COLORS.white}" stroke="${FIGURE_COLORS.ink}" stroke-width="2"/>`,
    );
    body.push(
      `<rect x="${fmt(xL)}" y="${fmt(cy)}" width="${fmt(magW)}" height="${fmt(magH / 2)}" fill="${topIsN ? FIGURE_COLORS.white : FIGURE_COLORS.blockFill}" stroke="${FIGURE_COLORS.ink}" stroke-width="2"/>`,
    );
    body.push(svgText(cx, yT + magH / 4, topIsN ? "N" : "S", { fontSize: 16, fontWeight: "700", fill: FIGURE_COLORS.ink }));
    body.push(svgText(cx, cy + magH / 4, topIsN ? "S" : "N", { fontSize: 16, fontWeight: "700", fill: FIGURE_COLORS.ink }));

    if (spec.showCompass === true) {
      drawCompass(body, { x: 98, y: cy }, { x: 0, y: extDirY }, hideDirection);
    }
  }
}

function renderStraightWire(spec: Readonly<P08FigureSpec>, body: string[], hideDirection: boolean): void {
  const cx = FIGURE_WIDTH / 2;
  const cy = FIGURE_HEIGHT / 2;
  const dir = spec.currentDir ?? "up";
  const showLines = spec.showFieldLines !== false;

  if (dir === "into" || dir === "out") {
    // 垂直纸面截面视图：同心圆磁感线
    const clockwise = dir === "into"; // 右手螺旋定则：入纸 ⊗ 顺时针，出纸 ⊙ 逆时针
    const radii = [50, 88, 126];

    if (showLines) {
      for (const r of radii) {
        body.push(
          svgCircle(cx, cy, r, {
            fill: "none",
            stroke: FIGURE_COLORS.accent,
            strokeWidth: 1.5,
          }),
        );
        // 顶、底切线方向箭头
        pushFieldArrow(body, { x: cx, y: cy - r }, { x: clockwise ? 1 : -1, y: 0 }, hideDirection);
        pushFieldArrow(body, { x: cx, y: cy + r }, { x: clockwise ? -1 : 1, y: 0 }, hideDirection);
      }
    }

    // 导线截面符号 ⊗ / ⊙
    const wireR = 16;
    body.push(svgCircle(cx, cy, wireR, { fill: FIGURE_COLORS.white, stroke: FIGURE_COLORS.ink, strokeWidth: 2.2 }));
    if (dir === "into") {
      const d = wireR * 0.68;
      body.push(svgLine(cx - d, cy - d, cx + d, cy + d, { stroke: FIGURE_COLORS.ink, strokeWidth: 2 }));
      body.push(svgLine(cx - d, cy + d, cx + d, cy - d, { stroke: FIGURE_COLORS.ink, strokeWidth: 2 }));
      body.push(svgText(cx + 30, cy - 22, "I ⊗", { fontSize: 13, fontWeight: "700", fill: FIGURE_COLORS.ink, anchor: "start", halo: true }));
    } else {
      body.push(svgCircle(cx, cy, 4.5, { fill: FIGURE_COLORS.ink }));
      body.push(svgText(cx + 30, cy - 22, "I ⊙", { fontSize: 13, fontWeight: "700", fill: FIGURE_COLORS.ink, anchor: "start", halo: true }));
    }

    if (spec.showCompass === true) {
      // 置于右侧圆上 (cx + 88, cy)：顺时针向下 (0, 1)，逆时针向上 (0, -1)
      drawCompass(body, { x: cx + 162, y: cy }, { x: 0, y: clockwise ? 1 : -1 }, hideDirection);
    }
  } else {
    // 纸面内竖直直导线 + 透视椭圆磁感线
    const isUp = dir === "up";
    const frontDirX = isUp ? 1 : -1; // 电流向上 -> 导线前侧磁场从左向右
    const ellipses = [
      { rx: 64, ry: 20 },
      { rx: 112, ry: 35 },
      { rx: 162, ry: 50 },
    ];

    if (showLines) {
      // 后半椭圆（虚线）
      for (const el of ellipses) {
        const backD = `M ${fmt(cx - el.rx)} ${fmt(cy)} A ${fmt(el.rx)} ${fmt(el.ry)} 0 0 1 ${fmt(cx + el.rx)} ${fmt(cy)}`;
        body.push(svgPath(backD, { stroke: FIGURE_COLORS.muted, strokeWidth: 1.4, dashArray: "5 4" }));
        pushFieldArrow(body, { x: cx, y: cy - el.ry }, { x: -frontDirX, y: 0 }, hideDirection);
      }
    }

    // 直导线本体与电流方向记号
    body.push(svgLine(cx, 30, cx, FIGURE_HEIGHT - 30, { stroke: FIGURE_COLORS.ink, strokeWidth: 3 }));
    drawOpenCurrentChevron(body, { x: cx, y: isUp ? 62 : 76 }, { x: 0, y: isUp ? -1 : 1 });
    body.push(
      svgText(cx + 16, 68, "I", {
        fontSize: 13,
        fontStyle: "italic",
        fontWeight: "700",
        fill: FIGURE_COLORS.ink,
        anchor: "start",
        halo: true,
      }),
    );

    if (showLines) {
      // 前半椭圆（实线）
      for (const el of ellipses) {
        const frontD = `M ${fmt(cx - el.rx)} ${fmt(cy)} A ${fmt(el.rx)} ${fmt(el.ry)} 0 0 0 ${fmt(cx + el.rx)} ${fmt(cy)}`;
        body.push(
          svgPath(frontD, {
            stroke: FIGURE_COLORS.accent,
            strokeWidth: 1.6,
            ...(hideDirection ? { dashArray: "6 4" } : {}),
          }),
        );
        pushFieldArrow(body, { x: cx, y: cy + el.ry }, { x: frontDirX, y: 0 }, hideDirection);
      }
    }

    if (spec.showCompass === true) {
      drawCompass(body, { x: cx, y: 274 }, { x: frontDirX, y: 0 }, hideDirection);
    }
  }
}

function renderSolenoid(spec: Readonly<P08FigureSpec>, body: string[], hideDirection: boolean): void {
  const cx = FIGURE_WIDTH / 2;
  const cy = FIGURE_HEIGHT / 2;
  const isNS = spec.polarity !== "SN";
  const extDirX = isNS ? 1 : -1; // 外部 N -> S
  const intDirX = -extDirX; // 内部 S -> N
  const showLines = spec.showFieldLines !== false;

  const coreW = 196;
  const coreH = 56;
  const xL = cx - coreW / 2;
  const xR = cx + coreW / 2;
  const yT = cy - coreH / 2;
  const yB = cy + coreH / 2;

  const fieldStyle = hideDirection
    ? { stroke: FIGURE_COLORS.accent, strokeWidth: 1.5, dashArray: "6 4" }
    : { stroke: FIGURE_COLORS.accent, strokeWidth: 1.5 };

  // 1. 外部与内部磁感线
  if (showLines) {
    const loops = [
      { peakY: 74, ctrlPad: 62 },
      { peakY: 32, ctrlPad: 112 },
    ];
    for (const loop of loops) {
      const topD = `M ${fmt(xL)} ${fmt(cy - 10)} C ${fmt(xL - loop.ctrlPad)} ${fmt(loop.peakY)}, ${fmt(xR + loop.ctrlPad)} ${fmt(loop.peakY)}, ${fmt(xR)} ${fmt(cy - 10)}`;
      body.push(svgPath(topD, fieldStyle));
      const midTopY = 0.25 * (cy - 10) + 0.75 * loop.peakY;
      pushFieldArrow(body, { x: cx, y: midTopY }, { x: extDirX, y: 0 }, hideDirection);

      const botPeakY = FIGURE_HEIGHT - loop.peakY;
      const botD = `M ${fmt(xL)} ${fmt(cy + 10)} C ${fmt(xL - loop.ctrlPad)} ${fmt(botPeakY)}, ${fmt(xR + loop.ctrlPad)} ${fmt(botPeakY)}, ${fmt(xR)} ${fmt(cy + 10)}`;
      body.push(svgPath(botD, fieldStyle));
      const midBotY = 0.25 * (cy + 10) + 0.75 * botPeakY;
      pushFieldArrow(body, { x: cx, y: midBotY }, { x: extDirX, y: 0 }, hideDirection);
    }

    // 贯穿中心的轴向磁感线（内部 S -> N，外部两端与轴向一致）
    body.push(svgLine(54, cy, FIGURE_WIDTH - 54, cy, fieldStyle));
    pushFieldArrow(body, { x: cx, y: cy }, { x: intDirX, y: 0 }, hideDirection);
    pushFieldArrow(body, { x: (54 + xL) / 2, y: cy }, { x: intDirX, y: 0 }, hideDirection);
    pushFieldArrow(body, { x: (xR + FIGURE_WIDTH - 54) / 2, y: cy }, { x: intDirX, y: 0 }, hideDirection);
  }

  // 2. 螺线管铁芯/圆筒轮廓
  body.push(
    `<rect x="${fmt(xL)}" y="${fmt(yT)}" width="${fmt(coreW)}" height="${fmt(coreH)}" fill="${FIGURE_COLORS.surface}" stroke="${FIGURE_COLORS.muted}" stroke-width="1.5" rx="6"/>`,
  );

  // 3. 绕线线圈（6 匝正面斜弧 + 底部引出导线）
  const turns = 6;
  const turnSpan = (coreW - 24) / turns;
  for (let i = 0; i < turns; i += 1) {
    const tx = xL + 12 + i * turnSpan;
    const nextX = tx + turnSpan * 0.65;
    // 正面斜绕线圈
    body.push(
      svgPath(
        `M ${fmt(tx)} ${fmt(yT - 2)} C ${fmt(tx + 4)} ${fmt(cy - 10)}, ${fmt(nextX - 4)} ${fmt(cy + 10)}, ${fmt(nextX)} ${fmt(yB + 2)}`,
        { stroke: FIGURE_COLORS.ink, strokeWidth: 2.4 },
      ),
    );
    // 背面虚线回绕
    if (i < turns - 1) {
      const backEndX = xL + 12 + (i + 1) * turnSpan;
      body.push(
        svgLine(nextX, yB + 2, backEndX, yT - 2, {
          stroke: FIGURE_COLORS.muted,
          strokeWidth: 1.2,
          dashArray: "3 3",
        }),
      );
    }
  }

  // 底部引线与接线柱
  const leadLeftX = xL + 12;
  const leadRightX = xL + 12 + (turns - 1) * turnSpan + turnSpan * 0.65;
  const leadBottomY = yB + 46;
  body.push(svgLine(leadLeftX, yB + 2, leadLeftX, leadBottomY, { stroke: FIGURE_COLORS.ink, strokeWidth: 2 }));
  body.push(svgLine(leadRightX, yB + 2, leadRightX, leadBottomY, { stroke: FIGURE_COLORS.ink, strokeWidth: 2 }));
  body.push(svgCircle(leadLeftX, leadBottomY, 3.2, { fill: FIGURE_COLORS.white, stroke: FIGURE_COLORS.ink, strokeWidth: 1.8 }));
  body.push(svgCircle(leadRightX, leadBottomY, 3.2, { fill: FIGURE_COLORS.white, stroke: FIGURE_COLORS.ink, strokeWidth: 1.8 }));

  // 磁极标签（防泄题模式下隐藏 N/S 答案）
  if (!hideDirection) {
    body.push(svgText(xL - 16, yT - 10, isNS ? "N" : "S", { fontSize: 14, fontWeight: "700", fill: FIGURE_COLORS.ink, halo: true }));
    body.push(svgText(xR + 16, yT - 10, isNS ? "S" : "N", { fontSize: 14, fontWeight: "700", fill: FIGURE_COLORS.ink, halo: true }));
  }

  if (spec.showCompass === true) {
    drawCompass(body, { x: cx, y: 50 }, { x: extDirX, y: 0 }, hideDirection);
  }
}

export function renderP08(spec: Readonly<P08FigureSpec>): FigureRenderOutput {
  const warnings: string[] = [];
  const body: string[] = [];
  const hideDirection = spec.hideFieldDirection === true;

  if (hideDirection) {
    warnings.push("已启用防泄题模式（hideFieldDirection=true）：已隐藏磁感线方向箭头与小磁针指向涂黑");
  }

  if (spec.source === "bar_magnet") {
    renderBarMagnet(spec, body, hideDirection);
  } else if (spec.source === "straight_wire") {
    renderStraightWire(spec, body, hideDirection);
  } else {
    renderSolenoid(spec, body, hideDirection);
  }

  return {
    svg: svgDocument(body),
    width: FIGURE_WIDTH,
    height: FIGURE_HEIGHT,
    warnings,
  };
}
