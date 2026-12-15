/**
 * P50 AI 学科配图契约层：全量 24 类学科模板 Schema、元信息与学科语义校验（Zero third-party deps）。
 *
 * 覆盖《图像计划》§2 全部 24 类模板：
 * - 数学 M01–M08（8 类）
 * - 物理 P01–P09（9 类）
 * - 化学 C01–C07（7 类）
 *
 * 硬约束：
 * - 只依赖 `zod` 与同包常量，不接触 Node / 浏览器 API。
 * - 所有数值字段均带 `.finite()` 与显式安全区间，防止 `NaN`/`Infinity`/极端坐标破坏 SVG 渲染。
 * - 严格保留既有 `M01`、`M06`、`P03`、`P05` 字段名称与校验行为 100% 向后兼容。
 * - `validateFigureSpec` 使用穷举 `switch` + `assertNever`，新增模板漏分支会在编译期报错。
 */

import { z } from "zod";

import { assertNever, LIMITS } from "./constants.ts";
import { knownOpticalIndices, opticalConditions } from "./optical-conditions.ts";

/* --------------------------------- 模板清单与元信息 --------------------------------- */

export const FIGURE_TEMPLATE_IDS = [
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
] as const;

export type FigureTemplateId = (typeof FIGURE_TEMPLATE_IDS)[number];

export const FIGURE_CUSTOM_TEMPLATE_ID = "CUSTOM" as const;

export const FIGURE_ALL_TEMPLATE_IDS = [
  ...FIGURE_TEMPLATE_IDS,
  FIGURE_CUSTOM_TEMPLATE_ID,
] as const;

export type FigureAnyTemplateId = (typeof FIGURE_ALL_TEMPLATE_IDS)[number];

export const FIGURE_ENGINE_VERSION = "svg-engine.v6" as const;

export const FIGURE_SUBJECTS = ["math", "physics", "chemistry"] as const;

export type FigureSubject = (typeof FIGURE_SUBJECTS)[number];

export type FigureTemplateName = string;

export interface FigureTemplateMeta {
  readonly id: FigureTemplateId;
  readonly subject: FigureSubject;
  readonly name: FigureTemplateName;
}

export interface FigureAnyTemplateMeta {
  readonly id: FigureAnyTemplateId;
  readonly subject: FigureSubject;
  readonly name: FigureTemplateName;
}

export const FIGURE_TEMPLATE_META: Readonly<Record<FigureTemplateId, FigureTemplateMeta>> = {
  M01: { id: "M01", subject: "math", name: "二次函数图像" },
  M02: { id: "M02", subject: "math", name: "一次与分段函数" },
  M03: { id: "M03", subject: "math", name: "指数与对数" },
  M04: { id: "M04", subject: "math", name: "正弦与余弦" },
  M05: { id: "M05", subject: "math", name: "圆锥曲线" },
  M06: { id: "M06", subject: "math", name: "三角形与辅助线" },
  M07: { id: "M07", subject: "math", name: "圆与切线" },
  M08: { id: "M08", subject: "math", name: "立体几何线框" },
  P01: { id: "P01", subject: "physics", name: "基础串并联电路" },
  P02: { id: "P02", subject: "physics", name: "混联与测量电路" },
  P03: { id: "P03", subject: "physics", name: "斜面与受力分析" },
  P04: { id: "P04", subject: "physics", name: "杠杆与定滑轮" },
  P05: { id: "P05", subject: "physics", name: "薄透镜成像光路" },
  P06: { id: "P06", subject: "physics", name: "反射与折射" },
  P07: { id: "P07", subject: "physics", name: "运动图像" },
  P08: { id: "P08", subject: "physics", name: "磁场方向" },
  P09: { id: "P09", subject: "physics", name: "液体压强与浮力" },
  C01: { id: "C01", subject: "chemistry", name: "过滤装置" },
  C02: { id: "C02", subject: "chemistry", name: "蒸馏装置" },
  C03: { id: "C03", subject: "chemistry", name: "滴定装置" },
  C04: { id: "C04", subject: "chemistry", name: "气体收集装置" },
  C05: { id: "C05", subject: "chemistry", name: "基础分离与浓缩" },
  C06: { id: "C06", subject: "chemistry", name: "简单有机结构式" },
  C07: { id: "C07", subject: "chemistry", name: "离子与粒子示意" },
};

/** 模板 id 守卫（仅 24 类标准模板）。 */
export function isFigureTemplateId(value: unknown): value is FigureTemplateId {
  return (
    typeof value === "string" && (FIGURE_TEMPLATE_IDS as readonly string[]).includes(value)
  );
}

/** 模板 id 守卫（24 类标准模板 + CUSTOM 长尾原语）。 */
export function isFigureAnyTemplateId(value: unknown): value is FigureAnyTemplateId {
  return (
    typeof value === "string" && (FIGURE_ALL_TEMPLATE_IDS as readonly string[]).includes(value)
  );
}

/* ----------------------------------- 图例条目与图内标注 ----------------------------------- */

export const figureLegendItemSchema = z.object({
  symbol: z.string().trim().min(1).max(24),
  text: z.string().trim().min(1).max(80),
});

export type FigureLegendItem = z.infer<typeof figureLegendItemSchema>;

/** 图内坐标约束中文标注（P51）：归一化坐标 `[0.02, 0.98]`，避免贴边裁切。 */
export const figureAnnotationSchema = z.object({
  x: z.number().finite().min(0.02).max(0.98),
  y: z.number().finite().min(0.02).max(0.98),
  text: z.string().trim().min(1).max(24),
  anchor: z.enum(["start", "middle", "end"]).optional(),
  boxed: z.boolean().optional(),
});

export type FigureAnnotation = z.infer<typeof figureAnnotationSchema>;

/* --------------------------------- 数学 M01–M08 --------------------------------- */

/** M01：二次函数图像 `y = a x^2 + b x + c`。 */
export const m01FigureSpecSchema = z.object({
  templateId: z.literal("M01"),
  a: z.number().finite().min(-LIMITS.parabolaAMax).max(LIMITS.parabolaAMax),
  b: z.number().finite().min(-LIMITS.parabolaTermMax).max(LIMITS.parabolaTermMax),
  c: z.number().finite().min(-LIMITS.parabolaTermMax).max(LIMITS.parabolaTermMax),
  xMin: z.number().finite().min(-LIMITS.plotXMax).max(LIMITS.plotXMax),
  xMax: z.number().finite().min(-LIMITS.plotXMax).max(LIMITS.plotXMax),
  yMin: z.number().finite().min(-LIMITS.plotYMax).max(LIMITS.plotYMax).optional(),
  yMax: z.number().finite().min(-LIMITS.plotYMax).max(LIMITS.plotYMax).optional(),
  showAxisOfSymmetry: z.boolean().default(true),
  showVertex: z.boolean().default(true),
  showRoots: z.boolean().default(true),
  showYIntercept: z.boolean().default(false),
  /** 保留点与虚线，但不在图上直接写出待判断的坐标。 */
  showCoordinates: z.boolean().optional(),
  highlightPoints: z
    .array(
      z.object({
        label: z.string().trim().min(1).max(16),
        x: z.number().finite().min(-LIMITS.plotXMax).max(LIMITS.plotXMax),
        y: z.number().finite().min(-LIMITS.plotYMax).max(LIMITS.plotYMax),
      }),
    )
    .max(6)
    .optional(),
});

/** M02：一次与分段函数。 */
export const m02FigureSpecSchema = z.object({
  templateId: z.literal("M02"),
  segments: z
    .array(
      z.object({
        k: z.number().finite().min(-LIMITS.linearSlopeMax).max(LIMITS.linearSlopeMax),
        b: z.number().finite().min(-LIMITS.plotXMax).max(LIMITS.plotXMax),
        xStart: z.number().finite().min(-LIMITS.plotXMax).max(LIMITS.plotXMax),
        xEnd: z.number().finite().min(-LIMITS.plotXMax).max(LIMITS.plotXMax),
        // 无界端用绘图区最大范围参与裁剪，不将视口边缘画成函数端点。
        extendsLeft: z.boolean().optional(),
        extendsRight: z.boolean().optional(),
        startOpen: z.boolean().optional(),
        endOpen: z.boolean().optional(),
      }),
    )
    .min(1)
    .max(LIMITS.linearSegmentsMax),
  xMin: z.number().finite().min(-LIMITS.plotXMax).max(LIMITS.plotXMax),
  xMax: z.number().finite().min(-LIMITS.plotXMax).max(LIMITS.plotXMax),
  yMin: z.number().finite().min(-LIMITS.plotYMax).max(LIMITS.plotYMax).optional(),
  yMax: z.number().finite().min(-LIMITS.plotYMax).max(LIMITS.plotYMax).optional(),
  highlightPoints: z
    .array(
      z.object({
        label: z.string().trim().min(1).max(16),
        x: z.number().finite().min(-LIMITS.plotXMax).max(LIMITS.plotXMax),
        y: z.number().finite().min(-LIMITS.plotYMax).max(LIMITS.plotYMax),
      }),
    )
    .max(6)
    .optional(),
});

/** M03：指数与对数函数。 */
export const m03FigureSpecSchema = z.object({
  templateId: z.literal("M03"),
  curves: z
    .array(
      z.object({
        kind: z.enum(["exp", "log"]),
        base: z.number().finite().min(0.05).max(20),
        scale: z.number().finite().min(-10).max(10).optional(),
        shiftX: z.number().finite().min(-20).max(20).optional(),
        shiftY: z.number().finite().min(-20).max(20).optional(),
        label: z.string().trim().min(1).max(24).optional(),
      }),
    )
    .min(1)
    .max(3),
  xMin: z.number().finite().min(-20).max(20),
  xMax: z.number().finite().min(-20).max(20),
  yMin: z.number().finite().min(-50).max(50).optional(),
  yMax: z.number().finite().min(-50).max(50).optional(),
  showAsymptote: z.boolean().optional(),
  highlightPoints: z
    .array(
      z.object({
        label: z.string().trim().min(1).max(16),
        x: z.number().finite().min(-20).max(20),
        y: z.number().finite().min(-50).max(50),
      }),
    )
    .max(6)
    .optional(),
});

