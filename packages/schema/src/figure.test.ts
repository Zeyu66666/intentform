import { describe, expect, it } from "vitest";
import {
  API_PATHS,
  CUSTOM_COMPONENT_PARTS,
  FIGURE_ALL_TEMPLATE_IDS,
  FIGURE_CUSTOM_TEMPLATE_ID,
  FIGURE_ENGINE_VERSION,
  FIGURE_ERROR_CODES,
  FIGURE_SOURCES,
  FIGURE_SUBJECTS,
  FIGURE_TEMPLATE_IDS,
  FIGURE_TEMPLATE_META,
  LIMITS,
  c01FigureSpecSchema,
  c02FigureSpecSchema,
  c03FigureSpecSchema,
  c04FigureSpecSchema,
  c05FigureSpecSchema,
  c06FigureSpecSchema,
  c07FigureSpecSchema,
  customFigureSpecSchema,
  figureAnnotationSchema,
  figureGenerateRequestSchema,
  figureLegendItemSchema,
  figureRecipeUpsertRequestSchema,
  figureRenderRequestSchema,
  figureSpecSchema,
  figureTemplateMetaOf,
  isFigureAnyTemplateId,
  isFigureTemplateId,
  m01FigureSpecSchema,
  m02FigureSpecSchema,
  m03FigureSpecSchema,
  m04FigureSpecSchema,
  m05FigureSpecSchema,
  m06FigureSpecSchema,
  m07FigureSpecSchema,
  m08FigureSpecSchema,
  p01FigureSpecSchema,
  p02FigureSpecSchema,
  p03FigureSpecSchema,
  p04FigureSpecSchema,
  p05FigureSpecSchema,
  p06FigureSpecSchema,
  p07FigureSpecSchema,
  p08FigureSpecSchema,
  p09FigureSpecSchema,
  validateFigureSpec,
  type FigureErrorCode,
  type FigureGenerateResponse,
  type FigureRecipeRecord,
  type FigureSpec,
  type FigureTemplateId,
  type ListFigureRecipesResponse,
  type SaveFigureRecipeResponse,
} from "./index.ts";

describe("AI 配图模板元信息与常量（P50 全量 24 类）", () => {
  it("24 类模板 ID 与学科元信息完整对齐", () => {
    expect(FIGURE_TEMPLATE_IDS).toEqual([
      "M01",
      "M02",
      "M03",
      "M04",
      "M05",
      "M06",
      "M07",
      "M08",
      "P01",
      "P02",
      "P03",
      "P04",
      "P05",
      "P06",
      "P07",
      "P08",
      "P09",
      "C01",
      "C02",
      "C03",
      "C04",
      "C05",
      "C06",
      "C07",
    ]);
    expect(FIGURE_TEMPLATE_IDS).toHaveLength(24);

    const bySubject = { math: 0, physics: 0, chemistry: 0 };
    for (const id of FIGURE_TEMPLATE_IDS) {
      const meta = FIGURE_TEMPLATE_META[id];
      expect(meta.id).toBe(id);
      expect(meta.name.length).toBeGreaterThan(0);
      bySubject[meta.subject] += 1;
    }
    expect(bySubject).toEqual({ math: 8, physics: 9, chemistry: 7 });

    expect(FIGURE_TEMPLATE_META.M01).toEqual({ id: "M01", subject: "math", name: "二次函数图像" });
    expect(FIGURE_TEMPLATE_META.M06).toEqual({ id: "M06", subject: "math", name: "三角形与辅助线" });
    expect(FIGURE_TEMPLATE_META.P03).toEqual({ id: "P03", subject: "physics", name: "斜面与受力分析" });
    expect(FIGURE_TEMPLATE_META.P05).toEqual({ id: "P05", subject: "physics", name: "薄透镜成像光路" });
    expect(FIGURE_TEMPLATE_META.C01).toEqual({ id: "C01", subject: "chemistry", name: "过滤装置" });
    expect(FIGURE_TEMPLATE_META.C07).toEqual({ id: "C07", subject: "chemistry", name: "离子与粒子示意" });

    expect(FIGURE_ERROR_CODES).toHaveLength(32);
    expect(FIGURE_ERROR_CODES).toContain("E_FIG_CUSTOM_BOUNDS");
    expect(FIGURE_ERROR_CODES).toContain("E_FIG_CUSTOM_PRIMITIVE");
    expect(FIGURE_SOURCES).toEqual(["live", "record", "replay", "mock", "deterministic"]);
  });

  it("isFigureTemplateId 接受全部 24 个合法模板 ID 并拒绝非法值", () => {
    for (const id of FIGURE_TEMPLATE_IDS) {
      expect(isFigureTemplateId(id)).toBe(true);
    }
    expect(isFigureTemplateId("M09")).toBe(false);
    expect(isFigureTemplateId("P10")).toBe(false);
    expect(isFigureTemplateId("C08")).toBe(false);
    expect(isFigureTemplateId("m01")).toBe(false);
    expect(isFigureTemplateId(null)).toBe(false);
  });

  it("figureLegendItemSchema 去空白并校验长度上限", () => {
    expect(figureLegendItemSchema.parse({ symbol: "  F_N  ", text: "  斜面对物块的支持力  " })).toEqual({
      symbol: "F_N",
      text: "斜面对物块的支持力",
    });
    expect(figureLegendItemSchema.safeParse({ symbol: "   ", text: "说明" }).success).toBe(false);
    expect(figureLegendItemSchema.safeParse({ symbol: "x".repeat(25), text: "说明" }).success).toBe(
      false,
    );
    expect(figureLegendItemSchema.safeParse({ symbol: "F", text: "说".repeat(81) }).success).toBe(
      false,
    );
  });
});

/* -------------------------- 48+ 有效用例矩阵（24 类 × 2 变体） -------------------------- */

interface ValidFixtureCase {
  readonly id: FigureTemplateId;
  readonly name: string;
  readonly input: unknown;
}

