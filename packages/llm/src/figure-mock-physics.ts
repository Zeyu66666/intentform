import {
  p01FigureSpecSchema,
  p02FigureSpecSchema,
  p03FigureSpecSchema,
  type P01FigureSpec,
  type P02FigureSpec,
  type P03FigureSpec,
} from "@intentform/schema";
import type { ReadyFigurePlanResult } from "./figure-contract.ts";
import { readyMockFigure, roundTo } from "./figure-mock-utils.ts";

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
