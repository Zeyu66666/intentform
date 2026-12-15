import { expect, it } from "vitest";
import { alignFillModes, answerDraftOf, toAnswerPayload } from "./answer-input";

it("增删中间一空后按原答案保留未动的规则", () => {
  expect(alignFillModes(["1", "2:3"], ["1", "x", "2:3"], ["decimal", "ratio"])).toEqual(["decimal", "text", "ratio"]);
  expect(alignFillModes(["1", "x", "2:3"], ["1", "2:3"], ["decimal", "text", "ratio"])).toEqual(["decimal", "ratio"]);
  const item = { type: "fill", id: "q01", title: "电压", required: true, answer: ["0.4 V"], fillModes: ["decimal"] } as const;
  const draft = answerDraftOf(item);
  expect(draft && toAnswerPayload(draft)).toEqual({ type: "fill", answer: item.answer, fillModes: item.fillModes });
});
