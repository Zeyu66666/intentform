import type { P06FigureSpec, FigureSpec } from "./figure.ts";
import { assertNever } from "./constants.ts";
import { type FigureValidationError, repeatedFigureLabel } from "./figure-validation.ts";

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

export function validatePhysicsFigure(
  spec: Readonly<Extract<FigureSpec, { templateId: "P01" | "P02" | "P03" | "P04" | "P05" | "P06" | "P07" | "P08" | "P09" }>>,
  errors: FigureValidationError[],
): void {
  switch (spec.templateId) {
    case "P01": {
      const seenLabels = new Set<string>();
      for (let index = 0; index < spec.components.length; index += 1) {
        const comp = spec.components[index];
        if (comp === undefined) continue;
        if (repeatedFigureLabel(seenLabels, comp.label)) {
          errors.push({
            code: "E_FIG_CIRCUIT_TOPOLOGY",
            path: `components[${String(index)}].label`,
            message: `电路器件标签 "${comp.label}" 重复`,
            repair: "为每个器件指定互不重复的标签（例如 R1、R2 或 L1、L2）",
          });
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
        if (repeatedFigureLabel(seenLabels, label)) {
          errors.push({
            code: "E_FIG_CIRCUIT_TOPOLOGY",
            path: `resistorLabels[${String(index)}]`,
            message: `电阻标签 "${label}" 重复`,
            repair: "为各电阻指定互不重复的标签（例如 R1、R2、R3）",
          });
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

        if (repeatedFigureLabel(seenLabels, force.label)) {
          errors.push({
            code: "E_FIG_DUPLICATE_FORCE_LABEL",
            path: `forces[${String(index)}].label`,
            message: `受力标签 "${force.label}" 重复`,
            repair: "为每个受力指定互不重复的标签（例如 F_1、F_2 或 G、N、f）",
          });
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
          if (repeatedFigureLabel(seenMarkers, marker.label)) {
            errors.push({
              code: "E_FIG_FLUID_DUPLICATE",
              path: `depthMarkers[${String(index)}].label`,
              message: `深度标尺标签 "${marker.label}" 重复`,
              repair: "为每个深度标尺指定互不重复的标签（例如 A、B 或 h1、h2）",
            });
          }
        }
      }
      break;
    }

    default:
      return assertNever(spec);
  }
}
