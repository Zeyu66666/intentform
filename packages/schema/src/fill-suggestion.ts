import { compareExplicitFill, type FillMode } from "./fill-comparison.ts";

/** 仅用于新生成的题和教师主动采用的建议。不能用于判已发布的旧卷。 */
export function suggestFillModes(title: string, answers: readonly string[]): FillMode[] {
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
