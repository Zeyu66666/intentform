import { FIELD_TYPES, LIMITS, type FieldType } from "./constants.ts";
import { FIELD_TYPE_LABELS, type FormBlueprint } from "./blueprint.ts";

type QuestionType = Exclude<FieldType, "section">;

type Category = QuestionType | "choices";
type Amounts = Map<Category, number | null>;

export interface RequestedStructure {
  /** “选择题”可以同时包括单选和多选。 */
  readonly choices?: { readonly count: number; readonly perItem?: number };
  readonly totalCount?: number;
  readonly totalScore?: number;
  readonly perItem?: number;
  readonly typeScores?: Readonly<Partial<Record<QuestionType, number>>>;
  /** 只有小计的题型，不能假定每题同分。选择题还可以包含单选和多选。 */
  readonly typeTotals?: Readonly<Partial<Record<Category, number>>>;
  readonly counts: Readonly<Partial<Record<QuestionType, number>>>;
}

const TYPES: Readonly<Record<string, Category>> = {
  单项选择: "single", 单选: "single", 多项选择: "multi", 多选: "multi", 填空: "fill",
  数值: "number", 计算: "number", 解答: "short", 简答: "short", 问答: "short", 论述: "short", 量表: "scale",
};
const TYPE = "(?:(?:" + Object.keys(TYPES).join("|") + ")题?|选择题)";
const NUMBER = "(?:[0-9]+|[零一二两三四五六七八九十百]+)";
const UNIT = "(?:道题?|题)";
const PREFIX = "(?<![0-9零一二两三四五六七八九十百第各每至到约多于少超不.～~—–−-])(?<!不超过|至少|最多|不少于|大约|选做)";
const EXACT = "(?!题?(?:左右|以上|以下|以内|以外|起步|上下|或以上|到[0-9一二三四五六七八九十]|至|[~～—–−-]))";
const GROUP = TYPE + "(?:(?:、|和|与|及)" + TYPE + "){1,5}";

