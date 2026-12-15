import { FIELD_TYPES, LIMITS, type FieldType } from "./constants.ts";
import { FIELD_TYPE_LABELS, type FormBlueprint } from "./blueprint.ts";

type QuestionType = Exclude<FieldType, "section">;

export interface RequestedStructure {
  readonly totalCount?: number;
  readonly totalScore?: number;
  readonly perItem?: number;
  readonly counts: Readonly<Partial<Record<QuestionType, number>>>;
}

const TYPES: Readonly<Record<string, QuestionType>> = {
  单项选择: "single", 单选: "single", 多项选择: "multi", 多选: "multi", 填空: "fill",
  数值: "number", 计算: "number", 简答: "short", 问答: "short", 论述: "short", 量表: "scale",
};
const TYPE = "(?:" + Object.keys(TYPES).join("|") + ")题?";
const NUMBER = "(?:[0-9]+|[零一二两三四五六七八九十百]+)";
const UNIT = "(?:道题?|题)";
const PREFIX = "(?<![0-9零一二两三四五六七八九十百第各每至到约多于少超不.~-])(?<!不超过|至少|最多|不少于|大约|选做)";
const GROUP = TYPE + "(?:(?:、|和|与|及)" + TYPE + "){1,5}";

function positiveInteger(raw: string): number | undefined {
  if (/^\d+$/u.test(raw)) {
    const n = Number(raw);
    return Number.isSafeInteger(n) && n > 0 ? n : undefined;
  }
  if (raw === "一百") return 100;
  const digits = "零一二三四五六七八九";
  const normalized = raw.replace("两", "二");
  if (normalized.length === 1 && digits.indexOf(normalized) > 0) return digits.indexOf(normalized);
  if (!/^[一二三四五六七八九]?十[一二三四五六七八九]?$/u.test(normalized)) return undefined;
  const [tens, units] = normalized.split("十");
  return (tens ? digits.indexOf(tens) : 1) * 10 + (units ? digits.indexOf(units) : 0);
}

function unique(text: string, pattern: string): number | undefined {
  const found = new Set<number>();
  for (const match of text.matchAll(new RegExp(pattern, "gu"))) {
    const value = positiveInteger(match[1] ?? "");
    if (value !== undefined) found.add(value);
  }
  return found.size === 1 ? [...found][0] : undefined;
}

/** 只读明确的数量。先提取分题型要求，避免将“2 道单选”误读成整卷只有两题。 */
export function requestedStructure(input: string): RequestedStructure {
  let text = input.slice(0, LIMITS.requirementMaxChars).normalize("NFKC").replace(/\s+/gu, "");
  const values = new Map<QuestionType, number | null>();
  function assign(names: string, raw: string): string {
    const count = positiveInteger(raw);
    if (count === undefined) return "，";
    for (const [word] of names.matchAll(new RegExp(TYPE, "gu"))) {
      const type = TYPES[word.replace(/题$/u, "")];
      if (!type) continue;
      const prior = values.get(type);
      values.set(type, prior === undefined || prior === count ? count : null);
    }
    return "，";
  }
  text = text.replace(new RegExp("(" + GROUP + ")各(" + NUMBER + ")" + UNIT, "gu"),
    (_, names: string, raw: string) => assign(names, raw));
  text = text.replace(new RegExp(PREFIX + "(" + NUMBER + ")道(" + TYPE + ")", "gu"),
    (_, raw: string, name: string) => assign(name, raw));
  text = text.replace(new RegExp("(" + TYPE + ")[:]?(" + NUMBER + ")" + UNIT, "gu"),
    (_, name: string, raw: string) => assign(name, raw));

  const counts: Partial<Record<QuestionType, number>> = {};
  for (const [type, n] of values) if (n !== null) counts[type] = n;
  // 题号、难度分组、例题与上下限不能用作总数。明确写出的“共 N 题”优先。
  const totalCount = unique(text, "(?:总题数|总题量|合计|一共|共)[:为]?(" + NUMBER + ")" + UNIT)
    ?? unique(text, "(?:^|[,:;。]|出|做|做个|来个|一份|生成|设计|包含|全卷|共计|测验|试卷|问卷|练习)(" + NUMBER + ")" + UNIT + "(?!型|目中)");
  const totalScore = unique(text, "(?:总分|满分|合计|共)[:为]?(" + NUMBER + ")分(?!钟)");
  const perItem = unique(text, "每(?:道)?题(" + NUMBER + ")分(?!钟)");
  return {
    counts,
    ...(totalCount !== undefined && { totalCount }),
    ...(totalScore !== undefined && { totalScore }),
    ...(perItem !== undefined && { perItem }),
  };
}

/** 提醒教师核对，不改计划、不阻止教师按修改后的结构生成。 */
export function planDifferences(request: RequestedStructure, plan: FormBlueprint): readonly string[] {
  const differences: string[] = [];
  function compare(label: string, expected: number | undefined, actual: number, unit: string): void {
    if (expected !== undefined && actual !== expected) {
      differences.push(label + "原要求 " + String(expected) + " " + unit + "，计划 " + String(actual) + " " + unit);
    }
  }
  compare("整卷", request.totalCount, plan.totalCount, "题");
  for (const type of FIELD_TYPES) {
    if (type !== "section") compare(FIELD_TYPE_LABELS[type], request.counts[type], plan.typeMix[type] ?? 0, "题");
  }
  if (plan.kind === "quiz") {
    const score = request.totalScore ?? (request.perItem === undefined ? undefined : request.perItem * plan.totalCount);
    compare("总分", score, plan.totalScore, "分");
  }
  return differences;
}