const VALID_CASES: readonly ValidFixtureCase[] = [
  // M01
  {
    id: "M01",
    name: "开口向上带标注点与显式纵轴",
    input: {
      templateId: "M01",
      a: 1,
      b: -2,
      c: -3,
      xMin: -3,
      xMax: 5,
      yMin: -6,
      yMax: 10,
      highlightPoints: [{ label: "P", x: 1, y: -4 }],
    },
  },
  {
    id: "M01",
    name: "开口向下省略可选开关走默认值",
    input: {
      templateId: "M01",
      a: -0.5,
      b: 2,
      c: 1,
      xMin: -4,
      xMax: 8,
      showYIntercept: true,
    },
  },
  // M02
  {
    id: "M02",
    name: "单段一次函数",
    input: {
      templateId: "M02",
      segments: [{ k: 2, b: -1, xStart: -3, xEnd: 4 }],
      xMin: -5,
      xMax: 5,
      yMin: -8,
      yMax: 8,
    },
  },
  {
    id: "M02",
    name: "三段连续/跳跃分段函数含开闭端点与高亮",
    input: {
      templateId: "M02",
      segments: [
        { k: -1, b: 0, xStart: -4, xEnd: 0, endOpen: true },
        { k: 0, b: 2, xStart: 0, xEnd: 3, startOpen: false, endOpen: true },
        { k: 1.5, b: -2.5, xStart: 3, xEnd: 6, startOpen: false },
      ],
      xMin: -5,
      xMax: 7,
      highlightPoints: [{ label: "A", x: 0, y: 2 }],
    },
  },
  // M03
  {
    id: "M03",
    name: "指数递增与递减双曲线",
    input: {
      templateId: "M03",
      curves: [
        { kind: "exp", base: 2, label: "y=2^x" },
        { kind: "exp", base: 0.5, scale: 1.5, shiftY: -1, label: "y=1.5*(1/2)^x-1" },
      ],
      xMin: -4,
      xMax: 4,
      yMin: -3,
      yMax: 10,
      showAsymptote: true,
    },
  },
  {
    id: "M03",
    name: "平移对数函数含高亮定点",
    input: {
      templateId: "M03",
      curves: [{ kind: "log", base: Math.E, shiftX: 1, shiftY: 0, label: "y=ln(x-1)" }],
      xMin: 0,
      xMax: 8,
      showAsymptote: true,
      highlightPoints: [{ label: "(2,0)", x: 2, y: 0 }],
    },
  },
  // M04
  {
    id: "M04",
    name: "标准正弦波带 π 刻度与极值点",
    input: {
      templateId: "M04",
      waves: [{ kind: "sin", amplitude: 2, omega: 1, phase: 0, offset: 0, label: "y=2sinx" }],
      xMin: -6.28,
      xMax: 6.28,
      piTicks: true,
      showExtrema: true,
    },
  },
  {
    id: "M04",
    name: "正弦与余弦叠加对比",
    input: {
      templateId: "M04",
      waves: [
        { kind: "sin", amplitude: 1.5, omega: 2, phase: 1.05, offset: 1 },
        { kind: "cos", amplitude: -1, omega: 1, phase: -0.5 },
      ],
      xMin: -3.14,
      xMax: 6.28,
      piTicks: false,
    },
  },
  // M05
  {
    id: "M05",
    name: "水平椭圆含焦点与顶点",
    input: {
      templateId: "M05",
      conicType: "ellipse",
      orientation: "horizontal",
      a: 5,
      b: 3,
      center: [0, 0],
      showFoci: true,
      showVertices: true,
    },
  },
  {
    id: "M05",
    name: "竖直抛物线与双曲线",
    input: {
      templateId: "M05",
      conicType: "parabola",
      orientation: "vertical",
      a: 1,
      p: 2,
      center: [1, -1],
      showFoci: true,
      showDirectrix: true,
    },
  },
  {
    id: "M05",
    name: "水平双曲线含渐近线",
    input: {
      templateId: "M05",
      conicType: "hyperbola",
      orientation: "horizontal",
      a: 3,
      b: 4,
      showFoci: true,
      showAsymptotes: true,
    },
  },
  // M06
  {
    id: "M06",
    name: "标准直角三角形与高线",
    input: {
      templateId: "M06",
      vertices: { A: [0, 3], B: [0, 0], C: [4, 0] },
      labels: { A: "A", B: "B", C: "C" },
      auxiliaryLines: [{ kind: "altitude", fromVertex: "B", footLabel: "D", dashed: true }],
      rightAngleAt: "B",
      sideLabels: { AB: "3", BC: "4", CA: "5" },
      angleLabels: [{ vertex: "C", text: "θ" }],
    },
  },
  {
    id: "M06",
    name: "一般锐角三角形配中线与角平分线",
    input: {
      templateId: "M06",
      vertices: { A: [1, 5], B: [-2, 0], C: [4, 0] },
      auxiliaryLines: [
        { kind: "median", fromVertex: "A", footLabel: "M" },
        { kind: "angle_bisector", fromVertex: "B", footLabel: "E", dashed: true },
      ],
    },
  },
  // M07
  {
    id: "M07",
    name: "圆内接弦与圆心角",
    input: {
      templateId: "M07",
      radius: 4,
      centerLabel: "O",
      points: [
        { label: "A", angleDeg: 30 },
        { label: "B", angleDeg: 150 },
        { label: "C", angleDeg: -90 },
      ],
      chords: [
        ["A", "B"],
        ["B", "C"],
        ["A", "C"],
      ],
      showCenter: true,
      showCentralAngle: ["A", "B"],
    },
  },
  {
    id: "M07",
    name: "圆与切线及直角符号",
    input: {
      templateId: "M07",
      radius: 3.5,
      points: [
        { label: "P", angleDeg: 45 },
        { label: "Q", angleDeg: 210 },
      ],
      tangents: [{ atLabel: "P", length: 5, showRightAngle: true }],
      showCenter: true,
    },
  },
  // M08
  {
    id: "M08",
    name: "长方体含顶点标签与辅助线",
    input: {
      templateId: "M08",
      solidType: "cuboid",
      dimensions: { width: 4, depth: 3, height: 5 },
      viewAzimuthDeg: 30,
      viewElevationDeg: 25,
      vertexLabels: ["A", "B", "C", "D", "A1", "B1", "C1", "D1"],
      highlightEdges: [["A", "C1"]],
      auxSegments: [{ from: "A", to: "C", dashed: true }],
      showHiddenDashed: true,
    },
  },
  {
    id: "M08",
    name: "正四棱锥最小参数",
    input: {
      templateId: "M08",
      solidType: "square_pyramid",
      vertexLabels: ["P", "A", "B", "C", "D"],
      showHiddenDashed: true,
    },
  },
  // P01
  {
    id: "P01",
    name: "串联电路含开关与电流方向",
    input: {
      templateId: "P01",
      topology: "series",
      components: [
        { kind: "resistor", label: "R1" },
        { kind: "bulb", label: "L1" },
      ],
      sourceLabel: "U",
      showSwitch: true,
      switchClosed: true,
      showCurrentArrow: true,
    },
  },
  {
    id: "P01",
    name: "并联双支路电路",
    input: {
      templateId: "P01",
      topology: "parallel",
      components: [
        { kind: "resistor", label: "R1" },
        { kind: "bulb", label: "L2" },
        { kind: "switch", label: "S1", closed: false },
      ],
      showSwitch: true,
      switchClosed: false,
    },
  },
  // P02
  {
    id: "P02",
    name: "伏安法外接测电阻",
    input: {
      templateId: "P02",
      variant: "volt_amp_external",
      resistorLabels: ["Rx"],
      showAmmeter: true,
      showVoltmeter: true,
      showRheostat: true,
      sourceLabel: "E",
      switchClosed: true,
      meterLabels: { ammeter: "A", voltmeter: "V" },
    },
  },
  {
    id: "P02",
    name: "三电阻混联电路",
    input: {
      templateId: "P02",
      variant: "series_parallel",
      resistorLabels: ["R1", "R2", "R3"],
      showAmmeter: true,
      showVoltmeter: false,
    },
  },
  // P03
  {
    id: "P03",
    name: "粗糙斜面四力分析含自定义角度",
    input: {
      templateId: "P03",
      angleDeg: 30,
      blockLabel: "m",
      forces: [
        { label: "G", direction: "down", magnitude: 1.5 },
        { label: "N", direction: "normal_up", magnitude: 1.3 },
        { label: "f", direction: "up_slope", magnitude: 0.8 },
        { label: "F", direction: "custom", customAngleDeg: 15, dashed: false },
      ],
      showAngleLabel: true,
      showFrictionSurface: true,
      showAxes: false,
    },
  },
  {
    id: "P03",
    name: "光滑斜面重力与支持力",
    input: {
      templateId: "P03",
      angleDeg: 45,
      forces: [
        { label: "mg", direction: "down" },
        { label: "F_N", direction: "normal_up" },
      ],
      showAxes: true,
    },
  },
  // P04
  {
    id: "P04",
    name: "倾斜杠杆带力臂标注",
    input: {
      templateId: "P04",
      mechanism: "lever",
      leftArm: 3,
      rightArm: 5,
      leftForceLabel: "F1",
      rightForceLabel: "F2",
      fulcrumLabel: "O",
      tiltDeg: -10,
      showArms: true,
    },
  },
  {
    id: "P04",
    name: "定滑轮斜拉重物",
    input: {
      templateId: "P04",
      mechanism: "fixed_pulley",
      loadLabel: "G",
      rightForceLabel: "F",
      pullAngleDeg: 30,
    },
  },
  // P05
  {
    id: "P05",
    name: "凸透镜二倍焦距外成倒立缩小实像",
    input: {
      templateId: "P05",
      lensType: "convex",
      focalLength: 3,
      objectDistance: 7.5,
      objectHeight: 1.5,
      showRays: true,
      showFocalPoints: true,
      show2F: true,
      showImage: true,
      objectLabel: "AB",
      imageLabel: "A'B'",
    },
  },
  {
    id: "P05",
    name: "凹透镜成像（物距等于焦距亦合法）",
    input: {
      templateId: "P05",
      lensType: "concave",
      focalLength: 3,
      objectDistance: 3,
      objectHeight: 1.2,
    },
  },
  // P06
  {
    id: "P06",
    name: "空气到水同时发生反射与折射",
    input: {
      templateId: "P06",
      phenomenon: "both",
      incidentAngleDeg: 45,
      n1: 1.0,
      n2: 1.33,
      medium1Label: "空气",
      medium2Label: "水",
      showNormal: true,
      showAngles: true,
    },
  },
  {
    id: "P06",
    name: "玻璃到空气小角度折射",
    input: {
      templateId: "P06",
      phenomenon: "refraction",
      incidentAngleDeg: 30,
      n1: 1.5,
      n2: 1.0,
      medium1Label: "玻璃",
      medium2Label: "空气",
    },
  },
  // P07
  {
    id: "P07",
    name: "v-t 匀加速后匀速运动图像含面积阴影",
    input: {
      templateId: "P07",
      graphType: "v-t",
      timeUnit: "s",
      valueUnit: "m/s",
      points: [
        [0, 0],
        [4, 8],
        [10, 8],
        [12, 0],
      ],
      seriesLabel: "甲车",
      showArea: true,
      annotateSegments: true,
    },
  },
  {
    id: "P07",
    name: "x-t 往返位移图像",
    input: {
      templateId: "P07",
      graphType: "x-t",
      points: [
        [0, 10],
        [5, 30],
        [8, 30],
        [12, -10],
      ],
    },
  },
  // P08
  {
    id: "P08",
    name: "条形磁铁水平放置含小磁针",
    input: {
      templateId: "P08",
      source: "bar_magnet",
      orientation: "horizontal",
      polarity: "NS",
      showCompass: true,
      showFieldLines: true,
    },
  },
  {
    id: "P08",
    name: "垂直纸面向里的通电直导线",
    input: {
      templateId: "P08",
      source: "straight_wire",
      currentDir: "into",
      showFieldLines: true,
      hideFieldDirection: false,
    },
  },
  // P09
  {
    id: "P09",
    name: "漂浮物块受力分析",
    input: {
      templateId: "P09",
      liquidLabel: "水",
      liquidLevel: 0.7,
      objectState: "floating",
      objectLabel: "木块",
      forces: ["G", "F_buoy"],
      depthMarkers: [
        { label: "A", depthRatio: 0.3 },
        { label: "B", depthRatio: 0.8 },
      ],
    },
  },
  {
    id: "P09",
    name: "系绳浸没物块",
    input: {
      templateId: "P09",
      liquidLevel: 0.8,
      objectState: "submerged_tethered",
      forces: ["G", "F_buoy", "T"],
    },
  },
  // C01
  {
    id: "C01",
    name: "标准过滤装置含引流玻璃棒与标注",
    input: {
      templateId: "C01",
      showStand: true,
      showGlassRod: true,
      liquidLevel: 0.6,
      labels: { funnel: "漏斗", rod: "玻璃棒", beaker: "烧杯", filterPaper: "滤纸" },
      showFlowArrow: true,
    },
  },
  {
    id: "C01",
    name: "过滤错误操作演示（显式开启 allowErrorDemo）",
    input: {
      templateId: "C01",
      showGlassRod: false,
      allowErrorDemo: true,
    },
  },
  // C02
  {
    id: "C02",
    name: "标准蒸馏装置（支管口温度计+下进上出）",
    input: {
      templateId: "C02",
      condenserFlow: "bottom_in_top_out",
      thermometerPosition: "branch",
      heatSource: "alcohol_lamp",
      labels: { flask: "蒸馏烧瓶", thermometer: "温度计", condenser: "冷凝管", receiver: "锥形瓶" },
    },
  },
  {
    id: "C02",
    name: "蒸馏纠错演示（允许错误流向与温度计位置）",
    input: {
      templateId: "C02",
      condenserFlow: "top_in_bottom_out",
      thermometerPosition: "liquid",
      heatSource: "water_bath",
      allowErrorDemo: true,
    },
  },
  // C03
  {
    id: "C03",
    name: "酸式滴定管含局部放大液面读数",
    input: {
      templateId: "C03",
      buretteType: "acid",
      titrantLabel: "0.1mol/L HCl",
      analyteLabel: "NaOH待测液",
      readingMl: 22.45,
      showZoomScale: true,
      showMeniscus: true,
      showStand: true,
    },
  },
  {
    id: "C03",
    name: "碱式滴定管不展示放大刻度",
    input: {
      templateId: "C03",
      buretteType: "alkali",
      showZoomScale: false,
      showStand: true,
    },
  },
  // C04
  {
    id: "C04",
    name: "向上排空气法深插导管收集 CO2",
    input: {
      templateId: "C04",
      method: "upward_air",
      gasLabel: "CO2",
      tubeDepth: "deep",
    },
  },
  {
    id: "C04",
    name: "排水法收集 O2（浅口导气管合法）",
    input: {
      templateId: "C04",
      method: "water_displacement",
      gasLabel: "O2",
      tubeDepth: "shallow",
    },
  },
  // C05
  {
    id: "C05",
    name: "分液漏斗萃取分离上下两层",
    input: {
      templateId: "C05",
      operation: "separatory_funnel",
      upperLayerLabel: "水层",
      lowerLayerLabel: "CCl4有机层",
    },
  },
  {
    id: "C05",
    name: "蒸发皿蒸发结晶",
    input: {
      templateId: "C05",
      operation: "evaporation",
      soluteLabel: "NaCl溶液",
      showGlassRod: true,
      showBurner: true,
    },
  },
  // C06
  {
    id: "C06",
    name: "内置乙醇结构式高亮羟基",
    input: {
      templateId: "C06",
      molecule: "ethanol",
      showHydrogens: true,
      highlightGroup: "-OH",
      formulaLabel: "C2H5OH",
    },
  },
  {
    id: "C06",
    name: "自定义四碳羧酸碳链",
    input: {
      templateId: "C06",
      molecule: "custom_chain",
      customCarbons: 4,
      customFunctionalGroup: "cooh",
      showHydrogens: false,
    },
  },
  // C07
  {
    id: "C07",
    name: "氯化钠水溶液离子示意",
    input: {
      templateId: "C07",
      mode: "solution",
      species: [
        { symbol: "Na", charge: "+", count: 4, style: "circle_filled" },
        { symbol: "Cl", charge: "-", count: 4, style: "circle_open" },
      ],
      containerLabel: "NaCl溶液",
    },
  },
  {
    id: "C07",
    name: "酸碱中和反应前后粒子示意",
    input: {
      templateId: "C07",
      mode: "reaction",
      species: [
        { symbol: "H", charge: "+", count: 3, style: "triangle" },
        { symbol: "OH", charge: "-", count: 3, style: "square" },
        { symbol: "Na", charge: "+", count: 3, style: "circle_filled" },
        { symbol: "Cl", charge: "-", count: 3, style: "circle_open" },
      ],
      afterSpecies: [
        { symbol: "H2O", count: 3, style: "triangle" },
        { symbol: "Na", charge: "+", count: 3, style: "circle_filled" },
        { symbol: "Cl", charge: "-", count: 3, style: "circle_open" },
      ],
      containerLabel: "中和反应",
    },
  },
];

