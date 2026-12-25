import { type FigureValidationError, repeatedFigureLabel } from "./figure-validation.ts";
import type { ParticleSpecies, FigureSpec } from "./figure.ts";
import { assertNever } from "./constants.ts";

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
    if (repeatedFigureLabel(seenSymbols, item.symbol)) {
      errors.push({
        code: "E_FIG_PARTICLE_DUPLICATE",
        path: `${fieldName}[${String(index)}].symbol`,
        message: `容器 ${fieldName} 中粒子符号 "${item.symbol}" 重复`,
        repair: "将相同粒子的数量合并到同一条目，确保同一容器内粒子 symbol 唯一",
      });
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

export function validateChemistryFigure(
  spec: Readonly<Extract<FigureSpec, { templateId: "C01" | "C02" | "C03" | "C04" | "C05" | "C06" | "C07" }>>,
  errors: FigureValidationError[],
): void {
  switch (spec.templateId) {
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

    default:
      return assertNever(spec);
  }
}
