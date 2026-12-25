import { assertNever } from "./constants.ts";
import type { FigureValidationError } from "./figure-validation.ts";
import type { CustomPrimitive, CustomFigureSpec } from "./figure-custom.ts";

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

function checkCustomViewport(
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

/** 校验 CUSTOM 受约束长尾组合图的坐标系边界与逐原语退化约束。 */
export function validateCustomFigureSpec(
  spec: Readonly<CustomFigureSpec>,
  errors: FigureValidationError[],
): void {
  const xMinBound = spec.coordinateSystem === "canvas" ? -15 : -100;
  const xMaxBound = spec.coordinateSystem === "canvas" ? 115 : 100;
  const yMinBound = spec.coordinateSystem === "canvas" ? -15 : -100;
  const yMaxBound = spec.coordinateSystem === "canvas" ? 75 : 100;

  checkCustomViewport(spec, errors);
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
