import {
  p01FigureSpecSchema,
  p02FigureSpecSchema,
  p03FigureSpecSchema,
  type P01FigureSpec,
  type P02FigureSpec,
  type P03FigureSpec,
  p04FigureSpecSchema,
  p05FigureSpecSchema,
  type P04FigureSpec,
  type P05FigureSpec,
  p08FigureSpecSchema,
  p09FigureSpecSchema,
  type P08FigureSpec,
  type P09FigureSpec,
} from "@intentform/schema";
import type { ReadyFigurePlanResult } from "./figure-contract.ts";
import { readyMockFigure, roundTo, clamp } from "./figure-mock-utils.ts";

export function buildMockP01(text: string): ReadyFigurePlanResult {
  const topology: "series" | "parallel" = /并联/u.test(text) ? "parallel" : "series";
  const isBulb = /灯泡|小灯|\bL1\b|\bL2\b/u.test(text);
  const components = isBulb
    ? [
        { kind: "bulb" as const, label: "L1" },
        { kind: "bulb" as const, label: "L2" },
      ]
    : [
        { kind: "resistor" as const, label: "R1" },
        { kind: "resistor" as const, label: "R2" },
      ];
  const switchClosed = !/断开/u.test(text);

  const spec: P01FigureSpec = p01FigureSpecSchema.parse({
    templateId: "P01",
    topology,
    components,
    sourceLabel: "U",
    showSwitch: true,
    switchClosed,
    showCurrentArrow: /电流方向|电流箭头/u.test(text),
  });

  const topoName = topology === "parallel" ? "并联" : "串联";
  const compName = isBulb ? "小灯泡" : "定值电阻";
  return readyMockFigure(
    spec,
    `${compName} ${components[0]?.label ?? ""} 与 ${components[1]?.label ?? ""} 的基础${topoName}电路示意图`,
  );
}

export function buildMockP02(text: string): ReadyFigurePlanResult {
  let variant: "series_parallel" | "volt_amp_internal" | "volt_amp_external" | "sliding_rheostat";
  let resistorLabels: string[];
  let showAmmeter = true;
  let showVoltmeter = true;
  let showRheostat = /变阻器/u.test(text);
  let variantName: string;

  if (/内接/u.test(text)) {
    variant = "volt_amp_internal";
    resistorLabels = ["Rx"];
    variantName = "伏安法测电阻（电流表内接）";
  } else if (/外接|伏安法|测电阻/u.test(text)) {
    variant = "volt_amp_external";
    resistorLabels = ["Rx"];
    variantName = "伏安法测电阻（电流表外接）";
  } else if (/滑动变阻器|变阻器/u.test(text) && !/混联/u.test(text)) {
    variant = "sliding_rheostat";
    resistorLabels = ["R0"];
    showRheostat = true;
    variantName = "含滑动变阻器测量电路";
  } else {
    variant = "series_parallel";
    resistorLabels = ["R1", "R2", "R3"];
    showAmmeter = /电流表/u.test(text);
    showVoltmeter = /电压表/u.test(text);
    variantName = "电阻混联电路";
  }

  const spec: P02FigureSpec = p02FigureSpecSchema.parse({
    templateId: "P02",
    variant,
    resistorLabels,
    showAmmeter,
    showVoltmeter,
    showRheostat,
    sourceLabel: "E",
    switchClosed: !/断开/u.test(text),
    meterLabels: { ammeter: "A", voltmeter: "V" },
  });

  return readyMockFigure(spec, `${variantName}示意图`);
}

export function buildMockP03(text: string): ReadyFigurePlanResult {
  const angleMatch = /(\d+(?:\.\d+)?)\s*(?:°|度)/u.exec(text);
  const rawAngle = angleMatch?.[1] === undefined ? 30 : Number(angleMatch[1]);
  const angleDeg = Number.isFinite(rawAngle) && rawAngle >= 10 && rawAngle <= 70 ? roundTo(rawAngle, 1) : 30;

  const isSmooth = /光滑/u.test(text) && !/粗糙|摩擦力/u.test(text);
  const hasPull = /拉力|推力|外力/u.test(text);
  const showAxes = /正交分解|坐标轴/u.test(text);

  const forces: Array<{
    readonly label: string;
    readonly direction:
      | "down"
      | "normal_up"
      | "up_slope"
      | "down_slope"
      | "horizontal_right"
      | "horizontal_left"
      | "custom";
    readonly magnitude: number;
  }> = [
    { label: "G", direction: "down", magnitude: 1.4 },
    { label: "N", direction: "normal_up", magnitude: 1.2 },
  ];

  if (hasPull) {
    forces.push({ label: "F", direction: "up_slope", magnitude: 1.1 });
  }
  if (!isSmooth) {
    forces.push({ label: "f", direction: hasPull ? "down_slope" : "up_slope", magnitude: 0.9 });
  }

  const spec: P03FigureSpec = p03FigureSpecSchema.parse({
    templateId: "P03",
    angleDeg,
    blockLabel: "m",
    forces,
    showAngleLabel: true,
    showFrictionSurface: !isSmooth,
    showAxes,
  });

  return readyMockFigure(spec, `倾角 ${String(angleDeg)}° 斜面上物块 m 的受力分析示意图`);
}

