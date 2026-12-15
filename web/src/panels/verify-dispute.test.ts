import { describe, expect, it } from "vitest";

import type { FormItem } from "@intentform/schema";

import type { FieldEntry, FieldErrorEntry } from "../stream/generate-machine";
import {
  applySuggestedAnswer,
  disputeAction,
  extractDisputes,
  formatSuggestedAnswer,
} from "./verify-dispute";

const SINGLE_ITEM: FormItem = {
  id: "q-single",
  type: "single",
  title: "1 + 1 = ?",
  required: true,
  options: [
    { id: "a", text: "2" },
    { id: "b", text: "3" },
  ],
  answer: "b",
  score: 5,
};

const MULTI_ITEM: FormItem = {
  id: "q-multi",
  type: "multi",
  title: "偶数是哪些？",
  required: true,
  options: [
    { id: "a", text: "2" },
    { id: "b", text: "3" },
    { id: "c", text: "4" },
  ],
  answer: ["a"],
  score: 5,
};

const FILL_ITEM: FormItem = {
  id: "q-fill",
  type: "fill",
  title: "填写化学式",
  required: true,
  answer: ["H2O", "CO"],
  score: 5,
};

const NUMBER_ITEM: FormItem = {
  id: "q-num",
  type: "number",
  title: "圆周率近似值",
  required: true,
  answer: { value: 3.1, tolerance: 0.05 },
  score: 5,
};

function makeField(index: number, node: FormItem): FieldEntry {
  return { seq: index + 1, index, node, tMs: 100 * (index + 1) };
}

function makeDisputeError(
  index: number,
  id: string,
  raw: string,
  codes: FieldErrorEntry["codes"] = ["E_ANSWER_DISPUTED"],
): FieldErrorEntry {
  return { seq: 10 + index, index, id, codes, raw, resolvedBySeq: null };
}

describe("extractDisputes", () => {
  it("提取未解决的 E_ANSWER_DISPUTED 争议，忽略普通错误、已解决 id 和非法载荷", () => {
    const fields = [
      makeField(0, SINGLE_ITEM),
      makeField(1, MULTI_ITEM),
      makeField(2, FILL_ITEM),
      makeField(3, NUMBER_ITEM),
    ];
    const errors = new Map<number, FieldErrorEntry>([
      [
        0,
        makeDisputeError(
          0,
          "q-single",
          JSON.stringify({
            verdict: "disagree",
            itemType: "single",
            suggestedAnswer: "a",
            reason: "1+1 应为 2",
          }),
        ),
      ],
      [
        1,
        makeDisputeError(
          1,
          "q-multi",
          JSON.stringify({
            verdict: "disagree",
            itemType: "multi",
            suggestedAnswer: ["a", "c"],
          }),
        ),
      ],
      [2, makeDisputeError(2, "q-fill", "not-json")],
      [3, makeDisputeError(3, "q-num", "", ["E_ANSWER_MISSING"])],
    ]);

    const resolvedIds = new Set<string>(["q-multi"]);
    const disputes = extractDisputes(fields, errors, resolvedIds);

    expect(disputes.size).toBe(1);
    const notice = disputes.get("q-single");
    expect(notice?.item.id).toBe("q-single");
    expect(notice?.payload).toEqual({
      verdict: "disagree",
      itemType: "single",
      suggestedAnswer: "a",
      reason: "1+1 应为 2",
    });
  });

  it("有稳定 id 时绝不按旧序号错绑，兼容无 id 录像并排除已解决的事件", () => {
    const raw = JSON.stringify({ verdict: "disagree", itemType: "single", suggestedAnswer: "a" });
    const fields = [makeField(0, SINGLE_ITEM)];
    const read = (id: string, resolvedBySeq: number | null = null) =>
      extractDisputes(fields, new Map([[0, { ...makeDisputeError(0, id, raw), resolvedBySeq }]]), new Set());
    expect(read("obsolete").size).toBe(0);
    expect(read("q-single", 13).size).toBe(0);
    expect(read("").get("q-single")?.item).toEqual(SINGLE_ITEM);
  });

  it("旧选项失效后不能应用建议", () => {
    const payload = { verdict: "disagree", itemType: "single", suggestedAnswer: "obsolete" } as const;
    expect(disputeAction(SINGLE_ITEM, payload).kind).toBe("editFirst");
    expect(applySuggestedAnswer(SINGLE_ITEM, payload)).toBe(SINGLE_ITEM);
  });

  it("载荷 itemType 与题目 type 不匹配时不提取", () => {
    const fields = [makeField(0, SINGLE_ITEM)];
    const errors = new Map<number, FieldErrorEntry>([
      [
        0,
        makeDisputeError(
          0,
          "q-single",
          JSON.stringify({
            verdict: "disagree",
            itemType: "number",
            suggestedAnswer: 2,
          }),
        ),
      ],
    ]);

    const disputes = extractDisputes(fields, errors, new Set());
    expect(disputes.size).toBe(0);
  });
});

