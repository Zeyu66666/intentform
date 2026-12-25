/** 常见中英文数理/生活单位（用于识别「计算可得 240 元」「解得 10 m/s」「最终答案为 2（米）」等带单位结论）。 */
/** 常见中英文数理/生活单位（用于识别「计算可得 240 元」「解得 10 m/s」「最终答案为 2（米）」等带单位结论）。 */
export const NUMERIC_UNIT_SUFFIX =
  "(?:元|角|分|个|人|件|本|辆|名|次|天|年|小时|分钟|秒|度|℃|°|%|平方米|平方厘米|立方米|立方厘米|米|厘米|毫米|千米|公里|克|千克|吨|升|毫升|rad|m²|cm²|mm²|km²|m³|cm³|m\\^2|cm\\^2|m\\^3|cm\\^3|cm|mm|km|dm|m\\/s²|m\\/s\\^2|m\\/s|km\\/h|m|kg|g|mg|s|h|min|N|J|W|V|A|Ω|Pa|Hz|mol|L|mL)";

/** 紧跟数值后的括号单位标注（如「2（米）」「2（m）」「2（单位：米）」「2（以米为单位）」「2（米，未换算）」）。 */
const PAREN_UNIT_NOTE = new RegExp(
  `^\\s*[（(]\\s*(?:(?:单位|单位为|单位是|以)\\s*[:：]?\\s*)?(?:\\\\\\(|\\$)?(${NUMERIC_UNIT_SUFFIX})(?:\\\\\\)|\\$)?(?:\\s*(?:为单位|作单位|[，,；;\\s][^（）()]{0,16}))?\\s*[）)]`,
  "u",
);
const PAREN_EXPLICIT_UNIT_LABEL =
  /^\s*[（(]\s*(?:(?:单位|单位为|单位是)\s*[:：]?\s*([^（）()，,\s]{1,16})|以\s*([^（）()，,\s]{1,16})\s*(?:为单位|作单位))/u;
/** 仅白名单内的无量纲肯定性括注（如「（符合题意）」「（正确）」）允许视作无单位纯数，其余任何括注一律视作未确认限定。 */
const SAFE_DIMENSIONLESS_PAREN_NOTE =
  /^\s*[（(]\s*(?:符合题意|正确|成立|有效根|唯一解|保留|原方程的解|符合要求|满足题意)\s*[）)]/u;
const ANY_TRAILING_PAREN_NOTE = /^\s*[（(][^（）()]{1,24}[）)]/u;

export function analyzeTrailingNote(after: string): {
  readonly unit?: string;
  readonly unverifiedAnnotation: boolean;
} {
  const known = PAREN_UNIT_NOTE.exec(after);
  if (known?.[1] !== undefined) {
    const unit = normalizeUnit(known[1]);
    return unit === undefined ? { unverifiedAnnotation: true } : { unit, unverifiedAnnotation: false };
  }
  const labeled = PAREN_EXPLICIT_UNIT_LABEL.exec(after);
  const rawLabel = labeled?.[1] ?? labeled?.[2];
  if (rawLabel !== undefined) {
    const unit = normalizeUnit(rawLabel);
    return unit === undefined ? { unverifiedAnnotation: true } : { unit, unverifiedAnnotation: false };
  }
  if (ANY_TRAILING_PAREN_NOTE.test(after) && !SAFE_DIMENSIONLESS_PAREN_NOTE.test(after)) {
    return { unverifiedAnnotation: true };
  }
  return { unverifiedAnnotation: false };
}

export const SOURCE_UNIT_PREFIX = /(?:原始|原记录|原始记录|记录|测量|初始|已知|给定|原来|原本|输入|标称|原)\s*$/u;

/** 仅用于题干/解析上下文中识别显式单位声明（如「以米为单位」「单位为米」），避免误把代数变量 m/g/s/A 当作单位。 */
export function extractContextUnitsFromText(text: string): readonly string[] {
  const patterns: readonly RegExp[] = [
    new RegExp(
      `(?:以|按|用)\\s*(?:\\\\\\(|\\$)?(${NUMERIC_UNIT_SUFFIX})(?:\\\\\\)|\\$)?\\s*(?:为单位|作单位)`,
      "gu",
    ),
    new RegExp(
      `(?:单位为|单位是|单位\\s*[:：])\\s*(?:\\\\\\(|\\$)?(${NUMERIC_UNIT_SUFFIX})(?:\\\\\\)|\\$)?`,
      "gu",
    ),
  ];
  const units: string[] = [];
  const seen = new Set<string>();
  for (const pattern of patterns) {
    pattern.lastIndex = 0;
    let match = pattern.exec(text);
    while (match !== null) {
      const normalized = normalizeUnit(match[1]);
      if (normalized !== undefined && !seen.has(normalized)) {
        seen.add(normalized);
        units.push(normalized);
      }
      match = pattern.exec(text);
    }
  }
  return units;
}

const UNIT_SYNONYMS: Readonly<Record<string, string>> = {
  度: "°",
  厘米: "cm",
  毫米: "mm",
  千米: "km",
  公里: "km",
  米: "m",
  千克: "kg",
  克: "g",
  毫升: "mL",
  升: "L",
  秒: "s",
  小时: "h",
  分钟: "min",
  "m/s^2": "m/s²",
};

export function normalizeUnit(unit: string | undefined): string | undefined {
  if (unit === undefined) return undefined;
  const trimmed = unit.trim();
  if (trimmed === "") return undefined;
  return UNIT_SYNONYMS[trimmed] ?? trimmed;
}

export function unitsConflict(
  derivedUnit: string | undefined,
  candidateUnit: string | undefined,
): boolean {
  return derivedUnit !== undefined && candidateUnit !== undefined && derivedUnit !== candidateUnit;
}

export type StemExpectedUnitResult =
  | { readonly kind: "none" }
  | { readonly kind: "unit"; readonly unit: string }
  | { readonly kind: "ambiguous"; readonly units: readonly string[] };

/**
 * 从数值题题干中识别作答/换算目标单位（严格三态 `none | unit | ambiguous`）：
 * - Tier 1（最高优先级）：显式作答框单位（`答案框单位为 cm`）、显式换算目标（`换算成厘米`）、填空/提问单位（`___ cm` / `多少厘米`）与末尾括号单位；
 * - Tier 2（仅当 Tier 1 未命中时）：非原始/输入类前缀的 `单位为/单位：`；若题干出现多个不同计量单位且无明确目标，返回 `ambiguous` 阻止误判。
 */
export function extractStemExpectedUnit(title: string | undefined): StemExpectedUnitResult {
  if (title === undefined || title.trim() === "") return { kind: "none" };

  const tier1Patterns: readonly RegExp[] = [
    new RegExp(
      `(?:答案框单位|答案单位|作答单位|填报单位|填写单位|结果单位|最终单位)\\s*(?:为|是|[:：])\\s*(?:\\\\\\(|\\$)?(${NUMERIC_UNIT_SUFFIX})(?:\\\\\\)|\\$)?`,
      "gu",
    ),
    new RegExp(
      `(?:换算为|换算成|化为|化成|折合为|折合成|转换为|转换成|表示为|改写为|改写成)\\s*(?:\\\\\\(|\\$)?(${NUMERIC_UNIT_SUFFIX})(?:\\\\\\)|\\$)?`,
      "gu",
    ),
    new RegExp(
      `(?:_{2,}\\s*(${NUMERIC_UNIT_SUFFIX})|(?:多少|几)\\s*(${NUMERIC_UNIT_SUFFIX})(?=\\s*(?:$|[？?。，,！!）)])))`,
      "gu",
    ),
    new RegExp(
      `[（(]\\s*(?:(?:单位|单位为|单位是)\\s*[:：]?\\s*)?(${NUMERIC_UNIT_SUFFIX})\\s*[）)]\\s*[。？?！!\\s]*$`,
      "gu",
    ),
  ];

  const tier1Units: string[] = [];
  const tier1Seen = new Set<string>();
  for (const pattern of tier1Patterns) {
    pattern.lastIndex = 0;
    let match = pattern.exec(title);
    while (match !== null) {
      const raw = match[1] ?? match[2];
      // 排除题干末尾单大写字母选项标记（如「（A）」）被误认成安培 A
      if (raw !== undefined && !/^[A-Z]$/u.test(raw)) {
        const normalized = normalizeUnit(raw);
        if (normalized !== undefined && !tier1Seen.has(normalized)) {
          tier1Seen.add(normalized);
          tier1Units.push(normalized);
        }
      }
      match = pattern.exec(title);
    }
  }
  if (tier1Units.length === 1 && tier1Units[0] !== undefined) {
    return { kind: "unit", unit: tier1Units[0] };
  }
  if (tier1Units.length > 1) {
    return { kind: "ambiguous", units: tier1Units };
  }

  // Tier 2：通用「单位为/单位是/单位：」（排除「原始记录单位为…」等输入计量单位）
  const genericUnitPattern = new RegExp(
    `(?:单位为|单位是|单位\\s*[:：])\\s*(?:\\\\\\(|\\$)?(${NUMERIC_UNIT_SUFFIX})(?:\\\\\\)|\\$)?`,
    "gu",
  );
  const tier2Units: string[] = [];
  const tier2Seen = new Set<string>();
  const allMentionedUnits: string[] = [];
  const allMentionedSeen = new Set<string>();

  let genericMatch = genericUnitPattern.exec(title);
  while (genericMatch !== null) {
    const normalized = normalizeUnit(genericMatch[1]);
    if (normalized !== undefined) {
      if (!allMentionedSeen.has(normalized)) {
        allMentionedSeen.add(normalized);
        allMentionedUnits.push(normalized);
      }
      const before = title.slice(Math.max(0, genericMatch.index - 8), genericMatch.index);
      if (!SOURCE_UNIT_PREFIX.test(before) && !tier2Seen.has(normalized)) {
        tier2Seen.add(normalized);
        tier2Units.push(normalized);
      }
    }
    genericMatch = genericUnitPattern.exec(title);
  }

  // 同时扫描「数字 + 单位」出现的所有计量单位（不扫孤立代数变量），存在多个不同单位且无 Tier 1 目标时判 ambiguous
  const quantityUnitPattern = new RegExp(
    `-?\\d+(?:\\.\\d+)?\\s*(${NUMERIC_UNIT_SUFFIX})(?=\\s*(?:$|[。，,；;？?！!）)\\]的与和至到]))`,
    "gu",
  );
  let qtyMatch = quantityUnitPattern.exec(title);
  while (qtyMatch !== null) {
    const normalized = normalizeUnit(qtyMatch[1]);
    if (normalized !== undefined && !allMentionedSeen.has(normalized)) {
      allMentionedSeen.add(normalized);
      allMentionedUnits.push(normalized);
    }
    qtyMatch = quantityUnitPattern.exec(title);
  }

  if (allMentionedUnits.length > 1) {
    return { kind: "ambiguous", units: allMentionedUnits };
  }
  if (tier2Units.length === 1 && tier2Units[0] !== undefined) {
    return { kind: "unit", unit: tier2Units[0] };
  }
  if (allMentionedUnits.length === 1) {
    return { kind: "ambiguous", units: allMentionedUnits };
  }
  return { kind: "none" };
}
