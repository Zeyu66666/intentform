import type { FormItem, ScorableField, ScoredField } from "./types.ts";

/** 可自动判分的题型。问卷也可使用这些题型，是否带有答案仍须按表单类型校验。 */
export function isAutoGradedItem(item: FormItem): item is ScoredField {
  return (
    item.type === "single" ||
    item.type === "multi" ||
    item.type === "fill" ||
    item.type === "number"
  );
}

/**
 * 「结构上带 score 的题型」：自动判分四种 + **简答**。
 *
 * 省赛 R-01 之后简答也有分值，但它要人工批改，所以：
 * - 核算 `totalScore`、校验 `objectives` 引用、阻止 survey 带分值 → 用这个（`hasScore`）；
 * - 累加自动得分、要求"必须有 answer" → 用 `isAutoGradedItem`。
 * 两个概念混用一次，就会出现「简答必须有 answer」或「简答分值不算总分」这类错。
 */
export function hasScore(item: FormItem): item is ScorableField {
  return isAutoGradedItem(item) || item.type === "short";
}

/** 取值：没有分值的题按 0 计（survey 无分值语义；quiz 的简答允许不给分值）。 */
export function scoreOf(item: FormItem): number {
  return hasScore(item) ? (item.score ?? 0) : 0;
}

/** 整卷满分含简答题，待批部分在判分时另行统计。 */
export function totalItemScore(items: readonly FormItem[]): number {
  return items.reduce((total, item) => total + scoreOf(item), 0);
}
