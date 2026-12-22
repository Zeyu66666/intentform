import { customFigureSpecSchema, type CustomFigureSpec, assertNever } from "@intentform/schema";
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


export function buildPhysWheatstone(): ReadyFigurePlanResult {
  const spec: CustomFigureSpec = customFigureSpecSchema.parse({
    templateId: "CUSTOM",
    subject: "physics",
    title: "Wheatstone Bridge",
    coordinateSystem: "canvas",
    primitives: [
      { kind: "segment", from: [26, 34], to: [50, 50] },
      { kind: "segment", from: [50, 50], to: [74, 34] },
      { kind: "segment", from: [26, 34], to: [50, 18] },
      { kind: "segment", from: [50, 18], to: [74, 34] },
      { kind: "segment", from: [50, 50], to: [50, 18] },
      {
        kind: "polyline",
        points: [
          [26, 34],
          [14, 34],
          [14, 8],
          [86, 8],
          [86, 34],
          [74, 34],
        ],
      },
      { kind: "component", part: "resistor", x: 38, y: 42, rotateDeg: 34, scale: 0.85, label: "R1" },
      { kind: "component", part: "resistor", x: 62, y: 42, rotateDeg: -34, scale: 0.85, label: "R2" },
      { kind: "component", part: "resistor", x: 38, y: 26, rotateDeg: -34, scale: 0.85, label: "R3" },
      { kind: "component", part: "resistor", x: 62, y: 26, rotateDeg: 34, scale: 0.85, label: "Rx" },
      { kind: "component", part: "ammeter", x: 50, y: 34, scale: 0.85, label: "G" },
      { kind: "component", part: "battery", x: 40, y: 8, scale: 0.9, label: "E" },
      { kind: "component", part: "switch", x: 64, y: 8, scale: 0.9, label: "S" },
      { kind: "point", x: 26, y: 34, label: "A" },
      { kind: "point", x: 50, y: 50, label: "B" },
      { kind: "point", x: 74, y: 34, label: "C" },
      { kind: "point", x: 50, y: 18, label: "D" },
    ],
  });
  return readyMockFigure(spec, "惠斯通电桥测量待测电阻 Rx 的四臂桥式电路示意图");
}

export function buildPhysInclinePulleySpring(): ReadyFigurePlanResult {
  const spec: CustomFigureSpec = customFigureSpecSchema.parse({
    templateId: "CUSTOM",
    subject: "physics",
    title: "Incline + Pulley + Spring",
    coordinateSystem: "canvas",
    primitives: [
      {
        kind: "polyline",
        points: [
          [14, 12],
          [64, 12],
          [64, 42],
        ],
        closed: true,
        fill: "hatch",
      },
      { kind: "angle_mark", vertex: [14, 12], arm1: [64, 12], arm2: [64, 42], label: "θ" },
      { kind: "component", part: "spring", x: 30, y: 24, rotateDeg: 31, scale: 0.95, label: "k" },
      { kind: "rect", x: 40, y: 28, width: 10, height: 7, rotateDeg: 31, fill: "light", label: "m1" },
      { kind: "component", part: "pulley", x: 66, y: 44, scale: 0.95, label: "O" },
      { kind: "segment", from: [49, 34], to: [64, 44], emphasize: true },
      { kind: "segment", from: [70, 44], to: [70, 26], emphasize: true },
      { kind: "rect", x: 66, y: 18, width: 8, height: 8, fill: "light", label: "m2" },
    ],
  });
  return readyMockFigure(spec, "斜面物块 m1 经轻质弹簧与顶端定滑轮连接悬挂重物 m2 的复合力学装置示意图");
}