describe("全量 24 类模板正向用例矩阵（>= 48 条有效用例）", () => {
  it("覆盖全部 24 类且每类至少 2 条有效变体（总数 >= 48）", () => {
    expect(VALID_CASES.length).toBeGreaterThanOrEqual(48);

    const counts = new Map<FigureTemplateId, number>();
    for (const tc of VALID_CASES) {
      counts.set(tc.id, (counts.get(tc.id) ?? 0) + 1);
    }
    for (const id of FIGURE_TEMPLATE_IDS) {
      expect(counts.get(id) ?? 0).toBeGreaterThanOrEqual(2);
    }
  });

  it.each(VALID_CASES)("$id 正向：$name", ({ id, input }: ValidFixtureCase) => {
    const parsed = figureSpecSchema.parse(input);
    expect(parsed.templateId).toBe(id);
    expect(validateFigureSpec(parsed)).toEqual({ ok: true });
  });
});

/* -------------------------- 24+ 负向/越界反例矩阵（每类 >= 1 条） -------------------------- */

interface NegativeRuleCase {
  readonly id: FigureTemplateId;
  readonly name: string;
  readonly input: unknown;
  readonly expectedCode: FigureErrorCode;
}

const NEGATIVE_RULE_CASES: readonly NegativeRuleCase[] = [
  {
    id: "M01",
    name: "|a| < 0.05 退化为直线",
    input: { templateId: "M01", a: 0.02, b: 1, c: 0, xMin: -5, xMax: 5 },
    expectedCode: "E_FIG_QUADRATIC_A_ZERO",
  },
  {
    id: "M02",
    name: "相邻分段区间重叠",
    input: {
      templateId: "M02",
      segments: [
        { k: 1, b: 0, xStart: -2, xEnd: 3 },
        { k: -1, b: 4, xStart: 2, xEnd: 5 },
      ],
      xMin: -4,
      xMax: 6,
    },
    expectedCode: "E_FIG_SEGMENT_INVALID",
  },
  {
    id: "M03",
    name: "指数函数底数过接近 1",
    input: {
      templateId: "M03",
      curves: [{ kind: "exp", base: 1.02 }],
      xMin: -3,
      xMax: 3,
    },
    expectedCode: "E_FIG_EXPONENT_LOG_BASE",
  },
  {
    id: "M04",
    name: "三角函数振幅过小",
    input: {
      templateId: "M04",
      waves: [{ kind: "sin", amplitude: 0.05, omega: 1 }],
      xMin: -3,
      xMax: 3,
    },
    expectedCode: "E_FIG_TRIG_INVALID",
  },
  {
    id: "M05",
    name: "抛物线缺失焦准距 p",
    input: {
      templateId: "M05",
      conicType: "parabola",
      orientation: "horizontal",
      a: 2,
    },
    expectedCode: "E_FIG_CONIC_PARAMS",
  },
  {
    id: "M06",
    name: "三点共线面积退化",
    input: {
      templateId: "M06",
      vertices: { A: [0, 0], B: [2, 2], C: [4, 4] },
    },
    expectedCode: "E_FIG_DEGENERATE_TRIANGLE",
  },
  {
    id: "M07",
    name: "切线引用不存在的圆上点",
    input: {
      templateId: "M07",
      radius: 4,
      points: [{ label: "A", angleDeg: 0 }],
      tangents: [{ atLabel: "Z" }],
    },
    expectedCode: "E_FIG_CIRCLE_REF",
  },
  {
    id: "M08",
    name: "立体几何顶点标签去空后重复",
    input: {
      templateId: "M08",
      solidType: "triangular_pyramid",
      vertexLabels: ["A", "B", "C", " A "],
    },
    expectedCode: "E_FIG_SOLID_LABELS",
  },
  {
    id: "P01",
    name: "并联电路仅有 1 个器件",
    input: {
      templateId: "P01",
      topology: "parallel",
      components: [{ kind: "resistor", label: "R1" }],
    },
    expectedCode: "E_FIG_CIRCUIT_TOPOLOGY",
  },
  {
    id: "P02",
    name: "混联电路不足 2 个电阻标签",
    input: {
      templateId: "P02",
      variant: "series_parallel",
      resistorLabels: ["R1"],
    },
    expectedCode: "E_FIG_CIRCUIT_TOPOLOGY",
  },
  {
    id: "P03",
    name: "custom 方向缺少 customAngleDeg",
    input: {
      templateId: "P03",
      angleDeg: 37,
      forces: [{ label: "F", direction: "custom" }],
    },
    expectedCode: "E_FIG_CUSTOM_FORCE_ANGLE",
  },
  {
    id: "P04",
    name: "杠杆缺少右侧力臂",
    input: {
      templateId: "P04",
      mechanism: "lever",
      leftArm: 4,
    },
    expectedCode: "E_FIG_LEVER_ARMS",
  },
  {
    id: "P05",
    name: "凸透镜物距落在焦点处且未关闭成像",
    input: {
      templateId: "P05",
      lensType: "convex",
      focalLength: 4,
      objectDistance: 4.02,
      objectHeight: 1.5,
    },
    expectedCode: "E_FIG_OPTICS_AT_FOCUS",
  },
  {
    id: "P06",
    name: "纯折射模式发生全反射",
    input: {
      templateId: "P06",
      phenomenon: "refraction",
      incidentAngleDeg: 60,
      n1: 1.5,
      n2: 1.0,
    },
    expectedCode: "E_FIG_TOTAL_INTERNAL_REFLECTION",
  },
  {
    id: "P07",
    name: "运动图像时间点未严格递增",
    input: {
      templateId: "P07",
      graphType: "v-t",
      points: [
        [0, 0],
        [4, 6],
        [4, 10],
      ],
    },
    expectedCode: "E_FIG_MOTION_TIME_ORDER",
  },
  {
    id: "P08",
    name: "通电直导线缺少电流方向",
    input: {
      templateId: "P08",
      source: "straight_wire",
      showFieldLines: true,
    },
    expectedCode: "E_FIG_MAGNETIC_PARAMS",
  },
  {
    id: "P09",
    name: "受力列表出现重复符号",
    input: {
      templateId: "P09",
      liquidLevel: 0.6,
      objectState: "sinking",
      forces: ["G", "N", "G"],
    },
    expectedCode: "E_FIG_FLUID_DUPLICATE",
  },
  {
    id: "C01",
    name: "标准过滤装置未放置引流玻璃棒",
    input: {
      templateId: "C01",
      showGlassRod: false,
    },
    expectedCode: "E_FIG_FILTER_NO_ROD",
  },
  {
    id: "C02",
    name: "标准蒸馏装置温度计插入液面",
    input: {
      templateId: "C02",
      condenserFlow: "bottom_in_top_out",
      thermometerPosition: "liquid",
    },
    expectedCode: "E_FIG_DISTILL_THERMOMETER",
  },
  {
    id: "C03",
    name: "开启放大刻度但缺失读数 readingMl",
    input: {
      templateId: "C03",
      buretteType: "acid",
      showZoomScale: true,
    },
    expectedCode: "E_FIG_TITRATION_READING",
  },
  {
    id: "C04",
    name: "向下排空气法导气管过浅",
    input: {
      templateId: "C04",
      method: "downward_air",
      gasLabel: "H2",
      tubeDepth: "shallow",
    },
    expectedCode: "E_FIG_GAS_TUBE_DEPTH",
  },
  {
    id: "C05",
    name: "分液漏斗上下层标签重名",
    input: {
      templateId: "C05",
      operation: "separatory_funnel",
      upperLayerLabel: "水层",
      lowerLayerLabel: "水层",
    },
    expectedCode: "E_FIG_SEPARATION_LAYERS",
  },
  {
    id: "C06",
    name: "自定义碳链缺少 customCarbons",
    input: {
      templateId: "C06",
      molecule: "custom_chain",
      customFunctionalGroup: "oh",
    },
    expectedCode: "E_FIG_ORGANIC_CHAIN",
  },
  {
    id: "C07",
    name: "反应模式缺少反应后粒子列表 afterSpecies",
    input: {
      templateId: "C07",
      mode: "reaction",
      species: [{ symbol: "H", charge: "+", count: 2, style: "circle_filled" }],
    },
    expectedCode: "E_FIG_PARTICLE_REACTION",
  },
];