/** M04：正弦与余弦函数。 */
export const m04FigureSpecSchema = z.object({
  templateId: z.literal("M04"),
  waves: z
    .array(
      z.object({
        kind: z.enum(["sin", "cos"]),
        amplitude: z.number().finite().min(-10).max(10),
        omega: z.number().finite().min(0.1).max(10),
        phase: z.number().finite().min(-6.3).max(6.3).optional(),
        offset: z.number().finite().min(-10).max(10).optional(),
        label: z.string().trim().min(1).max(24).optional(),
      }),
    )
    .min(1)
    .max(2),
  xMin: z.number().finite().min(-25).max(25),
  xMax: z.number().finite().min(-25).max(25),
  piTicks: z.boolean().optional(),
  showExtrema: z.boolean().optional(),
});

/** M05：圆锥曲线（椭圆、双曲线、抛物线）。 */
export const m05FigureSpecSchema = z.object({
  templateId: z.literal("M05"),
  conicType: z.enum(["ellipse", "hyperbola", "parabola"]),
  orientation: z.enum(["horizontal", "vertical"]),
  a: z.number().finite().min(0.5).max(10),
  b: z.number().finite().min(0.5).max(10).optional(),
  p: z.number().finite().min(0.5).max(8).optional(),
  center: z
    .tuple([z.number().finite().min(-6).max(6), z.number().finite().min(-6).max(6)])
    .optional(),
  showFoci: z.boolean().optional(),
  showAsymptotes: z.boolean().optional(),
  showDirectrix: z.boolean().optional(),
  showVertices: z.boolean().optional(),
});

const triangleCoordSchema = z.number().finite().min(-12).max(12);
const trianglePointSchema = z.tuple([triangleCoordSchema, triangleCoordSchema]);

/** M06：三角形与辅助线。 */
export const m06FigureSpecSchema = z.object({
  templateId: z.literal("M06"),
  vertices: z.object({
    A: trianglePointSchema,
    B: trianglePointSchema,
    C: trianglePointSchema,
  }),
  labels: z
    .object({
      A: z.string().trim().min(1).max(4),
      B: z.string().trim().min(1).max(4),
      C: z.string().trim().min(1).max(4),
    })
    .optional(),
  auxiliaryLines: z
    .array(
      z.object({
        kind: z.enum([
          "altitude",
          "median",
          "angle_bisector",
          "perpendicular_bisector",
          "segment",
        ]),
        fromVertex: z.enum(["A", "B", "C"]),
        footLabel: z.string().trim().min(1).max(4).optional(),
        dashed: z.boolean().optional(),
      }),
    )
    .max(4)
    .optional(),
  rightAngleAt: z.enum(["A", "B", "C", "foot"]).optional(),
  sideLabels: z
    .object({
      AB: z.string().trim().min(1).max(12).optional(),
      BC: z.string().trim().min(1).max(12).optional(),
      CA: z.string().trim().min(1).max(12).optional(),
    })
    .optional(),
  angleLabels: z
    .array(
      z.object({
        vertex: z.enum(["A", "B", "C"]),
        text: z.string().trim().min(1).max(12),
      }),
    )
    .max(3)
    .optional(),
});

/** M07：圆与切线。 */
export const m07FigureSpecSchema = z.object({
  templateId: z.literal("M07"),
  radius: z.number().finite().min(1).max(8),
  centerLabel: z.string().trim().min(1).max(4).optional(),
  points: z
    .array(
      z.object({
        label: z.string().trim().min(1).max(4),
        angleDeg: z.number().finite().min(-360).max(360),
      }),
    )
    .min(1)
    .max(6),
  chords: z
    .array(z.tuple([z.string().trim().min(1).max(4), z.string().trim().min(1).max(4)]))
    .max(6)
    .optional(),
  tangents: z
    .array(
      z.object({
        atLabel: z.string().trim().min(1).max(4),
        length: z.number().finite().min(1).max(8).optional(),
        showRightAngle: z.boolean().optional(),
      }),
    )
    .max(3)
    .optional(),
  showCenter: z.boolean().optional(),
  showCentralAngle: z
    .tuple([z.string().trim().min(1).max(4), z.string().trim().min(1).max(4)])
    .optional(),
});

/** M08：立体几何线框。 */
export const m08FigureSpecSchema = z.object({
  templateId: z.literal("M08"),
  solidType: z.enum(["cuboid", "triangular_pyramid", "square_pyramid", "prism"]),
  dimensions: z
    .object({
      width: z.number().finite().min(1).max(10),
      depth: z.number().finite().min(1).max(10),
      height: z.number().finite().min(1).max(10),
    })
    .optional(),
  viewAzimuthDeg: z.number().finite().min(-80).max(80).optional(),
  viewElevationDeg: z.number().finite().min(10).max(60).optional(),
  vertexLabels: z.array(z.string().trim().min(1).max(4)).min(4).max(8).optional(),
  highlightEdges: z
    .array(z.tuple([z.string().trim().min(1).max(4), z.string().trim().min(1).max(4)]))
    .max(6)
    .optional(),
  auxSegments: z
    .array(
      z.object({
        from: z.string().trim().min(1).max(4),
        to: z.string().trim().min(1).max(4),
        dashed: z.boolean().optional(),
      }),
    )
    .max(4)
    .optional(),
  showHiddenDashed: z.boolean().optional(),
});

/* --------------------------------- 物理 P01–P09 --------------------------------- */

/** P01：基础串并联电路。 */
export const p01FigureSpecSchema = z.object({
  templateId: z.literal("P01"),
  topology: z.enum(["series", "parallel"]),
  components: z
    .array(
      z.object({
        kind: z.enum(["resistor", "bulb", "switch"]),
        label: z.string().trim().min(1).max(12),
        closed: z.boolean().optional(),
      }),
    )
    .min(1)
    .max(4),
  sourceLabel: z.string().trim().min(1).max(12).optional(),
  showSwitch: z.boolean().optional(),
  switchClosed: z.boolean().optional(),
  showCurrentArrow: z.boolean().optional(),
});

/** P02：混联与测量电路。 */
export const p02FigureSpecSchema = z.object({
  templateId: z.literal("P02"),
  variant: z.enum([
    "series_parallel",
    "volt_amp_internal",
    "volt_amp_external",
    "sliding_rheostat",
  ]),
  resistorLabels: z.array(z.string().trim().min(1).max(12)).min(1).max(3),
  showAmmeter: z.boolean().optional(),
  showVoltmeter: z.boolean().optional(),
  showRheostat: z.boolean().optional(),
  sourceLabel: z.string().trim().min(1).max(12).optional(),
  switchClosed: z.boolean().optional(),
  meterLabels: z
    .object({
      ammeter: z.string().trim().min(1).max(6).optional(),
      voltmeter: z.string().trim().min(1).max(6).optional(),
    })
    .optional(),
});

/** P03：斜面与受力分析。 */
export const p03FigureSpecSchema = z.object({
  templateId: z.literal("P03"),
  angleDeg: z.number().finite().min(10).max(70),
  blockLabel: z.string().trim().min(1).max(16).optional(),
  forces: z
    .array(
      z.object({
        label: z.string().trim().min(1).max(16),
        direction: z.enum([
          "down",
          "normal_up",
          "up_slope",
          "down_slope",
          "horizontal_right",
          "horizontal_left",
          "custom",
        ]),
        customAngleDeg: z.number().finite().min(-180).max(180).optional(),
        magnitude: z.number().finite().min(0.4).max(2.2).optional(),
        dashed: z.boolean().optional(),
      }),
    )
    .min(1)
    .max(6),
  showAngleLabel: z.boolean().optional(),
  showFrictionSurface: z.boolean().optional(),
  showAxes: z.boolean().optional(),
});

/** P04：杠杆与定滑轮。 */
export const p04FigureSpecSchema = z.object({
  templateId: z.literal("P04"),
  mechanism: z.enum(["lever", "fixed_pulley", "movable_pulley"]),
  leftArm: z.number().finite().min(0.5).max(10).optional(),
  rightArm: z.number().finite().min(0.5).max(10).optional(),
  leftForceLabel: z.string().trim().min(1).max(12).optional(),
  rightForceLabel: z.string().trim().min(1).max(12).optional(),
  fulcrumLabel: z.string().trim().min(1).max(6).optional(),
  tiltDeg: z.number().finite().min(-25).max(25).optional(),
  showArms: z.boolean().optional(),
  loadLabel: z.string().trim().min(1).max(12).optional(),
  pullAngleDeg: z.number().finite().min(0).max(90).optional(),
});

/** P05：薄透镜成像光路。 */
export const p05FigureSpecSchema = z.object({
  templateId: z.literal("P05"),
  lensType: z.enum(["convex", "concave"]),
  focalLength: z.number().finite().min(1).max(8),
  objectDistance: z.number().finite().min(0.4).max(20),
  objectHeight: z.number().finite().min(0.4).max(3),
  showRays: z.boolean().optional(),
  showFocalPoints: z.boolean().optional(),
  show2F: z.boolean().optional(),
  showImage: z.boolean().optional(),
  objectLabel: z.string().trim().min(1).max(12).optional(),
  imageLabel: z.string().trim().min(1).max(12).optional(),
});

/** P06：反射与折射。 */
export const p06FigureSpecSchema = z.object({
  templateId: z.literal("P06"),
  phenomenon: z.enum(["reflection", "refraction", "both"]),
  incidentAngleDeg: z.number().finite().min(5).max(85),
  n1: z.number().finite().min(1).max(2.5),
  n2: z.number().finite().min(1).max(2.5),
  medium1Label: z.string().trim().min(1).max(16).optional(),
  medium2Label: z.string().trim().min(1).max(16).optional(),
  showNormal: z.boolean().optional(),
  showAngles: z.boolean().optional(),
  /** 作图、求角度或判断是否全反射时只提供入射条件。旧图省略时保持原样。 */
  incidentOnly: z.boolean().optional(),
  hideIndices: z.boolean().optional(),
  /** 介质已知但缺少定量条件时，只示意折射方向。 */
  schematicRefraction: z.boolean().optional(),
  /** 只记教师补充条件对应的定量光路，不保存补充要求原文。修改任一参数后重新判断。 */
  suppliedRay: z.object({
    incidentAngleDeg:z.number().finite().min(5).max(85),
    n1:z.number().finite().min(1).max(2.5),
    n2:z.number().finite().min(1).max(2.5),
  }).optional(),
});

/** P07：运动图像（x-t / v-t）。 */
export const p07FigureSpecSchema = z.object({
  templateId: z.literal("P07"),
  graphType: z.enum(["x-t", "v-t"]),
  timeUnit: z.string().trim().min(1).max(8).optional(),
  valueUnit: z.string().trim().min(1).max(10).optional(),
  points: z
    .array(z.tuple([z.number().finite().min(0).max(LIMITS.motionTimeMax),
      z.number().finite().min(-LIMITS.motionValueMax).max(LIMITS.motionValueMax)]))
    .min(LIMITS.motionPointsMin)
    .max(LIMITS.motionPointsMax),
  seriesLabel: z.string().trim().min(1).max(16).optional(),
  showArea: z.boolean().optional(),
  annotateSegments: z.boolean().optional(),
});