export function buildChemGasTrain(): ReadyFigurePlanResult {
  const spec: CustomFigureSpec = customFigureSpecSchema.parse({
    templateId: "CUSTOM",
    subject: "chemistry",
    title: "Gas Train A-B-C-D-E",
    coordinateSystem: "canvas",
    primitives: [
      { kind: "component", part: "flask", x: 14, y: 26, scale: 1.0, label: "A" },
      { kind: "component", part: "funnel", x: 14, y: 42, scale: 0.85 },
      { kind: "component", part: "burner", x: 14, y: 10, scale: 0.85 },
      { kind: "rect", x: 30, y: 18, width: 12, height: 18, fill: "light", label: "B" },
      { kind: "rect", x: 50, y: 18, width: 12, height: 18, fill: "light", label: "C" },
      { kind: "component", part: "gas_jar", x: 74, y: 26, scale: 1.0, label: "D" },
      { kind: "component", part: "beaker", x: 90, y: 20, scale: 0.8, label: "E" },
      {
        kind: "polyline",
        points: [
          [18, 34],
          [24, 42],
          [34, 42],
          [34, 22],
        ],
      },
      {
        kind: "polyline",
        points: [
          [38, 32],
          [38, 42],
          [54, 42],
          [54, 22],
        ],
      },
      {
        kind: "polyline",
        points: [
          [58, 32],
          [58, 42],
          [72, 42],
          [72, 20],
        ],
      },
      {
        kind: "polyline",
        points: [
          [76, 36],
          [76, 44],
          [90, 44],
          [90, 26],
        ],
      },
      { kind: "segment", from: [22, 46], to: [32, 46], arrow: "end" },
      { kind: "segment", from: [60, 46], to: [70, 46], arrow: "end" },
    ],
  });
  return readyMockFigure(spec, "气体制备、洗气除杂、干燥、收集与尾气吸收串接实验装置示意图");
}

export function buildChemGalvanicCell(): ReadyFigurePlanResult {
  const spec: CustomFigureSpec = customFigureSpecSchema.parse({
    templateId: "CUSTOM",
    subject: "chemistry",
    title: "Galvanic Cell + Salt Bridge",
    coordinateSystem: "canvas",
    primitives: [
      { kind: "component", part: "beaker", x: 28, y: 20, scale: 1.25, label: "ZnSO4" },
      { kind: "component", part: "beaker", x: 72, y: 20, scale: 1.25, label: "CuSO4" },
      { kind: "rect", x: 20, y: 18, width: 3.5, height: 22, fill: "hatch", label: "Zn" },
      { kind: "rect", x: 76, y: 18, width: 3.5, height: 22, fill: "light", label: "Cu" },
      {
        kind: "polyline",
        points: [
          [34, 22],
          [34, 38],
          [66, 38],
          [66, 22],
        ],
        label: "salt_bridge",
      },
      {
        kind: "polyline",
        points: [
          [21.75, 40],
          [21.75, 50],
          [77.75, 50],
          [77.75, 40],
        ],
      },
      { kind: "component", part: "ammeter", x: 50, y: 50, scale: 0.9, label: "A" },
    ],
  });
  return readyMockFigure(spec, "带盐桥的双液原电池装置示意图（含 Zn/ZnSO4 半电池、Cu/CuSO4 半电池与外电路检流计）");
}


export function buildChemElectrolysis(): ReadyFigurePlanResult {
  const spec: CustomFigureSpec = customFigureSpecSchema.parse({
    templateId: "CUSTOM",
    subject: "chemistry",
    title: "Electrolytic Cell",
    coordinateSystem: "canvas",
    primitives: [
      { kind: "component", part: "beaker", x: 50, y: 20, scale: 1.5, label: "cell" },
      { kind: "segment", from: [32, 28], to: [68, 28], dashed: true },
      { kind: "rect", x: 38, y: 16, width: 3, height: 18, fill: "hatch", label: "E1" },
      { kind: "rect", x: 59, y: 16, width: 3, height: 18, fill: "hatch", label: "E2" },
      { kind: "component", part: "test_tube", x: 39.5, y: 34, rotateDeg: 180, scale: 0.75, label: "V1" },
      { kind: "component", part: "test_tube", x: 60.5, y: 34, rotateDeg: 180, scale: 0.75, label: "V2" },
      { kind: "component", part: "battery", x: 50, y: 50, scale: 1.0, label: "DC" },
      {
        kind: "polyline",
        points: [
          [44, 50],
          [26, 50],
          [26, 20],
          [38, 20],
        ],
      },
      {
        kind: "polyline",
        points: [
          [56, 50],
          [74, 50],
          [74, 20],
          [62, 20],
        ],
      },
    ],
  });
  return readyMockFigure(spec, "直流电源驱动的电解池/电解水装置示意图（含电解槽、两根惰性电极与集气管）");
}

