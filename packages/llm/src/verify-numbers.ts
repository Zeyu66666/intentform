import { NUMERIC_UNIT_SUFFIX, analyzeTrailingNote, normalizeUnit } from "./verify-units.ts";
import { NEGATED_TRAILING_NOTE, DISQUALIFYING_DECLARATION_PREFIX } from "./verify-reasoning.ts";

/** Tier 2：推导结果声明前缀（用于 verify 冲突拦截，避免误改 generate）。 */
export const DERIVED_RESULT_NUM_PREFIX =
  "(?:计算可得|计算得|算得|求得|解得|可得|结果为|结果是|应为|值为|值是)";

interface ParsedNumericText {
  readonly raw: string;
  readonly value: number;
  readonly unit?: string;
}

/**
 * 把选项或填空文本解析为「数值 + 归一化可选单位」（如 `"240 元"` → `{value: 240, unit: "元"}`）。
 * 显式保留单位，严禁静默丢弃单位导致 `240 元` 与 `240 分` 误判等价。
 */
export function parsePureNumericText(text: string): ParsedNumericText | undefined {
  const cleaned = text
    .trim()
    .replace(/^(?:\$+|\\\()|(?:\$+|\\\))$/gu, "")
    .trim();
  const unitRegex =
    /^(-?\d+(?:\.\d+)?)(?:\s*(?:[（(]\s*(?:(?:单位|单位为|单位是)\s*[:：]?\s*)?([A-Za-z°℃%Ω²³/^_\u4e00-\u9fff]{1,12})\s*[）)]|([A-Za-z°℃%Ω²³/^_\u4e00-\u9fff]{1,12})))?$/u;
  const match = unitRegex.exec(cleaned);
  if (match === null || match[1] === undefined) return undefined;
  const value = Number(match[1]);
  if (!Number.isFinite(value)) return undefined;
  const unit = normalizeUnit(match[2] ?? match[3]);
  return unit === undefined ? { raw: match[1], value } : { raw: match[1], value, unit };
}

export interface ExtractedNumber {
  readonly raw: string;
  readonly value: number;
  readonly unit?: string;
  /** 数值后附带了非白名单括注（如「（以米为单位）」「（未换算）」），无法确认是否无量纲纯数，严禁自动改写。 */
  readonly unverifiedAnnotation?: boolean;
}

export interface DeclaredNumberHit extends ExtractedNumber {
  readonly startIndex: number;
  readonly endIndex: number;
}

export type NumericExtractionResult =
  | { readonly kind: "none" }
  | { readonly kind: "explicit"; readonly num: ExtractedNumber }
  | { readonly kind: "derived"; readonly num: ExtractedNumber }
  | { readonly kind: "bare"; readonly num: ExtractedNumber }
  | { readonly kind: "ambiguous"; readonly values: readonly string[] };

export function formatExtractedNumber(num: ExtractedNumber): string {
  return num.unit === undefined ? num.raw : `${num.raw} ${num.unit}`;
}

/** 判断末句末尾裸 `= <num>` 是否只是「因为/由于/其中」引出的说明性等式而非最终结论。 */
export const JUSTIFICATION_CLAUSE_OPENER = /^(?:因为|由于|其中|即)/u;

export function scanDeclaredNumbers(text: string, prefixPattern: string): readonly DeclaredNumberHit[] {
  const regex = new RegExp(
    `${prefixPattern}\\s*(?:\\\\\\(|\\$)?\\s*(?:(?:[A-Za-z](?:_[A-Za-z0-9]+)?|f\\([^)]*\\))\\s*=\\s*)?(-?\\d+(?:\\.\\d+)?)(?:\\s*(?:\\\\\\)|\\$))?(?:\\s*(${NUMERIC_UNIT_SUFFIX}))?(?:\\s*(?:\\\\\\)|\\$))?(?=\\s*(?:$|[。，,；;！!）)\\]]|[（(][^（）()]{1,24}[）)]))`,
    "gu",
  );
  const found: DeclaredNumberHit[] = [];
  let match = regex.exec(text);
  while (match !== null) {
    const raw = match[1];
    const prefixBefore = text.slice(0, match.index);
    const endIndex = match.index + match[0].length;
    const after = text.slice(endIndex, endIndex + 32);
    const clauseBefore = prefixBefore.slice(
      Math.max(
        prefixBefore.lastIndexOf("，"),
        prefixBefore.lastIndexOf(","),
        prefixBefore.lastIndexOf("。"),
        prefixBefore.lastIndexOf("；"),
        prefixBefore.lastIndexOf(";"),
        prefixBefore.lastIndexOf("："),
        prefixBefore.lastIndexOf(":"),
      ) + 1,
    );
    if (
      raw !== undefined &&
      !/(?:\\frac\{[^}]*\}|\/|\()\s*$/u.test(prefixBefore) &&
      !DISQUALIFYING_DECLARATION_PREFIX.test(clauseBefore) &&
      !NEGATED_TRAILING_NOTE.test(after)
    ) {
      const value = Number(raw);
      if (Number.isFinite(value)) {
        const directUnit = normalizeUnit(match[2]);
        const noteInfo = directUnit === undefined ? analyzeTrailingNote(after) : { unverifiedAnnotation: false };
        const unit = directUnit ?? noteInfo.unit;
        found.push({
          raw,
          value,
          startIndex: match.index,
          endIndex,
          ...(unit === undefined ? {} : { unit }),
          ...(noteInfo.unverifiedAnnotation ? { unverifiedAnnotation: true } : {}),
        });
      }
    }
    match = regex.exec(text);
  }
  return found;
}
