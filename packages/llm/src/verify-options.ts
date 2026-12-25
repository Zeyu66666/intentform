import { type ChoiceOption, optionLetter, assertNever } from "@intentform/schema";
import {
  NEGATED_TRAILING_NOTE,
  tailSentenceOf,
  DISQUALIFYING_DECLARATION_PREFIX,
  sanitizeReasoningForExtraction,
} from "./verify-reasoning.ts";

const NEGATED_OPTION_BEFORE = /(?:不选|非|不是|而非|排除|舍去|误选|错选)\s*$/u;
const NEGATED_OPTION_AFTER = /^\s*(?:错误|不对|不符|不正确|排除|舍去|不成立|错)/u;

type OptionLetterResolution =
  | { readonly kind: "none" }
  | { readonly kind: "resolved"; readonly id: string }
  | { readonly kind: "ambiguous"; readonly byId: string; readonly byPosition: string }
  | { readonly kind: "position_only"; readonly id: string }
  | { readonly kind: "id_only"; readonly id: string };

/**
 * 明确区分「内部 option.id」与「选项显示字母（A/B/C/D 按 options 下标映射）」：
 * - `resolved`：ID 与位置指向同一个选项（如标准顺序 a/b/c/d）；
 * - `ambiguous`：ID 与显示位置指向**两个不同选项**（如 `[b, c, a]` 中的 `B`），严禁盲改；
 * - `position_only`：仅按显示位置命中（如 `opt_one`/`opt_two`/`opt_three`）；
 * - `id_only`：仅按内部 ID 命中。
 */
function resolveOptionLetter(
  letter: string,
  options: readonly ChoiceOption[],
): OptionLetterResolution {
  const lower = letter.toLowerCase();
  const byId = options.find((opt) => opt.id.toLowerCase() === lower);
  const index = letter.toUpperCase().charCodeAt(0) - 65;
  const byPos = index >= 0 && index < options.length ? options[index] : undefined;

  if (byId !== undefined && byPos !== undefined) {
    if (byId.id === byPos.id) {
      return { kind: "resolved", id: byId.id };
    }
    return { kind: "ambiguous", byId: byId.id, byPosition: byPos.id };
  }
  if (byPos !== undefined) {
    return { kind: "position_only", id: byPos.id };
  }
  if (byId !== undefined) {
    return { kind: "id_only", id: byId.id };
  }
  return { kind: "none" };
}

type OptionExtractionResult =
  | { readonly kind: "none" }
  | { readonly kind: "unique"; readonly resolution: Exclude<OptionLetterResolution, { readonly kind: "none" }> }
  | { readonly kind: "multiple_conflict"; readonly ids: readonly string[] };

/**
 * 从清洗后的推导文本末尾提取显式单选选项结论（如“故选 B”“故 B 为正确选项”“因此选 B”）。
 * 若末尾窗口内出现多个互相冲突的选项结论，返回 `multiple_conflict` 阻止盲目纠偏。
 */