export function buildChemPhCurve(): ReadyFigurePlanResult {
  const spec: CustomFigureSpec = customFigureSpecSchema.parse({
    templateId: "CUSTOM",
    subject: "chemistry",
    title: "pH Titration Curve",
    coordinateSystem: "cartesian",
    xMin: 0,
    xMax: 40,
    yMin: 0,
    yMax: 14,
    primitives: [
      { kind: "rect", x: 0, y: 8.2, width: 40, height: 1.8, fill: "light", dashed: true, label: "PP" },
      { kind: "rect", x: 0, y: 3.1, width: 40, height: 1.3, fill: "light", dashed: true, label: "MO" },
      {
        kind: "polyline",
        points: [
          [0, 1],
          [10, 1.4],
          [15, 1.8],
          [18, 2.3],
          [19.5, 3.0],
          [20, 7.0],
          [20.5, 11.0],
          [22, 11.7],
          [25, 12.1],
          [30, 12.4],
          [38, 12.6],
        ],
        label: "pH(V)",
      },
      { kind: "segment", from: [20, 0], to: [20, 7], dashed: true },
      { kind: "segment", from: [0, 7], to: [20, 7], dashed: true },
      { kind: "point", x: 20, y: 7, label: "P" },
    ],
  });
  return readyMockFigure(spec, "强碱滴定强酸的 pH 滴定曲线与酚酞、甲基橙指示剂变色区间示意图");
}

// 受约束长尾组合图 CUSTOM（单模板无法完整表达的复合场景）
const CUSTOM_MATH_RECIPROCAL_RECT_PATTERN =
  /反比例.*(?:矩形|长方形|面积|三角形)|(?:矩形|长方形|面积|三角形).*反比例/u;
const CUSTOM_MATH_CYCLIC_QUAD_PATTERN = /圆内接四边形|内接四边形/u;
const CUSTOM_MATH_PARABOLA_LINE_PATTERN =
  /(?:抛物线|二次函数).*(?:直线|一次函数).*(?:交点|围成|面积|相交)|(?:直线|一次函数).*(?:抛物线|二次函数).*(?:交点|围成|面积|相交)/u;
const CUSTOM_MATH_RIGHT_TRAPEZOID_PATTERN = /直角梯形.*动点|动点.*直角梯形|梯形.*动点/u;

const CUSTOM_PHYS_MIRROR_LENS_PATTERN =
  /平面镜.*(?:凸透镜|凹透镜)|(?:凸透镜|凹透镜).*平面镜|多级光学|透镜组/u;
const CUSTOM_PHYS_PRISM_LENS_PATTERN =
  /三棱镜.*(?:凹透镜|凸透镜|透镜)|(?:凹透镜|凸透镜|透镜).*三棱镜/u;
const CUSTOM_PHYS_WHEATSTONE_PATTERN = /惠斯通|电桥/u;
const CUSTOM_PHYS_INCLINE_PULLEY_SPRING_PATTERN =
  /斜面.*(?:滑轮.*弹簧|弹簧.*滑轮)|(?:滑轮.*弹簧|弹簧.*滑轮).*斜面|斜面.*(?:定滑轮|滑轮).*(?:连接体|悬挂|弹簧)/u;

const CUSTOM_CHEM_GAS_TRAIN_PATTERN =
  /(?:制取|制备|制气|发生装置).*(?:洗气|除杂|干燥|尾气)|(?:洗气|除杂).*(?:干燥|收集|尾气)|干燥.*尾气/u;
