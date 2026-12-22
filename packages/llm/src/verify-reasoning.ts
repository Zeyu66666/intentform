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

const HYPOTHETICAL_OPENER =
  /^(?:(?:不妨|可以先|先|试着|试|可以|姑且|暂且|这里|现|若|如)?\s*(?:假设|假定|假如|倘若|要是|如果|若|设想|试取|试设|试测|猜测|猜想|误以为|误认为|错认为|有人认为|有人以为)|(?:不妨|可以先|先|试着|试|姑且|暂且)\s*(?:设|令|取|认为|当成|当作|把|选|填|定))/u;
const LET_OPENER = /^设/u;
const CONSEQUENCE_OPENER = /^(?:则|那么|就有|代入后|代入得|代入)/u;
const MAIN_CONCLUSION_OPENER = /^(?:所以|因此|故|综上|由此|从而|最终)/u;
const CONTRADICTION_MARKER = /(?:矛盾|不成立|错误|错了|不对|不符|不正确|排除|舍去|≠|\\neq)/u;
const CLAUSE_REFUTATION =
  /^(?:(?:代入后|代入得|代入原式|代入|带回原式|带回|代回去|代回|显然|但是|但|然而|可是|其实|实际上|这|该结论|此结论)?\s*(?:显然)?\s*(?:矛盾|不成立|不符|与题意不符|与条件不符|与已知不符|无解|舍去|排除|不可能|不对|错误|错了|不正确|不合题意)|.*(?:≠|\\neq))/u;
const FINAL_DECLARATION_START = new RegExp(
  `^(?:(?:故|因此|所以|综上|由此|从而)\\s*)?(?:${FINAL_ANSWER_NUM_PREFIX})`,
  "u",
);

/**
 * 清洗假设、条件、疑问与反证分句（如「若答案为 4，则 2×4≠4，所以 x=2。」、「不妨假设答案为 4。代入后不成立，所以 x=2。」、
 * 「若 A 正确，则 1+1=1，矛盾。故 B 为正确选项。」），严禁从反证或假设分句中误抽选项或数值结论。
 */
export function stripHypotheticalClauses(text: string): string {
  const trimmed = text.trim();
  if (trimmed === "") return "";

  const rawSentences = trimmed.match(/[^。！？!\n；;?]+[。！？!\n；;?]*/gu) ?? [];
  const keptSentences: string[] = [];

  for (const rawSentence of rawSentences) {
    const sentenceTrimmed = rawSentence.trim();
    if (sentenceTrimmed === "") continue;
    // 疑问句绝不当作最终结论句
    if (/[？?]\s*$/u.test(sentenceTrimmed)) continue;

    const body = sentenceTrimmed.replace(/[。！!\n；;]+$/u, "").trim();
    if (body === "") continue;

    const clauses = body
      .split(/[，,]+/u)
      .map((part) => part.trim())
      .filter((part) => part !== "");

    // 若本句首个分句就是对前句的无主语反驳（如「代入后不成立，所以 x=2」），回溯剔除上一句非显式最终结论的铺垫句
    const firstClause = clauses[0];
    if (
      firstClause !== undefined &&
      CLAUSE_REFUTATION.test(firstClause) &&
      keptSentences.length > 0
    ) {
      const prev = keptSentences.at(-1) ?? "";
      if (!FINAL_DECLARATION_START.test(prev)) {
        keptSentences.pop();
      }
    }

    const keptClauses: string[] = [];
    let inHypothetical = false;
    let afterLet = false;

    for (const clause of clauses) {
      if (HYPOTHETICAL_OPENER.test(clause)) {
        inHypothetical = true;
        afterLet = false;
        continue;
      }
      if (LET_OPENER.test(clause)) {
        afterLet = true;
        continue;
      }
      if (inHypothetical) {
        if (MAIN_CONCLUSION_OPENER.test(clause) && !CONTRADICTION_MARKER.test(clause)) {
          inHypothetical = false;
          afterLet = false;
          keptClauses.push(clause);
          continue;
        }
        continue;
      }
      if (afterLet && (CONSEQUENCE_OPENER.test(clause) || CONTRADICTION_MARKER.test(clause))) {
        inHypothetical = true;
        afterLet = false;
        continue;
      }
      afterLet = false;
      if (CONTRADICTION_MARKER.test(clause)) {
        // 无主语反驳分句（如「试测得答案为 4，带回原式不符，最终所以 x=2」）同时作废紧邻的上一分句
        if (CLAUSE_REFUTATION.test(clause) && keptClauses.length > 0) {
          const prevClause = keptClauses.at(-1) ?? "";
          if (!FINAL_DECLARATION_START.test(prevClause)) {
            keptClauses.pop();
          }
        }
        continue;
      }
      keptClauses.push(clause);
    }

    if (keptClauses.length > 0) {
      keptSentences.push(keptClauses.join("，"));
    }
  }

  return keptSentences.join("。");
}

/** 统一前置清洗：先截断验算尾部，再剔除反证与假设条件分句。 */
export function sanitizeReasoningForExtraction(text: string): string {
  return stripHypotheticalClauses(stripVerificationTail(text));
}
