import { describe, expect, it } from "vitest";
import { reviewQuizItems, rubricPoints, type FormItem } from "./index.ts";

const short = { id: "aaa", type: "short", title: "列式并解答", required: true, score: 8, maxLength: 400 } as const;
const fill = { id: "bbb", type: "fill", title: "位移 ____，路程 ____", required: true, answer: ["+10 m", "18 m"] } as const;
function issues(item: FormItem): readonly string[] {
  return reviewQuizItems([item]).get(item.id)?.map((issue) => issue.kind) ?? [];
}

describe("教师审题", () => {
  it("复现真实 8 分题列了 9 分的缺陷，去掉重复得分点后消失", () => {
    const explanation = "解得 750 元。评分要点：设式（3分）；配方（2分）；检验（1分）；范围（1分）；作答（1分）。";
    expect(issues({ ...short, explanation: explanation + "书写（1分）。" })).toEqual(["rubricTotal"]);
    expect(issues({ ...short, explanation })).toEqual([]);
    expect(rubricPoints("解题用了 2 分钟。评分：列式 2 分、计算 1 分（共3分），论证 5 分。漏写扣1分。最多给 4 分")).toEqual([2, 1, 5]);
    expect(issues({ ...short, explanation: "解得 750 元。" })).toContain("missingRubric");
  });
  it("检查答案格式示例泄题、逐空对应、精度要求与分段长答案", () => {
    expect(issues({ ...fill, title: "位移（格式如「+10 m」）____" })).toEqual(expect.arrayContaining(["blankCount", "answerExample"]));
    expect(issues({ ...fill, fillModes: ["decimal", "decimal"] })).toEqual([]);
    expect(issues({ ...fill, title: "保留两位小数：____、____" })).toEqual([]);
    expect(issues({ ...fill, answer: ["a<1 时为 1；a≥1 时为 2", "0"] })).toContain("longFill");
  });
  it("识别同值干扰项和多选部分给分承诺，保留大小写不同的物理单位", () => {
    const multi = {
      id: "ccc", type: "multi", title: "少选得 2 分", required: true, answer: ["a", "c"],
      options: [{ id: "a", text: "0.4 V" }, { id: "b", text: "$0.40\\,\\mathrm{V}$" }, { id: "c", text: "2 V" }],
    } as const;
    expect(issues(multi)).toEqual(["duplicateChoice", "multiCredit"]);
    expect(issues({ ...multi, title: "少选不得分", options: [multi.options[0], { id: "b", text: "0.4 v" }, multi.options[2]] })).toEqual([]);
  });
  it("按真实题号检查重复，避免把不同常数或含参数的残缺式识别成同一个函数", () => {
    const first = { ...fill, title: "抛物线 $y=x^2-2x-3$ 与直线的交点" };
    const result = reviewQuizItems([
      { type: "section", title: "基础", id: "sec" }, first,
      { ...first, id: "qq2", title: "2. 抛物线 $y=x^2-2x-3$ 与直线的交点" },
      { ...first, id: "qq3", title: "函数 $y=x^2-2x-3$ 的最小值" },
      { ...first, id: "qq4", title: "函数 $y=x^2-2x-3m$ 的最大值" },
    ]);
    expect(result.get("qq2")?.[0]?.evidence).toContain("第 1 题");
    expect(result.get("qq3")?.[0]?.kind).toBe("repeatedFunction");
    expect(result.get("qq4")?.some((r) => r.kind === "repeatedFunction")).toBeFalsy();
  });
  it("缺图按 null 与 undefined 统一判定，不重复提示已就绪图或未绑定规格", () => {
    const item = { ...fill, title: "如图所示", image: null };
    expect(issues(item)).toContain("missingFigure");
    expect(reviewQuizItems([item], { figures: new Set([item.id]) }).get(item.id)?.some((r) => r.kind === "missingFigure")).toBeFalsy();
    expect(issues({ ...fill, title: "根据下表计算" })).toContain("missingTable");
  });
});
