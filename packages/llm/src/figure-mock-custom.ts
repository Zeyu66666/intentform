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


export function buildMathRightTrapezoid(): ReadyFigurePlanResult {
  const spec: CustomFigureSpec = customFigureSpecSchema.parse({
    templateId: "CUSTOM",
    subject: "math",
    title: "Right Trapezoid ABCD",
    coordinateSystem: "canvas",
    primitives: [
      {
        kind: "polyline",
        points: [
          [18, 14],
          [78, 14],
          [60, 44],
          [18, 44],
        ],
        closed: true,
        fill: "light",
      },
      { kind: "angle_mark", vertex: [18, 14], arm1: [18, 44], arm2: [78, 14], rightAngle: true },
      { kind: "angle_mark", vertex: [18, 44], arm1: [18, 14], arm2: [60, 44], rightAngle: true },
      { kind: "segment", from: [18, 44], to: [46, 14], dashed: true },
      { kind: "segment", from: [60, 44], to: [46, 14], dashed: true },
      { kind: "segment", from: [32, 8], to: [60, 8], arrow: "end", emphasize: true, label: "v" },
      { kind: "point", x: 18, y: 44, label: "A" },
      { kind: "point", x: 18, y: 14, label: "B" },
      { kind: "point", x: 78, y: 14, label: "C" },
      { kind: "point", x: 60, y: 44, label: "D" },
      { kind: "point", x: 46, y: 14, label: "P" },
    ],
  });
  return readyMockFigure(spec, "直角梯形 ABCD 与底边 BC 上动点 P 的几何运动示意图");
}

export function buildPhysMirrorLens(): ReadyFigurePlanResult {
  const spec: CustomFigureSpec = customFigureSpecSchema.parse({
    templateId: "CUSTOM",
    subject: "physics",
    title: "Lens & Mirror Optics",
    coordinateSystem: "canvas",
    primitives: [
      { kind: "segment", from: [8, 30], to: [92, 30], dashed: true },
      { kind: "component", part: "convex_lens", x: 48, y: 30, scale: 1.2, label: "L" },
      { kind: "component", part: "mirror", x: 80, y: 30, scale: 1.2, label: "M" },
      { kind: "segment", from: [18, 30], to: [18, 44], arrow: "end", emphasize: true, label: "AB" },
      { kind: "segment", from: [18, 44], to: [48, 44], arrow: "end" },
      { kind: "segment", from: [48, 44], to: [80, 22], arrow: "end" },
      { kind: "segment", from: [80, 22], to: [48, 12], dashed: true, arrow: "end" },
      { kind: "segment", from: [18, 44], to: [48, 30], arrow: "end" },
      { kind: "segment", from: [48, 30], to: [80, 15], arrow: "end" },
      { kind: "point", x: 32, y: 30, label: "F1" },
      { kind: "point", x: 64, y: 30, label: "F2" },
    ],
  });
  return readyMockFigure(spec, "凸透镜与平面镜组合的多级光学成像光路示意图");
}

export function buildPhysPrismLens(): ReadyFigurePlanResult {
  const spec: CustomFigureSpec = customFigureSpecSchema.parse({
    templateId: "CUSTOM",
    subject: "physics",
    title: "Prism & Concave Lens",
    coordinateSystem: "canvas",
    primitives: [
      { kind: "segment", from: [8, 30], to: [92, 30], dashed: true },
      { kind: "component", part: "prism", x: 34, y: 30, scale: 1.3, label: "P" },
      { kind: "component", part: "concave_lens", x: 68, y: 30, scale: 1.2, label: "L" },
      { kind: "segment", from: [12, 34], to: [28, 34], arrow: "end", emphasize: true },
      { kind: "segment", from: [28, 34], to: [41, 31], arrow: "end" },
      { kind: "segment", from: [41, 31], to: [68, 24], arrow: "end" },
      { kind: "segment", from: [68, 24], to: [90, 14], arrow: "end" },
      { kind: "segment", from: [41, 31], to: [68, 36], arrow: "end" },
      { kind: "segment", from: [68, 36], to: [90, 44], arrow: "end" },
    ],
  });
  return readyMockFigure(spec, "三棱镜与凹透镜联用的折射及发散复合光路示意图");
}