const CUSTOM_CHEM_GALVANIC_CELL_PATTERN = /原电池|盐桥|双液电池|锌铜电池/u;
const CUSTOM_CHEM_ELECTROLYSIS_PATTERN = /电解水|电解池|电解槽|电解装置/u;
const CUSTOM_CHEM_PH_CURVE_PATTERN =
  /pH.*(?:滴定曲线|指示剂|突跃|变色)|滴定曲线.*(?:pH|指示剂|变色)/iu;

type CustomMockScenario =
  | "math_reciprocal_rect"
  | "math_cyclic_quad"
  | "math_parabola_line"
  | "math_right_trapezoid"
  | "phys_mirror_lens"
  | "phys_prism_lens"
  | "phys_wheatstone"
  | "phys_incline_pulley_spring"
  | "chem_gas_train"
  | "chem_galvanic_cell"
  | "chem_electrolysis"
  | "chem_ph_curve";

export function detectCustomMockScenario(text: string): CustomMockScenario | null {
  if (CUSTOM_CHEM_GAS_TRAIN_PATTERN.test(text)) return "chem_gas_train";
  if (CUSTOM_CHEM_GALVANIC_CELL_PATTERN.test(text)) return "chem_galvanic_cell";
  if (CUSTOM_CHEM_ELECTROLYSIS_PATTERN.test(text)) return "chem_electrolysis";
  if (CUSTOM_CHEM_PH_CURVE_PATTERN.test(text)) return "chem_ph_curve";

  if (CUSTOM_PHYS_WHEATSTONE_PATTERN.test(text)) return "phys_wheatstone";
  if (CUSTOM_PHYS_INCLINE_PULLEY_SPRING_PATTERN.test(text)) return "phys_incline_pulley_spring";
  if (CUSTOM_PHYS_MIRROR_LENS_PATTERN.test(text)) return "phys_mirror_lens";
  if (CUSTOM_PHYS_PRISM_LENS_PATTERN.test(text)) return "phys_prism_lens";

  if (CUSTOM_MATH_RECIPROCAL_RECT_PATTERN.test(text)) return "math_reciprocal_rect";
  if (CUSTOM_MATH_CYCLIC_QUAD_PATTERN.test(text)) return "math_cyclic_quad";
  if (CUSTOM_MATH_PARABOLA_LINE_PATTERN.test(text)) return "math_parabola_line";
  if (CUSTOM_MATH_RIGHT_TRAPEZOID_PATTERN.test(text)) return "math_right_trapezoid";

  return null;
}

export function buildMockCustom(text: string): ReadyFigurePlanResult {
  const detected = detectCustomMockScenario(text);
  const scenario: CustomMockScenario =
    detected ??
    (/电|光|透镜|滑轮|弹簧|斜面|物理/u.test(text)
      ? "phys_incline_pulley_spring"
      : /化学|烧杯|滴定|电池|电解|气体|洗气/u.test(text)
        ? "chem_gas_train"
        : "math_parabola_line");

  switch (scenario) {
    case "math_reciprocal_rect":
      return buildMathReciprocalRect(text);

    case "math_cyclic_quad":
      return buildMathCyclicQuad();

    case "math_parabola_line":
      return buildMathParabolaLine();

    case "math_right_trapezoid":
      return buildMathRightTrapezoid();

    case "phys_mirror_lens":
      return buildPhysMirrorLens();

    case "phys_prism_lens":
      return buildPhysPrismLens();

    case "phys_wheatstone":
      return buildPhysWheatstone();

    case "phys_incline_pulley_spring":
      return buildPhysInclinePulleySpring();

    case "chem_gas_train":
      return buildChemGasTrain();

    case "chem_galvanic_cell":
      return buildChemGalvanicCell();

    case "chem_electrolysis":
      return buildChemElectrolysis();

    case "chem_ph_curve":
      return buildChemPhCurve();

    default:
      return assertNever(scenario);
  }
}
