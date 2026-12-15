import { describe, expect, it } from "vitest";
import {
  compareFillAnswer, fillModeCorrection, missingPositiveSign, reviewQuizItems,
  suggestFillModes, suggestLegacyFillModes,
} from "./index.ts";

describe("正号是否必须写出", () => {
  it.each(["正号不可省略","正号不能省去","正数的正号不得省略","请写出正号","必须标明正负号","正数前必须加 +","正数要写“＋”","正数也要写+号","正数需带+号","不要省略正号","用正负号表示方向"])(
    "题目明确要求正号 · %s", rule => {
      const title = "计算位移为 ____，" + rule;
      expect(missingPositiveSign(title,"2 m",1)).toBe(true);
      expect(suggestFillModes(title,["2 m"])).toEqual(["text"]);
      const modes = suggestFillModes(title,["+2 m"]);
      expect(modes).toEqual(["signedDecimal"]);
      expect(compareFillAnswer(["+2 m"],["2.0 m"],modes)).toBe(false);
      expect(compareFillAnswer(["+2 m"],["+2.0 m"],modes)).toBe(true);
      expect(fillModeCorrection(title,"+2 m","decimal")?.mode).toBe("signedDecimal");
    });

  it.each(["不用带正负号","可不写正号","正号可省略","允许省略正号","可以不写正号","正号可写可不写","无须标正负号","正数前的 + 可以省略","正数可以不带 +"])(
    "正号可选 · %s", rule => {
      const title = "计算位移为 ____，" + rule;
      expect(missingPositiveSign(title,"2 m",1)).toBe(false);
      for (const answer of ["2 m","+2 m"]) {
        const modes = suggestFillModes(title,[answer]);
        expect(modes).toEqual(["decimal"]);
        expect(compareFillAnswer([answer],["-2 m"],modes)).toBe(false);
        expect(compareFillAnswer([answer],["2.0 m"],modes)).toBe(true);
      }
    });

  it("不把一空的要求套到其余空，也不混淆零和负数", () => {
    const title = "位移为____（正号不得省略），路程为____（可以不写正号）。";
    const item = {id:"two",type:"fill",required:true,title,answer:["2 m","4 m"]} as const;
    const issues = reviewQuizItems([item]).get("two") ?? [];
    expect(issues.find(i=>i.kind==="signFormat")?.evidence).toContain("第 1 空的标准答案");
    expect(suggestFillModes(title,["+2 m","4 m"])).toEqual(["signedDecimal","decimal"]);
    for (const value of ["0","0.00","-5","−2 m","+8 m"]) {
      expect(missingPositiveSign("请写正号",value,1)).toBe(false);
    }
    expect(suggestLegacyFillModes("计算位移，正号不可省略",["+2 m"])).toEqual(["decimal"]);
  });

  it("单位符号和数学符号没有正负号要求", () => {
    for (const rule of ["标明单位符号","写出单位符号","保留数学符号","填写元素符号"]) {
      expect(missingPositiveSign("计算位移为 ____，"+rule,"2",1)).toBe(false);
    }
  });

  it("同时要求小数位和正号时不自动切换，避免丢精度", () => {
    expect(suggestFillModes("计算结果为 ____，保留两位小数，正号不可省略",["+1.00"])).toEqual(["text"]);
  });
});
