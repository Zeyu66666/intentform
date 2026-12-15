import { compareExplicitFill } from "./fill-comparison.ts";

type SignRule = "required" | "optional" | "omit";

// 去除符号要求里的否定词后再判断其余限制，避免把“不得省略正号”当作禁止数值比较。
const requiredByOmission = /(?:正负号|正号|正数前的?\+)(?:均|都|一律)?(?:不可(?:以)?|不能|不准|不得|禁止|不允许|切勿|不要)(?:省略|省去|略去)|(?:不可(?:以)?|不能|不准|不得|禁止|不允许|切勿|不要)(?:省略|省去|略去)(?:正数的?)?(?:正号|正负号)/gu;
export function withoutSignRestriction(instruction: string): string {
  return instruction.replace(requiredByOmission, "带正负号");
}

/** 仅识别数值正负号，不把“请标明单位符号”解释为正数必须带 +。 */
export function signRule(instruction: string): SignRule | undefined {
  const text = instruction.normalize("NFKC").replace(/[\s$“”「」"‘’]/gu, "");
  if (!/正负号|正号|带符号|写出符号|标明符号|标注符号|正数.{0,9}\+/u.test(text)) return;
  if (withoutSignRestriction(text) !== text) return "required";
  if (/(?:不要|禁止|不准|不能|不可(?:以)?|不得|不允许)(?:写出?|加上?|带上?|标明?)?(?:正号|正负号|符号)/u.test(text)) return "omit";
  if (/(?:无须|无需|不用|不必|可(?:以)?不|不要求|允许不)(?:写出?|带上?|加上?|标明?|标注)?(?:正负号|正号|符号|\+)|(?:正号|正负号|正数前的?\+)(?:均|都)?(?:可(?:以)?|允许)?(?:省略|省去|略去|可选|可写可不写)|(?:可(?:以)?|允许)(?:省略|省去|略去)(?:正数的?)?(?:正号|正负号)/u.test(text)) return "optional";
  if (/(?:带|写|标|加|含)(?:出|上|明|注|清|好|有)?(?:表示方向的)?(?:正负号|正号|符号)|正数(?:前面?|的)?(?:也|均|都)?(?:必须|需要?|须|要|应)(?:写出?|带上?|加上?|标明?)?\+|正数前(?:加|写|带|标)\+|(?:正号|正负号|正数的?\+)(?:必须|务必|须|需要)写|用正负号表示方向/u.test(text)) return "required";
  return;
}

/** 只有明确指明的空、或整组要求，才提醒补正号。零和负数无须补号。 */
export function missingPositiveSign(instruction: string, answer: string, count: number): boolean {
  if (signRule(instruction) !== "required" || !compareExplicitFill(answer, answer, "decimal")) return false;
  const number = /^\s*\$?\s*(\d+(?:\.\d*)?|\.\d+)/u.exec(answer)?.[1];
  if (!number || !/[1-9]/u.test(number)) return false;
  return count === 1 || /(?:各空|每空|两空|所有空|均|都|第\s*[一二三四五六七八九十\d]+\s*空|按正方向).{0,18}(?:正负号|正号|带符号|正数)|(?:正负号|正号|带符号).{0,6}填空/u.test(instruction);
}
