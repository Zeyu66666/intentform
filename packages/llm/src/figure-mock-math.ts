import {
  m02FigureSpecSchema,
  m04FigureSpecSchema,
  type M02FigureSpec,
  type M04FigureSpec,
  m03FigureSpecSchema,
  type M03FigureSpec,
  m05FigureSpecSchema,
  type M05FigureSpec,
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

export function buildMockM03(text: string): ReadyFigurePlanResult {
  const hasExp = /指数|a\^x|e\^x|\d+\s*\^\s*x|\(1\/2\)\s*\^\s*x/iu.test(text);
  const hasLog = /对数|\blog\b|\bln\b|log_/iu.test(text);

  let base = 2;
  let isNatural = false;
  if (/\bln\b|e\^x|自然对数|自然指数/iu.test(text)) {
    base = roundTo(Math.E, 3);
    isNatural = true;
  } else if (/0\.5|1\/2|二分之一/u.test(text)) {
    base = 0.5;
  } else {
    const baseMatch = /(?:log_?\s*(\d+(?:\.\d+)?)|(\d+(?:\.\d+)?)\s*\^\s*x)/iu.exec(text);
    const parsed = Number(baseMatch?.[1] ?? baseMatch?.[2] ?? "2");
    if (Number.isFinite(parsed) && parsed >= 0.05 && parsed <= 20 && Math.abs(parsed - 1) >= 0.05) {
      base = roundTo(parsed, 2);
    }
  }

  const expLabel = isNatural ? "y=e^x" : `y=${String(base)}^x`;
  const logLabel = isNatural ? "y=ln x" : `y=log_${String(base)} x`;

  const showAsymptote = /渐近线/u.test(text);
  const wantKeyPoints = /定点|交点|过点|坐标/u.test(text);

  if (hasExp && hasLog) {
    const spec: M03FigureSpec = m03FigureSpecSchema.parse({
      templateId: "M03",
      curves: [
        { kind: "exp", base, label: expLabel },
        { kind: "log", base, label: logLabel },
      ],
      xMin: -4,
      xMax: 6,
      yMin: -4,
      yMax: 6,
      showAsymptote,
      ...(wantKeyPoints
        ? {
            highlightPoints: [
              { label: "A", x: 0, y: 1 },
              { label: "B", x: 1, y: 0 },
            ],
          }
        : {}),
    });

    return readyMockFigure(spec, `指数函数 ${expLabel} 与对数函数 ${logLabel} 的对照图像`);
  }

  if (hasLog) {
    const spec: M03FigureSpec = m03FigureSpecSchema.parse({
      templateId: "M03",
      curves: [{ kind: "log", base, label: logLabel }],
      xMin: -1,
      xMax: 8,
      yMin: -4,
      yMax: 4,
      showAsymptote,
      ...(wantKeyPoints ? { highlightPoints: [{ label: "A", x: 1, y: 0 }] } : {}),
    });

    return readyMockFigure(spec, `对数函数 ${logLabel} 的图像`);
  }

  const spec: M03FigureSpec = m03FigureSpecSchema.parse({
    templateId: "M03",
    curves: [{ kind: "exp", base, label: expLabel }],
    xMin: -4,
    xMax: 4,
    yMin: -1,
    yMax: 8,
    showAsymptote,
    ...(wantKeyPoints ? { highlightPoints: [{ label: "A", x: 0, y: 1 }] } : {}),
  });

  return readyMockFigure(spec, `指数函数 ${expLabel} 的图像`);
}

export function buildMockM05(text: string): ReadyFigurePlanResult {
  const normalized = text.replace(/[−－–]/gu, "-").replace(/＋/gu, "+").replace(/＝/gu, "=").replace(/²/gu, "^2");

  const isHyperbola =
    /双曲线/u.test(text) ||
    /x\s*\^\s*2\s*\/\s*\d+(?:\.\d+)?\s*-\s*y\s*\^\s*2/iu.test(normalized) ||
    /y\s*\^\s*2\s*\/\s*\d+(?:\.\d+)?\s*-\s*x\s*\^\s*2/iu.test(normalized);
  const isParabola =
    !isHyperbola &&
    (/抛物线|准线/u.test(text) ||
      /y\s*\^\s*2\s*=\s*[+-]?\s*\d*(?:\.\d+)?\s*x(?![\s*^])/iu.test(normalized) ||
      /x\s*\^\s*2\s*=\s*[+-]?\s*\d*(?:\.\d+)?\s*y(?![\s*^])/iu.test(normalized));

  if (isParabola) {
    const vertMatch = /x\s*\^\s*2\s*=\s*[+-]?\s*(\d+(?:\.\d+)?)\s*y/iu.exec(normalized);
    const horizMatch = /y\s*\^\s*2\s*=\s*[+-]?\s*(\d+(?:\.\d+)?)\s*x/iu.exec(normalized);
    const orientation: "horizontal" | "vertical" =
      vertMatch !== null || /焦点在\s*y\s*轴|开口向[上下]/iu.test(text) ? "vertical" : "horizontal";
    const twoP = Number(vertMatch?.[1] ?? horizMatch?.[1] ?? "4");
    const pMatch = /\bp\s*=\s*(\d+(?:\.\d+)?)/iu.exec(normalized);
    const rawP = pMatch?.[1] !== undefined ? Number(pMatch[1]) : twoP / 2;
    const p = clamp(Number.isFinite(rawP) && rawP > 0 ? roundTo(rawP, 2) : 2, 0.5, 8);

    const spec: M05FigureSpec = m05FigureSpecSchema.parse({
      templateId: "M05",
      conicType: "parabola",
      orientation,
      a: clamp(p, 0.5, 10),
      p,
      showFoci: /焦点/u.test(text),
      showDirectrix: /准线/u.test(text),
      showVertices: /顶点/u.test(text),
    });

    return readyMockFigure(
      spec,
      `圆锥曲线抛物线（${orientation === "horizontal" ? "焦点在 x 轴" : "焦点在 y 轴"}，p=${String(p)}）`,
    );
  }

  if (isHyperbola) {
    const yFirst = /y\s*\^\s*2\s*\/\s*(\d+(?:\.\d+)?)\s*-\s*x\s*\^\s*2\s*\/\s*(\d+(?:\.\d+)?)/iu.exec(
      normalized,
    );
    const xFirst = /x\s*\^\s*2\s*\/\s*(\d+(?:\.\d+)?)\s*-\s*y\s*\^\s*2\s*\/\s*(\d+(?:\.\d+)?)/iu.exec(
      normalized,
    );
    let orientation: "horizontal" | "vertical" =
      yFirst !== null || /焦点在\s*y\s*轴/iu.test(text) ? "vertical" : "horizontal";
    let a = 3;
    let b = 2;
    if (yFirst !== null) {
      orientation = "vertical";
      a = clamp(roundTo(Math.sqrt(Number(yFirst[1])), 2), 0.5, 10);
      b = clamp(roundTo(Math.sqrt(Number(yFirst[2])), 2), 0.5, 10);
    } else if (xFirst !== null) {
      orientation = "horizontal";
      a = clamp(roundTo(Math.sqrt(Number(xFirst[1])), 2), 0.5, 10);
      b = clamp(roundTo(Math.sqrt(Number(xFirst[2])), 2), 0.5, 10);
    }

    const spec: M05FigureSpec = m05FigureSpecSchema.parse({
      templateId: "M05",
      conicType: "hyperbola",
      orientation,
      a,
      b,
      showFoci: /焦点/u.test(text),
      showAsymptotes: /渐近线/u.test(text),
      showVertices: /顶点/u.test(text),
    });

    return readyMockFigure(spec, `双曲线标准图像（a=${String(a)}, b=${String(b)}）`);
  }

  // 椭圆
  const ellipseMatch =
    /x\s*\^\s*2\s*\/\s*(\d+(?:\.\d+)?)\s*\+\s*y\s*\^\s*2\s*\/\s*(\d+(?:\.\d+)?)/iu.exec(normalized);
  let orientation: "horizontal" | "vertical" = /焦点在\s*y\s*轴/iu.test(text) ? "vertical" : "horizontal";
  let a = 4;
  let b = 3;
  if (ellipseMatch !== null) {
    const rx = Math.sqrt(Number(ellipseMatch[1]));
    const ry = Math.sqrt(Number(ellipseMatch[2]));
    if (Number.isFinite(rx) && Number.isFinite(ry) && rx > 0 && ry > 0) {
      if (ry > rx) {
        orientation = "vertical";
        a = clamp(roundTo(ry, 2), 0.5, 10);
        b = clamp(roundTo(rx, 2), 0.5, 10);
      } else {
        orientation = "horizontal";
        a = clamp(roundTo(rx, 2), 0.5, 10);
        b = clamp(roundTo(ry, 2), 0.5, 10);
      }
    }
  }

  const spec: M05FigureSpec = m05FigureSpecSchema.parse({
    templateId: "M05",
    conicType: "ellipse",
    orientation,
    a,
    b,
    showFoci: /焦点/u.test(text),
    showVertices: /顶点/u.test(text),
  });

  return readyMockFigure(spec, `椭圆标准图像（a=${String(a)}, b=${String(b)}）`);
}
