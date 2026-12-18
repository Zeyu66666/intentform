import { compareExplicitFill, type FillMode } from "./fill-comparison.ts";
import { missingPositiveSign, signRule, withoutSignRestriction } from "./fill-sign.ts";
import { fractionOnlyMode, fractionRule, restrictFractionMode } from "./fill-fractions.ts";
export { missingPositiveSign } from "./fill-sign.ts";
export { fractionAdvice, fractionCandidateAllowed, fractionRule, type FractionAdvice } from "./fill-fractions.ts";

/** 保留 v10 缺省判分的原始决策，按实际命中的版本回放。 */
export function suggestLegacyFillModes(title: string, answers: readonly string[]): FillMode[] {
  return answers.map(answer => basicFillMode(title, answer, answers.length));
}

function basicFillMode(title: string, a: string, count: number, requireSign?: boolean): FillMode {
  const restricted = /保留|小数(?:点后|位)|精确到|有效数字|近似值|化简|最简分数|科学[计记]数|按.{0,8}格式|必须(?:为|是|写成)|编号|序号|代码|位数|几位数|整数形式|(?:只能|须|仅|要求|统一)(?:用|填|写)?(?:分数|小数)|小数形式|分数形式|只填整数|不要(?:用|写)?(?:分数|小数)|不允许|不得|禁止/u.test(title);
  const numeric = /数值|填数|计算|多少|为\s*[_＿]|等于\s*[_＿]|[=＝][$]?\s*[_＿]|速度|位移|路程|电流|电压|电阻|质量|长度|温度|坐标|距离|面积|时间|最[大小]值|比值/u.test(title);
  const signRequired = requireSign ?? /带.{0,4}(?:正负号|符号|正号)|写.{0,3}正负号|正数.{0,8}[+＋]/u.test(title);
  if (restricted || /时间[点时]|时刻|钟表|比分|日期|邮编/u.test(title)) return "text";
  if (/比/u.test(title) && compareExplicitFill(a, a, "ratio")) {
    if (/最简/u.test(title)) return compareExplicitFill(a, a, "simplestRatio") ? "simplestRatio" : "text";
    if (/整数比|比值|比例|之比/u.test(title)) return "ratio";
  }
  if (!numeric || /^[$]?[+-]?0\d/u.test(a.trim())) return "text";
  if (signRequired && compareExplicitFill(a, a, "signedDecimal")) return "signedDecimal";
  if (signRequired && (count === 1 || /(?:都|均|每空|各空|所有).{0,8}(?:正负号|符号|正号)/u.test(title))) return "text";
  if (/允许.{0,6}(?:换算|不同单位)/u.test(title) && compareExplicitFill(a, a, "quantity")) return "quantity";
  if (/(?:分数.*小数|小数.*分数)/u.test(title) && compareExplicitFill(a, a, "rational")) return "rational";
  if (/根式|根号/u.test(title) && compareExplicitFill(a, a, "radical")) return "radical";
  if (compareExplicitFill(a, a, "decimal") && !/^[+-]?\d+(?:\.\d+)?\s*[\u4e00-\u9fff]+$/u.test(a.trim())) return "decimal";
  return "text";
}

const SIMPLE_ROOT = /最简(?:二次)?根式|根式.{0,5}化(?:到|成|为)最简/u;
const FIXED_UNIT = /(?:单位(?:均|都)?(?:为|是|用|统一|取|[：:])|(?:必须|要求|须|请)(?:使用|用|以|写出单位)\s*[$\\]?(?:[a-zA-ZμΩ℃]|米|千米|秒|分钟|克|千克)|一律用|按指定单位|不得换算|不允许(?:单位)?换算)/u;
const CONVERT = /允许.{0,6}(?:换算|不同单位)|可(?:以)?(?:使用|换算成|换用)(?:其他|其它|不同|等值)单位/u;
const FORBID = /禁止|不得|不(?:能|允许|可)|必须.{0,5}位小数|保留|精确到|有效数字|只填整数|编号|序号|代码|科学[记计]数/u;

const FORMAT_WORD = /单位|换算|分数|小数|正负号|正号|正数.{0,10}[+＋]|带符号|根式|整数比|最简比|有效数字|精确到|只填|数值|保留|格式|编号|序号|代码/u;
const SHARED_RULE = /(?:各|每|所有|两|三|四|全部|这几)(?:个)?空|均(?:要|须|可|用|填|写|带|需|保留)|一律|统一/u;

