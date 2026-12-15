import { LIMITS, type ChoiceOption } from "@intentform/schema";

/** 当前输入不完整时不应省略覆盖值，否则会按旧版本的题干或选项绘图。 */
export function figureInputIssue(stem: string, options?: readonly ChoiceOption[] | null): string | null {
  if (!stem.trim()) return "请先填写题干。";
  if (stem.trim().length > LIMITS.titleMax) return "请先缩短题干。";
  if (!options) return null;
  const texts = options.map(option => option.text.trim());
  if (texts.length < LIMITS.optionsMin || texts.length > LIMITS.optionsMax ||
      texts.some(text => !text || text.length > LIMITS.optionTextMax)) return "请先补全选项，并检查选项长度。";
  if (new Set(texts).size !== texts.length) return "有重复的选项，请先修改。";
  return null;
}