describe("全量 24 类模板负向/越界反例矩阵（>= 24 条规则反例）", () => {
  it("覆盖全部 24 类且每类至少 1 条反例", () => {
    expect(NEGATIVE_RULE_CASES.length).toBeGreaterThanOrEqual(24);
    const covered = new Set(NEGATIVE_RULE_CASES.map((tc) => tc.id));
    for (const id of FIGURE_TEMPLATE_IDS) {
      expect(covered.has(id)).toBe(true);
    }
  });

  it.each(NEGATIVE_RULE_CASES)("$id 负向：$name -> $expectedCode", ({ input, expectedCode }: NegativeRuleCase) => {
    const parsed = figureSpecSchema.parse(input);
    const res = validateFigureSpec(parsed);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.errors.map((e) => e.code)).toContain(expectedCode);
    }
  });
});

/* -------------------------- 细粒度边界与分支补充校验 -------------------------- */

describe("M01 / M06 / P03 / P05 向后兼容与细粒度规则校验", () => {
  it("M01：默认布尔开关、xMin/xMax、yMin/yMax、顶点偏离与 Zod 数值边界", () => {
    const parsed = figureSpecSchema.parse({
      templateId: "M01",
      a: 1,
      b: -2,
      c: -3,
      xMin: -3,
      xMax: 5,
    });
    if (parsed.templateId === "M01") {
      expect(parsed.showAxisOfSymmetry).toBe(true);
      expect(parsed.showVertex).toBe(true);
      expect(parsed.showRoots).toBe(true);
      expect(parsed.showYIntercept).toBe(false);
    }

    const narrow = m01FigureSpecSchema.parse({
      templateId: "M01",
      a: 1,
      b: 0,
      c: 0,
      xMin: 0,
      xMax: 0.5,
    });
    const rNarrow = validateFigureSpec(narrow);
    expect(rNarrow.ok).toBe(false);
    if (!rNarrow.ok) expect(rNarrow.errors.map((e) => e.code)).toContain("E_FIG_X_RANGE");

    const badY = m01FigureSpecSchema.parse({
      templateId: "M01",
      a: 1,
      b: 0,
      c: 0,
      xMin: -4,
      xMax: 4,
      yMin: 5,
      yMax: 5,
    });
    const rY = validateFigureSpec(badY);
    expect(rY.ok).toBe(false);
    if (!rY.ok) expect(rY.errors.map((e) => e.code)).toContain("E_FIG_Y_RANGE");

    const farVertex = m01FigureSpecSchema.parse({
      templateId: "M01",
      a: 0.5,
      b: -20,
      c: 0,
      xMin: -2,
      xMax: 2,
    });
    const rFar = validateFigureSpec(farVertex);
    expect(rFar.ok).toBe(false);
    if (!rFar.ok) expect(rFar.errors.map((e) => e.code)).toContain("E_FIG_VERTEX_OUT_OF_VIEW");

    expect(
      m01FigureSpecSchema.safeParse({
        templateId: "M01",
        a: Number.NaN,
        b: 0,
        c: 0,
        xMin: -5,
        xMax: 5,
      }).success,
    ).toBe(false);
    expect(
      m01FigureSpecSchema.safeParse({
        templateId: "M01",
        a: 11,
        b: 0,
        c: 0,
        xMin: -5,
        xMax: 5,
      }).success,
    ).toBe(false);
  });

  it("M06：短边退化检测", () => {
    const shortSide = m06FigureSpecSchema.parse({
      templateId: "M06",
      vertices: { A: [0, 0], B: [0.3, 0], C: [0, 10] },
    });
    const res = validateFigureSpec(shortSide);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.errors.map((e) => e.code)).toContain("E_FIG_DEGENERATE_TRIANGLE");
  });

  it("P03：力标签去空白重复、路径精度及 Zod 边界", () => {
    const dup = p03FigureSpecSchema.parse({
      templateId: "P03",
      angleDeg: 30,
      forces: [
        { label: "F_1", direction: "up_slope" },
        { label: " F _1 ", direction: "down_slope" },
      ],
    });
    const res = validateFigureSpec(dup);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.errors.map((e) => e.code)).toContain("E_FIG_DUPLICATE_FORCE_LABEL");
      expect(res.errors[0]?.path).toBe("forces[1].label");
    }

    expect(
      p03FigureSpecSchema.safeParse({ templateId: "P03", angleDeg: 30, forces: [] }).success,
    ).toBe(false);
    expect(
      p03FigureSpecSchema.safeParse({
        templateId: "P03",
        angleDeg: 5,
        forces: [{ label: "G", direction: "down" }],
      }).success,
    ).toBe(false);
  });

  it("P05：凸透镜一倍焦距显式关闭 showImage（平行光）允许通过", () => {
    const parallelRays = p05FigureSpecSchema.parse({
      templateId: "P05",
      lensType: "convex",
      focalLength: 4,
      objectDistance: 4,
      objectHeight: 1.5,
      showImage: false,
    });
    expect(validateFigureSpec(parallelRays)).toEqual({ ok: true });
  });
});

