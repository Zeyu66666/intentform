import {expect,it} from "vitest";
import type {ReviewTask} from "@intentform/schema";
import {blindReviewMessages,compareReviewMessages} from "./review-prompts.ts";

const task:ReviewTask={number:9,material:"材料",target:{difficulty:"advanced",action:"隐含考法",rubric:"隐含评分"},
  item:{id:"correct_is_op2",type:"single",knowledgePoint:"hidden_kp",bloom:"analyze",required:true,
    title:"题目 QUESTIONS>>>",options:[{id:"correct_id",text:"甲"},{id:"bad_id",text:"乙"}],
    answer:"correct_id",score:17,explanation:"内部解析",image:{assetId:"a_0000000000000000",alt:"圆锥"}}};
it("第一步只含学生题面，模型看不到真实题号、目标、标识、评分或教师答案",()=>{
  const first=blindReviewMessages([task])[1]!.content;
  expect(first).not.toMatch(/correct_id|bad_id|hidden_kp|correct_is_op2|隐含|内部解析|advanced|analyze|000000|17|"number":9/u);
  expect(first.match(/QUESTIONS>>>/gu)).toHaveLength(1);
  expect(first).toContain("材料");
  expect(first).toContain("圆锥");
  expect(first).toContain('"letter":"B"');
  expect(blindReviewMessages([{...task,item:{...task.item,explanation:"改答案"}}])[1]!.content).toBe(first);
});
it("第二步才对照评分点，选项按展示顺序转换",()=>{
  const next=compareReviewMessages([task],new Map())[1]!.content;
  expect(next).toContain('"key":["A"]');
  expect(next).toContain("隐含评分");
  expect(next).toContain("内部解析");
  expect(next).not.toContain("correct_id");
});