function positiveInteger(raw: string): number | undefined {
  if (/^\d+$/u.test(raw)) {
    const n = Number(raw);
    return Number.isSafeInteger(n) && n > 0 ? n : undefined;
  }
  const digits = "零一二三四五六七八九";
  const normalized = raw.replace("两", "二");
  const hundreds = /^([一二三四五六七八九])百(零[一二三四五六七八九]|[一二三四五六七八九]十[一二三四五六七八九]?)?$/u.exec(normalized);
  if (hundreds?.[1]) {
    return digits.indexOf(hundreds[1]) * 100 + (positiveInteger(hundreds[2]?.replace(/^零/u, "") ?? "") ?? 0);
  }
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

function record(map: Amounts, type: Category, amount: number): void {
  const prior = map.get(type);
  map.set(type, prior === undefined || prior === amount ? amount : null);
}

function* categories(names: string): Iterable<Category> {
  for (const [word] of names.matchAll(new RegExp(TYPE, "gu"))) {
    const type = word === "选择题" ? "choices" : TYPES[word.replace(/题$/u, "")];
    if (type) yield type;
  }
}

/** 有“选择题”合计时，单选与多选只用于核对或补足这笔小计。 */
function scoreSum(quantities: Amounts, subtotals: Amounts, totalCount: number | undefined): number | undefined {
  if (quantities.size === 0 || [...quantities.values(), ...subtotals.values()].includes(null)) return;
  let count = 0;
  let sum = 0;
  const choices = quantities.get("choices");
  if (choices) {
    const detailCount = (quantities.get("single") ?? 0) + (quantities.get("multi") ?? 0);
    if (detailCount > choices) return;
    const complete = detailCount === choices && (["single", "multi"] as const).every(
      type => !quantities.has(type) || subtotals.has(type),
    );
    const detail = (subtotals.get("single") ?? 0) + (subtotals.get("multi") ?? 0);
    const subtotal = subtotals.get("choices");
    if (subtotal && (complete ? subtotal !== detail : detail >= subtotal)) return;
    if (!subtotal && !complete) return;
    count += choices;
    sum += subtotal ?? detail;
  }
  for (const [type, n] of quantities) {
    if (choices && (type === "choices" || type === "single" || type === "multi")) continue;
    const subtotal = subtotals.get(type);
    if (!n || !subtotal) return;
    count += n;
    sum += subtotal;
  }
  return (totalCount === undefined || totalCount === count) && Number.isSafeInteger(sum) ? sum : undefined;
}

/** 只读明确的数量。先提取分题型要求，避免将“2 道单选”误读成整卷只有两题。 */
export function requestedStructure(input: string): RequestedStructure {
  let text = input.slice(0, LIMITS.requirementMaxChars).normalize("NFKC")
    .replace(/[\r\n]+/gu, ";").replace(/\s+/gu, "").replace(/《[^》]*》|「[^」]*」/gu, "…");
  // “选择题8道（其中单选6道、多选2道），每题5分”：先让分值和选择题总数相邻。
  text = text.replace(new RegExp("(选择题(?:共计?)?" + NUMBER + UNIT + ")(\\(其中[^()]{1,80}\\))(,?每道?题" + NUMBER + "分)(?!钟|之)" + EXACT, "gu"), "$1$3$2");
  const quantities: Amounts = new Map();
  const scores: Amounts = new Map();
  const subtotals: Amounts = new Map();

  // 一次识别相邻的题型和数量。每条记录只读取紧随其后的分数，避免把局部分值放大到整卷。
  const group = "(" + GROUP + ")各(" + NUMBER + ")" + UNIT;
  const leading = PREFIX + "(" + NUMBER + ")道(" + TYPE + ")";
  const trailing = "(" + TYPE + ")(?:[:为]|共计?)?(" + NUMBER + ")" + UNIT;
  const matches = [...text.matchAll(new RegExp("(?:" + [group, leading, trailing].join("|") + ")" + EXACT, "gu"))];
  const parts: string[] = [];
  let end = 0;
  const localScore = new RegExp("^([,(]?)(每道?题|各|共计?|合计)[:为=]?(" + NUMBER + ")分(?!钟|之)" + EXACT, "u");
  const plainScore = new RegExp("^\\(?(" + NUMBER + ")分(?!钟|之)" + EXACT, "u");
  const remainingType = new RegExp(TYPE, "u");
  const marks = text.match(new RegExp("(?:每道?题|各)[:为]?" + NUMBER + "分(?!钟|之)", "gu"))?.length ?? 0;
  const sums = text.match(new RegExp("(?:共计?|合计)[:为=]?" + NUMBER + "分(?!钟|之)", "gu"))?.length ?? 0;
  for (const [index, match] of matches.entries()) {
    const count = positiveInteger(match[2] ?? match[3] ?? match[6] ?? "");
    const names = match[1] ?? match[4] ?? match[5] ?? "";
    const start = match.index ?? 0;
    parts.push(text.slice(end, start), ",");
    end = start + match[0].length;
    if (!count) continue;
    const rest = text.slice(end);
    const score = localScore.exec(rest);
    const plain = !match[1] && plainScore.exec(rest);
    const each = score?.[2] === "各" || score?.[2]?.startsWith("每") === true;
    // “单选三题、填空两题，每题四分”末尾的一句话可适用于全卷。
    // 只列了一类，或后面另有未定题数的题型时，不把小计或每题分值扩展到其他题。
    const oneType = matches.length === 1 && !match[1] && !remainingType.test(text.slice(0, start));
    const followedByType = index + 1 < matches.length || remainingType.test(rest);
    const local = score && (score[1] !== "," || oneType || followedByType ||
      (each ? marks > 1 || subtotals.size > 0 : sums > 1));
    const amount = local ? positiveInteger(score[3] ?? "") : plain ? positiveInteger(plain[1] ?? "") : undefined;
    if (local) end += score[0].length;
    else if (plain) end += plain[0].length;
    for (const type of categories(names)) {
      record(quantities, type, count);
      if (!amount) continue;
      if (each || (count === 1 && !match[1])) record(scores, type, amount);
      if (each || !match[1]) record(subtotals, type, each ? count * amount : amount);
    }
  }
  text = parts.join("") + text.slice(end);
  const scoreOnly = new RegExp("(" + GROUP + "|" + TYPE + ")(每道?题|共计?|合计)[:为=]?(" + NUMBER + ")分(?!钟|之)" + EXACT, "gu");
  text = text.replace(scoreOnly, (_raw: string, names: string, qualifier: string, rawPoints: string) => {
    const points = positiveInteger(rawPoints);
    const each = qualifier.startsWith("每");
    const types = [...categories(names)];
    if (points) for (const type of types) {
      const count = quantities.get(type);
      if (each || (count === 1 && types.length === 1)) record(scores, type, points);
      if (each && count) record(subtotals, type, count * points);
      if (!each && types.length === 1) record(subtotals, type, points);
    }
    return ",";
  });
  const counts: Partial<Record<QuestionType, number>> = {};
  const typeScores: Partial<Record<QuestionType, number>> = {};
  const typeTotals: Partial<Record<Category, number>> = {};
  for (const [type, subtotal] of subtotals) {
    if (subtotal !== null && !scores.has(type) && quantities.get(type) !== null) typeTotals[type] = subtotal;
  }
  const choiceCount = quantities.get("choices");
  const choicePoints = scores.get("choices");
  for (const [type, n] of quantities) if (type !== "choices" && n !== null) counts[type] = n;
  for (const [type, n] of scores) if (type !== "choices" && n !== null) typeScores[type] = n;
  if (choicePoints && !choiceCount) {
    typeScores.single ??= choicePoints;
    typeScores.multi ??= choicePoints;
  }
  const statedCount = "(?:总题数|总题量|题量|合计|一共|共计?|全卷)[:为=]?(" + NUMBER + ")(?:" + UNIT + "|(?=[,;。]|$))" + EXACT;
  const totalCount = new RegExp(statedCount, "u").test(text)
    ? unique(text, statedCount)
    : unique(text, "(?:^|[,:;。]|出|做|做个|来个|一份|生成|设计|包含|测验|试卷|问卷|练习)(" + NUMBER + ")" + UNIT + "(?!型|目中)" + EXACT);
  const explicit = "(?:总分|满分)[:为=]?(" + NUMBER + ")(?:分(?!钟|之)|(?=[,;。]|$))" + EXACT;
  const missingCount = remainingType.test(text) || [...scores.keys(), ...subtotals.keys()].some(type => !quantities.has(type));
  const sum = missingCount ? undefined : scoreSum(quantities, subtotals, totalCount);
  const totalScore = new RegExp(explicit, "u").test(text)
    ? unique(text, explicit)
    : unique(text, "(?:合计|共计?)[:为=]?(" + NUMBER + ")分(?!钟|之)" + EXACT) ?? sum;
  const perItem = unique(text, "每道?题[:为=]?(" + NUMBER + ")分(?!钟|之)" + EXACT);
  return {
    counts,
    ...(choiceCount && { choices: { count: choiceCount, ...(choicePoints && { perItem: choicePoints }) } }),
    ...(Object.keys(typeScores).length > 0 && { typeScores }),
    ...(Object.keys(typeTotals).length > 0 && { typeTotals }),
    ...(totalCount !== undefined && { totalCount }),
    ...(totalScore !== undefined && { totalScore }),
    ...(perItem !== undefined && { perItem }),
  };
}

export function requestedItemScore(request: RequestedStructure, type: QuestionType): number | undefined {
  const choice = type === "single" || type === "multi" ? request.choices?.perItem : undefined;
  return request.typeScores?.[type] ?? choice ?? request.perItem;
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
  compare("选择题", request.choices?.count, (plan.typeMix.single ?? 0) + (plan.typeMix.multi ?? 0), "题");
  for (const type of FIELD_TYPES) {
    if (type !== "section") compare(FIELD_TYPE_LABELS[type], request.counts[type], plan.typeMix[type] ?? 0, "题");
  }
  if (plan.kind === "quiz") {
    const score = request.totalScore ?? (request.perItem === undefined ? undefined : request.perItem * (request.totalCount ?? plan.totalCount));
    compare("总分", score, plan.totalScore, "分");
    if (plan.items?.length && request.typeTotals) {
      for (const category of [...FIELD_TYPES, "choices"] as const) {
        if (category === "section" || request.typeTotals[category] === undefined) continue;
        const relevant = plan.items.filter(item => category === "choices"
          ? item.type === "single" || item.type === "multi" : item.type === category);
        const label = category === "choices" ? "选择题" : FIELD_TYPE_LABELS[category];
        compare(label + "合计", request.typeTotals[category], relevant.reduce((sum,item) => sum + item.score,0), "分");
      }
    }
    for (const type of FIELD_TYPES) {
      if (type === "section") continue;
      const points = requestedItemScore(request, type);
      if (!points) continue;
      const mismatch = plan.items?.filter(item => item.type === type && item.score !== points);
      if (mismatch?.length) {
        const numbers = mismatch.slice(0, 4).map(item => item.number).join("、");
        differences.push(`${FIELD_TYPE_LABELS[type]}每题原要求 ${points} 分，第 ${numbers} 题${mismatch.length > 4 ? "等" : ""}分值不同`);
      }
    }
  }
  return differences;
}
