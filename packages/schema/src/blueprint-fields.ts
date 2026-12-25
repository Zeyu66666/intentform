import { FIELD_TYPES, type FieldType } from "./constants.ts";
import type { FormItem } from "./types.ts";

/**
 * 可配额题型：量表没有 `knowledgePoint` 字段，配额对它永远无法兑现；
 * 分节不是题目。其余五种是唯二能同时表达「知识点」和「题型」的载体。
 */
export const QUOTA_TYPES = ["single", "multi", "fill", "number", "short"] as const;

export type QuotaType = (typeof QUOTA_TYPES)[number];

/** 题型的中文说法：摘要与界面共用一份。 */
export const FIELD_TYPE_LABELS: Readonly<Record<FieldType, string>> = {
  single: "单选",
  multi: "多选",
  fill: "填空",
  number: "数值",
  short: "简答",
  scale: "量表",
  section: "分节",
};

export const nonSectionTypes = FIELD_TYPES.filter((type) => type !== "section");

/**
 * 从分节标题读出它承诺的题型。只认**明确写了**的标题：
 * 「选择题」这种单/多不分的标题不猜，避免把合法结构误报成偏差。
 * 「填空题」允许数值题（数值填空）；「解答题」只放简答。
 */
const SECTION_TYPE_PATTERNS: ReadonlyArray<readonly [RegExp, readonly FieldType[]]> = [
  [/单项选择|单选/u, ["single"]],
  [/多项选择|多选/u, ["multi"]],
  [/填空/u, ["fill", "number"]],
  [/解答|简答|计算|证明|论述/u, ["short"]],
  [/数值/u, ["number"]],
  [/量表/u, ["scale"]],
];

export function expectedTypesOfSection(title: string): readonly FieldType[] | undefined {
  const hits = SECTION_TYPE_PATTERNS.filter(([pattern]) => pattern.test(title)).map(
    ([, types]) => types,
  );
  if (hits.length !== 1) return undefined;
  return hits[0];
}

/** `knowledgePoint` 只有部分题型有；用窄属性读，避免为它写一套类型守卫。 */
export function knowledgePointOf(item: FormItem): string | undefined {
  return "knowledgePoint" in item ? item.knowledgePoint : undefined;
}