describe("新增 20 类模板多分支规则与 Zod 边界补充校验", () => {
  it("M02：单段 xStart >= xEnd、xMin >= xMax 与 yMin >= yMax 分别报错", () => {
    const bad = m02FigureSpecSchema.parse({
      templateId: "M02",
      segments: [{ k: 1, b: 0, xStart: 3, xEnd: 3 }],
      xMin: 5,
      xMax: 2,
      yMin: 10,
      yMax: -2,
    });
    const res = validateFigureSpec(bad);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      const codes = res.errors.map((e) => e.code);
      expect(codes).toContain("E_FIG_X_RANGE");
      expect(codes).toContain("E_FIG_Y_RANGE");
      expect(codes).toContain("E_FIG_SEGMENT_INVALID");
    }
    expect(
      m02FigureSpecSchema.safeParse({ templateId: "M02", segments: [], xMin: -5, xMax: 5 }).success,
    ).toBe(false);
  });

  it("M03：对数函数视口超出定义域、scale 过小与 xMin >= xMax 均报错", () => {
    const bad = m03FigureSpecSchema.parse({
      templateId: "M03",
      curves: [
        { kind: "log", base: 2, shiftX: 5 },
        { kind: "exp", base: 2, scale: 0.01 },
      ],
      xMin: 4,
      xMax: 4,
    });
    const res = validateFigureSpec(bad);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      const codes = res.errors.map((e) => e.code);
      expect(codes).toContain("E_FIG_X_RANGE");
      expect(codes.filter((c) => c === "E_FIG_EXPONENT_LOG_BASE").length).toBeGreaterThanOrEqual(2);
    }
    expect(
      m03FigureSpecSchema.safeParse({
        templateId: "M03",
        curves: [{ kind: "exp", base: 0 }],
        xMin: -2,
        xMax: 2,
      }).success,
    ).toBe(false);
  });

  it("M04：横轴跨度小于 1 触发 E_FIG_X_RANGE", () => {
    const narrow = m04FigureSpecSchema.parse({
      templateId: "M04",
      waves: [{ kind: "cos", amplitude: 1, omega: 1 }],
      xMin: 1,
      xMax: 1.5,
    });
    const res = validateFigureSpec(narrow);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.errors.map((e) => e.code)).toContain("E_FIG_X_RANGE");
  });

  it("M05：椭圆/双曲线缺少 b 报 E_FIG_CONIC_PARAMS，圆（a===b）合法", () => {
    const missingB = m05FigureSpecSchema.parse({
      templateId: "M05",
      conicType: "ellipse",
      orientation: "horizontal",
      a: 4,
    });
    const r1 = validateFigureSpec(missingB);
    expect(r1.ok).toBe(false);
    if (!r1.ok) expect(r1.errors.map((e) => e.code)).toContain("E_FIG_CONIC_PARAMS");

    const circle = m05FigureSpecSchema.parse({
      templateId: "M05",
      conicType: "ellipse",
      orientation: "horizontal",
      a: 4,
      b: 4,
    });
    expect(validateFigureSpec(circle)).toEqual({ ok: true });
  });

  it("M07：点标签重复、弦端点相同、圆心角引用缺失均报 E_FIG_CIRCLE_REF", () => {
    const bad = m07FigureSpecSchema.parse({
      templateId: "M07",
      radius: 4,
      points: [
        { label: "A", angleDeg: 0 },
        { label: "A", angleDeg: 90 },
      ],
      chords: [
        ["A", "A"],
        ["A", "B"],
      ],
      showCentralAngle: ["A", "C"],
    });
    const res = validateFigureSpec(bad);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.errors.every((e) => e.code === "E_FIG_CIRCLE_REF")).toBe(true);
      expect(res.errors.length).toBeGreaterThanOrEqual(4);
    }
  });

  it("M08：Zod 拒绝超范围视角与过少顶点标签", () => {
    expect(
      m08FigureSpecSchema.safeParse({
        templateId: "M08",
        solidType: "cuboid",
        viewElevationDeg: 75,
      }).success,
    ).toBe(false);
    expect(
      m08FigureSpecSchema.safeParse({
        templateId: "M08",
        solidType: "cuboid",
        vertexLabels: ["A", "B", "C"],
      }).success,
    ).toBe(false);
  });

  it("P01 / P02：器件或电阻标签重复报 E_FIG_CIRCUIT_TOPOLOGY", () => {
    const dupP01 = p01FigureSpecSchema.parse({
      templateId: "P01",
      topology: "series",
      components: [
        { kind: "resistor", label: "R1" },
        { kind: "bulb", label: " R 1 " },
      ],
    });
    const r1 = validateFigureSpec(dupP01);
    expect(r1.ok).toBe(false);
    if (!r1.ok) expect(r1.errors.map((e) => e.code)).toContain("E_FIG_CIRCUIT_TOPOLOGY");

    const dupP02 = p02FigureSpecSchema.parse({
      templateId: "P02",
      variant: "sliding_rheostat",
      resistorLabels: ["R0", "R0"],
    });
    const r2 = validateFigureSpec(dupP02);
    expect(r2.ok).toBe(false);
    if (!r2.ok) expect(r2.errors.map((e) => e.code)).toContain("E_FIG_CIRCUIT_TOPOLOGY");
  });

  it("P04 / P06 / P07 / P08 / P09：细粒度边界与附加规则", () => {
    expect(
      p04FigureSpecSchema.safeParse({
        templateId: "P04",
        mechanism: "lever",
        leftArm: 0,
        rightArm: 2,
      }).success,
    ).toBe(false);

    // P06：both 模式允许全反射（只画反射光线）
    const tirBoth = p06FigureSpecSchema.parse({
      templateId: "P06",
      phenomenon: "both",
      incidentAngleDeg: 60,
      n1: 1.5,
      n2: 1.0,
    });
    expect(validateFigureSpec(tirBoth)).toEqual({ ok: true });

    // P07：Zod 拒绝少于 2 个点
    expect(
      p07FigureSpecSchema.safeParse({
        templateId: "P07",
        graphType: "x-t",
        points: [[0, 0]],
      }).success,
    ).toBe(false);

    // P08：螺线管允许不传 currentDir
    const solenoid = p08FigureSpecSchema.parse({
      templateId: "P08",
      source: "solenoid",
      polarity: "SN",
    });
    expect(validateFigureSpec(solenoid)).toEqual({ ok: true });

    // P09：depthMarkers 重名报 E_FIG_FLUID_DUPLICATE
    const dupDepth = p09FigureSpecSchema.parse({
      templateId: "P09",
      liquidLevel: 0.7,
      objectState: "suspended",
      depthMarkers: [
        { label: "h1", depthRatio: 0.2 },
        { label: " h 1 ", depthRatio: 0.6 },
      ],
    });
    const rDepth = validateFigureSpec(dupDepth);
    expect(rDepth.ok).toBe(false);
    if (!rDepth.ok) expect(rDepth.errors.map((e) => e.code)).toContain("E_FIG_FLUID_DUPLICATE");
  });

  it("C01 / C02 / C03 / C04 / C05 / C06 / C07：实验纠错与粒子容器双重上限校验", () => {
    // C01 Zod 液面范围
    expect(
      c01FigureSpecSchema.safeParse({ templateId: "C01", liquidLevel: 0.95 }).success,
    ).toBe(false);

    // C02 冷凝水上进下出报错
    const badFlow = c02FigureSpecSchema.parse({
      templateId: "C02",
      condenserFlow: "top_in_bottom_out",
      thermometerPosition: "branch",
    });
    const rFlow = validateFigureSpec(badFlow);
    expect(rFlow.ok).toBe(false);
    if (!rFlow.ok) expect(rFlow.errors.map((e) => e.code)).toContain("E_FIG_DISTILL_CONDENSER");

    // C03 Zod 读数超 50mL
    expect(
      c03FigureSpecSchema.safeParse({
        templateId: "C03",
        buretteType: "acid",
        readingMl: 55,
      }).success,
    ).toBe(false);

    // C04 排空气浅插开 allowErrorDemo 允许通过
    const errDemoGas = c04FigureSpecSchema.parse({
      templateId: "C04",
      method: "upward_air",
      tubeDepth: "shallow",
      allowErrorDemo: true,
    });
    expect(validateFigureSpec(errDemoGas)).toEqual({ ok: true });

    // C05 evaporation 不检查上下层标签
    const evap = c05FigureSpecSchema.parse({
      templateId: "C05",
      operation: "evaporation",
      upperLayerLabel: "A",
      lowerLayerLabel: "A",
    });
    expect(validateFigureSpec(evap)).toEqual({ ok: true });

    // C06 Zod 非整数碳链被拒
    expect(
      c06FigureSpecSchema.safeParse({
        templateId: "C06",
        molecule: "custom_chain",
        customCarbons: 2.5,
      }).success,
    ).toBe(false);

    // C07 同箱重名与超 24 粒子总数（species 与 afterSpecies 均检查）
    const overPacked = c07FigureSpecSchema.parse({
      templateId: "C07",
      mode: "reaction",
      species: [
        { symbol: "Na", count: 8, style: "circle_filled" },
        { symbol: "Cl", count: 8, style: "circle_open" },
        { symbol: "H", count: 8, style: "triangle" },
        { symbol: "OH", count: 1, style: "square" },
      ],
      afterSpecies: [
        { symbol: "Na", count: 4, style: "circle_filled" },
        { symbol: " Na ", count: 4, style: "circle_open" },
      ],
    });
    const rParticle = validateFigureSpec(overPacked);
    expect(rParticle.ok).toBe(false);
    if (!rParticle.ok) {
      const codes = rParticle.errors.map((e) => e.code);
      expect(codes).toContain("E_FIG_PARTICLE_COUNT");
      expect(codes).toContain("E_FIG_PARTICLE_DUPLICATE");
    }
  });
});

