import {
  NUMERIC_UNIT_SUFFIX,
  analyzeTrailingNote,
  normalizeUnit,
  extractContextUnitsFromText,
  unitsConflict,
} from "./verify-units.ts";
import {
  NEGATED_TRAILING_NOTE,
  DISQUALIFYING_DECLARATION_PREFIX,
  FINAL_ANSWER_NUM_PREFIX,
  tailSentenceOf,
  sanitizeReasoningForExtraction,
} from "./verify-reasoning.ts";

/** Tier 2：推导结果声明前缀（用于 verify 冲突拦截，避免误改 generate）。 */
const DERIVED_RESULT_NUM_PREFIX =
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

interface ExtractedNumber {
  readonly raw: string;
  readonly value: number;
  readonly unit?: string;
  /** 数值后附带了非白名单括注（如「（以米为单位）」「（未换算）」），无法确认是否无量纲纯数，严禁自动改写。 */
  readonly unverifiedAnnotation?: boolean;
}

interface DeclaredNumberHit extends ExtractedNumber {
  readonly startIndex: number;
  readonly endIndex: number;
}

type NumericExtractionResult =
  | { readonly kind: "none" }
  | { readonly kind: "explicit"; readonly num: ExtractedNumber }
  | { readonly kind: "derived"; readonly num: ExtractedNumber }
  | { readonly kind: "bare"; readonly num: ExtractedNumber }
  | { readonly kind: "ambiguous"; readonly values: readonly string[] };

export function formatExtractedNumber(num: ExtractedNumber): string {
  return num.unit === undefined ? num.raw : `${num.raw} ${num.unit}`;
}

/** 判断末句末尾裸 `= <num>` 是否只是「因为/由于/其中」引出的说明性等式而非最终结论。 */
const JUSTIFICATION_CLAUSE_OPENER = /^(?:因为|由于|其中|即)/u;

