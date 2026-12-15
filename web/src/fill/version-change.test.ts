import { describe, expect, it } from "vitest";
import type { PublicFormItem } from "@intentform/schema";

import { quizView, surveyView } from "./__fixtures__/public-form";
import { compareVersions } from "./version-change";
import { answerReducer } from "./answers";
import { buildSubmitRequest } from "./submit";

const original = quizView();
const answers = { "item-single":"b", "item-multi":["a","c"], "item-fill":["1/2",""], "item-short":"解法" };

function revised(change: (item: PublicFormItem) => PublicFormItem) {
  return {...original, versionId:"ver-3", versionN:3, submitToken:"new-submission",
    form:{ ...original.form, items:original.form.items.map(change) }};
}

describe("学生确认后切换到新版", () => {
  it("保留原作答及半填的分数，切换后仅向当前版本交卷", () => {
    const next = revised(item => item.type === "single" ? { ...item, score: 8, required: false } : item);
    const update = compareVersions(original, next, answers);
    if (!update) throw Error("应可切换");
    const restored = answerReducer(answers, { type: "restore", kept: update.kept });
    expect(restored).toEqual(answers);
    expect(update.discarded).toEqual([]);
    expect(buildSubmitRequest(next, restored)).toMatchObject({formVersionId:"ver-3", submitToken:"new-submission"});
  });

  it("相同题号但选项、配图、空数或字数限制已变，需重新作答", () => {
    const next = revised(item => {
      if (item.type === "single") return {...item, options:[...item.options].reverse()};
      if (item.type === "multi") return {...item, image:{assetId:"new-image", alt:"图形"}};
      if (item.type === "fill") return {...item, blankCount:3};
      if (item.type === "short") return {...item, maxLength:100};
      return item;
    });
    expect(compareVersions(original, next, answers)).toEqual({
      kept:{}, discarded:[1,2,3,5], firstChanged:"item-single",
    });
  });

  it("分节材料变更时该节重答，已删除的题不带入新版", () => {
    const next = revised(item => item.type === "section" ? {...item, description:"新材料"} : item);
    expect(compareVersions(original, next, answers)?.kept).toEqual({});
    const removed = {...original, form:{ ...original.form, items:original.form.items.filter(item => item.type !== "multi") }};
    expect(compareVersions(original, removed, answers)?.discarded).toEqual([2]);
    expect(compareVersions(original, removed, answers)?.kept["item-fill"]).toEqual(["1/2",""]);
  });

  it("不跨表单、链接或类型复用", () => {
    expect(compareVersions(original, {...original,formId:"different"}, answers)).toBeNull();
    expect(compareVersions(original, {...original,slug:"different"}, answers)).toBeNull();
    expect(compareVersions(original, {...original,form:surveyView().form}, answers)).toBeNull();
  });
});