describe("formatSuggestedAnswer", () => {
  it("按题型格式化建议答案（single 查选项文本、multi 拼接、fill 用 ／、number 转字符串）", () => {
    expect(
      formatSuggestedAnswer(SINGLE_ITEM, {
        verdict: "disagree",
        itemType: "single",
        suggestedAnswer: "a",
      }),
    ).toBe("A（2）");

    expect(
      formatSuggestedAnswer(SINGLE_ITEM, {
        verdict: "disagree",
        itemType: "single",
        suggestedAnswer: "z",
      }),
    ).toBe("选项已不存在");

    expect(
      formatSuggestedAnswer(MULTI_ITEM, {
        verdict: "disagree",
        itemType: "multi",
        suggestedAnswer: ["a", "c"],
      }),
    ).toBe("A（2）、C（4）");

    expect(
      formatSuggestedAnswer(FILL_ITEM, {
        verdict: "disagree",
        itemType: "fill",
        suggestedAnswer: ["H2O", "CO2"],
      }),
    ).toBe("H2O／CO2");

    expect(
      formatSuggestedAnswer(NUMBER_ITEM, {
        verdict: "disagree",
        itemType: "number",
        suggestedAnswer: 3.14,
      }),
    ).toBe("3.14");
  });
});

describe("applySuggestedAnswer", () => {
  it("不可变替换四种客观题的答案，number 保留既有 tolerance", () => {
    const nextSingle = applySuggestedAnswer(SINGLE_ITEM, {
      verdict: "disagree",
      itemType: "single",
      suggestedAnswer: "a",
    });
    expect(nextSingle).not.toBe(SINGLE_ITEM);
    expect(nextSingle.type === "single" ? nextSingle.answer : null).toBe("a");
    expect(SINGLE_ITEM.answer).toBe("b");

    const nextMulti = applySuggestedAnswer(MULTI_ITEM, {
      verdict: "disagree",
      itemType: "multi",
      suggestedAnswer: ["a", "c"],
    });
    expect(nextMulti.type === "multi" ? nextMulti.answer : null).toEqual(["a", "c"]);
    expect(MULTI_ITEM.answer).toEqual(["a"]);

    const nextFill = applySuggestedAnswer(FILL_ITEM, {
      verdict: "disagree",
      itemType: "fill",
      suggestedAnswer: ["H2O", "CO2"],
    });
    expect(nextFill.type === "fill" ? nextFill.answer : null).toEqual(["H2O", "CO2"]);
    expect(FILL_ITEM.answer).toEqual(["H2O", "CO"]);

    const nextNumber = applySuggestedAnswer(NUMBER_ITEM, {
      verdict: "disagree",
      itemType: "number",
      suggestedAnswer: 3.14,
    });
    expect(nextNumber.type === "number" ? nextNumber.answer : null).toEqual({
      value: 3.14,
      tolerance: 0.05,
    });
    expect(NUMBER_ITEM.answer).toEqual({ value: 3.1, tolerance: 0.05 });
  });

  it("number 原无 answer 时 tolerance 默认为 0", () => {
    const noAnswerNumber: FormItem = {
      id: "q-num-empty",
      type: "number",
      title: "数值",
      required: true,
    };
    const next = applySuggestedAnswer(noAnswerNumber, {
      verdict: "disagree",
      itemType: "number",
      suggestedAnswer: 42,
    });
    expect(next.type === "number" ? next.answer : null).toEqual({
      value: 42,
      tolerance: 0,
    });
  });
});