/** P08：磁场方向。 */
export const p08FigureSpecSchema = z.object({
  templateId: z.literal("P08"),
  source: z.enum(["bar_magnet", "straight_wire", "solenoid"]),
  orientation: z.enum(["horizontal", "vertical"]).optional(),
  polarity: z.enum(["NS", "SN"]).optional(),
  currentDir: z.enum(["up", "down", "into", "out"]).optional(),
  showCompass: z.boolean().optional(),
  showFieldLines: z.boolean().optional(),
  hideFieldDirection: z.boolean().optional(),
});

/** P09：液体压强与浮力。 */
export const p09FigureSpecSchema = z.object({
  templateId: z.literal("P09"),
  liquidLabel: z.string().trim().min(1).max(16).optional(),
  liquidLevel: z.number().finite().min(0.3).max(0.9),
  objectState: z.enum(["floating", "suspended", "sinking", "submerged_tethered"]),
  objectLabel: z.string().trim().min(1).max(12).optional(),
  forces: z.array(z.enum(["G", "F_buoy", "N", "T"])).max(4).optional(),
  depthMarkers: z
    .array(
      z.object({
        label: z.string().trim().min(1).max(12),
        depthRatio: z.number().finite().min(0.05).max(0.98),
      }),
    )
    .max(4)
    .optional(),
});

/* --------------------------------- 化学 C01–C07 --------------------------------- */

/** C01：过滤装置。 */
export const c01FigureSpecSchema = z.object({
  templateId: z.literal("C01"),
  showStand: z.boolean().optional(),
  showGlassRod: z.boolean().optional(),
  liquidLevel: z.number().finite().min(0.2).max(0.85).optional(),
  labels: z
    .object({
      funnel: z.string().trim().min(1).max(12).optional(),
      rod: z.string().trim().min(1).max(12).optional(),
      beaker: z.string().trim().min(1).max(12).optional(),
      filterPaper: z.string().trim().min(1).max(12).optional(),
    })
    .optional(),
  showFlowArrow: z.boolean().optional(),
  allowErrorDemo: z.boolean().optional(),
});

/** C02：蒸馏装置。 */
export const c02FigureSpecSchema = z.object({
  templateId: z.literal("C02"),
  condenserFlow: z.enum(["bottom_in_top_out", "top_in_bottom_out"]),
  thermometerPosition: z.enum(["branch", "liquid"]),
  heatSource: z.enum(["alcohol_lamp", "burner", "water_bath"]).optional(),
  labels: z
    .object({
      flask: z.string().trim().min(1).max(12).optional(),
      thermometer: z.string().trim().min(1).max(12).optional(),
      condenser: z.string().trim().min(1).max(12).optional(),
      receiver: z.string().trim().min(1).max(12).optional(),
    })
    .optional(),
  allowErrorDemo: z.boolean().optional(),
});

/** C03：滴定装置。 */
export const c03FigureSpecSchema = z.object({
  templateId: z.literal("C03"),
  buretteType: z.enum(["acid", "alkali"]),
  titrantLabel: z.string().trim().min(1).max(16).optional(),
  analyteLabel: z.string().trim().min(1).max(16).optional(),
  readingMl: z.number().finite().min(0).max(50).optional(),
  showZoomScale: z.boolean().optional(),
  showMeniscus: z.boolean().optional(),
  showStand: z.boolean().optional(),
});

/** C04：气体收集装置。 */
export const c04FigureSpecSchema = z.object({
  templateId: z.literal("C04"),
  method: z.enum(["water_displacement", "upward_air", "downward_air"]),
  gasLabel: z.string().trim().min(1).max(12).optional(),
  tubeDepth: z.enum(["deep", "shallow"]).optional(),
  allowErrorDemo: z.boolean().optional(),
});

/** C05：基础分离与浓缩（分液漏斗 / 蒸发皿）。 */
export const c05FigureSpecSchema = z.object({
  templateId: z.literal("C05"),
  operation: z.enum(["separatory_funnel", "evaporation"]),
  upperLayerLabel: z.string().trim().min(1).max(16).optional(),
  lowerLayerLabel: z.string().trim().min(1).max(16).optional(),
  soluteLabel: z.string().trim().min(1).max(16).optional(),
  showGlassRod: z.boolean().optional(),
  showBurner: z.boolean().optional(),
});

/** C06：简单有机结构式。 */
export const c06FigureSpecSchema = z.object({
  templateId: z.literal("C06"),
  molecule: z.enum([
    "methane",
    "ethane",
    "ethene",
    "ethyne",
    "ethanol",
    "acetic_acid",
    "benzene",
    "acetaldehyde",
    "ethyl_acetate",
    "custom_chain",
  ]),
  showHydrogens: z.boolean().optional(),
  highlightGroup: z.string().trim().min(1).max(12).optional(),
  formulaLabel: z.string().trim().min(1).max(24).optional(),
  customCarbons: z.number().int().min(1).max(6).optional(),
  customFunctionalGroup: z.enum(["none", "oh", "cho", "cooh"]).optional(),
});

/** C07 离子/粒子物种定义。 */
export const particleSpeciesSchema = z.object({
  symbol: z.string().trim().min(1).max(12),
  charge: z.string().trim().min(1).max(6).optional(),
  count: z.number().int().min(1).max(8),
  style: z.enum(["circle_filled", "circle_open", "triangle", "square"]),
});

export type ParticleSpecies = z.infer<typeof particleSpeciesSchema>;

/** C07：离子与粒子示意。 */
export const c07FigureSpecSchema = z.object({
  templateId: z.literal("C07"),
  mode: z.enum(["solution", "reaction"]),
  species: z.array(particleSpeciesSchema).min(1).max(4),
  afterSpecies: z.array(particleSpeciesSchema).min(1).max(4).optional(),
  containerLabel: z.string().trim().min(1).max(16).optional(),
});

/* --------------------------------- 受约束长尾组合图 CUSTOM（P51） --------------------------------- */

export const CUSTOM_COMPONENT_PARTS = [
  "resistor",
  "bulb",
  "battery",
  "switch",
  "ammeter",
  "voltmeter",
  "convex_lens",
  "concave_lens",
  "mirror",
  "prism",
  "pulley",
  "spring",
  "beaker",
  "flask",
  "funnel",
  "burner",
  "test_tube",
  "gas_jar",
] as const;

export type CustomComponentPart = (typeof CUSTOM_COMPONENT_PARTS)[number];

/**
 * 长尾原语通用坐标：Zod 侧先挡住 NaN/Infinity 与极端数值，
 * 具体坐标系边界（`cartesian`: `[-100, 100]`、`canvas`: `[-15, 115] x [-15, 75]`）
 * 由 `validateFigureSpec` 结合 `coordinateSystem` 精确校验并返回 `E_FIG_CUSTOM_BOUNDS`。
 */
const customCoordSchema = z.number().finite().min(-200).max(200);
const customPointTupleSchema = z.tuple([customCoordSchema, customCoordSchema]);

export const customPointPrimitiveSchema = z.object({
  kind: z.literal("point"),
  x: customCoordSchema,
  y: customCoordSchema,
  label: z.string().trim().min(1).max(16).optional(),
  style: z.enum(["solid", "open"]).optional(),
});

export const customSegmentPrimitiveSchema = z.object({
  kind: z.literal("segment"),
  from: customPointTupleSchema,
  to: customPointTupleSchema,
  dashed: z.boolean().optional(),
  arrow: z.enum(["none", "end", "both"]).optional(),
  emphasize: z.boolean().optional(),
  label: z.string().trim().min(1).max(16).optional(),
});

export const customPolylinePrimitiveSchema = z.object({
  kind: z.literal("polyline"),
  points: z.array(customPointTupleSchema).min(2).max(24),
  closed: z.boolean().optional(),
  dashed: z.boolean().optional(),
  fill: z.enum(["none", "light", "hatch"]).optional(),
  label: z.string().trim().min(1).max(16).optional(),
});

export const customCirclePrimitiveSchema = z.object({
  kind: z.literal("circle"),
  cx: customCoordSchema,
  cy: customCoordSchema,
  r: z.number().finite().min(0.1).max(60),
  dashed: z.boolean().optional(),
  fill: z.enum(["none", "light"]).optional(),
  label: z.string().trim().min(1).max(16).optional(),
});

export const customArcPrimitiveSchema = z.object({
  kind: z.literal("arc"),
  cx: customCoordSchema,
  cy: customCoordSchema,
  r: z.number().finite().min(0.1).max(60),
  startDeg: z.number().finite().min(-360).max(360),
  endDeg: z.number().finite().min(-360).max(360),
  dashed: z.boolean().optional(),
  label: z.string().trim().min(1).max(16).optional(),
});

export const customCurvePrimitiveSchema = z.object({
  kind: z.literal("curve"),
  expr: z.enum(["poly2", "sin", "cos", "exp", "log", "reciprocal"]),
  a: z.number().finite().min(-20).max(20),
  b: z.number().finite().min(-20).max(20).optional(),
  c: z.number().finite().min(-20).max(20).optional(),
  xStart: z.number().finite().min(-50).max(50),
  xEnd: z.number().finite().min(-50).max(50),
  dashed: z.boolean().optional(),
  label: z.string().trim().min(1).max(20).optional(),
});

export const customRectPrimitiveSchema = z.object({
  kind: z.literal("rect"),
  x: customCoordSchema,
  y: customCoordSchema,
  width: z.number().finite().min(0.2).max(100),
  height: z.number().finite().min(0.2).max(60),
  rotateDeg: z.number().finite().min(-180).max(180).optional(),
  fill: z.enum(["none", "light", "hatch"]).optional(),
  dashed: z.boolean().optional(),
  label: z.string().trim().min(1).max(16).optional(),
});

export const customAngleMarkPrimitiveSchema = z.object({
  kind: z.literal("angle_mark"),
  vertex: customPointTupleSchema,
  arm1: customPointTupleSchema,
  arm2: customPointTupleSchema,
  rightAngle: z.boolean().optional(),
  label: z.string().trim().min(1).max(12).optional(),
});