export function buildMockP04(text: string): ReadyFigurePlanResult {
  if (/动滑轮/u.test(text)) {
    const spec: P04FigureSpec = p04FigureSpecSchema.parse({
      templateId: "P04",
      mechanism: "movable_pulley",
      loadLabel: "G",
      rightForceLabel: "F",
      pullAngleDeg: 0,
    });

    return readyMockFigure(spec, "动滑轮提升重物 G 与拉力 F 示意图");
  }

  if (/定滑轮|滑轮/u.test(text)) {
    const spec: P04FigureSpec = p04FigureSpecSchema.parse({
      templateId: "P04",
      mechanism: "fixed_pulley",
      loadLabel: "G",
      rightForceLabel: "F",
      pullAngleDeg: 30,
    });

    return readyMockFigure(spec, "定滑轮提升重物 G 与拉力 F 示意图");
  }

  const spec: P04FigureSpec = p04FigureSpecSchema.parse({
    templateId: "P04",
    mechanism: "lever",
    leftArm: 4,
    rightArm: 2,
    leftForceLabel: "F1",
    rightForceLabel: "F2",
    fulcrumLabel: "O",
    tiltDeg: 0,
    showArms: true,
  });

  return readyMockFigure(spec, "以 O 为支点的杠杆平衡示意图，标出动力 F1、阻力 F2 与力臂");
}

function scaleLensDistances(
  rawF: number | null,
  rawU: number | null,
  text: string,
): { readonly focalLength: number; readonly objectDistance: number } {
  if (rawF !== null && rawU !== null && rawF > 0 && rawU > 0) {
    if (rawF >= 1 && rawF <= 8 && rawU >= 0.4 && rawU <= 20) {
      return { focalLength: roundTo(rawF, 2), objectDistance: roundTo(rawU, 2) };
    }
    const sMin = Math.max(1 / rawF, 0.4 / rawU);
    const sMax = Math.min(8 / rawF, 20 / rawU);
    if (sMin <= sMax) {
      const preferred = clamp(2 / rawF, sMin, sMax);
      return {
        focalLength: clamp(roundTo(rawF * preferred, 2), 1, 8),
        objectDistance: clamp(roundTo(rawU * preferred, 2), 0.4, 20),
      };
    }
    return {
      focalLength: clamp(roundTo(rawF, 2), 1, 8),
      objectDistance: clamp(roundTo(rawU, 2), 0.4, 20),
    };
  }

  let f = 2;
  if (rawF !== null && rawF > 0) {
    if (rawF >= 1 && rawF <= 8) {
      f = roundTo(rawF, 2);
    } else {
      f = 2;
    }
  }

  if (rawU !== null && rawU > 0) {
    const scale = rawF !== null && rawF > 0 ? f / rawF : rawU > 20 ? 5 / rawU : 1;
    const u = clamp(roundTo(rawU * scale, 2), 0.4, 20);
    return { focalLength: f, objectDistance: u };
  }

  if (/一倍焦距以内|u\s*<\s*f|放大镜|虚像/iu.test(text)) {
    return { focalLength: f, objectDistance: roundTo(clamp(f * 0.6, 0.4, 20), 2) };
  }
  if (/一倍到二倍|f\s*<\s*u\s*<\s*2f|投影仪|幻灯机/iu.test(text)) {
    return { focalLength: f, objectDistance: roundTo(clamp(f * 1.5, 0.4, 20), 2) };
  }
  if (/二倍焦距处|u\s*=\s*2f/iu.test(text)) {
    return { focalLength: f, objectDistance: roundTo(clamp(f * 2, 0.4, 20), 2) };
  }
  return { focalLength: f, objectDistance: roundTo(clamp(f * 2.5, 0.4, 20), 2) };
}

export function buildMockP05(text: string): ReadyFigurePlanResult {
  const lensType: "convex" | "concave" =
    /凹透镜/u.test(text) && !/凸透镜/u.test(text) ? "concave" : "convex";

  const fMatch = /(?:焦距\s*(?:为|是|=)?\s*|\bf\s*=\s*)(\d+(?:\.\d+)?)/iu.exec(text);
  const uMatch = /(?:物距\s*(?:为|是|=)?\s*|\bu\s*=\s*)(\d+(?:\.\d+)?)/iu.exec(text);
  const rawF = fMatch?.[1] === undefined ? null : Number(fMatch[1]);
  const rawU = uMatch?.[1] === undefined ? null : Number(uMatch[1]);

  let { focalLength, objectDistance } = scaleLensDistances(rawF, rawU, text);
  let showImage = true;
  if (lensType === "convex" && Math.abs(objectDistance - focalLength) < 0.05) {
    if (/焦点处|平行光|不成像|u\s*=\s*f/iu.test(text)) {
      showImage = false;
    } else {
      objectDistance = roundTo(clamp(focalLength + 0.5, 0.4, 20), 2);
    }
  }

  const spec: P05FigureSpec = p05FigureSpecSchema.parse({
    templateId: "P05",
    lensType,
    focalLength,
    objectDistance,
    objectHeight: 1.4,
    showRays: true,
    showFocalPoints: true,
    show2F: true,
    showImage,
    objectLabel: "AB",
    imageLabel: "A'B'",
  });

  const lensName = lensType === "convex" ? "凸透镜" : "凹透镜";
  return readyMockFigure(
    spec,
    `${lensName}成像光路示意图（焦距 f=${String(focalLength)}，物距 u=${String(objectDistance)}）`,
  );
}

