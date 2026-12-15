import { describe, expect, it } from "vitest";
import {
  compareFillAnswer, fillModeCorrection, fractionAdvice, fractionRule, reviewQuizItems,
  suggestFillModes, suggestLegacyFillModes,
} from "./index.ts";

describe("按题干约束分数和小数", () => {
  it.each(["只收分数","请用最简分数作答","只接受最简分数","仅用分数作答","请写成分数形式","只允许填写分数","必须用最简分数表示","不要用小数，允许分数","分数形式作答，不接受小数"])(
    "仅收分数时不同时放开小数 · %s", format => {
      const title = "结果为 ____，"+format;
      expect(fractionRule(title)).toBe("fractionOnly");
      expect(suggestFillModes(title,["0.5"])).toEqual(["text"]);
      expect(fractionAdvice(title,"0.5","decimal")?.reason).toContain("标准答案");
      const target = format.includes("最简") ? "simplestFraction" : "fraction";
      expect(suggestFillModes(title,["1/2"])).toEqual([target]);
      expect(fractionAdvice(title,"1/2","text")?.mode).toBe(target);
      expect(fillModeCorrection(title,"1/2","rational")?.mode).toBe(target);
      expect(compareFillAnswer(["1/2"],["0.5"],["text"])).toBe(false);
      expect(compareFillAnswer(["1/2"],["2/4"],["text"])).toBe(false);
    });

  it.each(["不可以填分数","只允许写成小数","不得使用等值的分数","不接受等价分数","不接受用分数作答",
    "分数形式不给分","不许使用分数","不准写成分数","请勿用分数","分数不予计分","只能填小数"])(
    "禁止分数的明确写法 · %s", format => {
      const title = "结果为 ____，"+format;
      expect(fractionRule(title)).toBe("noFraction");
      const corrected = fillModeCorrection(title,"0.5","rational");
      if (!corrected) throw Error("没有收紧过宽的分数判分");
      expect(compareFillAnswer(["0.5"],["1/2"],[corrected.mode])).toBe(false);
      expect(fractionAdvice(title,"1/2","text")?.reason).toContain("标准答案");
      const item = {type:"fill",id:"frac",required:true,title,answer:["0.5"],fillModes:["rational"]} as const;
      expect(reviewQuizItems([item]).get(item.id)?.filter(n=>n.kind==="formatConflict")).toHaveLength(1);
    });

  it.each(["请勿填写小数或分数","小数或分数均不可","分数和小数都不接受","不接受用小数或分数作答",
    "只接受小数，同时也可以用分数","不要用最简分数或小数","只能填小数，允许等值分数"])(
    "相互矛盾或都不允许时不推荐放宽 · %s", format => {
      const title = "计算结果为 ____，"+format;
      expect(fractionRule(title)).toBe("conflict");
      expect(suggestFillModes(title,["0.5"])).toEqual(["text"]);
      expect(fractionAdvice(title,"0.5","decimal")?.mode).toBeUndefined();
      expect(fillModeCorrection(title,"0.5","rational")?.mode).toBe("text");
    });

  it.each(["学习分数和小数的互化","把小数和分数按从小到大排序","请比较分数与小数","分数与小数的关系"])(
    "学科名称不表示允许两种写法 · %s", topic => {
      const title = topic+"。计算结果为 ____";
      expect(fractionRule(title)).toBeUndefined();
      expect(suggestFillModes(title,["0.5"])).not.toContain("rational");
      expect(fractionAdvice(title,"0.5","decimal")).toBeUndefined();
      expect(suggestLegacyFillModes(title,["0.5"])).toEqual(["rational"]);
    });

  it.each(["分数和小数均可","请输入小数或分数","分数形式与小数形式均可","小数、分数都接受","可写成分数或者小数","允许小数或分数","只接受小数或分数"])(
    "明确接受两种写法 · %s", format => {
      const title = "计算结果为 ____，"+format;
      expect(fractionRule(title)).toBe("rational");
      expect(fractionAdvice(title,"0.5","decimal")?.mode).toBe("rational");
    });

  it("最简分数是题目内容时，不强制作答者填分数", () => {
    expect(fractionRule("下列数字中最简分数的个数为____")).toBeUndefined();
  });

  it("两空的格式要求互不影响，禁止分数的空仍按小数位检查", () => {
    const title = "第一空只接受最简分数，第二空保留两位小数。结果为____、____";
    expect(suggestFillModes(title,["1/2","0.50"])).toEqual(["simplestFraction","text"]);
    const allowed = fractionAdvice("只能写小数，结果保留两位","0.50","rational");
    expect(allowed?.mode).not.toBe("decimal");
    expect(fillModeCorrection("不接受分数，保留两位小数","0.50","rational")?.mode).toBe("text");
  });
});

describe("只接受分数的判分方式", () => {
  it.each(["1/2","1／2","2/4","\\frac{2}{4}","\\dfrac{1}{2}","$\\tfrac{3}{6}$"," 3 / 6 "])(
    "分数可等值改写 · %s", input => {
      expect(compareFillAnswer(["1/2"],[input],["fraction"])).toBe(true);
    });
  it.each([".5","0.50","50%","5e-1","1/0","√1/2","1/2 m","2÷4","2/4/1","2 2/44","½","--1/2","-\\frac{-1}{2}"])(
    "限定分数时不接受其他格式 · %s", input => {
      expect(compareFillAnswer(["1/2"],[input],["fraction"])).toBe(false);
    });
  it("分开核查分母、负号与最简要求，保留旧卷匹配方式", () => {
    expect(compareFillAnswer(["-1/2"],["\\frac{-1}{2}"],["simplestFraction"])).toBe(true);
    expect(compareFillAnswer(["1/2"],["2/4"],["simplestFraction"])).toBe(false);
    expect(compareFillAnswer(["1/2"],["-1/-2"],["simplestFraction"])).toBe(false);
    expect(compareFillAnswer(["1/2"],["2/4"])).toBe(false);
    expect(compareFillAnswer(["1/2"],["0.5"],["rational"])).toBe(true);
    expect(compareFillAnswer(["1/2"],["0.5"],["reducedRational"])).toBe(true);
  });
});

it.each(["请写成分数","用分数表示","结果化为最简分数","分数形式作答"])("明确要求分数 · %s", rule=>{
  const stem = "计算结果为____，"+rule+"。";
  expect(fractionRule(stem)).toEqual("fractionOnly");
  const [mode] = suggestFillModes(stem,["1/2"]);
  expect(mode).toBe(rule.includes("最简") ? "simplestFraction" : "fraction");
  expect(fractionAdvice(stem,"1/2",mode ?? "text")).toBeUndefined();
});
it.each(["写成最简分数后，分子是____","用最简分数的性质解答，分母为____",
  "把0.5写成分数形式后，分子与分母的和为____","用分数表示概率的方法有____种",
  "写成最简分数的个数为____"])("问的是分子、分母或个数 · %s", stem=>{
  expect(fractionRule(stem)).toBeUndefined();
  expect(fractionAdvice(stem,"3","text")).toBeUndefined();
});
it("不为带有精度或正号限制的题目放宽判分",()=>{
  expect(suggestFillModes("结果为____，只能写成分数，正号不可省略",["+1/2"])).toEqual(["text"]);
  expect(fillModeCorrection("计算结果为____，保留两位小数，正号不可省略","+1.00","signedDecimal")?.mode).toBe("text");
});
