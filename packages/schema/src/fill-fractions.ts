import { compareExplicitFill, type FillMode } from "./fill-comparison.ts";
import { signRule } from "./fill-sign.ts";

type FractionRule = "noFraction" | "fractionOnly" | "conflict" | "precision" | "rational" | "reducedRational";
export interface FractionAdvice {
  readonly reason: string;
  readonly mode?: "rational" | "reducedRational" | "decimal" | "text";
}

const precision = /保留|点后.{0,4}位|精确|舍入|近似|约等于|有效数字/u;
const otherFormat = /指定格式|科学[计记]数|编号|序号|代码|整数形式|只填整数/u;
const alternative = /小数(?:形式)?(?:或者?|和|、|与)(?:最简)?分数(?:形式)?|(?:最简)?分数(?:形式)?(?:或者?|和|、|与)小数(?:形式)?/gu;
const denied = /(?:不允许|不得|不可(?:以)?|不接受|不要|禁止|不能|不支持|不准|不许|请勿|切勿)(?:使用|写成|用|填入|填写|写|填)?$/u;
const rejected = /^(?:形式|写法)?(?:均|都|一律)?(?:不(?:予)?计分|不得分|不给分|不接受|不算对|不可|不允许|不支持)/u;
const exclusive = /(?:只能|只|仅|必须)(?:允许|接受|支持|收|能)?(?:使用|用|以|写成|写为|填入|填写|填|写)?$/u;

/** 先取出成对的写法，再分别查单项限制，避免把“只接受小数或分数”读成“只接受小数”。 */
export function fractionRule(instruction: string): FractionRule | undefined {
  const text = instruction.normalize("NFKC").replace(/[\s$]/gu,"");
  if (!/小数|分数/u.test(text)) return;
  let mixed = false;
  let noFraction = false;
  let onlyFraction = false;
  let conflicting = false;
  const rest = text.replace(alternative, (pair: string, start: number) => {
    const before = text.slice(0,start);
    const after = text.slice(start+pair.length);
    if (denied.test(before) || rejected.test(after)) conflicting = true;
    else if (/(?:接受|使用|允许|可用|可写|可填|输入|填写|填入|写成|写为|用|填|写|表示为|答案为)$/u.test(before) ||
             /^(?:均|都|皆)?(?:可|行|正确|接受|允许|算对|给分)/u.test(after)) mixed = true;
    return "。";
  });
  for (const match of rest.matchAll(/(?:(?:等值|等价)的?|最简)?(小数|分数)/gu)) {
    const before = rest.slice(0,match.index);
    const after = rest.slice(match.index+match[0].length);
    const fraction = match[1] === "分数";
    if (denied.test(before) || rejected.test(after)) {
      if (fraction) noFraction = true;
      else if (text.includes("分数")) onlyFraction = true;
    } else if (exclusive.test(before) || /(?:用|以|写成|写为)$/u.test(before) && (after.startsWith("形式") || /^(?:作答|表示|填写|回答)/u.test(after))) {
      if (fraction) onlyFraction = true;
      else noFraction = true;
    } else if (fraction && (/(?:允许|接受|也可(?:以)?|还可(?:以)?)(?:使用|写成|用|填)?$/u.test(before) ||
        match[0].startsWith("等") && /^(?:也|同样|亦)?(?:视为正确|正确|算对|给分|可以|可用)/u.test(after))) {
      mixed = true;
    }
  }
  if (conflicting || noFraction && (onlyFraction || mixed)) return "conflict";
  const reduce = /最简分数|分数(?:必须|应当|须|需要|要)约分/u.test(text);
  if (onlyFraction || (!mixed && !noFraction &&
      /(?:用|写成|填入|填|要求|写为|答案为)最简分数|分数(?:必须|应当|须|需要|要)约分/u.test(text))) return "fractionOnly";
  if (noFraction) return "noFraction";
  if (!mixed) return;
  if (precision.test(text)) return "precision";
  if (signRule(text) || otherFormat.test(text) || /不得|禁止|不允许|不接受|不支持|不可|不能/u.test(text)) return;
  return reduce ? "reducedRational" : "rational";
}

/** 即使数值也变了，替换答案前仍要检查老师写明的格式。 */
export function fractionCandidateAllowed(instruction: string, value: string): boolean {
  const rule = fractionRule(instruction);
  if (!rule || rule === "rational") return true;
  if (rule === "conflict" || rule === "precision") return false;
  const decimal = compareExplicitFill(value,value,"decimal");
  if (rule === "noFraction") return decimal;
  if (rule === "reducedRational") return compareExplicitFill(value,value,"reducedRational");
  return !decimal && compareExplicitFill(value,value,/最简分数|约分/u.test(instruction) ? "reducedRational" : "rational");
}

/** 新卷只收紧明确过宽的比较方式。答案本身与要求冲突时保留文字，交给教师复核。 */
export function restrictFractionMode(instruction: string, answer: string, mode: FillMode): FillMode | undefined {
  if (mode !== "rational" && mode !== "reducedRational" && mode !== "decimal") return;
  const rule = fractionRule(instruction);
  if (rule === "fractionOnly" || rule === "conflict") return "text";
  if (rule !== "noFraction" || mode === "decimal") return;
  return compareExplicitFill(answer,answer,"decimal") && !precision.test(instruction) &&
    !otherFormat.test(instruction) && !signRule(instruction) ? "decimal" : "text";
}

/** 不改写老师保存的版本。存在多重要求时，优先让老师确认标准答案。 */
export function fractionAdvice(instruction: string, answer: string, mode: FillMode): FractionAdvice | undefined {
  const rule = fractionRule(instruction);
  if (!rule || !compareExplicitFill(answer,answer,"rational") || /^\$?[+-]?0\d/u.test(answer.trim())) return;
  const decimal = compareExplicitFill(answer,answer,"decimal");
  if (rule === "precision") {
    return {reason:"题干同时要求小数位数并接受等值分数，现有判分方式无法同时检查这两项"};
  }
  if (rule === "conflict") return {reason:"小数和分数的填写要求有冲突，请明确可以使用哪种写法"};
  if (rule === "fractionOnly") {
    if (decimal || (/最简分数|约分/u.test(instruction) && !compareExplicitFill(answer,answer,"reducedRational"))) {
      return {reason:"请按题干要求把标准答案改为分数，并检查是否需要约分"};
    }
    if (mode !== "text") return {reason:"题干只接受分数，当前判分也接受小数",mode:"text"};
    return;
  }
  if (rule === "noFraction") {
    if (!decimal) return {reason:"题干不接受分数，请先改正分数形式的标准答案"};
    const next = restrictFractionMode(instruction,answer,mode);
    if (!next) return;
    return {reason:"题干不接受分数，当前判分却允许分数",...(next === "decimal" && {mode:next})};
  }
  if (mode !== "text" && mode !== "decimal") return;
  if (!compareExplicitFill(answer,answer,rule)) return;
  return {reason:"题干允许等值分数，当前判分可能将正确写法判错",mode:rule};
}