export function extractExplicitSingleOptionRef(
  text: string,
  options: readonly ChoiceOption[],
): OptionExtractionResult {
  const cleaned = sanitizeReasoningForExtraction(text);
  if (cleaned === "") return { kind: "none" };

  const tail = tailSentenceOf(cleaned);
  if (tail === "") return { kind: "none" };

  const patterns: readonly RegExp[] = [
    /(?:应选择选项|应当选择|应该选择|应选择|应当选|应该选|应选选项|选择选项|应选|当选|故选|最终选|选定|正确选项为|正确选项是|正确选项[:：]|正确答案为|正确答案是|标准答案为|标准答案是|最终答案为|最终答案是|答案为|答案是|答案[:：]|对应选项)\s*(?:选项)?\s*[（([]?\s*(?:\\\(|\$)?([A-Ha-h])(?:\\\)|\$)?\s*[）)\]]?(?:\s*(?:项|选项))?(?=\s*(?:$|[。，,；;！!）)\]]|[（(][^（）()]{1,24}[）)]))/giu,
    /(?:^|[，,。；;：:\s（(])(?:故|因此|所以|综上|由此|从而|显然)?\s*(?:选|选择|对应)\s*(?:选项)?\s*[（([]?\s*(?:\\\(|\$)?([A-Ha-h])(?:\\\)|\$)?\s*[）)\]]?(?:\s*(?:项|选项))?(?=\s*(?:$|[。，,；;！!）)\]]|[（(][^（）()]{1,24}[）)]))/giu,
    /(?:^|[，,。；;：:\s])(?:故|因此|所以|综上|由此|从而)?\s*(?:选项)?\s*(?:\\\(|\$)?([A-Ha-h])(?:\\\)|\$)?(?:\s*(?:项|选项))?\s*(?:为正确选项|是正确选项|为正确答案|是正确答案|正确|符合题意|成立)(?=\s*(?:$|[。，,；;！!]|[（(][^（）()]{1,24}[）)]))/giu,
  ];

  const hits: {
    readonly index: number;
    readonly letter: string;
    readonly resolution: Exclude<OptionLetterResolution, { readonly kind: "none" }>;
  }[] = [];
  for (const pattern of patterns) {
    pattern.lastIndex = 0;
    let match = pattern.exec(tail);
    while (match !== null) {
      const letter = match[1];
      const matchIndex = match.index;
      const matchEnd = matchIndex + match[0].length;
      if (letter !== undefined) {
        const resolved = resolveOptionLetter(letter, options);
        const before = tail.slice(Math.max(0, matchIndex - 6), matchIndex + 1);
        const after = tail.slice(matchEnd, matchEnd + 32);
        const prefixBefore = tail.slice(0, matchIndex + 1);
        const clauseBefore = prefixBefore.slice(
          Math.max(
            prefixBefore.lastIndexOf("，"),
            prefixBefore.lastIndexOf(","),
            prefixBefore.lastIndexOf("："),
            prefixBefore.lastIndexOf(":"),
          ) + 1,
        );
        if (
          resolved.kind !== "none" &&
          !NEGATED_OPTION_BEFORE.test(before) &&
          !NEGATED_OPTION_AFTER.test(after) &&
          !NEGATED_TRAILING_NOTE.test(after) &&
          !DISQUALIFYING_DECLARATION_PREFIX.test(clauseBefore)
        ) {
          hits.push({ index: matchEnd, letter: letter.toUpperCase(), resolution: resolved });
        }
      }
      match = pattern.exec(tail);
    }
  }
  if (hits.length === 0) return { kind: "none" };

  const distinctLetters = [...new Set(hits.map((hit) => hit.letter))];
  if (distinctLetters.length > 1) {
    return { kind: "multiple_conflict", ids: distinctLetters };
  }
  hits.sort((a, b) => a.index - b.index);
  const last = hits.at(-1);
  return last === undefined ? { kind: "none" } : { kind: "unique", resolution: last.resolution };
}

/** 供外部或单测调用的显式单选选项提取便捷函数。 */
export function extractExplicitSingleOption(
  text: string,
  optionIds: ReadonlySet<string>,
): string | undefined {
  const options: ChoiceOption[] = [...optionIds].map((id) => ({ id, text: "" }));
  const result = extractExplicitSingleOptionRef(text, options);
  if (result.kind !== "unique") return undefined;
  return result.resolution.kind === "ambiguous" ? undefined : result.resolution.id;
}

/**
 * 识别多选题的单项排他结论（如「故只选 B」「仅选 B」「只有 B 正确」）。
 * 刻意不匹配非排他描述（如「选了 b」）。
 */
