/**
 * P05：薄透镜成像光路确定性 SVG 渲染器。
 *
 * 物理公式：严格遵守薄透镜成像方程 `1/v = 1/f - 1/u`（凸透镜 f > 0，凹透镜 f < 0），
 * 横向放大率 `m = -v / u`，支持实像（实箭头）、虚像（虚箭头 + 反向虚延长线）
 * 以及凸透镜一倍焦距 `u ≈ f` 且 `showImage === false` 时的平行出射光路。
 */

import type { P05FigureSpec } from "@intentform/schema";

import {
  clamp,
  FIGURE_COLORS,
  FIGURE_HEIGHT,
  FIGURE_WIDTH,
  fmt,
  svgArrow,
  svgArrowhead,
  svgCircle,
  svgDocument,
  svgLine,
  svgPath,
  svgText,
  vecAdd,
  vecScale,
  vecSub,
  vecUnit,
  type FigureRenderOutput,
  type Point2D,
} from "./svg-primitives.ts";

const LEFT_MARGIN = 34;
const RIGHT_MARGIN = 34;
const TOP_MARGIN = 30;
const BOTTOM_MARGIN = 30;
const AXIS_Y = FIGURE_HEIGHT / 2;

function splitPairLabel(label: string): readonly [string, string] | null {
  if (label === "AB") return ["A", "B"];
  if (label === "A'B'") return ["A'", "B'"];
  return null;
}

/** 在光线中段画一个小型方向箭头，标明光传播方向（左 → 右）。 */
function midChevron(from: Point2D, to: Point2D, color: string): string {
  const mid = vecScale(vecAdd(from, to), 0.52);
  const dir = vecUnit(vecSub(to, from));
  return svgArrowhead(mid, dir, color, 7, 3.2);
}

