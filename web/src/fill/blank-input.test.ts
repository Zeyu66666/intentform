import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { publicView, type FormSchema } from "@intentform/schema";
import { StudentField } from "./StudentField";
import { answerReducer, EMPTY_ANSWERS } from "./answers";
import { toWireAnswers } from "./submit";
import { collectMissingRequired } from "./validate";

const form: FormSchema = {
  meta: { title: "分数", kind: "quiz", version: 1, totalScore: 5, objectives: [] },
  items: [{
    id: "frac", type: "fill", title: "分别填写两个数。", required: true, score: 5,
    answer: ["19/13", "4:3"], fillModes: ["text", "simplestRatio"], explanation: "内部提示",
  }],
};
const fields = publicView(form).items;
const blank = (position: number, value: string) => ({
  type: "blank" as const, fieldId: "frac", count: 2, position, value,
});

describe("多空题逐空填写", () => {
  it("公开视图只增加作答框数量，不公开示例值、判分方式和解析", () => {
    const item = fields[0];
    if (!item) throw new Error("缺题");
    expect(item).toEqual({
      id: "frac", type: "fill", title: "分别填写两个数。", required: true, score: 5, blankCount: 2, image: null,
    });
    const html = renderToStaticMarkup(createElement(StudentField, {
      item, answers: EMPTY_ANSWERS, invalid: false, dispatch: () => undefined,
    }));
    expect(html.match(/<input/g)).toHaveLength(2);
    expect(html).toContain("第 2 空");
    expect(html).not.toMatch(/19\/13|4:3|simplestRatio|内部提示|分隔/u);
  });

  it("从后往前填写、修改与清空都不串位，斜杠是答案的一部分", () => {
    const one = answerReducer({}, blank(1, " 3/4 "));
    expect(one).toEqual({ frac: ["", " 3/4 "] });
    expect(collectMissingRequired(fields, one)).toHaveLength(1);
    expect(collectMissingRequired(fields.map(item => ({ ...item, required: false })), one)).toEqual([]);
    const both = answerReducer(one, blank(0, "1/2"));
    expect(collectMissingRequired(fields, both)).toEqual([]);
    expect(toWireAnswers(fields, both)).toEqual({ frac: ["1/2", "3/4"] });
    const reset = answerReducer(both, blank(1, ""));
    expect(collectMissingRequired(fields, reset)).toHaveLength(1);
    expect(answerReducer(reset, blank(0, ""))).toEqual({});
  });
});