export function extractExclusiveSingleOptionRef(
  text: string,
  options: readonly ChoiceOption[],
): Exclude<OptionLetterResolution, { readonly kind: "none" }> | undefined {
  const cleaned = sanitizeReasoningForExtraction(text);
  if (cleaned === "") return undefined;

  const tail = tailSentenceOf(cleaned);
  const pattern =
    /(?:(?:只选|仅选|只能选|只应选|答案仅为|答案仅是|答案只为|答案只是|仅选项|只有选项|只有|仅有)|(?:^|[，,。；;：:\s（(])(?:故|因此|所以|综上|由此|从而)?\s*仅)\s*(?:选项)?\s*[（([]?\s*(?:\\\(|\$)?([A-Ha-h])(?:\\\)|\$)?\s*[）)\]]?(?:\s*(?:项|选项))?(?:\s*(?:正确|符合题意|成立))?(?=\s*(?:$|[。，,；;！!）)\]]|[（(][^（）()]{1,24}[）)]))/giu;

  let lastResolved: Exclude<OptionLetterResolution, { readonly kind: "none" }> | undefined;
  let match = pattern.exec(tail);
  while (match !== null) {
    const letter = match[1];
    const before = tail.slice(Math.max(0, match.index - 6), match.index + 1);
    const after = tail.slice(match.index + match[0].length, match.index + match[0].length + 32);
    if (
      letter !== undefined &&
      !NEGATED_OPTION_BEFORE.test(before) &&
      !NEGATED_OPTION_AFTER.test(after) &&
      !NEGATED_TRAILING_NOTE.test(after)
    ) {
      const resolved = resolveOptionLetter(letter, options);
      if (resolved.kind !== "none") lastResolved = resolved;
    }
    match = pattern.exec(tail);
  }
  return lastResolved;
}

export function printedLetters(options: readonly ChoiceOption[]) {
  return (...ids: readonly string[]) => ids.map(id => {
    const index = options.findIndex(option => option.id === id);
    return index < 0 ? "未列出的选项" : optionLetter(index);
  }).join("、");
}

type MultiOptionExtractionResult =
  | { readonly kind: "none" }
  | { readonly kind: "resolved"; readonly ids: readonly string[]; readonly allAligned: boolean }
  | {
      readonly kind: "ambiguous";
      readonly byIds: readonly string[];
      readonly byPositions: readonly string[];
    };

/**
 * 从推导文本末尾提取显式多选选项集合（至少 2 个选项，如“故选 AC”“答案为 A、C”）。
 * 遇到内部 ID 与显示字母错位时返回 `ambiguous`，绝不盲改。
 */
