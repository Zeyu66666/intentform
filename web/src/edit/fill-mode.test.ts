import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { FillModeFields } from "./FillModeFields";
import { expect, it } from "vitest";
import { alignFillModes, answerDraftOf, toAnswerPayload } from "./answer-input";

it("已允许换算的第一空不提示修改，只有指定米的第二空需要更正", () => {
  const markup = renderToStaticMarkup(createElement(FillModeFields, {
    stem: "速度为 ____（允许单位换算），位移为 ____（单位为 m）",
    blanks: ["36 km/h", "5 m"], modes: ["quantity", "quantity"], onChange() {},
  }));
  expect(markup).not.toContain("suggest-fill-1");
  expect(markup).toContain("suggest-fill-2");
  expect(markup).toContain("数值相等，单位相同");
});

it("增删中间一空后按原答案保留未动的规则", () => {
  expect(alignFillModes(["1", "2:3"], ["1", "x", "2:3"], ["decimal", "ratio"])).toEqual(["decimal", "text", "ratio"]);
  expect(alignFillModes(["1", "x", "2:3"], ["1", "2:3"], ["decimal", "text", "ratio"])).toEqual(["decimal", "ratio"]);
  const item = { type: "fill", id: "q01", title: "电压", required: true, answer: ["0.4 V"], fillModes: ["decimal"] } as const;
  const draft = answerDraftOf(item);
  expect(draft && toAnswerPayload(draft)).toEqual({ type: "fill", answer: item.answer, fillModes: item.fillModes });
});
