import { describe, expect, it } from "vitest";
import {
  compareFillAnswer, fillInstructionsByBlank, reviewQuizItems, suggestFillModes, suggestLegacyFillModes,
  type FillMode,
} from "./index.ts";

describe("多空题的书写要求", () => {
  it("不把明确禁止分数的题目放宽为支持分数，保留旧版逻辑", () => {
    const title = "计算结果为____，只接受小数，分数不计分";
    expect(suggestFillModes(title,["0.5"])).not.toContain("rational");
    const item = {id:"avg",type:"fill",title,required:true,answer:["0.5"],fillModes:["rational"]} as const;
    expect(reviewQuizItems([item]).get(item.id)?.[0]?.evidence).toContain("题干不接受分数");
    expect(reviewQuizItems([{...item,fillModes:["decimal"]}]).size).toBe(0);
  });

  it("统计实卷要求保留一位又允许等值分数，审题不能只提示改成文本", () => {
    const title = "结果保留到小数点后一位。加权平均数为 ____ 分（只填数值，与小数等值的分数也视为正确）。";
    const item = {id:"avg",type:"fill",title,required:true,answer:["83.6"],fillModes:["decimal"]} as const;
    const notices = reviewQuizItems([item]).get(item.id) ?? [];
    expect(notices).toHaveLength(1);
    expect(notices[0]?.evidence).toContain("等值分数");
    expect(notices[0]?.correction).not.toContain("切换为文本");
    expect(compareFillAnswer(item.answer,["418/5"],item.fillModes)).toBe(false);
  });

  it("仅在明确允许分数且现有判分不接受时提醒教师，定位到相应一空", () => {
    const title = "第一空保留一位小数，第二空可写成小数或最简分数。计算 ____、____";
    const item = {id:"mix",type:"fill",title,required:true,answer:["1.5","0.5"],fillModes:["text","decimal"]} as const;
    expect(reviewQuizItems([item]).get(item.id)?.[0]?.evidence).toContain("第 2 空");
    expect(reviewQuizItems([{...item,fillModes:["text","reducedRational"]}]).size).toBe(0);
  });

  it.each([
    "速度为 ____（允许单位换算），位移为 ____（单位为 m）",
    "计算速度和位移。第一空允许单位换算，第二空单位为 m",
    "计算速度和位移。第 2 空单位为 m；第 1 空允许单位换算",
  ])("只对允许换算的空建议换算 · %s", title => {
    const expected = ["36 km/h", "5 m"];
    const modes = suggestFillModes(title, expected);
    expect(modes).toEqual(["quantity", "decimal"]);
    expect(compareFillAnswer(expected, ["10 m/s", "5.0 m"], modes)).toBe(true);
    expect(compareFillAnswer(expected, ["10 m/s", "500 cm"], modes)).toBe(false);
    expect(suggestLegacyFillModes(title, expected)).toEqual(["quantity", "quantity"]);
  });

  it("精度要求不影响其他空的最简比，也不误报正确的判分组合", () => {
    const title = "计算两数之比 ____，商为 ____。第一空用最简整数比，第二空保留两位小数";
    const answer = ["2:3", "0.67"];
    expect(suggestFillModes(title, answer)).toEqual(["simplestRatio", "text"]);
    const issues = (fillModes: readonly FillMode[]) => reviewQuizItems([
      { type: "fill", id: "ratio", title, required: true, answer, fillModes },
    ]).get("ratio")?.map(issue => issue.kind) ?? [];
    expect(issues(["simplestRatio", "text"])).toEqual([]);
    expect(issues(["simplestRatio", "decimal"])).toEqual(["precisionFormat"]);
  });

  it("要求只作用于紧邻的空，第一空的分数无需约分", () => {
    const title = "计算结果为 ____（可写小数或分数）和 ____（可写小数或最简分数）";
    const modes = suggestFillModes(title, ["0.5", "0.75"]);
    expect(modes).toEqual(["rational", "reducedRational"]);
    expect(compareFillAnswer(["0.5", "0.75"], ["2/4", "3/4"], modes)).toBe(true);
    expect(compareFillAnswer(["0.5", "0.75"], ["2/4", "6/8"], modes)).toBe(false);
  });

  it("三空题只对指定的一空执行精度要求", () => {
    expect(suggestFillModes("计算速度、位移与路程。第三空保留两位小数", ["1", "2", "3.00"]))
      .toEqual(["decimal", "decimal", "text"]);
  });

  it("直线运动样卷要求带符号时定位漏写正号的标准答案，不改旧卷", () => {
    const item = { type: "fill", id: "motion", required: true,
      title: "请按正方向带符号并写单位填空：(1) 4 s 末物体的速度；(2) 前 6 s 内物体的位移。",
      answer: ["2 m/s", "14 m"] } as const;
    expect(reviewQuizItems([item]).get(item.id)).toMatchObject([
      { kind: "signFormat", evidence: "题干要求带符号，第 1、2 空的标准答案缺少正号" },
    ]);
    expect(suggestFillModes(item.title, item.answer)).toEqual(["text", "text"]);
    expect(item.answer).toEqual(["2 m/s", "14 m"]);
    for (const title of ["位移必须带正负号，路程含单位", "两空不用带符号", "正数可省略正号"]) {
      const issues = reviewQuizItems([{...item, title, answer: ["+2 m", "14 m"]}]).get(item.id) ?? [];
      expect(issues.map(issue => issue.kind)).not.toContain("signFormat");
    }
  });

  it("位移前的格式示例不会让另一空的路程也必须带正号", () => {
    const title = "第 1 空填位移（须写出正负号与单位，格式如「+10 m」）：____；第 2 空填路程（须写出单位，格式如「18 m」）：____。";
    const item = { type: "fill", id: "example", title, required: true, answer: ["+10 m", "18 m"] } as const;
    const issues = reviewQuizItems([item]).get(item.id)?.map(issue => issue.kind) ?? [];
    expect(issues).toContain("answerExample");
    expect(issues).not.toContain("signFormat");
    expect(suggestFillModes(title, item.answer)).toEqual(["signedDecimal", "decimal"]);
    const unsigned = { ...item, answer: ["10 m", "18 m"] };
    expect(reviewQuizItems([unsigned]).get(item.id)?.find(issue => issue.kind === "signFormat")?.evidence)
      .toBe("题干要求带符号，第 1 空的标准答案缺少正号");
  });

  it("不猜测共同要求、题空数量不符或范围有歧义的要求", () => {
    for (const title of [
      "计算长度 ____ 和 ____（两空均保留两位小数）", "计算长度，第一空和第二空允许单位换算",
      "计算长度 ____（允许单位换算）", "计算长度，第 3 空单位为米",
      "求速度 ____ 和 ____（用时分别是 3 秒和 4 秒）",
    ]) expect(fillInstructionsByBlank(title, 2)).toEqual([title, title]);
  });
});
