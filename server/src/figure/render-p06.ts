/**
 * P06：光的反射与折射确定性 SVG 渲染器。
 *
 * 特性：
 * - 水平分界面、双介质区域（按折射率区分光密/光疏纹理填充）与介质标签
 * - 竖直虚线法线与直角记号
 * - 严格按入射角绘制入射光线（带传播方向箭头）与等角反射光线
 * - 严格按斯涅尔定律 `n1 sinθ1 = n2 sinθ2` 绘制折射光线；发生全反射时发出临界角警告并用虚线提示无折射出射
 * - 标注入射角、反射角与折射角圆弧及角度值
 */

import { refractionAngle, type P06FigureSpec } from "@intentform/schema";

import {
  clamp,
  FIGURE_COLORS,
  FIGURE_HEIGHT,
  FIGURE_WIDTH,
  fmt,
  fmtNum,
  svgArrowhead,
  svgCircle,
  svgDocument,
  svgLine,
  svgPath,
  svgRightAngleMark,
  svgText,
  vecAdd,
  vecScale,
  vecSub,
  vecUnit,
  type FigureRenderOutput,
  type Point2D,
} from "./svg-primitives.ts";

const BOX_LEFT = 32;
const BOX_RIGHT = 528;
const BOX_TOP = 24;
const BOX_BOTTOM = 316;
const INTERFACE_Y = 170;
const HIT_X = 280;