describe("AI 配图 HTTP 契约（API_PATHS & figureGenerateRequestSchema）", () => {
  it("API_PATHS.formFigure 正确转义 formId", () => {
    expect(API_PATHS.formFigure("f_1")).toBe("/api/forms/f_1/figure");
    expect(API_PATHS.formFigure("f 1/2")).toBe("/api/forms/f%201%2F2/figure");
  });

  it("figureGenerateRequestSchema 接受最小请求与完整覆盖字段（含新模板）", () => {
    const minimal = figureGenerateRequestSchema.parse({
      baseVersionId: "v_1",
      itemId: "q_01",
    });
    expect(minimal.intent).toBeUndefined();
    expect(minimal.specOverride).toBeUndefined();

    const full = figureGenerateRequestSchema.parse({
      baseVersionId: "v_2",
      itemId: "q_02",
      intent: "  画出开口向上的抛物线并标出顶点  ",
      stemOverride: "  已知函数 y = x^2 - 2x - 3  ",
      optionsOverride: ["  A. (1, -4) ", "B. (-1, 4)"],
      specOverride: {
        templateId: "C02",
        condenserFlow: "bottom_in_top_out",
        thermometerPosition: "branch",
      },
      altOverride: "  蒸馏装置示意图  ",
      legendOverride: [{ symbol: "T", text: "温度计水银球位于支管口" }],
    });

    expect(full.intent).toBe("画出开口向上的抛物线并标出顶点");
    expect(full.stemOverride).toBe("已知函数 y = x^2 - 2x - 3");
    expect(full.optionsOverride).toEqual(["A. (1, -4)", "B. (-1, 4)"]);
    expect(full.altOverride).toBe("蒸馏装置示意图");
    expect(full.specOverride?.templateId).toBe("C02");
  });

  it("figureGenerateRequestSchema 拒绝缺失必填字段与超上限覆盖载荷", () => {
    expect(figureGenerateRequestSchema.safeParse({ itemId: "q_01" }).success).toBe(false);
    expect(figureGenerateRequestSchema.safeParse({ baseVersionId: "v_1" }).success).toBe(false);
    expect(
      figureGenerateRequestSchema.safeParse({
        baseVersionId: "v_1",
        itemId: "q_01",
        intent: "x".repeat(301),
      }).success,
    ).toBe(false);
    expect(
      figureGenerateRequestSchema.safeParse({
        baseVersionId: "v_1",
        itemId: "q_01",
        stemOverride: "x".repeat(LIMITS.titleMax + 1),
      }).success,
    ).toBe(false);
    expect(
      figureGenerateRequestSchema.safeParse({
        baseVersionId: "v_1",
        itemId: "q_01",
        optionsOverride: Array.from({ length: LIMITS.optionsMax + 1 }, (_, i) => `选项${String(i)}`),
      }).success,
    ).toBe(false);
    expect(
      figureGenerateRequestSchema.safeParse({
        baseVersionId: "v_1",
        itemId: "q_01",
        altOverride: "x".repeat(LIMITS.optionTextMax + 1),
      }).success,
    ).toBe(false);
    expect(
      figureGenerateRequestSchema.safeParse({
        baseVersionId: "v_1",
        itemId: "q_01",
        legendOverride: Array.from({ length: 9 }, (_, i) => ({
          symbol: `S${String(i)}`,
          text: `说明${String(i)}`,
        })),
      }).success,
    ).toBe(false);
    expect(
      figureGenerateRequestSchema.safeParse({
        baseVersionId: "v_1",
        itemId: "q_01",
        specOverride: { templateId: "UNKNOWN" },
      }).success,
    ).toBe(false);
  });

  it("FigureGenerateResponse 三态判别联合形状完整可窄化", () => {
    const spec: FigureSpec = m01FigureSpecSchema.parse({
      templateId: "M01",
      a: 1,
      b: 0,
      c: -1,
      xMin: -3,
      xMax: 3,
    });

    const responses: readonly FigureGenerateResponse[] = [
      {
        ok: true,
        status: "ready",
        templateId: "M01",
        spec,
        svg: "<svg></svg>",
        width: 480,
        height: 320,
        alt: "二次函数图像",
        legend: [{ symbol: "V", text: "顶点 (0, -1)" }],
        warnings: [],
        cached: false,
        source: "deterministic",
        promptVersion: "fig-v1",
      },
      {
        ok: true,
        status: "clarify",
        question: "请补充斜面倾角与需要标注的力",
        hints: ["例如 30° 光滑斜面"],
        source: "mock",
        promptVersion: "fig-v1",
      },
      {
        ok: true,
        status: "unsupported",
        reason: "暂不支持复杂有机合成多步反应流程图",
        suggestion: "请改用单个有机结构式模板或上传已有图片",
        source: "replay",
        promptVersion: "fig-v1",
      },
    ];

    const statuses = responses.map((res) => res.status);
    expect(statuses).toEqual(["ready", "clarify", "unsupported"]);
  });
});

/* -------------------------- P51（G3）长尾原语、标注、重渲染与配方契约 -------------------------- */

