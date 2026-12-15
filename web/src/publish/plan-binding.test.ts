import { expect, it } from "vitest";
import {
  formSchema, publicView, reviewQuizSchema, storedReviewBindings,
  type FormBlueprint, type FormItem,
} from "@intentform/schema";
import { buildPublishDraft } from "./build-draft";

const item = { type:"short", id:"q08", maxLength:500, title:"请选择模型（例如斜率法）判断运动。", score:8, required:true,
  knowledgePoint:"velocity", explanation:"评分要点：结论与过程（8分）" } as const;
const section = { type:"section", id:"sec8", title:"综合题" } as const;
const blueprint: FormBlueprint = {
  title: "直线运动", kind:"quiz", totalCount:1, totalScore:8, sections:[{title:"综合题",count:1}],
  knowledgePoints:[{id:"velocity",name:"速度"}], typeMix:{short:1},
  items:[{ number:1,section:1,type:"short",score:8,knowledgePoint:"velocity",difficulty:"advanced",
    action:"独立选择模型论证",material:"见图，速度时间图",rubric:"教师评分说明" }],
};

function save(items: readonly FormItem[], gap=false) {
  const draft = buildPublishDraft(items, "直线运动", "quiz", blueprint.knowledgePoints,
    undefined,blueprint.title,blueprint,gap);
  if (!draft.ok) throw new Error(draft.message);
  return formSchema.parse(JSON.parse(JSON.stringify(draft.request.schema)));
}

it("生成预览与重新打开的教师草稿保持压轴和材料检查，学生端没有蓝图", () => {
  const saved = save([section,item]);
  expect(reviewQuizSchema(saved).get(item.id)?.map(issue=>issue.kind)).toEqual(["missingFigure","guidedChallenge"]);
  expect(JSON.stringify(publicView(saved))).not.toMatch(/reviewPlan|独立选择模型论证|教师评分说明/u);
  expect(storedReviewBindings({...saved, items:[{...item,id:"new"}]}).size).toBe(0);
  expect(storedReviewBindings({...saved, items:[{...item,knowledgePoint:"other"}]}).size).toBe(0);
  expect(storedReviewBindings({...saved, items:[{...item,id:"new"},item]}).has(item.id)).toBe(true);
});

it("未解决题位缺口或题型错位时，不持久化猜测的关联", () => {
  expect(save([section,item],true).meta.reviewPlan).toBeUndefined();
  expect(save([section,{...item,type:"fill",answer:["1"]}]).meta.reviewPlan).toBeUndefined();
});