export const customComponentPrimitiveSchema = z.object({
  kind: z.literal("component"),
  part: z.enum(CUSTOM_COMPONENT_PARTS),
  x: customCoordSchema,
  y: customCoordSchema,
  scale: z.number().finite().min(0.4).max(2.5).optional(),
  rotateDeg: z.number().finite().min(-180).max(180).optional(),
  label: z.string().trim().min(1).max(16).optional(),
});

export const customNotePrimitiveSchema = z.object({
  kind: z.literal("note"),
  x: customCoordSchema,
  y: customCoordSchema,
  text: z.string().trim().min(1).max(36),
  align: z.enum(["start", "middle", "end"]).optional(),
});

export const customPrimitiveSchema = z.discriminatedUnion("kind", [
  customPointPrimitiveSchema,
  customSegmentPrimitiveSchema,
  customPolylinePrimitiveSchema,
  customCirclePrimitiveSchema,
  customArcPrimitiveSchema,
  customCurvePrimitiveSchema,
  customRectPrimitiveSchema,
  customAngleMarkPrimitiveSchema,
  customComponentPrimitiveSchema,
  customNotePrimitiveSchema,
]);

export type CustomPrimitive = z.infer<typeof customPrimitiveSchema>;

/** CUSTOM：受约束长尾组合图（覆盖 24 类标准模板之外的数理化复合图示）。 */
export const customFigureSpecSchema = z.object({
  templateId: z.literal(FIGURE_CUSTOM_TEMPLATE_ID),
  subject: z.enum(FIGURE_SUBJECTS),
  title: z.string().trim().min(1).max(32).optional(),
  coordinateSystem: z.enum(["canvas", "cartesian"]),
  xMin: z.number().finite().min(-100).max(100).optional(),
  xMax: z.number().finite().min(-100).max(100).optional(),
  yMin: z.number().finite().min(-100).max(100).optional(),
  yMax: z.number().finite().min(-100).max(100).optional(),
  primitives: z.array(customPrimitiveSchema).min(1).max(40),
});

/* --------------------------------- 24 类 + CUSTOM 联合 Schema --------------------------------- */

export const figureSpecSchema = z.discriminatedUnion("templateId", [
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
  c01FigureSpecSchema,
  c02FigureSpecSchema,
  c03FigureSpecSchema,
  c04FigureSpecSchema,
  c05FigureSpecSchema,
  c06FigureSpecSchema,
  c07FigureSpecSchema,
  customFigureSpecSchema,
]);

export type M01FigureSpec = z.infer<typeof m01FigureSpecSchema>;
export type M02FigureSpec = z.infer<typeof m02FigureSpecSchema>;
export type M03FigureSpec = z.infer<typeof m03FigureSpecSchema>;
export type M04FigureSpec = z.infer<typeof m04FigureSpecSchema>;
export type M05FigureSpec = z.infer<typeof m05FigureSpecSchema>;
export type M06FigureSpec = z.infer<typeof m06FigureSpecSchema>;
export type M07FigureSpec = z.infer<typeof m07FigureSpecSchema>;
export type M08FigureSpec = z.infer<typeof m08FigureSpecSchema>;
export type P01FigureSpec = z.infer<typeof p01FigureSpecSchema>;
export type P02FigureSpec = z.infer<typeof p02FigureSpecSchema>;
export type P03FigureSpec = z.infer<typeof p03FigureSpecSchema>;
export type P04FigureSpec = z.infer<typeof p04FigureSpecSchema>;
export type P05FigureSpec = z.infer<typeof p05FigureSpecSchema>;
export type P06FigureSpec = z.infer<typeof p06FigureSpecSchema>;

/** 斯涅尔定律。临界时折射角为 90°，超过临界角才没有折射光线。 */
export function refractionAngle(
  conditions: Readonly<Pick<P06FigureSpec,"incidentAngleDeg"|"n1"|"n2">>,
): number | undefined {
  const sine = conditions.n1 * Math.sin(conditions.incidentAngleDeg * Math.PI / 180) / conditions.n2;
  // 只容纳浮点运算的末位误差，不能把接近临界角的实际折射当成全反射。
  const epsilon = Number.EPSILON * 8;
  if (sine > 1 + epsilon) return undefined;
  return sine >= 1 - epsilon ? 90 : Math.asin(sine) * 180 / Math.PI;
}

export type P07FigureSpec = z.infer<typeof p07FigureSpecSchema>;
export type P08FigureSpec = z.infer<typeof p08FigureSpecSchema>;
export type P09FigureSpec = z.infer<typeof p09FigureSpecSchema>;
export type C01FigureSpec = z.infer<typeof c01FigureSpecSchema>;
export type C02FigureSpec = z.infer<typeof c02FigureSpecSchema>;
export type C03FigureSpec = z.infer<typeof c03FigureSpecSchema>;
export type C04FigureSpec = z.infer<typeof c04FigureSpecSchema>;
export type C05FigureSpec = z.infer<typeof c05FigureSpecSchema>;
export type C06FigureSpec = z.infer<typeof c06FigureSpecSchema>;
export type C07FigureSpec = z.infer<typeof c07FigureSpecSchema>;
export type CustomFigureSpec = z.infer<typeof customFigureSpecSchema>;
export type FigureSpec = z.infer<typeof figureSpecSchema>;