describe("P51 受约束长尾原语（CUSTOM）与辅助元信息", () => {
  it("常量、守卫与 figureTemplateMetaOf 同时支持 24 类标准模板与 CUSTOM", () => {
    expect(FIGURE_CUSTOM_TEMPLATE_ID).toBe("CUSTOM");
    expect(FIGURE_ALL_TEMPLATE_IDS).toHaveLength(25);
    expect(FIGURE_ALL_TEMPLATE_IDS[24]).toBe("CUSTOM");
    expect(FIGURE_ENGINE_VERSION).toBe("svg-engine.v3");
    expect(FIGURE_SUBJECTS).toEqual(["math", "physics", "chemistry"]);
    expect(CUSTOM_COMPONENT_PARTS).toHaveLength(18);

    // 向后兼容：isFigureTemplateId 仍只认 24 类标准模板
    expect(isFigureTemplateId("CUSTOM")).toBe(false);
    expect(isFigureAnyTemplateId("CUSTOM")).toBe(true);
    expect(isFigureAnyTemplateId("M01")).toBe(true);
    expect(isFigureAnyTemplateId("UNKNOWN")).toBe(false);

    expect(figureTemplateMetaOf("M06")).toEqual({
      id: "M06",
      subject: "math",
      name: "三角形与辅助线",
    });
    expect(figureTemplateMetaOf("CUSTOM")).toEqual({
      id: "CUSTOM",
      subject: "math",
      name: "受约束长尾组合图",
    });
    expect(figureTemplateMetaOf("CUSTOM", "physics")).toEqual({
      id: "CUSTOM",
      subject: "physics",
      name: "受约束长尾组合图",
    });

    const chemCustom = customFigureSpecSchema.parse({
      templateId: "CUSTOM",
      subject: "chemistry",
      title: "  气体制备与干燥装置  ",
      coordinateSystem: "canvas",
      primitives: [{ kind: "component", part: "flask", x: 25, y: 40, label: "发生装置" }],
    });
    expect(chemCustom.title).toBe("气体制备与干燥装置");
    expect(figureTemplateMetaOf(chemCustom)).toEqual({
      id: "CUSTOM",
      subject: "chemistry",
      name: "受约束长尾组合图",
    });
  });

  it("CUSTOM 正向：数学笛卡尔坐标复合图（曲线 + 点 + 线段 + 折线 + 圆 + 圆弧 + 角标记 + 注释）", () => {
    const spec = figureSpecSchema.parse({
      templateId: "CUSTOM",
      subject: "math",
      title: "函数与圆综合图",
      coordinateSystem: "cartesian",
      xMin: -6,
      xMax: 8,
      yMin: -4,
      yMax: 8,
      primitives: [
        { kind: "curve", expr: "poly2", a: 0.5, b: -1, c: -1.5, xStart: -4, xEnd: 6, label: "f(x)" },
        { kind: "curve", expr: "log", a: 1, b: 0, xStart: 0.2, xEnd: 6, dashed: true, label: "ln x" },
        { kind: "point", x: 1, y: -2, label: "V", style: "solid" },
        { kind: "point", x: 3, y: 0, label: "A", style: "open" },
        { kind: "segment", from: [1, -2], to: [3, 0], arrow: "end", emphasize: true, label: "VA" },
        {
          kind: "polyline",
          points: [
            [0, 0],
            [3, 0],
            [3, 4],
          ],
          closed: true,
          fill: "light",
          label: "△OAB",
        },
        { kind: "circle", cx: 0, cy: 0, r: 3, dashed: true, fill: "none", label: "圆O" },
        { kind: "arc", cx: 0, cy: 0, r: 2, startDeg: 0, endDeg: 90, label: "弧" },
        { kind: "angle_mark", vertex: [3, 0], arm1: [0, 0], arm2: [3, 4], rightAngle: true, label: "90°" },
        { kind: "note", x: -4, y: 6, text: "抛物线与直角三角形综合", align: "start" },
      ],
    });
    expect(spec.templateId).toBe("CUSTOM");
    expect(validateFigureSpec(spec)).toEqual({ ok: true });
  });

  it("CUSTOM 正向：物理 canvas 复合实验图（元件 + 矩形 + 受力箭头 + 标注）", () => {
    const spec = figureSpecSchema.parse({
      templateId: "CUSTOM",
      subject: "physics",
      title: "弹簧滑轮与光电门综合装置",
      coordinateSystem: "canvas",
      primitives: [
        { kind: "rect", x: 10, y: 40, width: 80, height: 8, fill: "hatch", label: "水平轨道" },
        { kind: "component", part: "spring", x: 24, y: 34, scale: 1.1, rotateDeg: 0, label: "k" },
        { kind: "rect", x: 40, y: 28, width: 12, height: 12, fill: "light", label: "物块A" },
        { kind: "component", part: "pulley", x: 88, y: 38, scale: 1.0, label: "定滑轮" },
        { kind: "segment", from: [52, 34], to: [86, 34], arrow: "none", emphasize: true, label: "细绳" },
        { kind: "segment", from: [88, 42], to: [88, 56], arrow: "end", label: "T" },
        { kind: "component", part: "convex_lens", x: 15, y: 15, scale: 0.9, label: "凸透镜" },
        { kind: "note", x: 50, y: 8, text: "系统从静止释放", align: "middle" },
      ],
    });
    expect(validateFigureSpec(spec)).toEqual({ ok: true });
  });

  it("CUSTOM 正向：化学 canvas 组合装置（发生-洗气-收集全链路元件）", () => {
    const spec = figureSpecSchema.parse({
      templateId: "CUSTOM",
      subject: "chemistry",
      title: "氯气制备与尾气处理",
      coordinateSystem: "canvas",
      primitives: [
        { kind: "component", part: "burner", x: 18, y: 52, label: "酒精灯" },
        { kind: "component", part: "flask", x: 18, y: 34, label: "圆底烧瓶" },
        { kind: "component", part: "funnel", x: 18, y: 16, label: "分液漏斗" },
        { kind: "segment", from: [24, 30], to: [45, 30], arrow: "end" },
        { kind: "component", part: "gas_jar", x: 54, y: 38, label: "集气瓶" },
        { kind: "segment", from: [60, 30], to: [78, 36], arrow: "end" },
        { kind: "component", part: "beaker", x: 82, y: 42, label: "NaOH尾气瓶" },
        { kind: "component", part: "test_tube", x: 38, y: 46, scale: 0.8, label: "检验试管" },
      ],
    });
    expect(validateFigureSpec(spec)).toEqual({ ok: true });
  });

  it("CUSTOM 负向：cartesian 缺失/倒置视口边界与超范围坐标报 E_FIG_CUSTOM_BOUNDS", () => {
    const missingRange = customFigureSpecSchema.parse({
      templateId: "CUSTOM",
      subject: "math",
      coordinateSystem: "cartesian",
      xMin: -5,
      xMax: 5,
      primitives: [{ kind: "point", x: 0, y: 0 }],
    });
    const rMissing = validateFigureSpec(missingRange);
    expect(rMissing.ok).toBe(false);
    if (!rMissing.ok) expect(rMissing.errors.map((e) => e.code)).toContain("E_FIG_CUSTOM_BOUNDS");

    const inverted = customFigureSpecSchema.parse({
      templateId: "CUSTOM",
      subject: "math",
      coordinateSystem: "cartesian",
      xMin: 5,
      xMax: 5,
      yMin: 10,
      yMax: 2,
      primitives: [{ kind: "point", x: 120, y: 0 }],
    });
    const rInv = validateFigureSpec(inverted);
    expect(rInv.ok).toBe(false);
    if (!rInv.ok) {
      expect(rInv.errors.every((e) => e.code === "E_FIG_CUSTOM_BOUNDS")).toBe(true);
      expect(rInv.errors.length).toBeGreaterThanOrEqual(3);
    }
  });

  it("CUSTOM 负向：cartesian 视口跨度过小（xSpan=5e-304 与 ySpan=0.1）报 E_FIG_CUSTOM_BOUNDS", () => {
    const tinyX = customFigureSpecSchema.parse({
      templateId: "CUSTOM",
      subject: "math",
      coordinateSystem: "cartesian",
      xMin: 0,
      xMax: 5e-304,
      yMin: 0,
      yMax: 1,
      primitives: [
        { kind: "point", x: 100, y: 0.5 },
        { kind: "point", x: -100, y: 0.5 },
        { kind: "circle", cx: 0, cy: 0, r: 60 },
      ],
    });
    const rTinyX = validateFigureSpec(tinyX);
    expect(rTinyX.ok).toBe(false);
    if (!rTinyX.ok) {
      expect(rTinyX.errors).toHaveLength(1);
      expect(rTinyX.errors[0]?.code).toBe("E_FIG_CUSTOM_BOUNDS");
      expect(rTinyX.errors[0]?.path).toBe("xMax");
      expect(rTinyX.errors[0]?.message).toBe("CUSTOM cartesian 坐标系 x 轴跨度过小（< 0.5）");
    }

    const tinyY = customFigureSpecSchema.parse({
      templateId: "CUSTOM",
      subject: "math",
      coordinateSystem: "cartesian",
      xMin: -5,
      xMax: 5,
      yMin: 2,
      yMax: 2.1,
      primitives: [{ kind: "point", x: 0, y: 2.05 }],
    });
    const rTinyY = validateFigureSpec(tinyY);
    expect(rTinyY.ok).toBe(false);
    if (!rTinyY.ok) {
      expect(rTinyY.errors).toHaveLength(1);
      expect(rTinyY.errors[0]?.code).toBe("E_FIG_CUSTOM_BOUNDS");
      expect(rTinyY.errors[0]?.path).toBe("yMax");
      expect(rTinyY.errors[0]?.message).toBe("CUSTOM cartesian 坐标系 y 轴跨度过小（< 0.5）");
    }

    const minValidSpan = customFigureSpecSchema.parse({
      templateId: "CUSTOM",
      subject: "math",
      coordinateSystem: "cartesian",
      xMin: 0,
      xMax: 0.5,
      yMin: -0.25,
      yMax: 0.25,
      primitives: [{ kind: "point", x: 0.25, y: 0 }],
    });
    expect(validateFigureSpec(minValidSpan)).toEqual({ ok: true });
  });

  it("CUSTOM 负向：canvas 原语顶点/圆心越出 [-15, 115] x [-15, 75] 报 E_FIG_CUSTOM_BOUNDS", () => {
    const outOfCanvas = customFigureSpecSchema.parse({
      templateId: "CUSTOM",
      subject: "physics",
      coordinateSystem: "canvas",
      primitives: [
        { kind: "circle", cx: 120, cy: 30, r: 5 },
        { kind: "point", x: -20, y: 10 },
        { kind: "note", x: 50, y: 80, text: "越界标注" },
      ],
    });
    const res = validateFigureSpec(outOfCanvas);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.errors.map((e) => e.code)).toEqual([
        "E_FIG_CUSTOM_BOUNDS",
        "E_FIG_CUSTOM_BOUNDS",
        "E_FIG_CUSTOM_BOUNDS",
      ]);
    }
  });

  it("CUSTOM 负向：退化线段、退化曲线（非 log |a|<0.05、log xEnd<=0.05、xStart>=xEnd）与退化角标记报 E_FIG_CUSTOM_PRIMITIVE", () => {
    const degenerate = customFigureSpecSchema.parse({
      templateId: "CUSTOM",
      subject: "math",
      coordinateSystem: "cartesian",
      xMin: -10,
      xMax: 10,
      yMin: -10,
      yMax: 10,
      primitives: [
        { kind: "segment", from: [2, 3], to: [2, 3] },
        { kind: "curve", expr: "poly2", a: 0.01, xStart: -2, xEnd: 2 },
        { kind: "curve", expr: "sin", a: 1, xStart: 4, xEnd: 4 },
        { kind: "curve", expr: "log", a: 1, xStart: -2, xEnd: 0.05 },
        { kind: "angle_mark", vertex: [1, 1], arm1: [1, 1], arm2: [1, 1.00001] },
      ],
    });
    const res = validateFigureSpec(degenerate);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.errors.every((e) => e.code === "E_FIG_CUSTOM_PRIMITIVE")).toBe(true);
      expect(res.errors.length).toBeGreaterThanOrEqual(6);
    }
  });

  it("CUSTOM Zod 边界拒绝空原语数组、超 40 原语、非法元件名与 NaN", () => {
    expect(
      customFigureSpecSchema.safeParse({
        templateId: "CUSTOM",
        subject: "math",
        coordinateSystem: "canvas",
        primitives: [],
      }).success,
    ).toBe(false);
    expect(
      customFigureSpecSchema.safeParse({
        templateId: "CUSTOM",
        subject: "math",
        coordinateSystem: "canvas",
        primitives: Array.from({ length: 41 }, (_, i) => ({
          kind: "point",
          x: i,
          y: 10,
        })),
      }).success,
    ).toBe(false);
    expect(
      customFigureSpecSchema.safeParse({
        templateId: "CUSTOM",
        subject: "physics",
        coordinateSystem: "canvas",
        primitives: [{ kind: "component", part: "laser", x: 10, y: 10 }],
      }).success,
    ).toBe(false);
    expect(
      customFigureSpecSchema.safeParse({
        templateId: "CUSTOM",
        subject: "math",
        coordinateSystem: "canvas",
        primitives: [{ kind: "point", x: Number.NaN, y: 10 }],
      }).success,
    ).toBe(false);
  });
});

