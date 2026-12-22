import { assertNever, LIMITS } from "./constants.ts";
import type { FigureValidationError } from "./figure-validation.ts";
import type { FigureSpec } from "./figure.ts";

export function validateMathFigure(
  spec: Readonly<Extract<FigureSpec, { templateId: "M01" | "M02" }>>,
  errors: FigureValidationError[],
): void {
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

    default:
      return assertNever(spec);
  }
}
