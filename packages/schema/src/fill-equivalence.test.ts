import { it, expect } from "vitest";
import { fillModeCorrection, suggestLegacyFillModes, compareExplicitFill, compareFillAnswer, suggestFillModes, type FillMode } from "./index.ts";

const cases: readonly [Exclude<FillMode,"text">,string,string,string][] = [
  ["signedDecimal","+7 m","+7.0 m","7 m"],
  ["signedDecimal","-5","−5.00","+5"],
  ["radical","√2","2^(1/2)","1.41421356"],
  ["radical","-2\\sqrt{2}","-sqrt(8)","√8"],
  ["radical","1/2√8","√2","√-2"],
  ["rational","0.50","1/2","0/0"],
  ["rational","-1/2","$-\\frac{2}{4}$","-1/3"],
  ["radical","√2/2","$\\frac{\\sqrt{2}}{2}$","-√2/2"],
  ["radical","-2","-√4","√4"],
  ["radical","0","-√0","√0/0"],
  ["quantity","72 km/h","20 m/s","20 m/s²"],
  ["quantity","1 m/s²","100 cm/s^2","100 cm/s"],
  ["quantity","0.25 小时","15 min","15 ms"],
  ["quantity","1 米","100 cm","1 m²"],
  ["quantity","10 m","1000 cm","1000 mm"],
  ["quantity","1000 mA","1 A","1 a"],
  ["quantity","1 L","1000 cm^3","1000 mm³"],
  ["quantity","1 kΩ","1000 Ω","1 MΩ"],
];
it.each(cases)("显式判分 %s 把 %s 与 %s 判为等值", (mode, a,b,bad) => {
  expect(compareExplicitFill(a,b,mode)).toBe(true);
  expect(compareExplicitFill(a,bad,mode)).toBe(false);
});
it("样卷四道填空的七个整数分别接收等值小数，正号限制依然有效", () => {
  const items: readonly [string, string[]][] = [
    ["最值之差（只填数值）",["8"]], ["两个空均只填数值",["3","2"]],
    ["位移必须带正负号，路程含单位",["+7 m","11 m"]], ["速度与位移两空只填数值",["3","50"]],
  ];
  for (const [title,ans] of items) {
    const modes = suggestFillModes(title,ans);
    for (const [i] of ans.entries()) {
      const entry = ans.map((v,j)=> i === j ? v.replace(/\d+/u,"$&.0") : v);
      expect(compareFillAnswer(ans,entry,modes)).toBe(true);
      expect(compareFillAnswer(ans,entry)).toBe(false);
    }
  }
  expect(compareFillAnswer(["+7 m","11 m"],["7 m","11 m"],["signedDecimal","decimal"])).toBe(false);
});
it("精度、编号、格式限制不自动放宽，拒绝超长输入、复合表达式和错误量纲", () => {
  for (const title of ["保留两位小数","数值编号","按指定格式填写数值","只填整数"]) {
    expect(suggestFillModes(title,["8"])).toEqual(["text"]);
  }
  expect(compareExplicitFill("3","1+2","rational")).toBe(false);
  expect(compareExplicitFill("10 m","10 s","quantity")).toBe(false);
  expect(compareExplicitFill("3","√"+"9".repeat(501),"radical")).toBe(false);
  expect(compareExplicitFill("0.5","1/2","decimal")).toBe(false);
});

it("分数的斜线不是分隔符，文本模式、换算和最简比分开比较", () => {
  expect(compareFillAnswer(["0.5","3/4"],"1/2／0.75",["rational","rational"])).toBe(true);
  expect(compareFillAnswer(["0.5","3/4"],"1/2/0.75",["rational","rational"])).toBe(false);
  expect(suggestFillModes("计算速度，允许单位换算",["36 km/h"])).toEqual(["quantity"]);
  expect(suggestFillModes("求两数最简整数比",["2:3"])).toEqual(["simplestRatio"]);
  expect(suggestFillModes("计算比值，不允许换算",["1 km"])).toEqual(["text"]);
  expect(suggestFillModes("计算两个位移，两空均须带正负号",["+8","5"])).toEqual(["signedDecimal","text"]);
  expect(suggestFillModes("计算结果可用分数或小数",["1/2"])).toEqual(["rational"]);
  expect(suggestFillModes("比分为 ____",["1:2"])).toEqual(["text"]);
});

it("最简根式允许不同键盘记法，拒绝平方因子、未约尽系数和超界数", () => {
  const value = "2\\sqrt{3}";
  for (const input of ["2√3", "$2\\,\\sqrt{3}$", "2 sqrt(3)"]) {
    expect(compareExplicitFill(value,input,"simplestRadical")).toBe(true);
  }
  for (const input of ["√12","2√3/1","3.4641","4√3/2","-2√3","1/2√3/2","√-1","√0"]) {
    expect(compareExplicitFill(value,input,"simplestRadical")).toBe(false);
  }
  expect(compareExplicitFill("23√2","2 3√2","simplestRadical")).toBe(false);
  expect(compareExplicitFill("√1000001","√1000001","simplestRadical")).toBe(false);
  expect(compareExplicitFill("√12",value,"radical")).toBe(true);
  expect(compareExplicitFill("-√2/2","-\\frac{1}{2}\\sqrt{2}","simplestRadical")).toBe(true);
  expect(compareExplicitFill("√2/2","\\frac{\\sqrt{2}}{2}","simplestRadical")).toBe(true);
});
it("小数或最简分数与普通等值分数是不同要求", () => {
  for (const s of ["418/5","83.60","\\frac{418}{5}"]) expect(compareExplicitFill("83.6",s,"reducedRational")).toBe(true);
  for (const s of ["836/10","-418/-5","836e-1","0/0"]) expect(compareExplicitFill("83.6",s,"reducedRational")).toBe(false);
  expect(compareExplicitFill("83.6","836/10","rational")).toBe(true);
  expect(compareExplicitFill("-0.5","-1/2","reducedRational")).toBe(true);
  expect(compareExplicitFill("1","1/1","reducedRational")).toBe(false);
});

it("新卷和教师建议都尊重明确格式，旧录像保留原建议", () => {
  const title = "计算长度，结果写成最简二次根式";
  expect(suggestLegacyFillModes(title,["2√3"])).toEqual(["radical"]);
  expect(suggestFillModes(title,["2√3"])).toEqual(["simplestRadical"]);
  expect(suggestFillModes(title,["√12"])).toEqual(["text"]);
  expect(suggestFillModes("计算结果写成小数或最简分数",["83.6"])).toEqual(["reducedRational"]);
  const physics = "位移与路程的单位均为 m，位移必须带正负号";
  expect(fillModeCorrection(physics,"-2 m","quantity")?.mode).toBe("signedDecimal");
  expect(fillModeCorrection(physics,"14 m","quantity")?.mode).toBe("decimal");
  expect(fillModeCorrection("速度单位为 m/s，允许换算","4 m/s","quantity")).toBeUndefined();
  expect(fillModeCorrection("速度单位为 m/s，不允许换算","4 m/s","quantity")?.mode).toBe("decimal");
  expect(fillModeCorrection("写出数值和单位","0.48 A","quantity")).toBeUndefined();
});
