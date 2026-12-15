import { compareExplicitFill, type FillMode } from "./fill-comparison.ts";

/** 保留 v10 缺省判分的原始决策，按实际命中的版本回放。 */
export function suggestLegacyFillModes(title: string, answers: readonly string[]): FillMode[] {
  return answers.map(answer => basicFillMode(title, answer, answers.length));
}

function basicFillMode(title: string, a: string, count: number): FillMode {
  const restricted = /保留|小数(?:点后|位)|精确到|有效数字|近似值|化简|最简分数|科学[计记]数|按.{0,8}格式|必须(?:为|是|写成)|编号|序号|代码|位数|几位数|整数形式|(?:只能|须|仅|要求|统一)(?:用|填|写)?(?:分数|小数)|小数形式|分数形式|只填整数|不要(?:用|写)?(?:分数|小数)|不允许|不得|禁止/u.test(title);
  const numeric = /数值|填数|计算|多少|为\s*[_＿]|等于\s*[_＿]|[=＝][$]?\s*[_＿]|速度|位移|路程|电流|电压|电阻|质量|长度|温度|坐标|距离|面积|时间|最[大小]值|比值/u.test(title);
  const signRequired = /带.{0,4}(?:正负号|符号|正号)|写.{0,3}正负号|正数.{0,8}[+＋]/u.test(title);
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
const MIXED_FRACTION = /(?:小数.{0,8}最简分数|最简分数.{0,8}小数)/u;
const FIXED_UNIT = /(?:单位(?:均|都)?(?:为|是|用|统一|取|[：:])|(?:必须|要求|须|请)(?:使用|用|以|写出单位)\s*[$\\]?(?:[a-zA-ZμΩ℃]|米|千米|秒|分钟|克|千克)|一律用|按指定单位|不得换算|不允许(?:单位)?换算)/u;
const CONVERT = /允许.{0,6}(?:换算|不同单位)|可(?:以)?(?:使用|换算成|换用)(?:其他|其它|不同|等值)单位/u;
const FORBID = /禁止|不得|不(?:能|允许|可)|必须.{0,5}位小数|保留|精确到|有效数字|只填整数|编号|序号|代码|科学[记计]数/u;

const FORMAT_WORD = /单位|换算|分数|小数|正负号|正号|带符号|根式|整数比|有效数字|精确到|只填|数值|保留|格式|编号|序号|代码/u;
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

/** 明确要求正数写出正号时，未带正号的标准答案本身也需要教师检查。 */
export function missingPositiveSign(instruction: string, answer: string, count: number): boolean {
  if (!compareExplicitFill(answer, answer, "decimal")) return false;
  const number = /^\s*\$?\s*(\d+(?:\.\d*)?|\.\d+)/u.exec(answer)?.[1];
  if (!number || !/[1-9]/u.test(number)) return false;
  if (/(?:无须|无需|不用|不必|不要|禁止|不带|可不|不要求|可省略).{0,5}(?:正号|正负号|符号)|正号.{0,4}(?:省略|可选)/u.test(instruction)) return false;
  const sign = /(?:带|写|标|加|含).{0,4}(?:正负号|正号|符号)|正数.{0,8}[+＋]/u;
  if (!sign.test(instruction)) return false;
  if (count === 1) return true;
  // “位移带符号”不能推断路程也要正号。多空只处理明确逐空或整组要求。
  return /(?:各空|每空|两空|所有空|均|都|第\s*[一二三四五六七八九十\d]+\s*空|按正方向).{0,9}(?:正负号|正号|符号)|(?:正负号|正号|符号).{0,6}填空/u.test(instruction);
}

type FractionRule = "noFraction" | "precision" | "rational" | "reducedRational";
export interface FractionAdvice {
  readonly reason: string;
  readonly mode?: "rational" | "reducedRational" | "decimal";
}

/** 只识别作答格式。没有明确许可时不根据题目出现“分数”一词放宽判分。 */
export function fractionRule(instruction: string): FractionRule | undefined {
  const text = instruction.normalize("NFKC").replace(/[\s$]/gu,"");
  if (/(?:不允许|不得|不可|不接受|不要|禁止|不能|不支持|不准)(?:使用|写成|用|填入|填写|写|填)?(?:等值|最简)?分数|分数(?:形式|写法)?(?:不计分|不得分|不接受|不算对)|(?:只能|只|仅|必须)(?:用|接受|写成|填入|填写|填|写)?小数(?!或|和|与|、)/u.test(text)) {
    return "noFraction";
  }
  if (!/(?:小数(?:或|和|、|或者|与)(?:最简)?分数|(?:最简)?分数(?:或|和|、|或者|与)小数|(?:等值的?|等价的?)分数(?:也|同样|亦)?(?:视为正确|正确|算对|给分|可以|可用)|(?:允许|接受)(?:使用|写成|填)?(?:等值|最简)?分数)/u.test(text)) return;
  if (/保留|点后.{0,4}位|精确|舍入|近似|约等于|有效数字/u.test(text)) return "precision";
  if (/正负号|正号|带符号|指定格式|科学[计记]数|编号|整数形式|只填整数|不得|禁止|不允许|不接受|不支持|不可|不能/u.test(text)) return;
  return /最简分数/u.test(text) ? "reducedRational" : "rational";
}

/** 只给教师建议，不在生成或旧卷回放时自动扩大可得分的答案范围。 */
export function fractionAdvice(instruction:string, answer:string, mode:FillMode): FractionAdvice | undefined {
  const rule = fractionRule(instruction);
  if (!rule || !compareExplicitFill(answer,answer,"rational") || /^\$?[+-]?0\d/u.test(answer.trim())) return;
  if (rule === "precision") {
    return {reason:"题干同时要求小数位数并接受等值分数，现有判分方式无法同时检查这两项"};
  }
  if (rule === "noFraction") {
    if (mode !== "rational" && mode !== "reducedRational") return;
    const canUseDecimal = compareExplicitFill(answer,answer,"decimal") && !/正负号|正号|带符号|指定格式|小数位|点后|舍入/u.test(instruction) &&
      !FORBID.test(instruction.replace(/不允许|禁止|不得/gu,""));
    return {reason:"题干不接受分数，当前判分却允许分数",...(canUseDecimal && {mode:"decimal" as const})};
  }
  if (mode !== "text" && mode !== "decimal") return;
  if (!compareExplicitFill(answer,answer,rule)) return;
  return {reason:"题干允许等值分数，当前判分可能将正确写法判错",mode:rule};
}

export interface FillModeCorrection {
  readonly mode: FillMode;
  readonly reason: string;
}

/** 只收紧模型给出的过宽规则。编辑旧题时只提示，判分永远读快照里的模式。 */
export function fillModeCorrection(title: string, answer: string, mode: FillMode): FillModeCorrection | undefined {
  if (mode === "radical" && SIMPLE_ROOT.test(title)) {
    return { mode: compareExplicitFill(answer,answer,"simplestRadical") ? "simplestRadical" : "text",
      reason: "题干要求最简根式，当前方式也接受未化简的根式" };
  }
  if (mode === "rational" && /最简分数/u.test(title)) {
    return { mode: MIXED_FRACTION.test(title) && compareExplicitFill(answer,answer,"reducedRational") ? "reducedRational" : "text",
      reason: "题干要求分数约简，当前方式也接受未约分的写法" };
  }
  if (mode === "quantity" && FIXED_UNIT.test(title) && compareExplicitFill(answer,answer,"decimal") &&
      (!CONVERT.test(title) || /禁止|不得|不允许|不可/u.test(title))) {
    const signed = /带.{0,4}(?:正负号|符号|正号)|写.{0,3}正负号/u.test(title);
    return { mode: signed && compareExplicitFill(answer,answer,"signedDecimal") ? "signedDecimal" : "decimal",
      reason: "题干指定了单位，当前方式也接受换算后的单位" };
  }
  return undefined;
}

export function suggestFillModes(title: string, answers: readonly string[]): FillMode[] {
  return fillInstructionsByBlank(title, answers.length).map((instruction, i) => {
    const a = answers[i] ?? "";
    if (missingPositiveSign(instruction, a, answers.length)) return "text";
    const mode = basicFillMode(instruction, a, answers.length);
    if (fractionRule(instruction) === "noFraction" && (mode === "rational" || MIXED_FRACTION.test(instruction))) return "text";
    if (!FORBID.test(instruction) && !/^[$]?[+-]?0\d/u.test(a.trim())) {
      if (SIMPLE_ROOT.test(instruction) && compareExplicitFill(a,a,"simplestRadical")) return "simplestRadical";
      if (MIXED_FRACTION.test(instruction) && compareExplicitFill(a,a,"reducedRational")) return "reducedRational";
    }
    return fillModeCorrection(instruction,a,mode)?.mode ?? mode;
  });
}
