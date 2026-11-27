/**
 * P49 AI 学科配图契约层：首批 4 类主题模板 Schema、元信息与学科语义校验（Zero third-party deps）。
 *
 * 硬约束：
 * - 只依赖 `zod` 与同包常量，不接触 Node / 浏览器 API。
 * - 所有数值字段均带 `.finite()` 与显式安全区间，防止 `NaN`/`Infinity`/极端坐标破坏 SVG 渲染。
 * - `validateFigureSpec` 使用穷举 `switch` + `assertNever`，新增模板漏分支会在编译期报错。
 */

import { z } from "zod";

import { assertNever } from "./constants.ts";

/* --------------------------------- 模板清单与元信息 --------------------------------- */

export const FIGURE_TEMPLATE_IDS = ["M01", "M06", "P03", "P05"] as const;

export type FigureTemplateId = (typeof FIGURE_TEMPLATE_IDS)[number];

export type FigureSubject = "math" | "physics";

export type FigureTemplateName =
  | "二次函数图像"
  | "三角形与辅助线"
  | "斜面与受力分析"
  | "薄透镜成像光路";

export interface FigureTemplateMeta {
  readonly id: FigureTemplateId;
  readonly subject: FigureSubject;
  readonly name: FigureTemplateName;
}

export const FIGURE_TEMPLATE_META: Readonly<Record<FigureTemplateId, FigureTemplateMeta>> = {
  M01: { id: "M01", subject: "math", name: "二次函数图像" },
  M06: { id: "M06", subject: "math", name: "三角形与辅助线" },
  P03: { id: "P03", subject: "physics", name: "斜面与受力分析" },
  P05: { id: "P05", subject: "physics", name: "薄透镜成像光路" },
};

/** 模板 id 守卫。 */
export function isFigureTemplateId(value: unknown): value is FigureTemplateId {
  return (
    typeof value === "string" && (FIGURE_TEMPLATE_IDS as readonly string[]).includes(value)
  );
}

/* ----------------------------------- 图例条目 ----------------------------------- */

export const figureLegendItemSchema = z.object({
  symbol: z.string().trim().min(1).max(24),
  text: z.string().trim().min(1).max(80),
});

export type FigureLegendItem = z.infer<typeof figureLegendItemSchema>;

/* --------------------------------- 四类模板 Schema --------------------------------- */

/** M01：二次函数图像 `y = a x^2 + b x + c`。 */
export const m01FigureSpecSchema = z.object({
  templateId: z.literal("M01"),
  a: z.number().finite().min(-10).max(10),
  b: z.number().finite().min(-20).max(20),
  c: z.number().finite().min(-20).max(20),
  xMin: z.number().finite().min(-50).max(50),
  xMax: z.number().finite().min(-50).max(50),
  yMin: z.number().finite().min(-200).max(200).optional(),
  yMax: z.number().finite().min(-200).max(200).optional(),
  showAxisOfSymmetry: z.boolean().default(true),
  showVertex: z.boolean().default(true),
  showRoots: z.boolean().default(true),
  showYIntercept: z.boolean().default(false),
  highlightPoints: z
    .array(
      z.object({
        label: z.string().trim().min(1).max(16),
        x: z.number().finite().min(-50).max(50),
        y: z.number().finite().min(-200).max(200),
      }),
    )
    .max(6)
    .optional(),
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

export const figureSpecSchema = z.discriminatedUnion("templateId", [
  m01FigureSpecSchema,
  m06FigureSpecSchema,
  p03FigureSpecSchema,
  p05FigureSpecSchema,
]);

export type M01FigureSpec = z.infer<typeof m01FigureSpecSchema>;
export type M06FigureSpec = z.infer<typeof m06FigureSpecSchema>;
export type P03FigureSpec = z.infer<typeof p03FigureSpecSchema>;
export type P05FigureSpec = z.infer<typeof p05FigureSpecSchema>;
export type FigureSpec = z.infer<typeof figureSpecSchema>;

/* --------------------------------- 学科语义规则校验 --------------------------------- */

export const FIGURE_ERROR_CODES = [
  "E_FIG_QUADRATIC_A_ZERO",
  "E_FIG_X_RANGE",
  "E_FIG_Y_RANGE",
  "E_FIG_VERTEX_OUT_OF_VIEW",
  "E_FIG_DEGENERATE_TRIANGLE",
  "E_FIG_CUSTOM_FORCE_ANGLE",
  "E_FIG_DUPLICATE_FORCE_LABEL",
  "E_FIG_OPTICS_AT_FOCUS",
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

/** 归一化受力标签：去除空白并保留大小写（物理中 `f` 摩擦力与 `F` 拉力为不同物理量）。 */
function normalizeForceLabelKey(label: string): string {
  return label.replace(/\s+/gu, "");
}

/**
 * 校验配图模板参数的学科自洽性（纯函数）。
 *
 * 结构边界由 Zod 负责，这里检查跨字段的几何/物理有效性与可读性约束，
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

        const key = normalizeForceLabelKey(force.label);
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

    default:
      return assertNever(spec);
  }

  return errors.length === 0 ? { ok: true } : { ok: false, errors };
}