function scanDeclaredNumbers(text: string, prefixPattern: string): readonly DeclaredNumberHit[] {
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

function numbersConflict(a: ExtractedNumber, b: ExtractedNumber): boolean {
  return Math.abs(a.value - b.value) > 1e-6 || unitsConflict(a.unit, b.unit);
}

function collapseNumericCandidates(
  candidates: readonly ExtractedNumber[],
): { readonly unique?: ExtractedNumber; readonly ambiguousValues?: readonly string[] } {
  if (candidates.length === 0) return {};
  const first = candidates[0]!;
  const distinct = candidates.filter((item) => numbersConflict(item, first));
  if (distinct.length > 0) {
    return {
      ambiguousValues: [...new Set(candidates.map((item) => formatExtractedNumber(item)))],
    };
  }
  // 若同值中有一条带单位、一条无单位，优先保留带单位的那条
  const withUnit = candidates.find((item) => item.unit !== undefined);
  return { unique: withUnit ?? candidates.at(-1) ?? first };
}

/**
 * 分层提取推导文本中的数值与单位结论（已先截断验算尾部并清洗反证/假设分句）：
 * - `explicit`：仅限末尾结论句中的显式最终答案声明词（故填/故答案为/正确答案为/标准答案为/答案为/答案是/最终答案为/最终结果为），
 *   且不得与该声明之后的末尾推导/裸等式冲突；出现多个互异值或冲突单位时返回 `ambiguous`；
 * - `derived`：推导结果前缀（计算可得/求得/解得/可得/结果为/应为/值为）或非末句的较早答案声明，
 *   在 `verify` 中用于拦截矛盾建议并降级 `unsure`，绝不盲改 `generate`；
 * - `bare`：末尾句结尾处的裸 `= <num>`（仅在没有任何 Tier 1/2 声明且仅限 `verify` 冲突检测时使用，
 *   绝不用于自动改写答案）。
 */
function attachContextUnit(
  result: NumericExtractionResult,
  tail: string,
  cleaned: string,
): NumericExtractionResult {
  if (result.kind !== "explicit" && result.kind !== "derived" && result.kind !== "bare") {
    return result;
  }
  const tailContextUnits = extractContextUnitsFromText(tail);
  const allContextUnits =
    tailContextUnits.length > 0 ? tailContextUnits : extractContextUnitsFromText(cleaned);
  if (allContextUnits.length === 0) return result;
  if (allContextUnits.length > 1) {
    return {
      kind: "ambiguous",
      values: allContextUnits.map((u) => `${result.num.raw} ${u}`),
    };
  }
  const ctxUnit = allContextUnits[0];
  if (ctxUnit === undefined) return result;
  if (result.num.unit !== undefined && unitsConflict(result.num.unit, ctxUnit)) {
    return {
      kind: "ambiguous",
      values: [formatExtractedNumber(result.num), `${result.num.raw} ${ctxUnit}`],
    };
  }
  if (result.num.unit === undefined) {
    return {
      ...result,
      num: { ...result.num, unit: ctxUnit },
    };
  }
  return result;
}

function readTailEquation(tail: string): {
  readonly tailBare: DeclaredNumberHit | undefined;
  readonly tailBareIsJustification: boolean;
} {
  // 识别末句结尾裸 `= <num>`（如「所以 x=2」「所以 x=\(0\)（符合题意）」），用于与前置声明交叉核验防止假设/中途值覆盖最终结果
  const strippedTail = tail.replace(/[。，,；;！？!\s]+$/u, "");
  const trailingNoteText = strippedTail.match(/\s*[（(][^（）()]{1,24}[）)]$/u)?.[0] ?? "";
  const bareTarget = NEGATED_TRAILING_NOTE.test(trailingNoteText)
    ? strippedTail
    : strippedTail.replace(/\s*[（(][^（）()]{1,24}[）)]$/u, "");
  const bareRegex = new RegExp(
    `=\\s*(?:\\\\\\(|\\$)?\\s*(-?\\d+(?:\\.\\d+)?)(?:\\s*(?:\\\\\\)|\\$))?(?:\\s*(${NUMERIC_UNIT_SUFFIX}))?(?:\\s*(?:\\\\\\)|\\$))?$`,
    "u",
  );
  const bareMatch = bareRegex.exec(bareTarget);
  let tailBare: DeclaredNumberHit | undefined;
  if (bareMatch !== null && bareMatch[1] !== undefined) {
    const prefixBefore = bareTarget.slice(0, bareMatch.index);
    if (!/(?:\\frac\{[^}]*\}|\/|\()\s*$/u.test(prefixBefore)) {
      const value = Number(bareMatch[1]);
      if (Number.isFinite(value)) {
        const directUnit = normalizeUnit(bareMatch[2]);
        const noteInfo =
          directUnit === undefined
            ? analyzeTrailingNote(trailingNoteText)
            : { unverifiedAnnotation: false };
        const unit = directUnit ?? noteInfo.unit;
        const endIndex = bareMatch.index + bareMatch[0].length;
        tailBare = {
          raw: bareMatch[1],
          value,
          startIndex: bareMatch.index,
          endIndex,
          ...(unit === undefined ? {} : { unit }),
          ...(noteInfo.unverifiedAnnotation ? { unverifiedAnnotation: true } : {}),
        };
      }
    }
  }
  const tailLastClause = strippedTail
    .slice(Math.max(strippedTail.lastIndexOf("，"), strippedTail.lastIndexOf(",")) + 1)
    .trim();
  const tailBareIsJustification = JUSTIFICATION_CLAUSE_OPENER.test(tailLastClause);
  return { tailBare, tailBareIsJustification };
}

export function extractNumericConclusion(text: string): NumericExtractionResult {
  const cleaned = sanitizeReasoningForExtraction(text);
  if (cleaned === "") return { kind: "none" };

  const tail = tailSentenceOf(cleaned);
  return attachContextUnit(extractNumericConclusionRaw(cleaned, tail), tail, cleaned);
}

function extractNumericConclusionRaw(cleaned: string, tail: string): NumericExtractionResult {
  const { tailBare, tailBareIsJustification } = readTailEquation(tail);
  const derivedTailHits = scanDeclaredNumbers(tail, DERIVED_RESULT_NUM_PREFIX);

  // Tier 1 (仅认末句最终结论): 高置信显式最终答案声明词，并交叉校验声明之后的末尾结论不得冲突
  const tailExplicitHits = scanDeclaredNumbers(tail, FINAL_ANSWER_NUM_PREFIX);
  if (tailExplicitHits.length > 0) {
    const collapsed = collapseNumericCandidates(tailExplicitHits);
    if (collapsed.ambiguousValues !== undefined) {
      return { kind: "ambiguous", values: collapsed.ambiguousValues };
    }
    if (collapsed.unique !== undefined) {
      const lastExplicitEnd = tailExplicitHits.at(-1)?.endIndex ?? 0;
      const laterDerivedConflict = derivedTailHits.find(
        (hit) => hit.startIndex >= lastExplicitEnd && numbersConflict(hit, collapsed.unique!),
      );
      if (laterDerivedConflict !== undefined) {
        return {
          kind: "ambiguous",
          values: [
            formatExtractedNumber(collapsed.unique),
            formatExtractedNumber(laterDerivedConflict),
          ],
        };
      }
      if (
        tailBare !== undefined &&
        !tailBareIsJustification &&
        tailBare.startIndex >= lastExplicitEnd &&
        numbersConflict(tailBare, collapsed.unique)
      ) {
        return {
          kind: "ambiguous",
          values: [formatExtractedNumber(collapsed.unique), formatExtractedNumber(tailBare)],
        };
      }
      return { kind: "explicit", num: collapsed.unique };
    }
  }

  // Tier 2 (末句推导结果声明，支持带单位，如「计算可得 240 元」)
  if (derivedTailHits.length > 0) {
    const collapsed = collapseNumericCandidates(derivedTailHits);
    if (collapsed.ambiguousValues !== undefined) {
      return { kind: "ambiguous", values: collapsed.ambiguousValues };
    }
    if (collapsed.unique !== undefined) {
      const earlierExplicit = scanDeclaredNumbers(cleaned, FINAL_ANSWER_NUM_PREFIX);
      if (earlierExplicit.some((item) => numbersConflict(item, collapsed.unique!))) {
        return {
          kind: "ambiguous",
          values: [
            ...new Set([
              ...earlierExplicit.map(formatExtractedNumber),
              formatExtractedNumber(collapsed.unique),
            ]),
          ],
        };
      }
      const lastDerivedEnd = derivedTailHits.at(-1)?.endIndex ?? 0;
      if (
        tailBare !== undefined &&
        !tailBareIsJustification &&
        tailBare.startIndex >= lastDerivedEnd &&
        numbersConflict(tailBare, collapsed.unique)
      ) {
        return {
          kind: "ambiguous",
          values: [formatExtractedNumber(collapsed.unique), formatExtractedNumber(tailBare)],
        };
      }
      return { kind: "derived", num: collapsed.unique };
    }
  }

  // 先看前文明确答案，再看推导结果。这两类都只能提示冲突，不能自动改答案。
  for (const prefix of [FINAL_ANSWER_NUM_PREFIX, DERIVED_RESULT_NUM_PREFIX]) {
    const hits = scanDeclaredNumbers(cleaned, prefix);
    if (hits.length === 0) continue;
    const collapsed = collapseNumericCandidates(hits);
    if (collapsed.ambiguousValues !== undefined) {
      return { kind: "ambiguous", values: collapsed.ambiguousValues };
    }
    if (collapsed.unique !== undefined) {
      if (tailBare !== undefined && numbersConflict(tailBare, collapsed.unique)) {
        return {
          kind: "ambiguous",
          values: [formatExtractedNumber(collapsed.unique), formatExtractedNumber(tailBare)],
        };
      }
      return { kind: "derived", num: collapsed.unique };
    }
  }

  // Tier 3: 仅限无任何声明词时，返回末尾句结尾的裸 `= <num>`（用于 verify 拦阻自相矛盾的建议答案）
  if (tailBare !== undefined) {
    return { kind: "bare", num: tailBare };
  }

  return { kind: "none" };
}

/** 供单测/外部读取高置信显式数值结论（仅返回 Tier 1/2 唯一非歧义结论）。 */
export function extractExplicitFinalNumber(
  text: string,
): { readonly raw: string; readonly value: number; readonly unit?: string } | undefined {
  const result = extractNumericConclusion(text);
  if (result.kind === "explicit" || result.kind === "derived") {
    return result.num;
  }
  return undefined;
}
