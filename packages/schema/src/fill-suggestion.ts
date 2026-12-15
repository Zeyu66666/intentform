import { compareExplicitFill, type FillMode } from "./fill-comparison.ts";

/** 保留 v10 缺省判分的原始决策，按实际命中的版本回放。 */
export function suggestLegacyFillModes(title: string, answers: readonly string[]): FillMode[] {
  const restricted = /保留|小数(?:点后|位)|精确到|有效数字|近似值|化简|最简分数|科学[计记]数|按.{0,8}格式|必须(?:为|是|写成)|编号|序号|代码|位数|几位数|整数形式|(?:只能|须|仅|要求|统一)(?:用|填|写)?(?:分数|小数)|小数形式|分数形式|只填整数|不要(?:用|写)?(?:分数|小数)|不允许|不得|禁止/u.test(title);
  const numeric = /数值|填数|计算|多少|为\s*[_＿]|等于\s*[_＿]|[=＝][$]?\s*[_＿]|速度|位移|路程|电流|电压|电阻|质量|长度|温度|坐标|距离|面积|时间|最[大小]值|比值/u.test(title);
  const signRequired = /带.{0,4}(?:正负号|符号|正号)|写.{0,3}正负号|正数.{0,8}[+＋]/u.test(title);
  return answers.map(a => {
    if (restricted || /时间[点时]|时刻|钟表|比分|日期|邮编/u.test(title)) return "text";
    if (/比/u.test(title) && compareExplicitFill(a, a, "ratio")) {
      if (/最简/u.test(title)) return compareExplicitFill(a, a, "simplestRatio") ? "simplestRatio" : "text";
      if (/整数比|比值|比例|之比/u.test(title)) return "ratio";
    }
    if (!numeric || /^[$]?[+-]?0\d/u.test(a.trim())) return "text";
    if (signRequired && compareExplicitFill(a, a, "signedDecimal")) return "signedDecimal";
    if (signRequired && (answers.length === 1 || /(?:都|均|每空|各空|所有).{0,8}(?:正负号|符号|正号)/u.test(title))) return "text";
    if (/允许.{0,6}(?:换算|不同单位)/u.test(title) && compareExplicitFill(a, a, "quantity")) return "quantity";
    if (/(?:分数.*小数|小数.*分数)/u.test(title) && compareExplicitFill(a, a, "rational")) return "rational";
    if (/根式|根号/u.test(title) && compareExplicitFill(a, a, "radical")) return "radical";
    if (compareExplicitFill(a, a, "decimal") && !/^[+-]?\d+(?:\.\d+)?\s*[\u4e00-\u9fff]+$/u.test(a.trim())) return "decimal";
    return "text";
  });
}

const SIMPLE_ROOT = /最简(?:二次)?根式|根式.{0,5}化(?:到|成|为)最简/u;
const MIXED_FRACTION = /(?:小数.{0,8}最简分数|最简分数.{0,8}小数)/u;
const FIXED_UNIT = /(?:单位(?:均|都)?(?:为|是|用|统一|取|[：:])|(?:必须|要求|须|请)(?:使用|用|以|写出单位)\s*[$\\]?(?:[a-zA-ZμΩ℃]|米|千米|秒|分钟|克|千克)|一律用|按指定单位|不得换算|不允许(?:单位)?换算)/u;
const CONVERT = /允许.{0,6}(?:换算|不同单位)|可(?:以)?(?:使用|换算成|换用)(?:其他|其它|不同|等值)单位/u;
const FORBID = /禁止|不得|不(?:能|允许|可)|必须.{0,5}位小数|保留|精确到|有效数字|只填整数|编号|序号|代码|科学[记计]数/u;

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
  return suggestLegacyFillModes(title,answers).map((mode,i) => {
    const a = answers[i] ?? "";
    if (!FORBID.test(title) && !/^[$]?[+-]?0\d/u.test(a.trim())) {
      if (SIMPLE_ROOT.test(title) && compareExplicitFill(a,a,"simplestRadical")) return "simplestRadical";
      if (MIXED_FRACTION.test(title) && compareExplicitFill(a,a,"reducedRational")) return "reducedRational";
    }
    return fillModeCorrection(title,a,mode)?.mode ?? mode;
  });
}
