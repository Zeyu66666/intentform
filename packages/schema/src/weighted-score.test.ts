import { describe, expect, it } from "vitest";
import { checkSubjectData, publicView, reviewQuizItems, type FormItem } from "./index.ts";

const groups = "A组 $85$ 分，权重 $20\\%$；B组 $92$ 分，权重 $30\\%$；C组 $78$ 分，权重 $50\\%$。";
const item = (answer:string, title = groups + "求加权平均数。加权平均数＝____ 分（可写成小数或最简分数）。"): FormItem =>
  ({id:"weighted", type:"fill", required:true, score:5, title, answer:[answer], explanation:"结果为 85。"});

describe("加权平均数由题干验算", () => {
  it("不参考给出的答案和解析，用乘积核实小数和分数等值写法", () => {
    const good = checkSubjectData(item("83.6"));
    expect(good?.title).toBe("加权平均数验算");
    expect(good?.facts.join(" ")).toContain("85 × 20% + 92 × 30% + 78 × 50% = 83.6");
    expect(checkSubjectData(item("418/5"))?.discrepancy).toBeUndefined();
    const rounded = checkSubjectData(item("84",groups+"结果四舍五入到整数。加权平均数为____。"));
    expect(rounded?.facts.join(" ")).toContain("83.6");
    expect(rounded?.facts.at(-1)).toContain("未舍入");
    expect(rounded?.discrepancy).toBeUndefined();
    const wrong = item("85");
    expect(checkSubjectData(wrong)?.facts).toEqual(good?.facts);
    const issue = reviewQuizItems([wrong]).get(wrong.id)?.[0];
    expect(issue?.kind).toBe("calculationConflict");
    expect(issue?.evidence).toContain("83.6");
    expect(issue?.correction).not.toMatch(/83\.6|顶点|函数/u);
    expect(JSON.stringify(publicView({meta:{version:1,title:"统计",kind:"quiz",objectives:[],totalScore:5},
      items:[wrong]}))).not.toMatch(/83\.6|验算|答案|解析/u);
  });

  it("小数权重与分数按十进制准确计算，权重合计错误时只提示核对条件", () => {
    const title = "甲组 0.1 分，权重为 12.5%；乙组 0.3 分，权重为 87.5%。加权平均数为 ____ 分。";
    expect(checkSubjectData(item("0.2",title))?.discrepancy).toContain("0.275");
    expect(checkSubjectData(item("11/40",title))?.discrepancy).toBeUndefined();
    expect(checkSubjectData(item("0.2",title.replace("87.5%","87%")))?.discrepancy).toContain("99.5%");
  });

  it.each([
    groups + "求加权平均数与 80 的差为 ____。",
    groups + "四舍五入后加权平均数为 ____。",
    groups + "加权平均数为 ____，总分为 ____。",
    groups.replace("C组","B组") + "加权平均数为 ____。",
    groups.replace("92","2+90") + "加权平均数为 ____。",
    groups.replace("78","-78") + "加权平均数为 ____。",
    groups.replace("30\\%","30\\%+5\\%") + "加权平均数为 ____。",
    groups.replace("50\\%","x\\%") + "加权平均数为 ____。",
    groups.replace("C组","C组____") + "已知加权平均数为 83.6 分。",
    "甲组 78 分，权重 10%。另有乙丙两组。加权平均数为 ____。",
  ])("不给复杂或残缺题目推断数值结论 %s", title => {
    expect(checkSubjectData(item("99",title))?.discrepancy).toBeUndefined();
  });
});
