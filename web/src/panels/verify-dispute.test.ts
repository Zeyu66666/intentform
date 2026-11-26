import { describe, expect, it } from "vitest";

import type { FormItem } from "@intentform/schema";

import type { FieldEntry, FieldErrorEntry } from "../stream/generate-machine";
import {
  applySuggestedAnswer,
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
    ).toBe("a（2）");

    expect(
      formatSuggestedAnswer(SINGLE_ITEM, {
        verdict: "disagree",
        itemType: "single",
        suggestedAnswer: "z",
      }),
    ).toBe("z");

    expect(
      formatSuggestedAnswer(MULTI_ITEM, {
        verdict: "disagree",
        itemType: "multi",
        suggestedAnswer: ["a", "c"],
      }),
    ).toBe("a（2）、c（4）");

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