export function buildMockP08(text: string): ReadyFigurePlanResult {
  const hideFieldDirection =
    /判断|求|确定|指出|哪[个一]方向|偏转方向|磁场方向[是为]|磁极[是为]|北极指向|南极指向/u.test(text);

  if (/螺线管/u.test(text)) {
    const polarity: "NS" | "SN" = /左\s*S|\bSN\b/u.test(text) ? "SN" : "NS";
    const spec: P08FigureSpec = p08FigureSpecSchema.parse({
      templateId: "P08",
      source: "solenoid",
      orientation: "horizontal",
      polarity,
      showCompass: true,
      showFieldLines: true,
      hideFieldDirection,
    });

    return readyMockFigure(
      spec,
      hideFieldDirection
        ? "通电螺线管与周围小磁针分布示意图（磁感线方向已隐藏，供判断）"
        : "通电螺线管磁场分布与小磁针指向示意图",
    );
  }

  if (/直导线|通电导线|垂直纸面/u.test(text)) {
    let currentDir: "up" | "down" | "into" | "out" = "up";
    if (/向里|纸面内/u.test(text)) currentDir = "into";
    else if (/向外|纸面外/u.test(text)) currentDir = "out";
    else if (/向下/u.test(text)) currentDir = "down";

    const spec: P08FigureSpec = p08FigureSpecSchema.parse({
      templateId: "P08",
      source: "straight_wire",
      orientation: "vertical",
      currentDir,
      showCompass: /小磁针/u.test(text),
      showFieldLines: true,
      hideFieldDirection,
    });

    return readyMockFigure(
      spec,
      hideFieldDirection
        ? "通电直导线周围磁场示意图（磁感线方向已隐藏，供判断）"
        : "通电直导线周围环形磁感线分布示意图",
    );
  }

  const orientation: "horizontal" | "vertical" = /竖直|垂直/u.test(text) ? "vertical" : "horizontal";
  const polarity: "NS" | "SN" = /左\s*S|\bSN\b/u.test(text) ? "SN" : "NS";
  const spec: P08FigureSpec = p08FigureSpecSchema.parse({
    templateId: "P08",
    source: "bar_magnet",
    orientation,
    polarity,
    showCompass: true,
    showFieldLines: true,
    hideFieldDirection,
  });

  return readyMockFigure(
    spec,
    hideFieldDirection
      ? "条形磁铁周围磁感线与小磁针示意图（磁场方向已隐藏，供判断）"
      : "条形磁铁磁极与外部磁感线分布示意图",
  );
}

export function buildMockP09(text: string): ReadyFigurePlanResult {
  let objectState: "floating" | "suspended" | "sinking" | "submerged_tethered" = "floating";
  let forces: ("G" | "F_buoy" | "N" | "T")[] = ["G", "F_buoy"];
  let stateName = "漂浮";

  if (/细线|细绳|系住|拉住|拴住/u.test(text)) {
    objectState = "submerged_tethered";
    forces = ["G", "F_buoy", "T"];
    stateName = "细线系住浸没";
  } else if (/沉底|杯底|容器底|下沉/u.test(text)) {
    objectState = "sinking";
    forces = ["G", "F_buoy", "N"];
    stateName = "沉底";
  } else if (/悬浮/u.test(text)) {
    objectState = "suspended";
    forces = ["G", "F_buoy"];
    stateName = "悬浮";
  }

  const liquidLabel = /盐水/u.test(text)
    ? "NaCl(aq)"
    : /酒精/u.test(text)
      ? "C2H5OH"
      : /油/u.test(text)
        ? "oil"
        : "H2O";

  const depthMarkers = /压强|深度|h1|h2/u.test(text)
    ? [
        { label: "h1", depthRatio: 0.3 },
        { label: "h2", depthRatio: 0.75 },
      ]
    : [{ label: "h", depthRatio: 0.55 }];

  const spec: P09FigureSpec = p09FigureSpecSchema.parse({
    templateId: "P09",
    liquidLabel,
    liquidLevel: 0.72,
    objectState,
    objectLabel: "m",
    forces,
    depthMarkers,
  });

  return readyMockFigure(spec, `物体在液体中${stateName}时的浮力与液体压强示意图`);
}