/** 只拆明确写明第几空的要求和紧跟空格的括注。其余文字按全题要求处理。 */
export function fillInstructionsByBlank(title: string, count: number): readonly string[] {
  const local = new Map<number, string[]>();
  const shared = (): string[] => Array.from({ length: count }, () => title);
  if (count < 2) return shared();
  const add = (index: number, text: string): void => {
    const parts = local.get(index) ?? [];
    parts.push(text);
    local.set(index, parts);
  };
  const ordinal = /第\s*(\d+|[一二三四五六七八九十])\s*(?:个)?空/gu;
  const blanks = [...title.matchAll(/[_＿]{2,}/gu)];
  if (blanks.length > 0 && blanks.length !== count) return shared();
  // “第一空和第二空”及连续列举不能可靠地分配给单个空，保留原句。
  if (/空\s*[、和与及]\s*第/u.test(title)) return shared();
  let ambiguous = false;
  const assign = (clause: string, number: string): string => {
    if (!FORMAT_WORD.test(clause) || SHARED_RULE.test(clause.replace(ordinal, ""))) return clause;
    const index = /^\d+$/u.test(number) ? Number(number) - 1 : "一二三四五六七八九十".indexOf(number);
    if (index < 0 || index >= count || (clause.match(ordinal)?.length ?? 0) !== 1) {
      ambiguous = true;
      return clause;
    }
    add(index, clause);
    return "";
  };
  // “第 1 空填位移（须写出正负号与单位，格式如…）：____”的括注也属于第 1 空。
  let common = title.replace(/第\s*(\d+|[一二三四五六七八九十])\s*(?:个)?空[^，,。；;！？()（）\n_＿]*(?:[（(][^()（）\n_＿]+[）)])?/gu, assign);
  if (ambiguous) return shared();
  let index = 0;
  common = common.replace(/([_＿]{2,})(?:\s*[（(]([^（）()\n_＿]+)[）)])?/gu, (part: string, blank: string, note?: string) => {
    const current = index++;
    if (!note || !FORMAT_WORD.test(note) || SHARED_RULE.test(note) || note.match(ordinal)) return part;
    add(current, `第 ${current + 1} 空${note}`);
    return blank;
  });
  if (!local.size) return shared();
  return Array.from({ length: count }, (_, i) => [common, ...(local.get(i) ?? [])].join("。"));
}

export interface FillModeCorrection {
  readonly mode: FillMode;
  readonly reason: string;
}

/** 只收紧模型给出的过宽规则。编辑旧题时只提示，判分永远读快照里的模式。 */
export function fillModeCorrection(title: string, answer: string, mode: FillMode): FillModeCorrection | undefined {
  if (mode === "signedDecimal" && /保留.{0,6}位|小数点后.{1,4}位|精确到|有效数字/u.test(title)) {
    return { mode:"text", reason:"带符号数值判分不检查小数位数，请核对标准答案的精度" };
  }
  if ((mode === "decimal" || mode === "quantity" || mode === "rational" || mode === "reducedRational") &&
      signRule(title) === "required" && compareExplicitFill(answer,answer,"signedDecimal")) {
    return { mode: /保留|精确到|有效数字/u.test(title) ? "text" : "signedDecimal",
      reason: "题干要求写出正负号，请核对这空的判分方式" };
  }
  const fraction = restrictFractionMode(title,answer,mode);
  if (fraction) return { mode:fraction, reason:"请按题干要求核对小数和分数的写法" };
  if (mode === "radical" && SIMPLE_ROOT.test(title)) {
    return { mode: compareExplicitFill(answer,answer,"simplestRadical") ? "simplestRadical" : "text",
      reason: "题干要求最简根式，当前方式也接受未化简的根式" };
  }
  if (mode === "rational" && fractionRule(title) === "reducedRational") {
    return { mode: compareExplicitFill(answer,answer,"reducedRational") ? "reducedRational" : "text",
      reason: "题干要求分数约简，当前方式也接受未约分的写法" };
  }
  if (mode === "quantity" && FIXED_UNIT.test(title) && compareExplicitFill(answer,answer,"decimal") &&
      (!CONVERT.test(title) || /禁止|不得|不允许|不可/u.test(title))) {
    return { mode: "decimal",
      reason: "题干指定了单位，当前方式也接受换算后的单位" };
  }
  return undefined;
}

export function suggestFillModes(title: string, answers: readonly string[]): FillMode[] {
  return fillInstructionsByBlank(title, answers.length).map((instruction, i) => {
    const a = answers[i] ?? "";
    if (missingPositiveSign(instruction, a, answers.length)) return "text";
    const sign = signRule(instruction);
    if (sign === "omit") return "text";
    const mode = basicFillMode(withoutSignRestriction(instruction), a, answers.length, sign === "required");
    if (sign === "required" && (mode === "signedDecimal" || mode === "text")) return mode;
    const rule = fractionRule(instruction);
    if (rule === "fractionOnly") return fractionOnlyMode(instruction,a);
    if (rule === "conflict" || rule === "precision") return "text";
    if (mode === "rational" && !rule) return "text";
    if (!FORBID.test(instruction) && !/^[$]?[+-]?0\d/u.test(a.trim())) {
      if (SIMPLE_ROOT.test(instruction) && compareExplicitFill(a,a,"simplestRadical")) return "simplestRadical";
      if (rule === "reducedRational" && compareExplicitFill(a,a,"reducedRational")) return "reducedRational";
    }
    return fillModeCorrection(instruction,a,mode)?.mode ?? mode;
  });
}
