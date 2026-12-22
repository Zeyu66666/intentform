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
