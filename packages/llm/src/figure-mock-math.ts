import {
  m02FigureSpecSchema,
  m04FigureSpecSchema,
  type M02FigureSpec,
  type M04FigureSpec,
} from "@intentform/schema";
import type { ReadyFigurePlanResult } from "./figure-contract.ts";
import { readyMockFigure, roundTo, clamp, normalizeMathText, parseLeadingCoeff } from "./figure-mock-utils.ts";

export function buildMockM02(text: string): ReadyFigurePlanResult {
  const isAbs = /绝对值|\|\s*x\s*\|/u.test(text);
  const isPiecewise = /分段/u.test(text) || isAbs;

  if (isPiecewise) {
    const segments = isAbs
      ? [
          { k: -1, b: 0, xStart: -4, xEnd: 0, endOpen: false },
          { k: 1, b: 0, xStart: 0, xEnd: 4, startOpen: false },
        ]
      : [
          { k: 1, b: 1, xStart: -4, xEnd: 1, endOpen: false },
          { k: -0.5, b: 3, xStart: 1, xEnd: 5, startOpen: true },
        ];
    const wantHighlight = /端点|转折|拐点|交点|坐标|点\s*[A-Z]/u.test(text);
    const highlightPoints = wantHighlight
      ? isAbs
        ? [{ label: "O", x: 0, y: 0 }]
        : [{ label: "P", x: 1, y: 2 }]
      : undefined;
    const spec: M02FigureSpec = m02FigureSpecSchema.parse({
      templateId: "M02",
      segments,
      xMin: -5,
      xMax: 6,
      ...(highlightPoints === undefined ? {} : { highlightPoints }),
    });

    return readyMockFigure(spec, isAbs ? "绝对值分段函数 y = |x| 的图像" : "分段一次函数图像");
  }

  const normalized = normalizeMathText(text);
  const linearMatch =
    /(?:y|f\s*\(\s*x\s*\))\s*=\s*([+-]?\s*\d*(?:\.\d+)?)?\s*\*?\s*x(?:\s*([+-]\s*\d+(?:\.\d+)?))?/iu.exec(
      normalized,
    );
  const k = clamp(roundTo(linearMatch === null ? 2 : parseLeadingCoeff(linearMatch[1]), 2), -20, 20);
  const rawB = linearMatch?.[2] === undefined ? (linearMatch === null ? -1 : 0) : Number(linearMatch[2].replace(/\s+/gu, ""));
  const b = clamp(Number.isFinite(rawB) ? roundTo(rawB, 2) : -1, -50, 50);

  const wantHighlight = /交点|截距|坐标|点\s*[A-Z]/u.test(text);
  const highlightPoints: Array<{ readonly label: string; readonly x: number; readonly y: number }> = [];
  if (wantHighlight) {
    highlightPoints.push({ label: "B", x: 0, y: b });
    if (Math.abs(k) >= 0.05) {
      const xIntercept = roundTo(-b / k, 2);
      if (xIntercept >= -4 && xIntercept <= 4 && Math.abs(xIntercept) > 0.05) {
        highlightPoints.push({ label: "A", x: xIntercept, y: 0 });
      }
    }
  }

  const spec: M02FigureSpec = m02FigureSpecSchema.parse({
    templateId: "M02",
    segments: [{ k, b, xStart: -4, xEnd: 4 }],
    xMin: -5,
    xMax: 5,
    ...(highlightPoints.length > 0 ? { highlightPoints } : {}),
  });

  const bStr = b === 0 ? "" : b > 0 ? ` + ${String(b)}` : ` - ${String(Math.abs(b))}`;
  return readyMockFigure(spec, `一次函数 y = ${String(k)}x${bStr} 的直线图像`);
}

export function buildMockM04(text: string): ReadyFigurePlanResult {
  const hasSin = /正弦|\bsin\b/iu.test(text);
  const hasCos = /余弦|\bcos\b/iu.test(text);

  const normalized = normalizeMathText(text);
  const trigMatch =
    /([+-]?\s*\d*(?:\.\d+)?)?\s*\*?\s*(sin|cos)\s*\(\s*(\d*(?:\.\d+)?)?\s*x/iu.exec(normalized);
  const parsedAmp = trigMatch === null ? 1 : parseLeadingCoeff(trigMatch[1]);
  const amplitude =
    Number.isFinite(parsedAmp) && Math.abs(parsedAmp) >= 0.1 && Math.abs(parsedAmp) <= 10
      ? roundTo(parsedAmp, 2)
      : 1;
  const parsedOmega = trigMatch?.[3] === undefined || trigMatch[3] === "" ? 1 : Number(trigMatch[3]);
  const omega =
    Number.isFinite(parsedOmega) && parsedOmega >= 0.1 && parsedOmega <= 10
      ? roundTo(parsedOmega, 2)
      : 1;

  const waves: Array<{
    readonly kind: "sin" | "cos";
    readonly amplitude: number;
    readonly omega: number;
    readonly label: string;
  }> = [];

  const ampPrefix = amplitude === 1 ? "" : amplitude === -1 ? "-" : String(amplitude);
  const omegaPrefix = omega === 1 ? "" : String(omega);

  if (hasSin && hasCos) {
    waves.push(
      { kind: "sin", amplitude, omega, label: `y=${ampPrefix}sin(${omegaPrefix}x)` },
      { kind: "cos", amplitude, omega, label: `y=${ampPrefix}cos(${omegaPrefix}x)` },
    );
  } else if (hasCos) {
    waves.push({ kind: "cos", amplitude, omega, label: `y=${ampPrefix}cos(${omegaPrefix}x)` });
  } else {
    waves.push({ kind: "sin", amplitude, omega, label: `y=${ampPrefix}sin(${omegaPrefix}x)` });
  }

  const halfRange = clamp(roundTo((2 * Math.PI) / omega, 2), 1.5, 12.56);
  const spec: M04FigureSpec = m04FigureSpecSchema.parse({
    templateId: "M04",
    waves,
    xMin: -halfRange,
    xMax: halfRange,
    piTicks: /π|周期|刻度/u.test(text),
    showExtrema: /最值|极大|极小|峰值|最大|最小/u.test(text),
  });

  const waveNames = waves.map((w) => w.label).join(" 与 ");
  return readyMockFigure(spec, `三角函数 ${waveNames} 的图像`);
}