export function extractExplicitMultiOptionRefs(
  text: string,
  options: readonly ChoiceOption[],
): MultiOptionExtractionResult {
  const cleaned = sanitizeReasoningForExtraction(text);
  if (cleaned === "") return { kind: "none" };

  const tail = tailSentenceOf(cleaned);
  const patterns: readonly RegExp[] = [
    /(?:应当选择|应该选择|应选择|应当选|应该选|应选|当选|故选|只选|仅选|只能选|只应选|最终选|选定|正确答案为|正确答案是|标准答案为|标准答案是|最终答案为|最终答案是|答案为|答案是|答案[:：]|正确选项(?:为|是|[:：]))\s*(?:选项)?\s*([A-Ha-h](?:\s*[、,，与和及]\s*[A-Ha-h]|[A-Ha-h])+)(?:\s*(?:项|选项|两项|三项|四项))?(?=\s*(?:$|[。，,；;！!）)\]]|[（(][^（）()]{1,24}[）)]))/giu,
    /(?:^|[，,。；;：:\s])(?:故|因此|所以|综上|由此|从而|显然)?\s*(?:选|选择)\s*(?:选项)?\s*([A-Ha-h](?:\s*[、,，与和及]\s*[A-Ha-h]|[A-Ha-h])+)(?:\s*(?:项|选项|两项|三项|四项))?(?=\s*(?:$|[。，,；;！!）)\]]|[（(][^（）()]{1,24}[）)]))/giu,
    /(?:(?:只有|仅有|唯独)\s*(?:选项)?\s*([A-Ha-h](?:\s*[、,，与和及]\s*[A-Ha-h]|[A-Ha-h])+)(?:\s*(?:项|选项|两项|三项|四项))?\s*(?:为正确选项|是正确选项|为正确答案|是正确答案|正确|符合题意|成立)|(?:^|[，,。；;：:\s])(?:(?:故|因此|所以|综上|由此|从而)\s*)?(?:仅\s*(?:选项)?\s*([A-Ha-h](?:\s*[、,，与和及]\s*[A-Ha-h]|[A-Ha-h])+)(?:\s*(?:项|选项|两项|三项|四项))?\s*(?:为正确选项|是正确选项|为正确答案|是正确答案|正确|符合题意|成立)|(?:选项)?\s*([A-Ha-h](?:\s*[、,，与和及]\s*[A-Ha-h]|[A-Ha-h])+)(?:\s*(?:项|选项|两项|三项|四项))?\s*(?:为正确选项|是正确选项|为正确答案|是正确答案)))(?=\s*(?:$|[。，,；;！!）)\]]|[（(][^（）()]{1,24}[）)]))/giu,
  ];

  let lastGroup: string | undefined;
  let lastEnd = -1;
  for (const pattern of patterns) {
    pattern.lastIndex = 0;
    let match = pattern.exec(tail);
    while (match !== null) {
      const group = match[1] ?? match[2] ?? match[3];
      const matchEnd = match.index + match[0].length;
      const before = tail.slice(Math.max(0, match.index - 6), match.index + 1);
      const after = tail.slice(matchEnd, matchEnd + 32);
      if (
        group !== undefined &&
        !NEGATED_OPTION_BEFORE.test(before) &&
        !NEGATED_OPTION_AFTER.test(after) &&
        !NEGATED_TRAILING_NOTE.test(after) &&
        matchEnd >= lastEnd
      ) {
        lastGroup = group;
        lastEnd = matchEnd;
      }
      match = pattern.exec(tail);
    }
  }
  if (lastGroup === undefined) return { kind: "none" };

  const letters = lastGroup.match(/[A-Ha-h]/gu) ?? [];
  const byIds: string[] = [];
  const byPositions: string[] = [];
  const seenId = new Set<string>();
  const seenPos = new Set<string>();
  let hasAmbiguous = false;
  let allAligned = true;

  for (const letter of letters) {
    const resolved = resolveOptionLetter(letter, options);
    switch (resolved.kind) {
      case "none":
        return { kind: "none" };
      case "resolved":
        if (!seenId.has(resolved.id)) {
          seenId.add(resolved.id);
          byIds.push(resolved.id);
        }
        if (!seenPos.has(resolved.id)) {
          seenPos.add(resolved.id);
          byPositions.push(resolved.id);
        }
        break;
      case "ambiguous":
        hasAmbiguous = true;
        allAligned = false;
        if (!seenId.has(resolved.byId)) {
          seenId.add(resolved.byId);
          byIds.push(resolved.byId);
        }
        if (!seenPos.has(resolved.byPosition)) {
          seenPos.add(resolved.byPosition);
          byPositions.push(resolved.byPosition);
        }
        break;
      case "position_only":
      case "id_only":
        allAligned = false;
        if (!seenId.has(resolved.id)) {
          seenId.add(resolved.id);
          byIds.push(resolved.id);
        }
        if (!seenPos.has(resolved.id)) {
          seenPos.add(resolved.id);
          byPositions.push(resolved.id);
        }
        break;
      default:
        return assertNever(resolved);
    }
  }
  if (byIds.length < 2 && byPositions.length < 2) return { kind: "none" };
  if (hasAmbiguous) {
    return { kind: "ambiguous", byIds, byPositions };
  }
  return { kind: "resolved", ids: byIds, allAligned };
}

export function extractExplicitMultiOptions(
  text: string,
  optionIds: ReadonlySet<string>,
): readonly string[] | undefined {
  const options: ChoiceOption[] = [...optionIds].map((id) => ({ id, text: "" }));
  const result = extractExplicitMultiOptionRefs(text, options);
  return result.kind === "resolved" ? result.ids : undefined;
}