export function renderP05(spec: Readonly<P05FigureSpec>): FigureRenderOutput {
  const warnings: string[] = [];
  const f = spec.focalLength;
  const fSigned = spec.lensType === "convex" ? f : -f;
  const u = spec.objectDistance;
  const hObj = spec.objectHeight;

  const atFocus = spec.lensType === "convex" && Math.abs(u - f) < 0.05;
  let hasFiniteImage = false;
  let v = 0;
  let hImg = 0;

  if (atFocus) {
    warnings.push("物距接近焦距（u ≈ f），折射光线平行射出，不形成有限实像或虚像");
  } else {
    const invV = 1 / fSigned - 1 / u;
    if (Math.abs(invV) < 1e-6) {
      warnings.push("折射光线近似平行，无法在有限视口内形成像");
    } else {
      hasFiniteImage = true;
      v = 1 / invV;
      hImg = (-v / u) * hObj;
    }
  }

  const showImage = spec.showImage !== false && hasFiniteImage;
  const showRays = spec.showRays !== false;
  const showFocalPoints = spec.showFocalPoints !== false;
  const show2F = spec.show2F !== false;

  // 计算合理的世界坐标视口，防止像距极端放大撑爆画布
  const refExtent = Math.max(u, show2F ? 2 * f : f) * 1.15;
  const maxVisualX = Math.max(refExtent * 2.4, f * 4.5);
  let clampedImageX = v;
  let imageOutOfRange = false;
  if (showImage && Math.abs(v) > maxVisualX) {
    clampedImageX = Math.sign(v) * maxVisualX;
    imageOutOfRange = true;
    warnings.push("成像距离远大于焦距，光路已按可视窗口自适应裁剪");
  }

  let worldMinX = Math.min(-u, show2F ? -2 * f : -f);
  let worldMaxX = Math.max(u * 0.6, show2F ? 2 * f : f);
  if (showImage) {
    worldMinX = Math.min(worldMinX, clampedImageX);
    worldMaxX = Math.max(worldMaxX, clampedImageX);
  }
  const xPad = Math.max(0.8, (worldMaxX - worldMinX) * 0.14);
  worldMinX -= xPad;
  worldMaxX += xPad;

  const lensHalfH = Math.max(hObj * 1.45, 1.8);
  const effectiveImgH = showImage && !imageOutOfRange ? Math.min(Math.abs(hImg), hObj * 3.2) : 0;
  const worldHalfY = Math.max(lensHalfH * 1.25, hObj * 1.5, effectiveImgH * 1.25, 2.2);

  const drawW = FIGURE_WIDTH - LEFT_MARGIN - RIGHT_MARGIN;
  const drawH = FIGURE_HEIGHT - TOP_MARGIN - BOTTOM_MARGIN;

  const toSvgX = (wx: number): number => LEFT_MARGIN + ((wx - worldMinX) / (worldMaxX - worldMinX)) * drawW;
  const toSvgY = (wy: number): number => AXIS_Y - (wy / worldHalfY) * (drawH / 2);

  const lensX = toSvgX(0);
  const lensTopY = clamp(toSvgY(lensHalfH), TOP_MARGIN + 8, AXIS_Y - 36);
  const lensBotY = clamp(toSvgY(-lensHalfH), AXIS_Y + 36, FIGURE_HEIGHT - BOTTOM_MARGIN - 8);
  const lensHalfPx = (lensBotY - lensTopY) / 2;

  const body: string[] = [];

  // 1. 主光轴（点划线）
  body.push(
    svgLine(LEFT_MARGIN - 12, AXIS_Y, FIGURE_WIDTH - RIGHT_MARGIN + 12, AXIS_Y, {
      stroke: FIGURE_COLORS.muted,
      strokeWidth: 1.3,
      dashArray: "8 4 2 4",
    }),
  );

  // 2. 透镜主体符号
  const bulge = 12;
  if (spec.lensType === "convex") {
    const d = [
      `M ${fmt(lensX)} ${fmt(lensTopY)}`,
      `Q ${fmt(lensX + bulge)} ${fmt(AXIS_Y)} ${fmt(lensX)} ${fmt(lensBotY)}`,
      `Q ${fmt(lensX - bulge)} ${fmt(AXIS_Y)} ${fmt(lensX)} ${fmt(lensTopY)} Z`,
    ].join(" ");
    body.push(svgPath(d, { fill: FIGURE_COLORS.accentFill, stroke: FIGURE_COLORS.ink, strokeWidth: 1.8 }));
    body.push(svgLine(lensX, lensTopY - 6, lensX, lensBotY + 6, { stroke: FIGURE_COLORS.ink, strokeWidth: 1.2, dashArray: "3 3" }));
    // 上下外展双箭头符号
    body.push(svgArrowhead({ x: lensX, y: lensTopY - 8 }, { x: 0, y: -1 }, FIGURE_COLORS.ink, 7, 4));
    body.push(svgArrowhead({ x: lensX, y: lensBotY + 8 }, { x: 0, y: 1 }, FIGURE_COLORS.ink, 7, 4));
  } else {
    const waist = 4;
    const wing = 11;
    const d = [
      `M ${fmt(lensX - wing)} ${fmt(lensTopY)}`,
      `L ${fmt(lensX + wing)} ${fmt(lensTopY)}`,
      `Q ${fmt(lensX + waist)} ${fmt(AXIS_Y)} ${fmt(lensX + wing)} ${fmt(lensBotY)}`,
      `L ${fmt(lensX - wing)} ${fmt(lensBotY)}`,
      `Q ${fmt(lensX - waist)} ${fmt(AXIS_Y)} ${fmt(lensX - wing)} ${fmt(lensTopY)} Z`,
    ].join(" ");
    body.push(svgPath(d, { fill: FIGURE_COLORS.accentFill, stroke: FIGURE_COLORS.ink, strokeWidth: 1.8 }));
    body.push(svgLine(lensX, lensTopY, lensX, lensBotY, { stroke: FIGURE_COLORS.ink, strokeWidth: 1.1, dashArray: "3 3" }));
    // 上下内收 V 型符号
    body.push(
      svgPath(
        `M ${fmt(lensX - 7)} ${fmt(lensTopY - 5)} L ${fmt(lensX)} ${fmt(lensTopY + 1)} L ${fmt(lensX + 7)} ${fmt(lensTopY - 5)}`,
        { stroke: FIGURE_COLORS.ink, strokeWidth: 1.6 },
      ),
    );
    body.push(
      svgPath(
        `M ${fmt(lensX - 7)} ${fmt(lensBotY + 5)} L ${fmt(lensX)} ${fmt(lensBotY - 1)} L ${fmt(lensX + 7)} ${fmt(lensBotY + 5)}`,
        { stroke: FIGURE_COLORS.ink, strokeWidth: 1.6 },
      ),
    );
  }

  // 光心 O
  body.push(svgCircle(lensX, AXIS_Y, 3, { fill: FIGURE_COLORS.ink }));
  body.push(svgText(lensX + 10, AXIS_Y + 15, "O", { fontSize: 12, fontStyle: "italic", fontWeight: "600", halo: true }));

  // 3. 焦点 F / F' 与 2F / 2F'
  const markAxisPoint = (wx: number, label: string): void => {
    const sx = toSvgX(wx);
    if (sx < LEFT_MARGIN || sx > FIGURE_WIDTH - RIGHT_MARGIN) return;
    body.push(svgCircle(sx, AXIS_Y, 2.8, { fill: FIGURE_COLORS.ink }));
    body.push(svgText(sx, AXIS_Y + 16, label, { fontSize: 12, fontWeight: "600", fill: FIGURE_COLORS.ink, halo: true }));
  };
  if (showFocalPoints) {
    markAxisPoint(-f, "F");
    markAxisPoint(f, "F'");
  }
  if (show2F) {
    markAxisPoint(-2 * f, "2F");
    markAxisPoint(2 * f, "2F'");
  }

  // 4. 典型光线（2-3 条，严格满足薄透镜折射规律）
  const objX = toSvgX(-u);
  const objTopY = toSvgY(hObj);
  const objTip: Point2D = { x: objX, y: objTopY };
  const rayColor = FIGURE_COLORS.accent;
  const virtualColor = FIGURE_COLORS.muted;

  if (showRays) {
    const rightEdgeWorldX = worldMaxX - xPad * 0.25;
    const hit1WorldY = hObj;
    const hit1Svg: Point2D = { x: lensX, y: toSvgY(hit1WorldY) };

    // 光线 1：平行主光轴入射 -> 经焦点折射（凹透镜反向延长过左焦点）
    body.push(svgLine(objTip.x, objTip.y, hit1Svg.x, hit1Svg.y, { stroke: rayColor, strokeWidth: 1.7 }));
    body.push(midChevron(objTip, hit1Svg, rayColor));

    // 出射光线 1 斜率 dy/dx = -hObj / fSigned
    const slope1 = -hObj / fSigned;
    const out1EndWorldX = showImage && v > 0 && !imageOutOfRange ? Math.max(v + xPad * 0.4, f * 1.4) : rightEdgeWorldX;
    const clampedOut1X = Math.min(rightEdgeWorldX, out1EndWorldX);
    const out1EndSvg: Point2D = {
      x: toSvgX(clampedOut1X),
      y: clamp(toSvgY(hit1WorldY + slope1 * clampedOut1X), TOP_MARGIN - 6, FIGURE_HEIGHT - BOTTOM_MARGIN + 6),
    };
    body.push(svgLine(hit1Svg.x, hit1Svg.y, out1EndSvg.x, out1EndSvg.y, { stroke: rayColor, strokeWidth: 1.7 }));
    body.push(midChevron(hit1Svg, out1EndSvg, rayColor));

    // 凹透镜或凸透镜虚像时，画光线 1 的反向虚延长线
    if (spec.lensType === "concave") {
      const fLeftSvg: Point2D = { x: toSvgX(-f), y: AXIS_Y };
      body.push(
        svgLine(hit1Svg.x, hit1Svg.y, fLeftSvg.x, fLeftSvg.y, {
          stroke: virtualColor,
          strokeWidth: 1.3,
          dashArray: "4 4",
        }),
      );
    } else if (showImage && v < 0 && !imageOutOfRange) {
      const imgTipSvg: Point2D = { x: toSvgX(v), y: toSvgY(hImg) };
      body.push(
        svgLine(hit1Svg.x, hit1Svg.y, imgTipSvg.x, imgTipSvg.y, {
          stroke: virtualColor,
          strokeWidth: 1.3,
          dashArray: "4 4",
        }),
      );
    }

    // 光线 2：过光心 O 直线传播
    const slope2 = -hObj / u;
    const out2EndWorldX = showImage && v > 0 && !imageOutOfRange ? Math.min(rightEdgeWorldX, Math.max(v + xPad * 0.4, f * 1.4)) : rightEdgeWorldX;
    const out2EndSvg: Point2D = {
      x: toSvgX(out2EndWorldX),
      y: clamp(toSvgY(slope2 * out2EndWorldX), TOP_MARGIN - 6, FIGURE_HEIGHT - BOTTOM_MARGIN + 6),
    };
    body.push(svgLine(objTip.x, objTip.y, out2EndSvg.x, out2EndSvg.y, { stroke: rayColor, strokeWidth: 1.7 }));
    body.push(midChevron(objTip, { x: lensX, y: AXIS_Y }, rayColor));
    body.push(midChevron({ x: lensX, y: AXIS_Y }, out2EndSvg, rayColor));

    if (showImage && v < -u && !imageOutOfRange) {
      // 凸透镜虚像位于物体更左侧：画过光心光线的反向虚延长线
      const imgTipSvg: Point2D = { x: toSvgX(v), y: toSvgY(hImg) };
      body.push(
        svgLine(objTip.x, objTip.y, imgTipSvg.x, imgTipSvg.y, {
          stroke: virtualColor,
          strokeWidth: 1.3,
          dashArray: "4 4",
        }),
      );
    }

    // 光线 3（当未在焦点且入射交点落在透镜孔径内时）：过焦入射 -> 平行出射
    if (!atFocus && Math.abs(u - fSigned) > 0.25) {
      // 凸透镜过左焦点 (-f, 0)；凹透镜对准右焦点 (+f, 0)
      const targetFocusX = spec.lensType === "convex" ? -f : f;
      const yAtLens = hObj * (targetFocusX / (targetFocusX + u));
      const yAtLensSvg = toSvgY(yAtLens);
      const withinAperture = Math.abs(yAtLensSvg - AXIS_Y) <= lensHalfPx * 1.05;
      if (withinAperture) {
        const hit3Svg: Point2D = { x: lensX, y: yAtLensSvg };
        body.push(svgLine(objTip.x, objTip.y, hit3Svg.x, hit3Svg.y, { stroke: rayColor, strokeWidth: 1.4, opacity: 0.85 }));
        const out3EndSvg: Point2D = { x: toSvgX(clampedOut1X), y: yAtLensSvg };
        body.push(svgLine(hit3Svg.x, hit3Svg.y, out3EndSvg.x, out3EndSvg.y, { stroke: rayColor, strokeWidth: 1.4, opacity: 0.85 }));
        if (spec.lensType === "concave") {
          body.push(
            svgLine(hit3Svg.x, hit3Svg.y, toSvgX(f), AXIS_Y, {
              stroke: virtualColor,
              strokeWidth: 1.1,
              dashArray: "3 4",
            }),
          );
          if (showImage && !imageOutOfRange) {
            body.push(
              svgLine(hit3Svg.x, hit3Svg.y, toSvgX(v), yAtLensSvg, {
                stroke: virtualColor,
                strokeWidth: 1.2,
                dashArray: "4 4",
              }),
            );
          }
        }
      }
    }
  }

  // 5. 物体箭头 AB
  const objLabel = spec.objectLabel ?? "AB";
  body.push(
    ...svgArrow(
      { x: objX, y: AXIS_Y },
      { x: objX, y: objTopY },
      { stroke: FIGURE_COLORS.ink, strokeWidth: 2.5, headLength: 9, headHalfWidth: 4.2 },
    ),
  );
  const objPair = splitPairLabel(objLabel);
  if (objPair !== null) {
    body.push(svgText(objX, AXIS_Y + 15, objPair[0], { fontSize: 12, fontWeight: "700", halo: true }));
    body.push(svgText(objX, objTopY - 12, objPair[1], { fontSize: 12, fontWeight: "700", halo: true }));
  } else {
    body.push(svgText(objX, objTopY - 13, objLabel, { fontSize: 12, fontWeight: "700", halo: true }));
  }

  // 6. 像箭头 A'B'（实像实线，虚像虚线）
  if (showImage && !imageOutOfRange) {
    const imgX = toSvgX(v);
    const imgTipY = clamp(toSvgY(hImg), TOP_MARGIN + 6, FIGURE_HEIGHT - BOTTOM_MARGIN - 6);
    const isVirtual = v < 0;
    const imgColor = isVirtual ? FIGURE_COLORS.muted : FIGURE_COLORS.ink;
    body.push(
      ...svgArrow(
        { x: imgX, y: AXIS_Y },
        { x: imgX, y: imgTipY },
        {
          stroke: imgColor,
          strokeWidth: 2.3,
          ...(isVirtual ? { dashArray: "5 4" } : {}),
          headLength: 9,
          headHalfWidth: 4,
        },
      ),
    );
    const imgLabel = spec.imageLabel ?? "A'B'";
    const imgPair = splitPairLabel(imgLabel);
    const tipOffset = hImg >= 0 ? -12 : 14;
    const baseOffset = hImg >= 0 ? 15 : -13;
    if (imgPair !== null) {
      body.push(svgText(imgX, AXIS_Y + baseOffset, imgPair[0], { fontSize: 12, fontWeight: "700", fill: imgColor, halo: true }));
      body.push(svgText(imgX, clamp(imgTipY + tipOffset, 14, FIGURE_HEIGHT - 14), imgPair[1], { fontSize: 12, fontWeight: "700", fill: imgColor, halo: true }));
    } else {
      body.push(svgText(imgX, clamp(imgTipY + tipOffset, 14, FIGURE_HEIGHT - 14), imgLabel, { fontSize: 12, fontWeight: "700", fill: imgColor, halo: true }));
    }
  }

  return {
    svg: svgDocument(body),
    width: FIGURE_WIDTH,
    height: FIGURE_HEIGHT,
    warnings,
  };
}