/** 覆盖求顶点及其坐标题的默认展示，避免渲染器标记或模型文案给出答案。 */
export function protectQuadraticVertex(stem: string, spec: Readonly<FigureSpec>):
  | { readonly spec: M01FigureSpec; readonly alt: string; readonly legend: readonly []; readonly annotations: readonly [] }
  | undefined {
  if (spec.templateId !== "M01") return undefined;
  const asksForVertex =
    /(?:求|写出|确定|找出)(?:该|这个|此|其|二次函数|抛物线|函数|图像|图象|的|\s){0,12}顶点/u.test(stem) ||
    /顶点(?:的?[横纵]?坐标)?\s*(?:是|为)?\s*(?:[？?（(_＿]|$)/u.test(stem.trim());
  const asksForFeature =
    /(?:求|判断|写出|确定|计算|找出|回答|试问|给出|选择|填出)[^。；！？]{0,48}(?:对称轴|顶点|最[大小]值|最值|零点|[实方]根|交点|截距|开口方向|公共点)/u.test(stem) ||
    /(?:对称轴|顶点|最[大小]值|最值|零点|实根|交点|截距|开口方向|公共点)(?:的?(?:坐标|个数|方程|横坐标|纵坐标))?\s*(?:是|为|有|等于|在|经过|是多少|是什么)?\s*(?:[？?（(_＿]|$)/u.test(stem.trim());
  if (!asksForVertex && !asksForFeature) return undefined;
  return {
    spec: { ...spec, showCoordinates: false, showVertex: false, showAxisOfSymmetry: false, showRoots: false, showYIntercept: false, highlightPoints: [] },
    alt: "二次函数在坐标系中的图像",
    legend: [],
    annotations: [],
  };
}

interface ProtectedFigure {
  readonly spec: FigureSpec;
  readonly alt: string;
  readonly legend: readonly [];
  readonly annotations: readonly [];
}

export function asksRefractiveIndex(stem: string): boolean {
  const text = stem.normalize("NFKC").replace(/[\s$]/gu,"");
  return /(?:计算|求|判断|确定|比较|推断|写出|估算)[^，。；]{0,20}(?:折射率|光密|光疏)|折射率(?:之?比)?(?:是|为|等于)?(?:多少|几|哪|[?？_(])|(?:求|计算)(?:出)?n_?\{?[12]\}?($|[。？?,，])/u.test(text);
}

/** 提取、重绘、读取配方和采用共用。图例与替代文字也仅描述已知条件。 */
export function protectFigureAnswer(stem: string, spec: Readonly<FigureSpec>, intent?: string): ProtectedFigure | undefined {
  const quadratic = protectQuadraticVertex(stem, spec);
  if (quadratic) return quadratic;
  const question = /下列|正确的是|错误的是|判断|求出|求其|求(?:值域|定义域|零点|交点|函数值|最[大小]值|斜率|截距|参数|[a-zA-Z])|计算|说明|分析|多少|哪[个项]|[?？_＿]|填空|[（(]\s*[）)]/u.test(stem);
  const hide = (safe: FigureSpec, alt: string): ProtectedFigure => ({
    spec: safe, alt, legend: [], annotations: [],
  });
  if (spec.templateId === "M02" && question) {
    return hide({ ...spec, highlightPoints: [] }, spec.segments.length === 1 ? "一次函数图像" : "分段函数图像");
  }
  if (spec.templateId === "M01" && question) {
    return hide({ ...spec, showCoordinates: false, highlightPoints: [],
      showVertex: spec.showVertex && /标[出记示明].{0,10}顶点|顶点.{0,6}标记/u.test(stem),
      showAxisOfSymmetry: spec.showAxisOfSymmetry && /虚线.{0,12}对称轴|标[出示明].{0,10}对称轴/u.test(stem),
      showRoots: spec.showRoots && /标[出示明][^，。；]{0,26}(?:零点|实根|[xX]\s*\$?\s*轴的?交点)/u.test(stem),
      showYIntercept: Boolean(spec.showYIntercept) &&
        /标[出示明][^，。；]{0,30}(?:纵截距|[yY]\s*\$?\s*轴的?交点)/u.test(stem),
    }, "二次函数在坐标系中的图像");
  }
  if (spec.templateId === "P07" && (question || /求|加速度|路程|运动性质/u.test(stem))) {
    return hide({ ...spec, showArea: false, annotateSegments: false,
      seriesLabel: spec.graphType === "v-t" ? "v(t)" : "x(t)" },
      spec.graphType === "v-t" ? "直线运动的速度时间图像" : "直线运动的位置时间图像");
  }
  if (spec.templateId === "P01" && /电流.{0,8}方向|判断电流|标出电流/u.test(stem) && question) {
    return hide({ ...spec, showCurrentArrow: false }, "电路连接示意图");
  }
  if (spec.templateId === "P06") {
    const asksIndex = asksRefractiveIndex(stem);
    const task = stem.normalize("NFKC").replace(/[\s$]/gu,"");
    const predicts = /(?:求|计算|确定|判断|写出|画出|作出|补画|比较|说明)[^,。;]{0,20}(?:反射角|折射角|临界角|全反射|反射光线|折射光线|出射光线)|(?:是否|会不会|能否|有没有)[^,。;]{0,12}(?:射入|射出|全反射|发生折射|折射光)|(?:反射角|折射角|临界角|全反射)(?:是|为|等于|有)?(?:多少|几|哪|[?？_＿（(])|全反射(?:吗|么|与否)|发生(?:什么|哪种|何种)(?:光学)?现象|(?:补全|补画|完成)(?:下图中的?|图中的?)?光路|若有(?:反射|折射)光线.{0,6}画出/u.test(task);
    const asksIncident = /(?:求|计算|确定)[^,。;]{0,10}入射角|入射角(?:是|为)?(?:多少|几|[?_(])/u.test(task);
    const data = opticalConditions(stem);
    const unknown = !knownOpticalIndices(data);
    // 题面只给出介质名称时，不把用于示意方向的参考值当作学生已知条件。
    const supplied = intent ? opticalConditions(stem,intent) : undefined;
    const { suppliedRay: previous, ...base } = spec;
    const incomplete = unknown && (data.incidentAngleDeg !== undefined || supplied?.incidentAngleDeg !== undefined ||
      previous !== undefined || spec.schematicRefraction === true);
    // 第一次生成时仅从已核对的绘图要求确认条件。重绘时对照上次的数值，不能只信一个开关。
    const exact = intent !== undefined
      ? supplied && !supplied.conflict && supplied.incidentAngleDeg !== undefined &&
        (knownOpticalIndices(supplied) || supplied.refractedAngleDeg !== undefined)
      : previous && previous.incidentAngleDeg === spec.incidentAngleDeg && previous.n1 === spec.n1 && previous.n2 === spec.n2;
    const illustrative = incomplete && !exact && data.refractedAngleDeg === undefined &&
      spec.phenomenon !== "reflection" && !asksIndex && !asksIncident;
    // 从玻璃或水射向空气，未说明是否有折射光时，不用参考值判断临界角的哪一侧。
    const uncertain = /^(?:玻璃|水)$/u.test(data.medium1Label ?? "") &&
      /^(?:空气|真空)$/u.test(data.medium2Label ?? "") && !/折射(?!率)/u.test(task);
    const incidentOnly = predicts || spec.incidentOnly ||
      (illustrative && (uncertain || (refractionAngle(spec) ?? 90) >= 90));
    const schematic = illustrative && !incidentOnly;
    const hideIndices = asksIndex || incomplete || ((incidentOnly || asksIncident) && unknown);
    if (incidentOnly || hideIndices || asksIncident) return hide({
      ...base,
      ...(exact && incomplete && !incidentOnly && !asksIncident && !asksIndex && {
        suppliedRay:{incidentAngleDeg:spec.incidentAngleDeg,n1:spec.n1,n2:spec.n2},
      }),
      ...(incidentOnly && {incidentOnly:true}),
      ...(hideIndices && {hideIndices:true}),
      ...(schematic && {schematicRefraction:true}),
      ...(asksIncident && {showAngles:false}),
    }, incidentOnly ? "光线射向两种介质的分界面" :
      schematic ? "光线在两种介质分界面处的折射方向示意图" : "光线在两种介质分界面处的光路图");
  }
  if (spec.templateId === "P05" && /求.{0,12}像距|像距.{0,6}(?:多少|[?？_＿])|判断.{0,8}(?:成像|像的性质|实像|虚像)|成(?:什么|怎样的|何种)像|成(?:的)?是实像还是虚像/u.test(stem)) {
    return hide({ ...spec, showImage: false, showRays: false }, "物体与透镜位置示意图");
  }
  if (spec.templateId === "P08" && question && /磁[场感].{0,8}方向|判断磁极/u.test(stem)) {
    return hide({ ...spec, hideFieldDirection: true, showCompass: false }, "磁场示意图");
  }
  return undefined;
}

/** 统一读取任意模板（24 类标准模板或 CUSTOM）的元信息。 */
export function figureTemplateMetaOf(
  specOrId: Readonly<FigureSpec> | FigureAnyTemplateId,
  fallbackSubject: FigureSubject = "math",
): FigureAnyTemplateMeta {
  if (typeof specOrId === "string") {
    if (specOrId === FIGURE_CUSTOM_TEMPLATE_ID) {
      return {
        id: FIGURE_CUSTOM_TEMPLATE_ID,
        subject: fallbackSubject,
        name: "自定义组合图",
      };
    }
    return FIGURE_TEMPLATE_META[specOrId];
  }
  if (specOrId.templateId === FIGURE_CUSTOM_TEMPLATE_ID) {
    return {
      id: FIGURE_CUSTOM_TEMPLATE_ID,
      subject: specOrId.subject,
      name: "自定义组合图",
    };
  }
  return FIGURE_TEMPLATE_META[specOrId.templateId];
}

/* --------------------------------- 学科语义规则校验 --------------------------------- */

export const FIGURE_ERROR_CODES = [
  "E_FIG_QUADRATIC_A_ZERO",
  "E_FIG_X_RANGE",
  "E_FIG_Y_RANGE",
  "E_FIG_VERTEX_OUT_OF_VIEW",
  "E_FIG_SEGMENT_INVALID",
  "E_FIG_EXPONENT_LOG_BASE",
  "E_FIG_TRIG_INVALID",
  "E_FIG_CONIC_PARAMS",
  "E_FIG_DEGENERATE_TRIANGLE",
  "E_FIG_CIRCLE_REF",
  "E_FIG_SOLID_LABELS",
  "E_FIG_CIRCUIT_TOPOLOGY",
  "E_FIG_CUSTOM_FORCE_ANGLE",
  "E_FIG_DUPLICATE_FORCE_LABEL",
  "E_FIG_LEVER_ARMS",
  "E_FIG_OPTICS_AT_FOCUS",
  "E_FIG_TOTAL_INTERNAL_REFLECTION",
  "E_FIG_MOTION_TIME_ORDER",
  "E_FIG_MAGNETIC_PARAMS",
  "E_FIG_FLUID_DUPLICATE",
  "E_FIG_FILTER_NO_ROD",
  "E_FIG_DISTILL_THERMOMETER",
  "E_FIG_DISTILL_CONDENSER",
  "E_FIG_TITRATION_READING",
  "E_FIG_GAS_TUBE_DEPTH",
  "E_FIG_SEPARATION_LAYERS",
  "E_FIG_ORGANIC_CHAIN",
  "E_FIG_PARTICLE_REACTION",
  "E_FIG_PARTICLE_DUPLICATE",
  "E_FIG_PARTICLE_COUNT",
  "E_FIG_CUSTOM_BOUNDS",
  "E_FIG_CUSTOM_PRIMITIVE",
] as const;

export type FigureErrorCode = (typeof FIGURE_ERROR_CODES)[number];

export interface FigureValidationError {
  readonly code: FigureErrorCode;
  readonly path: string;
  readonly message: string;
  readonly repair: string;
}

export type FigureValidationResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly errors: readonly FigureValidationError[] };

/** 归一化标签：去除空白并保留大小写（物理/化学中 `f` 摩擦力与 `F` 拉力等大小写语义不同）。 */
function normalizeLabelKey(label: string): string {
  return label.replace(/\s+/gu, "");
}

/** 校验 C07 单个容器中的粒子物种（去重 + 单箱总数上限 24）。 */
function validateParticleContainer(
  items: readonly ParticleSpecies[],
  fieldName: "species" | "afterSpecies",
  errors: FigureValidationError[],
): void {
  const seenSymbols = new Set<string>();
  let totalCount = 0;

  for (let index = 0; index < items.length; index += 1) {
    const item = items[index];
    if (item === undefined) continue;

    totalCount += item.count;
    const key = normalizeLabelKey(item.symbol);
    if (seenSymbols.has(key)) {
      errors.push({
        code: "E_FIG_PARTICLE_DUPLICATE",
        path: `${fieldName}[${String(index)}].symbol`,
        message: `容器 ${fieldName} 中粒子符号 "${item.symbol}" 重复`,
        repair: "将相同粒子的数量合并到同一条目，确保同一容器内粒子 symbol 唯一",
      });
    } else {
      seenSymbols.add(key);
    }
  }

  if (totalCount > 24) {
    errors.push({
      code: "E_FIG_PARTICLE_COUNT",
      path: fieldName,
      message: `容器 ${fieldName} 内粒子总数 ${String(totalCount)} 超过单箱上限 24`,
      repair: "按比例缩减各粒子 count，使单个容器内粒子总数不超过 24",
    });
  }
}

interface CustomPointCheck {
  readonly path: string;
  readonly x: number;
  readonly y: number;
}

/** 收集单条 CUSTOM 原语需要校验坐标系边界的顶点/圆心坐标（穷举覆盖 10 类原语）。 */
function collectCustomPrimitivePoints(
  prim: Readonly<CustomPrimitive>,
  basePath: string,
): readonly CustomPointCheck[] {
  switch (prim.kind) {
    case "point":
    case "rect":
    case "component":
    case "note":
      return [{ path: basePath, x: prim.x, y: prim.y }];
    case "segment":
      return [
        { path: `${basePath}.from`, x: prim.from[0], y: prim.from[1] },
        { path: `${basePath}.to`, x: prim.to[0], y: prim.to[1] },
      ];
    case "polyline":
      return prim.points.map((pt, ptIdx) => ({
        path: `${basePath}.points[${String(ptIdx)}]`,
        x: pt[0],
        y: pt[1],
      }));
    case "circle":
    case "arc":
      return [{ path: basePath, x: prim.cx, y: prim.cy }];
    case "angle_mark":
      return [
        { path: `${basePath}.vertex`, x: prim.vertex[0], y: prim.vertex[1] },
        { path: `${basePath}.arm1`, x: prim.arm1[0], y: prim.arm1[1] },
        { path: `${basePath}.arm2`, x: prim.arm2[0], y: prim.arm2[1] },
      ];
    case "curve":
      return [];
    default:
      return assertNever(prim);
  }
}

/** 校验 CUSTOM 受约束长尾组合图的坐标系边界与逐原语退化约束。 */
function validateCustomFigureSpec(
  spec: Readonly<CustomFigureSpec>,
  errors: FigureValidationError[],
): void {
  const xMinBound = spec.coordinateSystem === "canvas" ? -15 : -100;
  const xMaxBound = spec.coordinateSystem === "canvas" ? 115 : 100;
  const yMinBound = spec.coordinateSystem === "canvas" ? -15 : -100;
  const yMaxBound = spec.coordinateSystem === "canvas" ? 75 : 100;

  if (spec.coordinateSystem === "cartesian") {
    if (spec.xMin === undefined || spec.xMax === undefined || spec.xMin >= spec.xMax) {
      errors.push({
        code: "E_FIG_CUSTOM_BOUNDS",
        path: "xMax",
        message: "cartesian 坐标系必须提供满足 xMin < xMax 的横轴视口范围",
        repair: "在 [-100, 100] 内显式提供 xMin 与 xMax，且使 xMin < xMax",
      });
    } else if (spec.xMax - spec.xMin < 0.5) {
      errors.push({
        code: "E_FIG_CUSTOM_BOUNDS",
        path: "xMax",
        message: "CUSTOM cartesian 坐标系 x 轴跨度过小（< 0.5）",
        repair: "调整 xMin 与 xMax，使横轴视口跨度 xMax - xMin 至少为 0.5",
      });
    }
    if (spec.yMin === undefined || spec.yMax === undefined || spec.yMin >= spec.yMax) {
      errors.push({
        code: "E_FIG_CUSTOM_BOUNDS",
        path: "yMax",
        message: "cartesian 坐标系必须提供满足 yMin < yMax 的纵轴视口范围",
        repair: "在 [-100, 100] 内显式提供 yMin 与 yMax，且使 yMin < yMax",
      });
    } else if (spec.yMax - spec.yMin < 0.5) {
      errors.push({
        code: "E_FIG_CUSTOM_BOUNDS",
        path: "yMax",
        message: "CUSTOM cartesian 坐标系 y 轴跨度过小（< 0.5）",
        repair: "调整 yMin 与 yMax，使纵轴视口跨度 yMax - yMin 至少为 0.5",
      });
    }
  }

  for (let index = 0; index < spec.primitives.length; index += 1) {
    const prim = spec.primitives[index];
    if (prim === undefined) continue;
    const basePath = `primitives[${String(index)}]`;

    const pts = collectCustomPrimitivePoints(prim, basePath);
    for (const pt of pts) {
      if (pt.x < xMinBound || pt.x > xMaxBound || pt.y < yMinBound || pt.y > yMaxBound) {
        errors.push({
          code: "E_FIG_CUSTOM_BOUNDS",
          path: pt.path,
          message: `${spec.coordinateSystem} 坐标系下坐标 (${String(pt.x)}, ${String(pt.y)}) 超出允许边界 [${String(xMinBound)}, ${String(xMaxBound)}] × [${String(yMinBound)}, ${String(yMaxBound)}]`,
          repair: `将该原语坐标调整至 [${String(xMinBound)}, ${String(xMaxBound)}] × [${String(yMinBound)}, ${String(yMaxBound)}] 范围内`,
        });
      }
    }

    switch (prim.kind) {
      case "segment": {
        const dist = Math.hypot(prim.to[0] - prim.from[0], prim.to[1] - prim.from[1]);
        if (dist < 1e-4) {
          errors.push({
            code: "E_FIG_CUSTOM_PRIMITIVE",
            path: basePath,
            message: `线段起终点距离 ${dist.toExponential(2)} 过小（需 >= 1e-4），线段退化为点`,
            repair: "拉开 segment 的 from 与 to 坐标，使两点距离不小于 1e-4",
          });
        }
        break;
      }

      case "curve": {
        if (prim.xStart >= prim.xEnd) {
          errors.push({
            code: "E_FIG_CUSTOM_PRIMITIVE",
            path: `${basePath}.xEnd`,
            message: `曲线区间 [${String(prim.xStart)}, ${String(prim.xEnd)}] 无效，需满足 xStart < xEnd`,
            repair: "调整曲线的 xStart 与 xEnd，使 xEnd 严格大于 xStart",
          });
        }
        if (prim.expr === "log") {
          if (prim.xEnd <= 0.05) {
            errors.push({
              code: "E_FIG_CUSTOM_PRIMITIVE",
              path: `${basePath}.xEnd`,
              message: `对数曲线区间上限 xEnd=${String(prim.xEnd)} 需大于 0.05 以保证定义域有效`,
              repair: "增大对数曲线的 xEnd 至大于 0.05",
            });
          }
        } else if (Math.abs(prim.a) < 0.05) {
          errors.push({
            code: "E_FIG_CUSTOM_PRIMITIVE",
            path: `${basePath}.a`,
            message: `曲线系数 a=${String(prim.a)} 过接近 0（|a| < 0.05），图像退化`,
            repair: "将曲线主系数 a 调整为绝对值不小于 0.05 的非零实数",
          });
        }
        break;
      }

      case "angle_mark": {
        const d1 = Math.hypot(prim.arm1[0] - prim.vertex[0], prim.arm1[1] - prim.vertex[1]);
        const d2 = Math.hypot(prim.arm2[0] - prim.vertex[0], prim.arm2[1] - prim.vertex[1]);
        if (d1 < 1e-4) {
          errors.push({
            code: "E_FIG_CUSTOM_PRIMITIVE",
            path: `${basePath}.arm1`,
            message: "角标记第一条边端点 arm1 与顶点 vertex 重合（距离 < 1e-4）",
            repair: "确保 arm1 与 vertex 距离不小于 1e-4",
          });
        }
        if (d2 < 1e-4) {
          errors.push({
            code: "E_FIG_CUSTOM_PRIMITIVE",
            path: `${basePath}.arm2`,
            message: "角标记第二条边端点 arm2 与顶点 vertex 重合（距离 < 1e-4）",
            repair: "确保 arm2 与 vertex 距离不小于 1e-4",
          });
        }
        break;
      }

      case "point":
      case "polyline":
      case "circle":
      case "arc":
      case "rect":
      case "component":
      case "note":
        break;

      default:
        return assertNever(prim);
    }
  }
}

/**
 * 校验配图模板参数的学科自洽性（纯函数）。
 *
 * 结构边界由 Zod 负责，这里检查跨字段的几何/物理/化学有效性与可读性约束，
 * 返回可供修复环或教师直接操作的 `code`/`path`/`message`/`repair`。
 */
export function validateFigureSpec(spec: Readonly<FigureSpec>): FigureValidationResult {
  const errors: FigureValidationError[] = [];

  switch (spec.templateId) {
    case "M01": {
      const aTooSmall = Math.abs(spec.a) < 0.05;
      if (aTooSmall) {
        errors.push({
          code: "E_FIG_QUADRATIC_A_ZERO",
          path: "a",
          message: `二次项系数 a=${String(spec.a)} 过小（|a| < 0.05），图像退化为近似直线`,
          repair: "将系数 a 调整为绝对值不小于 0.05 的非零实数",
        });
      }

      const xSpan = spec.xMax - spec.xMin;
      const xRangeInvalid = spec.xMin >= spec.xMax || xSpan < 1;
      if (xRangeInvalid) {
        errors.push({
          code: "E_FIG_X_RANGE",
          path: "xMax",
          message: `横轴范围 [${String(spec.xMin)}, ${String(spec.xMax)}] 无效，需满足 xMax - xMin >= 1`,
          repair: "调整 xMin 与 xMax，使 xMax 严格大于 xMin 且跨度至少为 1",
        });
      }

      if (spec.yMin !== undefined && spec.yMax !== undefined && spec.yMin >= spec.yMax) {
        errors.push({
          code: "E_FIG_Y_RANGE",
          path: "yMax",
          message: `纵轴范围 [${String(spec.yMin)}, ${String(spec.yMax)}] 无效，需满足 yMin < yMax`,
          repair: "调整 yMin 与 yMax，使 yMax 严格大于 yMin，或省略以自动计算",
        });
      }

      if (!aTooSmall && !xRangeInvalid) {
        const vertexX = -spec.b / (2 * spec.a);
        const minAllowed = spec.xMin - 2 * xSpan;
        const maxAllowed = spec.xMax + 2 * xSpan;
        if (vertexX < minAllowed || vertexX > maxAllowed) {
          errors.push({
            code: "E_FIG_VERTEX_OUT_OF_VIEW",
            path: "xMin",
            message: `抛物线顶点横坐标 x=${vertexX.toFixed(2)} 严重偏离可视窗口 [${String(spec.xMin)}, ${String(spec.xMax)}]`,
            repair: "围绕顶点横坐标 -b/(2a) 调整 xMin 与 xMax，使顶点位于视口附近",
          });
        }
      }
      break;
    }

    case "M02": {
      if (spec.xMin >= spec.xMax) {
        errors.push({
          code: "E_FIG_X_RANGE",
          path: "xMax",
          message: `横轴范围 [${String(spec.xMin)}, ${String(spec.xMax)}] 无效，需满足 xMin < xMax`,
          repair: "调整 xMin 与 xMax，使 xMax 严格大于 xMin",
        });
      }

      if (spec.yMin !== undefined && spec.yMax !== undefined && spec.yMin >= spec.yMax) {
        errors.push({
          code: "E_FIG_Y_RANGE",
          path: "yMax",
          message: `纵轴范围 [${String(spec.yMin)}, ${String(spec.yMax)}] 无效，需满足 yMin < yMax`,
          repair: "调整 yMin 与 yMax，使 yMax 严格大于 yMin，或省略以自动计算",
        });
      }

      const validSegments: { readonly index: number; readonly xStart: number; readonly xEnd: number }[] = [];
      for (let index = 0; index < spec.segments.length; index += 1) {
        const seg = spec.segments[index];
        if (seg === undefined) continue;
        if ((seg.extendsLeft && (seg.xStart !== -LIMITS.plotXMax || seg.startOpen)) ||
          (seg.extendsRight && (seg.xEnd !== LIMITS.plotXMax || seg.endOpen))) {
          errors.push({
            code: "E_FIG_SEGMENT_INVALID",
            path: `segments[${String(index)}]`,
            message: "无界方向不应再指定有限端点",
            repair: "延伸到坐标上限并关闭该端点的空心标记，或改为有限线段",
          });
        }
        if (seg.xStart >= seg.xEnd) {
          errors.push({
            code: "E_FIG_SEGMENT_INVALID",
            path: `segments[${String(index)}]`,
            message: `分段区间 [${String(seg.xStart)}, ${String(seg.xEnd)}] 无效，需满足 xStart < xEnd`,
            repair: "确保每一段的 xEnd 严格大于 xStart",
          });
        } else {
          validSegments.push({ index, xStart: seg.xStart, xEnd: seg.xEnd });
        }
      }

      validSegments.sort((a, b) => a.xStart - b.xStart || a.xEnd - b.xEnd);
      for (let i = 1; i < validSegments.length; i += 1) {
        const prev = validSegments[i - 1];
        const cur = validSegments[i];
        if (!prev || !cur) continue;
        const left = spec.segments[prev.index];
        const right = spec.segments[cur.index];
        if (left && right && prev.xEnd === cur.xStart && !left.endOpen && !right.startOpen &&
            Math.abs((left.k - right.k) * cur.xStart + (left.b - right.b)) > 1e-9) {
          errors.push({
            code: "E_FIG_SEGMENT_INVALID",
            path: `segments[${String(cur.index)}].startOpen`,
            message: "同一个自变量对应两个不同的函数值，分段端点不能同时闭合",
            repair: "根据题干将左段右端点或右段左端点改为空心，或校对端点的函数值",
          });
        }
        if (prev.xEnd > cur.xStart) {
          errors.push({
            code: "E_FIG_SEGMENT_INVALID",
            path: `segments[${String(cur.index)}]`,
            message: `分段区间 [${String(prev.xStart)}, ${String(prev.xEnd)}] 与 [${String(cur.xStart)}, ${String(cur.xEnd)}] 重叠`,
            repair: "调整各分段定义域端点，使相邻区间不重叠（prev.xEnd <= cur.xStart）",
          });
        }
      }
      break;
    }

    case "M03": {
      if (spec.xMin >= spec.xMax) {
        errors.push({
          code: "E_FIG_X_RANGE",
          path: "xMax",
          message: `横轴范围 [${String(spec.xMin)}, ${String(spec.xMax)}] 无效，需满足 xMin < xMax`,
          repair: "调整 xMin 与 xMax，使 xMax 严格大于 xMin",
        });
      }

      if (spec.yMin !== undefined && spec.yMax !== undefined && spec.yMin >= spec.yMax) {
        errors.push({
          code: "E_FIG_Y_RANGE",
          path: "yMax",
          message: `纵轴范围 [${String(spec.yMin)}, ${String(spec.yMax)}] 无效，需满足 yMin < yMax`,
          repair: "调整 yMin 与 yMax，使 yMax 严格大于 yMin，或省略以自动计算",
        });
      }

      for (let index = 0; index < spec.curves.length; index += 1) {
        const curve = spec.curves[index];
        if (curve === undefined) continue;

        if (Math.abs(curve.base - 1) < 0.05) {
          errors.push({
            code: "E_FIG_EXPONENT_LOG_BASE",
            path: `curves[${String(index)}].base`,
            message: `底数 base=${String(curve.base)} 过接近 1（|base - 1| < 0.05），无法构成有效指数/对数函数`,
            repair: "将底数调整为满足 base > 0 且 |base - 1| >= 0.05（例如 2、0.5 或 e≈2.718）",
          });
        }

        const shiftX = curve.shiftX ?? 0;
        if (curve.kind === "log" && spec.xMax <= shiftX + 0.05) {
          errors.push({
            code: "E_FIG_EXPONENT_LOG_BASE",
            path: `curves[${String(index)}].shiftX`,
            message: `对数函数定义域要求 x > ${String(shiftX)}，但当前视口上限 xMax=${String(spec.xMax)} 不在定义域内`,
            repair: "增大 xMax 或减小 shiftX，使 xMax > shiftX + 0.05",
          });
        }

        if (curve.scale !== undefined && Math.abs(curve.scale) < 0.05) {
          errors.push({
            code: "E_FIG_EXPONENT_LOG_BASE",
            path: `curves[${String(index)}].scale`,
            message: `缩放系数 scale=${String(curve.scale)} 过接近 0（|scale| < 0.05），曲线退化为常数线`,
            repair: "省略 scale 或将其设为绝对值不小于 0.05 的非零实数",
          });
        }
      }
      break;
    }

    case "M04": {
      if (spec.xMax - spec.xMin < 1) {
        errors.push({
          code: "E_FIG_X_RANGE",
          path: "xMax",
          message: `横轴范围 [${String(spec.xMin)}, ${String(spec.xMax)}] 无效，需满足 xMax - xMin >= 1`,
          repair: "调整 xMin 与 xMax，使 xMax - xMin 至少为 1",
        });
      }

      for (let index = 0; index < spec.waves.length; index += 1) {
        const wave = spec.waves[index];
        if (wave === undefined) continue;
        if (Math.abs(wave.amplitude) < 0.1) {
          errors.push({
            code: "E_FIG_TRIG_INVALID",
            path: `waves[${String(index)}].amplitude`,
            message: `三角函数振幅 amplitude=${String(wave.amplitude)} 过小（|amplitude| < 0.1），图像退化为水平线`,
            repair: "将 amplitude 调整为绝对值不小于 0.1 的非零实数",
          });
        }
      }
      break;
    }

    case "M05": {
      if (spec.conicType === "parabola") {
        if (spec.p === undefined || spec.p <= 0) {
          errors.push({
            code: "E_FIG_CONIC_PARAMS",
            path: "p",
            message: "抛物线模板必须提供正焦准距参数 p",
            repair: "补充区间 [0.5, 8] 内的焦准距参数 p",
          });
        }
      } else if (spec.b === undefined || spec.b <= 0) {
        errors.push({
          code: "E_FIG_CONIC_PARAMS",
          path: "b",
          message: `${spec.conicType === "ellipse" ? "椭圆" : "双曲线"}模板必须提供正半轴参数 b`,
          repair: "补充区间 [0.5, 10] 内的半轴参数 b",
        });
      }
      break;
    }

    case "M06": {
      const { A, B, C } = spec.vertices;
      const ab = Math.hypot(B[0] - A[0], B[1] - A[1]);
      const bc = Math.hypot(C[0] - B[0], C[1] - B[1]);
      const ca = Math.hypot(A[0] - C[0], A[1] - C[1]);
      const area =
        0.5 * Math.abs((B[0] - A[0]) * (C[1] - A[1]) - (B[1] - A[1]) * (C[0] - A[0]));

      if (area < 0.25 || ab < 0.5 || bc < 0.5 || ca < 0.5) {
        errors.push({
          code: "E_FIG_DEGENERATE_TRIANGLE",
          path: "vertices",
          message: `三角形退化或过窄（面积=${area.toFixed(3)}，边长=${ab.toFixed(2)}/${bc.toFixed(2)}/${ca.toFixed(2)}）`,
          repair: "调整顶点 A/B/C 坐标，确保三点不共线、面积 >= 0.25 且三边长均 >= 0.5",
        });
      }
      break;
    }

    case "M07": {
      const pointLabels = new Set<string>();
      for (let index = 0; index < spec.points.length; index += 1) {
        const pt = spec.points[index];
        if (pt === undefined) continue;
        if (pointLabels.has(pt.label)) {
          errors.push({
            code: "E_FIG_CIRCLE_REF",
            path: `points[${String(index)}].label`,
            message: `圆上点标签 "${pt.label}" 重复`,
            repair: "为圆上各点指定互不重复的标签（例如 A、B、C、P）",
          });
        } else {
          pointLabels.add(pt.label);
        }
      }

      if (spec.chords !== undefined) {
        for (let index = 0; index < spec.chords.length; index += 1) {
          const chord = spec.chords[index];
          if (chord === undefined) continue;
          const [p1, p2] = chord;
          if (p1 === p2) {
            errors.push({
              code: "E_FIG_CIRCLE_REF",
              path: `chords[${String(index)}]`,
              message: `弦的两端点不能为同一点 "${p1}"`,
              repair: "指定两个不同的圆上点标签组成弦",
            });
          } else if (!pointLabels.has(p1) || !pointLabels.has(p2)) {
            errors.push({
              code: "E_FIG_CIRCLE_REF",
              path: `chords[${String(index)}]`,
              message: `弦 ["${p1}", "${p2}"] 引用了未在 points 中声明的点`,
              repair: "确保弦的两个端点标签均已在 points 列表中定义",
            });
          }
        }
      }

      if (spec.tangents !== undefined) {
        for (let index = 0; index < spec.tangents.length; index += 1) {
          const tangent = spec.tangents[index];
          if (tangent === undefined) continue;
          if (!pointLabels.has(tangent.atLabel)) {
            errors.push({
              code: "E_FIG_CIRCLE_REF",
              path: `tangents[${String(index)}].atLabel`,
              message: `切线切点 "${tangent.atLabel}" 未在 points 中声明`,
              repair: "将切点 atLabel 设为 points 列表中已有的点标签",
            });
          }
        }
      }

      if (spec.showCentralAngle !== undefined) {
        const [p1, p2] = spec.showCentralAngle;
        if (p1 === p2 || !pointLabels.has(p1) || !pointLabels.has(p2)) {
          errors.push({
            code: "E_FIG_CIRCLE_REF",
            path: "showCentralAngle",
            message: `圆心角引用 ["${p1}", "${p2}"] 无效，需为 points 中两个不同的点`,
            repair: "指定 points 中两个互异的点标签作为圆心角端点",
          });
        }
      }
      break;
    }

    case "M08": {
      if (spec.vertexLabels !== undefined) {
        const seen = new Set<string>();
        for (let index = 0; index < spec.vertexLabels.length; index += 1) {
          const label = spec.vertexLabels[index];
          if (label === undefined) continue;
          const key = normalizeLabelKey(label);
          if (seen.has(key)) {
            errors.push({
              code: "E_FIG_SOLID_LABELS",
              path: `vertexLabels[${String(index)}]`,
              message: `立体几何顶点标签 "${label}" 重复`,
              repair: "为每个顶点指定互不重复的标签（例如 A、B、C、D、A1、B1、C1、D1）",
            });
          } else {
            seen.add(key);
          }
        }
      }
      break;
    }

    case "P01": {
      const seenLabels = new Set<string>();
      for (let index = 0; index < spec.components.length; index += 1) {
        const comp = spec.components[index];
        if (comp === undefined) continue;
        const key = normalizeLabelKey(comp.label);
        if (seenLabels.has(key)) {
          errors.push({
            code: "E_FIG_CIRCUIT_TOPOLOGY",
            path: `components[${String(index)}].label`,
            message: `电路器件标签 "${comp.label}" 重复`,
            repair: "为每个器件指定互不重复的标签（例如 R1、R2 或 L1、L2）",
          });
        } else {
          seenLabels.add(key);
        }
      }

      if (spec.topology === "parallel" && spec.components.length < 2) {
        errors.push({
          code: "E_FIG_CIRCUIT_TOPOLOGY",
          path: "components",
          message: "并联电路至少需要 2 个支路器件",
          repair: "补充至少 2 个器件，或将 topology 改为 series",
        });
      }
      break;
    }

    case "P02": {
      const seenLabels = new Set<string>();
      for (let index = 0; index < spec.resistorLabels.length; index += 1) {
        const label = spec.resistorLabels[index];
        if (label === undefined) continue;
        const key = normalizeLabelKey(label);
        if (seenLabels.has(key)) {
          errors.push({
            code: "E_FIG_CIRCUIT_TOPOLOGY",
            path: `resistorLabels[${String(index)}]`,
            message: `电阻标签 "${label}" 重复`,
            repair: "为各电阻指定互不重复的标签（例如 R1、R2、R3）",
          });
        } else {
          seenLabels.add(key);
        }
      }

      if (spec.variant === "series_parallel" && spec.resistorLabels.length < 2) {
        errors.push({
          code: "E_FIG_CIRCUIT_TOPOLOGY",
          path: "resistorLabels",
          message: "混联电路（series_parallel）至少需要 2 个电阻标签",
          repair: "在 resistorLabels 中提供至少 2 个互不重复的电阻标签",
        });
      }
      break;
    }

    case "P03": {
      const seenLabels = new Set<string>();
      for (let index = 0; index < spec.forces.length; index += 1) {
        const force = spec.forces[index];
        if (force === undefined) continue;

        if (force.direction === "custom" && force.customAngleDeg === undefined) {
          errors.push({
            code: "E_FIG_CUSTOM_FORCE_ANGLE",
            path: `forces[${String(index)}].customAngleDeg`,
            message: `受力 "${force.label}" 使用了 custom 方向但未提供 customAngleDeg`,
            repair: "为 direction=\"custom\" 的力补充 [-180, 180] 范围内的 customAngleDeg，或改用内置方向",
          });
        }

        const key = normalizeLabelKey(force.label);
        if (seenLabels.has(key)) {
          errors.push({
            code: "E_FIG_DUPLICATE_FORCE_LABEL",
            path: `forces[${String(index)}].label`,
            message: `受力标签 "${force.label}" 重复`,
            repair: "为每个受力指定互不重复的标签（例如 F_1、F_2 或 G、N、f）",
          });
        } else {
          seenLabels.add(key);
        }
      }
      break;
    }

    case "P04": {
      if (spec.mechanism === "lever") {
        if (spec.leftArm === undefined || spec.leftArm <= 0) {
          errors.push({
            code: "E_FIG_LEVER_ARMS",
            path: "leftArm",
            message: "杠杆模板必须提供正的左侧力臂长度 leftArm",
            repair: "补充区间 [0.5, 10] 内的 leftArm 与 rightArm",
          });
        }
        if (spec.rightArm === undefined || spec.rightArm <= 0) {
          errors.push({
            code: "E_FIG_LEVER_ARMS",
            path: "rightArm",
            message: "杠杆模板必须提供正的右侧力臂长度 rightArm",
            repair: "补充区间 [0.5, 10] 内的 leftArm 与 rightArm",
          });
        }
      }
      break;
    }

    case "P05": {
      if (
        spec.lensType === "convex" &&
        spec.showImage !== false &&
        Math.abs(spec.objectDistance - spec.focalLength) < 0.05
      ) {
        errors.push({
          code: "E_FIG_OPTICS_AT_FOCUS",
          path: "objectDistance",
          message: `凸透镜物距 u=${String(spec.objectDistance)} 位于焦点 f=${String(spec.focalLength)} 处，不形成有限实/虚像`,
          repair: "调整 objectDistance 避开焦距 f（|u - f| >= 0.05），或显式设置 showImage: false 以展示一倍焦距平行光",
        });
      }
      break;
    }

    case "P06": {
      if (!spec.incidentOnly && spec.phenomenon === "refraction" && refractionAngle(spec) === undefined) {
        errors.push({
          code: "E_FIG_TOTAL_INTERNAL_REFLECTION",
          path: "incidentAngleDeg",
          message: `入射角 ${String(spec.incidentAngleDeg)}° 在 n1=${String(spec.n1)} -> n2=${String(spec.n2)} 条件下已发生全反射，不存在折射光线`,
          repair: "保持入射角和两侧折射率不变，改用 phenomenon=both 表示全反射。若题目明确要求折射光线则请教师核对条件",
        });
      }
      break;
    }

    case "P07": {
      for (let index = 1; index < spec.points.length; index += 1) {
        const prev = spec.points[index - 1];
        const cur = spec.points[index];
        if (prev !== undefined && cur !== undefined && cur[0] <= prev[0]) {
          errors.push({
            code: "E_FIG_MOTION_TIME_ORDER",
            path: `points[${String(index)}][0]`,
            message: `时刻点 t[${String(index)}]=${String(cur[0])} 未严格大于前一点 t[${String(index - 1)}]=${String(prev[0])}`,
            repair: "按时间严格递增顺序排列 points，确保每一点的横坐标 t 严格大于前一点",
          });
        }
      }
      break;
    }

    case "P08": {
      if (spec.source === "straight_wire" && spec.currentDir === undefined) {
        errors.push({
          code: "E_FIG_MAGNETIC_PARAMS",
          path: "currentDir",
          message: "通电直导线（straight_wire）必须指定电流方向 currentDir",
          repair: "补充 currentDir（up / down / into / out 之一）",
        });
      }
      break;
    }

    case "P09": {
      if (spec.forces !== undefined) {
        const seenForces = new Set<string>();
        for (let index = 0; index < spec.forces.length; index += 1) {
          const force = spec.forces[index];
          if (force === undefined) continue;
          if (seenForces.has(force)) {
            errors.push({
              code: "E_FIG_FLUID_DUPLICATE",
              path: `forces[${String(index)}]`,
              message: `浮力/受力项 "${force}" 重复`,
              repair: "移除 forces 中重复的力符号（G / F_buoy / N / T 各最多出现一次）",
            });
          } else {
            seenForces.add(force);
          }
        }
      }

      if (spec.depthMarkers !== undefined) {
        const seenMarkers = new Set<string>();
        for (let index = 0; index < spec.depthMarkers.length; index += 1) {
          const marker = spec.depthMarkers[index];
          if (marker === undefined) continue;
          const key = normalizeLabelKey(marker.label);
          if (seenMarkers.has(key)) {
            errors.push({
              code: "E_FIG_FLUID_DUPLICATE",
              path: `depthMarkers[${String(index)}].label`,
              message: `深度标尺标签 "${marker.label}" 重复`,
              repair: "为每个深度标尺指定互不重复的标签（例如 A、B 或 h1、h2）",
            });
          } else {
            seenMarkers.add(key);
          }
        }
      }
      break;
    }

    case "C01": {
      if (spec.allowErrorDemo !== true && spec.showGlassRod === false) {
        errors.push({
          code: "E_FIG_FILTER_NO_ROD",
          path: "showGlassRod",
          message: "标准过滤装置不可缺少玻璃棒引流（showGlassRod 为 false）",
          repair: "将 showGlassRod 设为 true/省略，或若用于纠错题演示请显式设置 allowErrorDemo: true",
        });
      }
      break;
    }

    case "C02": {
      if (spec.allowErrorDemo !== true) {
        if (spec.thermometerPosition === "liquid") {
          errors.push({
            code: "E_FIG_DISTILL_THERMOMETER",
            path: "thermometerPosition",
            message: "标准蒸馏装置温度计水银球应位于蒸馏烧瓶支管口（branch），而非插入液面（liquid）",
            repair: "将 thermometerPosition 设为 \"branch\"，或若用于纠错题请显式设置 allowErrorDemo: true",
          });
        }
        if (spec.condenserFlow === "top_in_bottom_out") {
          errors.push({
            code: "E_FIG_DISTILL_CONDENSER",
            path: "condenserFlow",
            message: "标准蒸馏装置冷凝水应遵循下进上出（bottom_in_top_out），而非上进下出",
            repair: "将 condenserFlow 设为 \"bottom_in_top_out\"，或若用于纠错题请显式设置 allowErrorDemo: true",
          });
        }
      }
      break;
    }

    case "C03": {
      if (spec.showZoomScale === true && spec.readingMl === undefined) {
        errors.push({
          code: "E_FIG_TITRATION_READING",
          path: "readingMl",
          message: "开启滴定管放大刻度（showZoomScale: true）时必须提供 readingMl 读数",
          repair: "补充 [0, 50] 范围内的 readingMl，或关闭 showZoomScale",
        });
      }
      break;
    }

    case "C04": {
      if (
        spec.allowErrorDemo !== true &&
        (spec.method === "upward_air" || spec.method === "downward_air") &&
        spec.tubeDepth === "shallow"
      ) {
        errors.push({
          code: "E_FIG_GAS_TUBE_DEPTH",
          path: "tubeDepth",
          message: "排空气法收集气体时导气管必须伸至集气瓶底部（deep），不可过浅（shallow）",
          repair: "将 tubeDepth 设为 \"deep\"，或若用于纠错题请显式设置 allowErrorDemo: true",
        });
      }
      break;
    }

    case "C05": {
      if (
        spec.operation === "separatory_funnel" &&
        spec.upperLayerLabel !== undefined &&
        spec.lowerLayerLabel !== undefined &&
        spec.upperLayerLabel === spec.lowerLayerLabel
      ) {
        errors.push({
          code: "E_FIG_SEPARATION_LAYERS",
          path: "lowerLayerLabel",
          message: `分液装置上下层液体标签相同（均为 "${spec.upperLayerLabel}"），无法区分两相`,
          repair: "为 upperLayerLabel 与 lowerLayerLabel 指定不同的液体名称（例如 有机层 / 水层）",
        });
      }
      break;
    }

    case "C06": {
      if (spec.molecule === "custom_chain" && spec.customCarbons === undefined) {
        errors.push({
          code: "E_FIG_ORGANIC_CHAIN",
          path: "customCarbons",
          message: "自定义碳链（custom_chain）必须指定碳原子数 customCarbons",
          repair: "补充 1 至 6 之间的整数 customCarbons，或改用内置分子枚举值",
        });
      }
      break;
    }

    case "C07": {
      if (
        spec.mode === "reaction" &&
        (spec.afterSpecies === undefined || spec.afterSpecies.length === 0)
      ) {
        errors.push({
          code: "E_FIG_PARTICLE_REACTION",
          path: "afterSpecies",
          message: "反应前后粒子示意（mode: \"reaction\"）必须提供反应后的 afterSpecies 列表",
          repair: "补充非空的 afterSpecies 粒子列表，或将 mode 改为 \"solution\"",
        });
      }

      validateParticleContainer(spec.species, "species", errors);
      if (spec.afterSpecies !== undefined) {
        validateParticleContainer(spec.afterSpecies, "afterSpecies", errors);
      }
      break;
    }

    case "CUSTOM": {
      validateCustomFigureSpec(spec, errors);
      break;
    }

    default:
      return assertNever(spec);
  }

  return errors.length === 0 ? { ok: true } : { ok: false, errors };
}
