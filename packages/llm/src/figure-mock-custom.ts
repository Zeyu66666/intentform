import { customFigureSpecSchema, type CustomFigureSpec } from "@intentform/schema";
import type { ReadyFigurePlanResult } from "./figure-contract.ts";
import { readyMockFigure, roundTo, normalizeMathText } from "./figure-mock-utils.ts";

export function buildMathReciprocalRect(text: string): ReadyFigurePlanResult {
  const kMatch = /y\s*=\s*(-?\d+(?:\.\d+)?)\s*\/\s*x/iu.exec(normalizeMathText(text));
  const rawK = kMatch?.[1] === undefined ? 4 : Number(kMatch[1]);
  const k =
    Number.isFinite(rawK) && Math.abs(rawK) >= 0.5 && Math.abs(rawK) <= 12
      ? roundTo(Math.abs(rawK), 2)
      : 4;
  const side = roundTo(Math.sqrt(k), 2);
  const spec: CustomFigureSpec = customFigureSpecSchema.parse({
    templateId: "CUSTOM",
    subject: "math",
    title: "y = k/x",
    coordinateSystem: "cartesian",
    xMin: -6,
    xMax: 6,
    yMin: -6,
    yMax: 6,
    primitives: [
      { kind: "curve", expr: "reciprocal", a: k, xStart: 0.7, xEnd: 5.5, label: "y=k/x" },
      { kind: "curve", expr: "reciprocal", a: k, xStart: -5.5, xEnd: -0.7, dashed: true },
      { kind: "rect", x: 0, y: 0, width: side, height: side, fill: "light", label: "S=|k|" },
      { kind: "segment", from: [side, side], to: [side, 0], dashed: true },
      { kind: "segment", from: [side, side], to: [0, side], dashed: true },
      { kind: "point", x: 0, y: 0, label: "O" },
      { kind: "point", x: side, y: side, label: "P" },
      { kind: "point", x: side, y: 0, label: "A" },
      { kind: "point", x: 0, y: side, label: "B" },
    ],
  });
  return readyMockFigure(spec, `反比例函数 y = ${String(k)}/x 图像与第一象限点 P 向坐标轴作垂线围成的矩形 OAPB 面积示意图`);
}

export function buildMathCyclicQuad(): ReadyFigurePlanResult {
  const spec: CustomFigureSpec = customFigureSpecSchema.parse({
    templateId: "CUSTOM",
    subject: "math",
    title: "Cyclic Quad ABCD",
    coordinateSystem: "cartesian",
    xMin: -6,
    xMax: 6,
    yMin: -6,
    yMax: 6,
    primitives: [
      { kind: "circle", cx: 0, cy: 0, r: 4, label: "O" },
      {
        kind: "polyline",
        points: [
          [4, 0],
          [0.8, 3.92],
          [-3.8, 1.25],
          [-1.6, -3.66],
        ],
        closed: true,
        fill: "light",
      },
      { kind: "segment", from: [4, 0], to: [-3.8, 1.25], dashed: true },
      { kind: "segment", from: [0.8, 3.92], to: [-1.6, -3.66], dashed: true },
      { kind: "angle_mark", vertex: [4, 0], arm1: [0.8, 3.92], arm2: [-1.6, -3.66], label: "A" },
      { kind: "angle_mark", vertex: [-3.8, 1.25], arm1: [0.8, 3.92], arm2: [-1.6, -3.66], label: "C" },
      { kind: "point", x: 0, y: 0, label: "O" },
      { kind: "point", x: 4, y: 0, label: "A" },
      { kind: "point", x: 0.8, y: 3.92, label: "B" },
      { kind: "point", x: -3.8, y: 1.25, label: "C" },
      { kind: "point", x: -1.6, y: -3.66, label: "D" },
    ],
  });
  return readyMockFigure(spec, "圆 O 的内接四边形 ABCD 及对角线 AC、BD 几何示意图");
}

export function buildMathParabolaLine(): ReadyFigurePlanResult {
  const spec: CustomFigureSpec = customFigureSpecSchema.parse({
    templateId: "CUSTOM",
    subject: "math",
    title: "Parabola & Line",
    coordinateSystem: "cartesian",
    xMin: -4,
    xMax: 6,
    yMin: -4,
    yMax: 8,
    primitives: [
      { kind: "curve", expr: "poly2", a: 0.5, b: -1, c: -1.5, xStart: -3.2, xEnd: 5.2, label: "y=0.5x^2-x-1.5" },
      { kind: "segment", from: [-3, -1], to: [5.5, 3.25], emphasize: true, label: "l" },
      {
        kind: "polyline",
        points: [
          [-1, 0],
          [1, -2],
          [4, 2.5],
        ],
        closed: true,
        dashed: true,
        fill: "light",
      },
      { kind: "segment", from: [4, 2.5], to: [4, 0], dashed: true },
      { kind: "point", x: -1, y: 0, label: "A" },
      { kind: "point", x: 4, y: 2.5, label: "B" },
      { kind: "point", x: 1, y: -2, label: "V" },
    ],
  });
  return readyMockFigure(spec, "抛物线 y = 0.5x^2 - x - 1.5 与直线 l 相交于 A、B 两点及围成区域示意图");
}