describe("等值建议", () => {
  it.each(["不允许分数","不可写成分数","只接受小数","请不要填写分数","分数不计分","分数形式不得分","保留一位小数，等值分数也视为正确",
    "只接受最简分数","只允许填写分数","只允许写成小数","小数和分数均不可","只能填小数，允许分数"])(
    "老师没有明确放宽格式时，不要放开分数判分 %s", title => {
      const item = {...FILL_ITEM,type:"fill",title:"结果为____，"+title,answer:["0.5"],fillModes:["decimal"]} as const;
      const payload = {verdict:"disagree",itemType:"fill",suggestedAnswer:["1/2"]} as const;
      expect(disputeAction(item,payload).kind).toBe("editFirst");
      expect(applySuggestedAnswer(item,payload)).toBe(item);
    },
  );

  it.each([["只接受最简分数","1/2","0.75"],["只接受最简分数","1/2","6/8"],
    ["不允许填写分数","0.5","3/4"],["允许小数或最简分数","0.5","6/8"],
    ["正号不可省略","+2","3"]])("数值发生变化也要遵守格式 · %s", (title,answer,candidate) => {
    const item = { ...FILL_ITEM,type:"fill",title,answer:[answer] } as const;
    const payload = { verdict:"disagree",itemType:"fill",suggestedAnswer:[candidate] } as const;
    expect(disputeAction(item,payload).kind).toBe("editFirst");
    expect(applySuggestedAnswer(item,payload)).toBe(item);
  });
  it("老师允许小数或最简分数，只能接受已约分的分数", () => {
    const item = {...FILL_ITEM,type:"fill",title:"结果为____，可写成小数或最简分数",answer:["0.5"],fillModes:["decimal"]} as const;
    const payload = {verdict:"disagree",itemType:"fill",suggestedAnswer:["1/2"]} as const;
    expect(disputeAction(item,payload)).toEqual({kind:"allowRational",modes:["reducedRational"]});
    expect(disputeAction(item,{...payload,suggestedAnswer:["2/4"]}).kind).toBe("editFirst");
  });
  it("另一空的精度要求不会阻止采用等值分数，保留原有严格判分", () => {
    const item = { ...FILL_ITEM, type: "fill", title: "计算 ____、____。第二空保留两位小数",
      answer: ["-2.5", "1.20"], fillModes: ["decimal", "text"] } as const;
    const payload = { verdict: "disagree", itemType: "fill", suggestedAnswer: ["-5/2", "1.20"] } as const;
    expect(disputeAction(item, payload)).toEqual({ kind: "allowRational", modes: ["rational", "text"] });
    expect(disputeAction(item, { ...payload, suggestedAnswer: ["-2.5", "6/5"] }).kind).toBe("editFirst");
  });
  it.each([["7.2","36/5"],["-2.5","-5/2"]])("实卷 %s 与 %s 等值，只调整该空规则", (value,candidate) => {
    const item = { ...FILL_ITEM, type: "fill", title:"填写数值", answer:[value,"4"], fillModes:["decimal","decimal"], explanation:"保留" } as const;
    const payload = { verdict:"disagree", itemType:"fill", suggestedAnswer:[candidate,"4"] } as const;
    expect(disputeAction(item,payload).kind).toBe("allowRational");
    expect(applySuggestedAnswer(item,payload)).toMatchObject({ answer:[value,"4"], fillModes:["rational","decimal"], explanation:"保留" });
    expect(item.fillModes).toEqual(["decimal","decimal"]);
  });
  it("限定格式的文本空也不能通过等值分数替换原文", () => {
    const item = { ...FILL_ITEM, type: "fill", title: "保留两位小数", answer: ["0.50"] } as const;
    const payload = { verdict:"disagree", itemType:"fill", suggestedAnswer:["1/2"] } as const;
    expect(disputeAction(item,payload).kind).toBe("editFirst");
  });

  it("错位、强制精度、符号或另一空数值有差异时不隐式放宽", () => {
    const item = { ...FILL_ITEM, type:"fill", title:"按要求填写", answer:["0.50","4"], fillModes:["decimal","decimal"] } as const;
    for (const [title,values] of [["保留两位小数",["1/2","4"]],["必须写正负号",["1/2","4"]],["填数值",["1/2","5"]],["填数值",["1/2"]]] as const) {
      const payload = { verdict:"disagree", itemType:"fill", suggestedAnswer:[...values] } as const;
      expect(disputeAction({...item,title},payload).kind).toBe("editFirst");
      expect(applySuggestedAnswer({...item,title},payload)).toEqual({...item,title});
    }
  });
});
