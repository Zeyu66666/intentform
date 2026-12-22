import { assertNever } from "./constants.ts";
import type { FigureValidationError } from "./figure-validation.ts";
import type { CustomPrimitive, CustomFigureSpec } from "./figure-custom.ts";

interface CustomPointCheck {
  readonly path: string;
  readonly x: number;
  readonly y: number;
}

/** 收集单条 CUSTOM 原语需要校验坐标系边界的顶点/圆心坐标（穷举覆盖 10 类原语）。 */
export function collectCustomPrimitivePoints(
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

export function checkCustomViewport(
  spec: Readonly<CustomFigureSpec>,
  errors: FigureValidationError[],
): void {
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
}
