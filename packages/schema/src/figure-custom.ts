import { z } from "zod";
import { FIGURE_CUSTOM_TEMPLATE_ID, FIGURE_SUBJECTS } from "./figure-templates.ts";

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
export const customCoordSchema = z.number().finite().min(-200).max(200);
export const customPointTupleSchema = z.tuple([customCoordSchema, customCoordSchema]);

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
export type CustomFigureSpec = z.infer<typeof customFigureSpecSchema>;
