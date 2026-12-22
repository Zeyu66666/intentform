import { type FigureValidationError, repeatedFigureLabel } from "./figure-validation.ts";
import type { ParticleSpecies } from "./figure.ts";

/** 校验 C07 单个容器中的粒子物种（去重 + 单箱总数上限 24）。 */
export function validateParticleContainer(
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
