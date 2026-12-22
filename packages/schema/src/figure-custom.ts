import { z } from "zod";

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
