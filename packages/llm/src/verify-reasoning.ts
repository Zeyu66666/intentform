export const NEGATED_TRAILING_NOTE =
  /^\s*[（(][^（）()]{0,24}(?:错误|不对|不符|不正确|排除|舍去|不成立|矛盾|增根|错)[^（）()]*[）)]/u;

/** Tier 1：显式最终答案声明前缀（高置信，可用于 generate/verify）。 */
export const FINAL_ANSWER_NUM_PREFIX =
  "(?:故填|应填|故答案为|故答案是|正确答案为|正确答案是|标准答案为|标准答案是|最终答案为|最终答案是|最终答案\\s*[:：=]|最终结果为|最终结果是|最终结果\\s*[:：=]|答案为|答案是|答案\\s*[:：=])";

const VERIFICATION_CLAUSE_PREFIX =
  /^(?:(?:经检验|经验证|验算|检验|验证|代入核对|代入检验|代入验算)\s*(?:[:：，,\s]|得|可知|原式|成立)?)/u;
const CHECKED_PREFIX = /^(?:经检验|经验证)/u;
const EXPLICIT_CONCLUSION_MARKER = new RegExp(
  `${FINAL_ANSWER_NUM_PREFIX}|(?:应选|当选|故选|只选|仅选|选定|选|选择|正确选项|正确答案|原方程的解(?:为|是)|唯一解(?:为|是))`,
  "u",
);
const SIMPLE_ASSIGNMENT_CONCLUSION =
  /^(?:仅\s*)?(?:[A-Za-z](?:_[A-Za-z0-9]+)?)\s*=\s*-?\d+(?:\.\d+)?(?:\s*(?:符合题意|成立|为原方程的解|是原方程的解))?$/u;

/**
 * 清洗纯验算等式分句（如「故答案为 2。验算：2×2=4。」），同时保留检验后的明确结论
 * （如「解方程得到两个根。经检验，答案为 0。」），避免一刀切截断丢掉真实答案。
 */
export function stripVerificationTail(text: string): string {
  const trimmed = text.trim();
  if (trimmed === "") return "";

  const rawSentences = trimmed.match(/[^。！？!\n；;?]+[。！？!\n；;?]*/gu) ?? [];
  const keptSentences: string[] = [];

  for (const rawSentence of rawSentences) {
    const sentenceTrimmed = rawSentence.trim();
    if (sentenceTrimmed === "") continue;
    // 疑问句（如「答案为 4？」「共轭为 1-i?」）不作为最终作答结论，但保持原样交由下一步 stripHypotheticalClauses 过滤。
    if (/[？?]\s*$/u.test(sentenceTrimmed)) {
      keptSentences.push(sentenceTrimmed);
      continue;
    }
    const body = sentenceTrimmed.replace(/[。！!\n；;]+$/u, "").trim();
    if (body === "") continue;

    const clauses = body
      .split(/[，,]+/u)
      .map((part) => part.trim())
      .filter((part) => part !== "");

    const keptClauses: string[] = [];
    let inVerification = false;
    let fromChecked = false;
    for (const clause of clauses) {
      if (VERIFICATION_CLAUSE_PREFIX.test(clause)) {
        const isChecked = CHECKED_PREFIX.test(clause);
        const rest = clause.replace(VERIFICATION_CLAUSE_PREFIX, "").trim();
        if (
          rest !== "" &&
          (EXPLICIT_CONCLUSION_MARKER.test(rest) ||
            (isChecked && SIMPLE_ASSIGNMENT_CONCLUSION.test(rest)))
        ) {
          inVerification = false;
          fromChecked = false;
          keptClauses.push(rest);
        } else {
          inVerification = true;
          fromChecked = isChecked;
        }
        continue;
      }
      if (inVerification) {
        if (
          EXPLICIT_CONCLUSION_MARKER.test(clause) ||
          (fromChecked && SIMPLE_ASSIGNMENT_CONCLUSION.test(clause))
        ) {
          inVerification = false;
          fromChecked = false;
          keptClauses.push(clause);
        }
        continue;
      }
      keptClauses.push(clause);
    }

    if (keptClauses.length > 0) {
      keptSentences.push(`${keptClauses.join("，")}。`);
    }
  }

  return keptSentences.join("").replace(/。$/u, "");
}

/** 取推导文本末尾的最后一句（作为结论窗口，避免把中间步骤当最终答案）。 */
export function tailSentenceOf(text: string): string {
  const sentences = text
    .trim()
    .split(/[。！？!\n；;]+/u)
    .map((part) => part.trim())
    .filter((part) => part !== "");
  const last = sentences.at(-1) ?? "";
  if (last.length <= 6 && sentences.length >= 2) {
    return `${sentences[sentences.length - 2] ?? ""}，${last}`;
  }
  return last;
}

/** 同一分句内出现在「答案为/故填」前方的否定、错解或假设修饰词（含「后」字转折如「排除增根后」除外）。 */
export const DISQUALIFYING_DECLARATION_PREFIX =
  /(?:假设|假定|假如|倘若|要是|如果|若|试测|试取|试设|试着|猜测|猜想|不妨|错误|错填|误填|错选|误选|误以为|误认为|并非|不是|不为|绝非|不能|不可|不应|不该|原以为|易错|当成|当作)(?!.*后)/u;
