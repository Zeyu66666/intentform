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

  it("同一份题目仅调整对象属性次序或把无图写成空值时，保留作答", () => {
    const same = revised(item => {
      if (item.type === "single") return {...item,options:item.options.map(({text,id}) => ({text,id}))};
      if (item.type === "multi") return {...item,image:null};
      if (item.type === "section") return {title:item.title,id:item.id,type:item.type,description:item.description};
      return Object.assign({title:item.title},item);
    });
    expect(compareVersions(original,same,answers)).toEqual({kept:answers,discarded:[]});
  });

  it("同一张配图只调整存储顺序可以保留，读屏说明变更要重答", () => {
    const before = revised(item => item.type === "single" ? {...item,image:{assetId:"same",alt:"甲图"}} : item);
    const after = (alt: string) => revised(item => item.type === "single" ? {...item,image:{alt,assetId:"same"}} : item);
    expect(compareVersions(before,after("甲图"),answers)?.discarded).toEqual([]);
    expect(compareVersions(before,after("乙图"),answers)?.discarded).toEqual([1]);
  });

  it("换版后量表范围、说明或分节插图有变化，受影响的学生需要重新作答", () => {
    const responses = {...answers,"item-scale":"3"};
    const labels = revised(item => item.type === "scale" ? {...item,labels:["不同意","同意"]} : item);
    const range = revised(item => item.type === "scale" ? {...item,max:7} : item);
    const picture = revised(item => item.type === "section" ? {...item,image:{assetId:"changed"}} : item);
    expect(compareVersions(original,labels,responses)?.discarded).toEqual([6]);
    expect(compareVersions(original,range,responses)?.discarded).toEqual([6]);
    expect(compareVersions(original,picture,responses)?.kept).toEqual({});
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
