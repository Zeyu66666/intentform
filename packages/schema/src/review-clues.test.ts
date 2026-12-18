import {expect,it} from "vitest";
import {blindReviewBatches, reviewClues, reviewLocally, type ReviewTask} from "./index.ts";

const first={number:2,item:{id:"coil",type:"single",title:"N 极朝下，磁铁靠近闭合线圈，感应电流产生的磁场方向是？",
  required:true,answer:"up",options:[{id:"up",text:"竖直向上"},{id:"down",text:"竖直向下"}]}} as const;
const other={number:3,item:{id:"test",type:"short",title:"N极朝下靠近线圈，穿过线圈的磁场方向竖直向下，某同学认为感应磁场方向竖直向上。指出错误步骤。",
  required:true,maxLength:500}} as const;
const batch=(tasks:readonly ReviewTask[])=>blindReviewBatches(tasks).map(b=>b.map(t=>t.number));

it("同一磁极靠近，辨错材料写出另一题结论，双向提示并隔离解答",()=>{
  expect(batch([first,other])).toEqual([[2],[3]]);
  expect(batch([other,first])).toEqual([[3],[2]]);
  const [a,b]=reviewLocally([first,other]);
  expect(a?.findings[0]?.evidence).toContain("第 3 题");
  expect(b?.findings[0]?.evidence).toContain("第 2 题");
  expect(JSON.stringify(a?.findings)).not.toContain("竖直向上");
});
it("选项正确性不影响盲解批次，干扰项出现在他题时不称为泄题",()=>{
  const changed={...first,item:{...first.item,answer:"down"}};
  expect(batch([changed,other])).toEqual([[2],[3]]);
  expect(reviewClues([changed,other]).size).toBe(0);
});
it("同一装置不同磁极、运动或未给结论时不误报",()=>{
  for(const title of [other.item.title.replace("N","S"),other.item.title.replace("靠近","远离"),
    other.item.title.replace("竖直向上","沿中心轴"),"一个球被竖直向上抛出。"]) {
    const tasks=[first,{...other,item:{...other.item,title}}];
    expect(reviewClues(tasks).size).toBe(0);
    expect(batch(tasks)).toEqual([[2,3]]);
  }
});
it("较长结论也要求同一题设，仅相同答案不足以提示",()=>{
  const question={...first,item:{...first.item,title:"当自变量处于指定的闭区间时，函数有何性质？",
    options:[{id:"up",text:"函数值随自变量增大而增大"},{id:"down",text:"先增大后减小"}]}};
  const clue={...other,item:{...other.item,title:"当自变量处于指定的闭区间时，函数值随自变量增大而增大。求最大值。"}};
  expect(reviewClues([question,clue]).size).toBe(2);
  expect(reviewClues([question,{...clue,item:{...clue.item,title:"若函数值随自变量增大而增大。"}}]).size).toBe(0);
});