describe("P51 图内标注、独立重渲染与配方持久化 HTTP 契约", () => {
  it("figureAnnotationSchema 校验坐标 [0.02, 0.98]、去空白与字段上限", () => {
    const parsed = figureAnnotationSchema.parse({
      x: 0.5,
      y: 0.25,
      text: "  顶点 A(1, -4)  ",
      anchor: "middle",
      boxed: true,
    });
    expect(parsed).toEqual({
      x: 0.5,
      y: 0.25,
      text: "顶点 A(1, -4)",
      anchor: "middle",
      boxed: true,
    });

    expect(figureAnnotationSchema.safeParse({ x: 0.01, y: 0.5, text: "越界" }).success).toBe(false);
    expect(figureAnnotationSchema.safeParse({ x: 0.99, y: 0.5, text: "越界" }).success).toBe(false);
    expect(figureAnnotationSchema.safeParse({ x: 0.5, y: 0.01, text: "越界" }).success).toBe(false);
    expect(figureAnnotationSchema.safeParse({ x: 0.5, y: 0.99, text: "越界" }).success).toBe(false);
    expect(figureAnnotationSchema.safeParse({ x: 0.5, y: 0.5, text: "   " }).success).toBe(false);
    expect(
      figureAnnotationSchema.safeParse({ x: 0.5, y: 0.5, text: "字".repeat(25) }).success,
    ).toBe(false);
    expect(
      figureAnnotationSchema.safeParse({ x: Number.NaN, y: 0.5, text: "坏数" }).success,
    ).toBe(false);
  });

  it("API_PATHS 新增 formFigureRender / formFigureRecipes / formFigureRecipe 正确转义", () => {
    expect(API_PATHS.formFigureRender("f_1")).toBe("/api/forms/f_1/figure/render");
    expect(API_PATHS.formFigureRender("f 1/2")).toBe("/api/forms/f%201%2F2/figure/render");
    expect(API_PATHS.formFigureRecipes("f_1")).toBe("/api/forms/f_1/figure/recipes");
    expect(API_PATHS.formFigureRecipes("f 1/2")).toBe("/api/forms/f%201%2F2/figure/recipes");
    expect(API_PATHS.formFigureRecipe("f_1", "q_01")).toBe("/api/forms/f_1/figure/recipes/q_01");
    expect(API_PATHS.formFigureRecipe("f/1", "q 1")).toBe(
      "/api/forms/f%2F1/figure/recipes/q%201",
    );
  });

  it("figureGenerateRequestSchema 支持 annotationsOverride 与 CUSTOM specOverride", () => {
    const parsed = figureGenerateRequestSchema.parse({
      baseVersionId: "v_3",
      itemId: "q_05",
      specOverride: {
        templateId: "CUSTOM",
        subject: "physics",
        coordinateSystem: "canvas",
        primitives: [{ kind: "component", part: "resistor", x: 50, y: 30, label: "R" }],
      },
      annotationsOverride: [{ x: 0.5, y: 0.2, text: "定值电阻 R", anchor: "middle", boxed: true }],
    });
    expect(parsed.specOverride?.templateId).toBe("CUSTOM");
    expect(parsed.annotationsOverride).toHaveLength(1);

    expect(
      figureGenerateRequestSchema.safeParse({
        baseVersionId: "v_3",
        itemId: "q_05",
        annotationsOverride: Array.from({ length: 13 }, (_, i) => ({
          x: 0.5,
          y: 0.5,
          text: `标注${String(i)}`,
        })),
      }).success,
    ).toBe(false);
  });

  it("figureRenderRequestSchema 校验最小/完整载荷并拒绝越界字段", () => {
    const minimal = figureRenderRequestSchema.parse({
      baseVersionId: "v_1",
      itemId: "q_01",
      spec: {
        templateId: "M01",
        a: 1,
        b: 0,
        c: 0,
        xMin: -4,
        xMax: 4,
      },
    });
    expect(minimal.spec.templateId).toBe("M01");
    expect(minimal.annotations).toBeUndefined();

    const full = figureRenderRequestSchema.parse({
      baseVersionId: "v_2",
      itemId: "q_02",
      spec: {
        templateId: "CUSTOM",
        subject: "chemistry",
        coordinateSystem: "canvas",
        primitives: [{ kind: "component", part: "beaker", x: 50, y: 40, label: "烧杯" }],
      },
      alt: "  实验烧杯示意图  ",
      legend: [{ symbol: "B", text: "烧杯" }],
      annotations: [{ x: 0.5, y: 0.15, text: "液面线", anchor: "middle" }],
    });
    expect(full.alt).toBe("实验烧杯示意图");
    expect(full.annotations).toHaveLength(1);

    expect(
      figureRenderRequestSchema.safeParse({
        baseVersionId: "v_1",
        itemId: "q_01",
      }).success,
    ).toBe(false);
    expect(
      figureRenderRequestSchema.safeParse({
        baseVersionId: "v_1",
        itemId: "q_01",
        spec: minimal.spec,
        annotations: Array.from({ length: 13 }, (_, i) => ({
          x: 0.5,
          y: 0.5,
          text: `注${String(i)}`,
        })),
      }).success,
    ).toBe(false);
  });

  it("figureRecipeUpsertRequestSchema 与配方响应/扩展 FigureGenerateResponse 契约完整", () => {
    const customSpec = customFigureSpecSchema.parse({
      templateId: "CUSTOM",
      subject: "physics",
      coordinateSystem: "canvas",
      primitives: [{ kind: "component", part: "prism", x: 50, y: 30, label: "三棱镜" }],
    });

    const upsert = figureRecipeUpsertRequestSchema.parse({
      assetId: "asset_101",
      templateVersion: "  svg-engine.v2  ",
      spec: customSpec,
      alt: "  光的色散三棱镜示意图  ",
      legend: [{ symbol: "P", text: "三棱镜" }],
      annotations: [{ x: 0.65, y: 0.3, text: "折射光束", anchor: "start", boxed: false }],
    });
    expect(upsert.templateVersion).toBe("svg-engine.v2");
    expect(upsert.alt).toBe("光的色散三棱镜示意图");

    expect(
      figureRecipeUpsertRequestSchema.safeParse({
        assetId: "",
        spec: customSpec,
        alt: "图",
        legend: [],
      }).success,
    ).toBe(false);
    expect(
      figureRecipeUpsertRequestSchema.safeParse({
        assetId: "asset_1",
        templateVersion: "   ",
        spec: customSpec,
        alt: "图",
        legend: [],
      }).success,
    ).toBe(false);

    const record: FigureRecipeRecord = {
      itemId: "q_08",
      assetId: upsert.assetId,
      templateId: "CUSTOM",
      templateVersion: FIGURE_ENGINE_VERSION,
      spec: customSpec,
      alt: upsert.alt,
      legend: upsert.legend,
      annotations: upsert.annotations ?? [],
      updatedAt: "2026-11-27T16:30:00.000Z",
    };
    const listResp: ListFigureRecipesResponse = { ok: true, recipes: [record] };
    const saveResp: SaveFigureRecipeResponse = { ok: true, recipe: record };
    const readyResp: FigureGenerateResponse = {
      ok: true,
      status: "ready",
      templateId: "CUSTOM",
      spec: customSpec,
      svg: "<svg></svg>",
      width: 480,
      height: 320,
      alt: upsert.alt,
      legend: upsert.legend,
      annotations: record.annotations,
      engineVersion: FIGURE_ENGINE_VERSION,
      warnings: [],
      cached: false,
      source: "deterministic",
      promptVersion: "fig-v2",
    };

    expect(listResp.recipes).toHaveLength(1);
    expect(saveResp.recipe.templateId).toBe("CUSTOM");
    expect(readyResp.status).toBe("ready");
    if (readyResp.status === "ready") {
      expect(readyResp.engineVersion).toBe(FIGURE_ENGINE_VERSION);
      expect(readyResp.annotations).toHaveLength(1);
    }
  });
});