function mediumName(label: string | undefined, fallback: string, protectedLabel: boolean): string {
  const name = label?.trim();
  if (!name) return fallback;
  if (protectedLabel) {
    // 历史图可能把数值或结论直接写在名称中。只保留常见介质或简短的题设代号。
    const known = /^(空气|玻璃|真空|水|air|glass|water|vacuum)(?=$|[ （(，,])/iu.exec(name)?.[1];
    if (known) return mediumName(known, fallback, false);
    return /^(?:介质)?(?:[A-Za-z甲乙丙丁]|[12])$/u.test(name) ? name : fallback;
  }
  switch (name.toLowerCase()) {
    case "air": return "空气";
    case "water": return "水";
    case "glass": return "玻璃";
    case "vacuum": return "真空";
    default: return name;
  }
}

function indexText(value: number): string {
  if (value === 4/3) return "=4/3";
  if (value === Math.SQRT2) return "=√2";
  if (value === Math.sqrt(3)) return "=√3";
  const rounded = Number(value.toFixed(5));
  return (rounded === value ? "=" : "≈") + String(rounded);
}

/** 小角度时把字放在光线外侧，大角度时移至法线一侧，给光线中段的箭头留白。 */
function angleOffset(radians: number): Point2D {
  return radians >= Math.PI / 3
    ? {x:22,y:90}
    : {x:Math.max(32, 90 * Math.sin(radians) + 24), y:72 * Math.cos(radians)};
}

function midRayChevron(from: Point2D, to: Point2D, color: string): string {
  const mid = vecAdd(from, vecScale(vecSub(to, from), 0.52));
  const dir = vecUnit(vecSub(to, from));
  return svgArrowhead(mid, dir, color, 8, 3.6);
}

/** 根据射线方向与界面框边界计算安全长度。 */
function fitRayLength(origin: Point2D, dir: Point2D, maxLen: number): number {
  let len = maxLen;
  if (dir.x < -1e-6) {
    len = Math.min(len, (BOX_LEFT + 14 - origin.x) / dir.x);
  } else if (dir.x > 1e-6) {
    len = Math.min(len, (BOX_RIGHT - 14 - origin.x) / dir.x);
  }
  if (dir.y < -1e-6) {
    len = Math.min(len, (BOX_TOP + 12 - origin.y) / dir.y);
  } else if (dir.y > 1e-6) {
    len = Math.min(len, (BOX_BOTTOM - 12 - origin.y) / dir.y);
  }
  return Math.max(36, len);
}

export function renderP06(spec: Readonly<P06FigureSpec>): FigureRenderOutput {
  const warnings: string[] = [];
  const defs: string[] = [
    `<pattern id="p06-dense-hatch" width="12" height="12" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="12" stroke="${FIGURE_COLORS.grid}" stroke-width="1"/></pattern>`,
  ];
  const body: string[] = [];

  const hit: Point2D = { x: HIT_X, y: INTERFACE_Y };
  const boxW = BOX_RIGHT - BOX_LEFT;
  const topH = INTERFACE_Y - BOX_TOP;
  const botH = BOX_BOTTOM - INTERFACE_Y;

  // 1. 两种介质填充与光密介质斜线纹（黑白打印亦可清晰区分）
  const hideIndices = spec.hideIndices || spec.schematicRefraction;
  const medium1Denser = !hideIndices && spec.n1 > spec.n2 + 1e-6;
  const medium2Denser = !hideIndices && spec.n2 > spec.n1 + 1e-6;

  body.push(
    `<rect x="${fmt(BOX_LEFT)}" y="${fmt(BOX_TOP)}" width="${fmt(boxW)}" height="${fmt(topH)}" fill="${medium1Denser ? FIGURE_COLORS.accentFill : FIGURE_COLORS.white}"/>`,
  );
  if (medium1Denser) {
    body.push(
      `<rect x="${fmt(BOX_LEFT)}" y="${fmt(BOX_TOP)}" width="${fmt(boxW)}" height="${fmt(topH)}" fill="url(#p06-dense-hatch)" opacity="0.55"/>`,
    );
  }

  body.push(
    `<rect x="${fmt(BOX_LEFT)}" y="${fmt(INTERFACE_Y)}" width="${fmt(boxW)}" height="${fmt(botH)}" fill="${medium2Denser ? FIGURE_COLORS.accentFill : FIGURE_COLORS.surface}"/>`,
  );
  if (!hideIndices && (medium2Denser || !medium1Denser)) {
    body.push(
      `<rect x="${fmt(BOX_LEFT)}" y="${fmt(INTERFACE_Y)}" width="${fmt(boxW)}" height="${fmt(botH)}" fill="url(#p06-dense-hatch)" opacity="${medium2Denser ? "0.6" : "0.3"}"/>`,
    );
  }

  // 外框线与水平分界面
  body.push(
    `<rect x="${fmt(BOX_LEFT)}" y="${fmt(BOX_TOP)}" width="${fmt(boxW)}" height="${fmt(BOX_BOTTOM - BOX_TOP)}" fill="none" stroke="${FIGURE_COLORS.grid}" stroke-width="1"/>`,
  );
  body.push(svgLine(BOX_LEFT, INTERFACE_Y, BOX_RIGHT, INTERFACE_Y, { stroke: FIGURE_COLORS.ink, strokeWidth: 2.2 }));

  // 介质标签
  const protectedLabel = !!spec.incidentOnly || !!hideIndices || spec.showAngles === false;
  const m1Name = mediumName(spec.medium1Label, "介质 1",protectedLabel);
  const m2Name = mediumName(spec.medium2Label, "介质 2",protectedLabel);
  body.push(
    svgText(BOX_LEFT + 12, BOX_TOP + 18, hideIndices ? m1Name : `${m1Name} (n1${indexText(spec.n1)})`, {
      fontSize: 12,
      fontWeight: "600",
      fill: FIGURE_COLORS.ink,
      anchor: "start",
      halo: true,
    }),
  );
  body.push(
    svgText(BOX_LEFT + 12, BOX_BOTTOM - 16, hideIndices ? m2Name : `${m2Name} (n2${indexText(spec.n2)})`, {
      fontSize: 12,
      fontWeight: "600",
      fill: FIGURE_COLORS.ink,
      anchor: "start",
      halo: true,
    }),
  );

  // 2. 竖直虚线法线
  if (spec.showNormal !== false) {
    body.push(
      svgLine(HIT_X, BOX_TOP + 6, HIT_X, BOX_BOTTOM - 6, {
        stroke: FIGURE_COLORS.muted,
        strokeWidth: 1.4,
        dashArray: "6 4",
      }),
    );
    body.push(svgRightAngleMark(hit, { x: -1, y: 0 }, { x: 0, y: 1 }, 9, FIGURE_COLORS.muted));
    body.push(svgText(HIT_X + 10, BOX_TOP + 14, "N", { fontSize: 12, fontStyle: "italic", fontWeight: "600", fill: FIGURE_COLORS.muted, halo: true }));
    body.push(svgText(HIT_X + 10, BOX_BOTTOM - 14, "N'", { fontSize: 12, fontStyle: "italic", fontWeight: "600", fill: FIGURE_COLORS.muted, halo: true }));
  }

  // 3. 入射光线（左上 -> 入射点 O）
  const theta1Rad = (spec.incidentAngleDeg * Math.PI) / 180;
  const incBackDir: Point2D = { x: -Math.sin(theta1Rad), y: -Math.cos(theta1Rad) };
  const incLen = fitRayLength(hit, incBackDir, 152);
  const incStart = vecAdd(hit, vecScale(incBackDir, incLen));

  body.push(svgLine(incStart.x, incStart.y, hit.x, hit.y, { stroke: FIGURE_COLORS.accent, strokeWidth: 2.2 }));
  body.push(midRayChevron(incStart, hit, FIGURE_COLORS.accent));

  // 4. 反射光线（reflection 或 both）
  const drawReflection = !spec.incidentOnly && (spec.phenomenon === "reflection" || spec.phenomenon === "both");
  if (drawReflection) {
    const refDir: Point2D = { x: Math.sin(theta1Rad), y: -Math.cos(theta1Rad) };
    const refLen = fitRayLength(hit, refDir, 152);
    const refEnd = vecAdd(hit, vecScale(refDir, refLen));
    body.push(svgLine(hit.x, hit.y, refEnd.x, refEnd.y, { stroke: FIGURE_COLORS.accent, strokeWidth: 2.2 }));
    body.push(midRayChevron(hit, refEnd, FIGURE_COLORS.accent));
  }

  // 5. 折射光线（refraction 或 both，含全反射边界处理）
  const wantRefraction = !spec.incidentOnly && (spec.phenomenon === "refraction" || spec.phenomenon === "both");
  const refractedAngleDeg = wantRefraction ? refractionAngle(spec) : undefined;

  if (wantRefraction && spec.schematicRefraction && refractedAngleDeg !== undefined) {
    body.push(svgText(BOX_RIGHT - 12, BOX_BOTTOM - 16, "折射方向示意", {
      fontSize:12, fontWeight:"600", fill:FIGURE_COLORS.muted, anchor:"end", halo:true,
    }));
  }
  if (wantRefraction && (!spec.schematicRefraction || refractedAngleDeg !== undefined)) {
    if (refractedAngleDeg === undefined) {
      const criticalDeg = (Math.asin(clamp(spec.n2 / spec.n1, 0, 1)) * 180) / Math.PI;
      warnings.push(
        `入射角大于临界角（约 ${fmtNum(criticalDeg)}°），发生全反射，没有折射光线。`,
      );
      // 沿分界面虚线提示无折射出射
      body.push(
        svgLine(HIT_X, INTERFACE_Y + 4, HIT_X + 135, INTERFACE_Y + 4, {
          stroke: FIGURE_COLORS.muted,
          strokeWidth: 1.5,
          dashArray: "5 4",
        }),
      );
      body.push(
        svgText(HIT_X + 120, INTERFACE_Y + 28, spec.hideIndices ? "全反射" : `全反射（无折射出射，θc≈${fmtNum(criticalDeg)}°）`, {
          fontSize: 11,
          fontWeight: "600",
          fill: FIGURE_COLORS.muted,
          halo: true,
        }),
      );
      // 若仅选 refraction 却触发全反射，仍用虚线给出全反射光线以完整表意
      if (!drawReflection) {
        const tirDir: Point2D = { x: Math.sin(theta1Rad), y: -Math.cos(theta1Rad) };
        const tirLen = fitRayLength(hit, tirDir, 148);
        const tirEnd = vecAdd(hit, vecScale(tirDir, tirLen));
        body.push(svgLine(hit.x, hit.y, tirEnd.x, tirEnd.y, { stroke: FIGURE_COLORS.ink, strokeWidth: 2, dashArray: "6 4" }));
        body.push(midRayChevron(hit, tirEnd, FIGURE_COLORS.ink));
      }
    } else {
      const theta2Rad = refractedAngleDeg * Math.PI / 180;
      const refractDir: Point2D = { x: Math.sin(theta2Rad), y: Math.cos(theta2Rad) };
      const refractLen = fitRayLength(hit, refractDir, 152);
      const refractEnd = vecAdd(hit, vecScale(refractDir, refractLen));
      const grazing = refractedAngleDeg >= 86;
      const rayColor = grazing ? FIGURE_COLORS.accent : FIGURE_COLORS.ink;
      if (grazing) {
        body.push(svgLine(hit.x, hit.y, refractEnd.x, refractEnd.y, { stroke: FIGURE_COLORS.white, strokeWidth: 5 }));
      }
      body.push(svgLine(hit.x, hit.y, refractEnd.x, refractEnd.y, { stroke: rayColor, strokeWidth: 2.2 }));
      body.push(midRayChevron(hit, refractEnd, rayColor));
    }
  }

  // 入射点 O 圆点
  body.push(svgCircle(HIT_X, INTERFACE_Y, 3.2, { fill: FIGURE_COLORS.ink }));

  // 6. 角度圆弧与数值标注
  if (spec.showAngles !== false) {
    // 入射角 θ1（左上象限，入射光线到上法线顺时针）
    const rInc = 40;
    const incArcStart: Point2D = {
      x: HIT_X - rInc * Math.sin(theta1Rad),
      y: INTERFACE_Y - rInc * Math.cos(theta1Rad),
    };
    const incArcEnd: Point2D = { x: HIT_X, y: INTERFACE_Y - rInc };
    body.push(
      svgPath(
        `M ${fmt(incArcStart.x)} ${fmt(incArcStart.y)} A ${fmt(rInc)} ${fmt(rInc)} 0 0 1 ${fmt(incArcEnd.x)} ${fmt(incArcEnd.y)}`,
        { stroke: FIGURE_COLORS.accent, strokeWidth: 1.4 },
      ),
    );
    const offset = angleOffset(theta1Rad);
    const incidentText = Number(spec.incidentAngleDeg.toFixed(6));
    const angleText = (incidentText === spec.incidentAngleDeg ? "=" : "≈") + String(incidentText) + "°";
    body.push(
      svgText(
        HIT_X - offset.x, INTERFACE_Y - offset.y, "θ1" + angleText,
        { fontSize: 11, fontWeight: "600", fill: FIGURE_COLORS.accent, anchor: "end", halo: true },
      ),
    );

    // 反射角 θ1'（右上象限，上法线到反射光线顺时针）
    if (drawReflection) {
      const rRef = 46;
      const refArcStart: Point2D = { x: HIT_X, y: INTERFACE_Y - rRef };
      const refArcEnd: Point2D = {
        x: HIT_X + rRef * Math.sin(theta1Rad),
        y: INTERFACE_Y - rRef * Math.cos(theta1Rad),
      };
      body.push(
        svgPath(
          `M ${fmt(refArcStart.x)} ${fmt(refArcStart.y)} A ${fmt(rRef)} ${fmt(rRef)} 0 0 1 ${fmt(refArcEnd.x)} ${fmt(refArcEnd.y)}`,
          { stroke: FIGURE_COLORS.accent, strokeWidth: 1.4 },
        ),
      );
      body.push(
        svgText(
          HIT_X + offset.x, INTERFACE_Y - offset.y, "θ1'" + angleText,
          { fontSize: 11, fontWeight: "600", fill: FIGURE_COLORS.accent, anchor: "start", halo: true },
        ),
      );
    }

    // 折射角 θ2（右下象限，下法线到折射光线逆时针）
    if (refractedAngleDeg !== undefined && !spec.schematicRefraction) {
      const theta2Rad = (refractedAngleDeg * Math.PI) / 180;
      const rRefr = 42;
      const refrArcStart: Point2D = { x: HIT_X, y: INTERFACE_Y + rRefr };
      const refrArcEnd: Point2D = {
        x: HIT_X + rRefr * Math.sin(theta2Rad),
        y: INTERFACE_Y + rRefr * Math.cos(theta2Rad),
      };
      body.push(
        svgPath(
          `M ${fmt(refrArcStart.x)} ${fmt(refrArcStart.y)} A ${fmt(rRefr)} ${fmt(rRefr)} 0 0 0 ${fmt(refrArcEnd.x)} ${fmt(refrArcEnd.y)}`,
          { stroke: FIGURE_COLORS.ink, strokeWidth: 1.4 },
        ),
      );
      const refracted = angleOffset(theta2Rad);
      body.push(
        svgText(
          HIT_X + refracted.x, INTERFACE_Y + refracted.y,
          `θ2=${fmtNum(refractedAngleDeg)}°`,
          { fontSize: 11, fontWeight: "600", fill: FIGURE_COLORS.ink, anchor: "start", halo: true },
        ),
      );
    }
  }

  return {
    svg: svgDocument(body, defs),
    width: FIGURE_WIDTH,
    height: FIGURE_HEIGHT,
    warnings,
  };
}
