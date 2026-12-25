import { describe, expect, it } from "vitest";
import { blindSolutionSchema, independentReviewRequestSchema, makeReviewTasks } from "./independent-review.ts";
import type { BlueprintItemBinding } from "./blueprint.ts";
import type { FormItem } from "./types.ts";

const item: FormItem = {id:"qid", type:"short", title:"举一个反例", required:true, knowledgePoint:"kp1", maxLength:500};
const spec = {number:1, section:1, type:"short", knowledgePoint:"kp1", difficulty:"advanced",
  score:8, action:"构造反例", material:"仅教师可见", pitfall:"错误预期"} as const;
const binding: BlueprintItemBinding = {matched:true, spec, conflicts:[]};
const task = {number:1, item};
const request = {kind:"quiz",mode:"local",tasks:[task]};

describe("独立审题的题位和输入", () => {
  it("分节材料按出现顺序绑定，跨节清空，拒绝偏移规格", () => {
    const tasks = makeReviewTasks([
      {id:"sec",type:"section",title:"简答",description:"用本组材料"}, item,
      {id:"end",type:"section",title:"下一组"}, {...item,id:"q_2"},
    ],new Map([["qid",binding], ["q_2",{...binding,matched:false,conflicts:["position"]}]]));
    expect(tasks[0]).toMatchObject({number:1,material:"用本组材料",target:{difficulty:"advanced",action:"构造反例"}});
    expect(JSON.stringify(tasks)).not.toMatch(/错误预期|仅教师可见/);
    expect(tasks[1]).not.toHaveProperty("material");
    expect(tasks[1]).not.toHaveProperty("target");
    expect(independentReviewRequestSchema.safeParse({...request,tasks}).success).toBe(true);
  });
  it.each([
    {kind:"survey"}, {mode:"auto"}, {tasks:[]}, {tasks:[task,task]},
    {tasks:[task,{...task,number:2}]}, {tasks:[task,{...task,item:{...item,id:"q_2"}}]},
    {tasks:[{...task,item:{id:"sec",title:"分节",type:"section"}}]}, {submissions:[]},
    {tasks:[{...task,studentAnswer:"不应进入"}]},
    {tasks:[{...task,item:{...item,studentAnswer:"不应进入"}}]},
    {tasks:[{...task,item:{...item,image:{assetId:"a_0000000000000000",studentId:"不应进入"}}}]},
    {tasks:[{...task,target:{...spec,studentId:"不应进入"}}]},
  ])("拒绝不合法的请求 %#", change => {
    expect(independentReviewRequestSchema.safeParse({...request,...change}).success).toBe(false);
  });
  it("不允许猜测缺失的解法或档位",()=>{
    const unknown = {number:1,state:"missing",answers:[],method:"题设不足",solution:"缺少区间",level:null,basis:"不可判档"};
    expect(blindSolutionSchema.safeParse(unknown).success).toBe(true);
    for (const change of [{state:"solved"},{level:"basic"},{answers:["1"]},{score:1}]) {
      expect(blindSolutionSchema.safeParse({...unknown,...change}).success).toBe(false);
    }
  });
});
