import {expect,it} from "vitest";
import {checkIndependentAnswer,reviewLocally,reviewQuizItems,type ReviewTask} from "./index.ts";
const single = {id:"q_x",title:"2+3=____",type:"single",required:true,answer:"first",
  options:[{id:"first",text:"5"},{id:"second",text:"6"}]} as const;
const fill = {id:"q_b",title:"得 ____ V，比例 ____",type:"fill",required:true,answer:["0.40 V","2:3"]} as const;
const task:ReviewTask={number:1,item:single,target:{difficulty:"advanced",action:"自行建模"}};

it("分节里的图、文字和表只作用于所在节",()=>{
  const section={type:"section",title:"材料",id:"s_1",description:"时间 1,2,3，速度 4,5,6",
    image:{assetId:"a_0000000000000000"}} as const;
  const q={...single,title:"如图所示，结合下表求速度"};
  const report=reviewQuizItems([section,q,{type:"section",title:"独立作答",id:"s_2"},{...q,id:"q_c",title:"如图所示，结合下表求路程"}]);
  expect(report.get(q.id)?.map(f=>f.kind)).toEqual(["figure"]);
  expect(report.get("q_c")?.map(f=>f.kind)).toEqual(["missingFigure","missingTable"]);
  const table=reviewQuizItems([{...section,image:null},{...q,title:"根据下表求速度"}]);
  expect(table.has(q.id)).toBe(false);
});
it("单选有多个等值解时先核查题目，不报告确定难度",()=>{
  const row=reviewLocally([{...task,item:{...single,options:[{id:"first",text:"5"},{id:"second",text:"10/2"}]}}])[0];
  expect(row?.level).toBeNull();
  expect(row?.findings.map(f=>f.kind)).toEqual(["options"]);
});

it("先算再比对，不会被原答案或命题档位锚定",()=>{
  const [a,b]=reviewLocally([task,{number:2,item:{...single,id:"q_y",answer:"second",explanation:"6 是答案"}}]);
  expect(a?.solution).toEqual(b?.solution);
  expect(a?.level).toBe("basic");
  expect(a?.findings.map(i=>i.kind)).toEqual(["difficulty"]);
  expect(b?.findings.map(i=>i.kind)).toEqual(["answer","repeat"]);
});
it("按现行判分器核验等价写法、最简比、误差、顺序与非法选项",()=>{
  expect(checkIndependentAnswer(fill,["0.4 V","4:6"])).toBe("disagree");
  expect(checkIndependentAnswer({...fill,fillModes:["decimal","ratio"]},["0.4 V","4:6"])).toBe("agree");
  expect(checkIndependentAnswer({...fill,fillModes:["decimal","simplestRatio"]},["0.4 V","4:6"])).toBe("disagree");
  expect(checkIndependentAnswer(fill,["0.4 V"])).toBe("invalid");
  expect(checkIndependentAnswer(single,["first"])).toBe("invalid");
  expect(checkIndependentAnswer(single,["a","b"])).toBe("invalid");
  expect(checkIndependentAnswer({...single,type:"multi",answer:["first","second"]},["B","A"])).toBe("agree");
  expect(checkIndependentAnswer({...single,type:"multi",answer:["first","second"]},["A","A"])).toBe("invalid");
  const numeric={...single,type:"number",answer:{value:1,tolerance:0.1}} as const;
  expect(checkIndependentAnswer(numeric,["1.1"])).toBe("agree");
  expect(checkIndependentAnswer(numeric,["1.11"])).toBe("disagree");
  expect(checkIndependentAnswer(numeric,["1 kg"])).toBe("invalid");
});
it("没有解法不能按布鲁姆标签猜难度",()=>{
  const [row]=reviewLocally([{...task,item:{...single,title:"阅读材料，下列哪项正确？",bloom:"create"}}]);
  expect(row?.level).toBeNull();
});
it("旧教师审题入口也直接显示冲突，不把问卷和分节当题",()=>{
  const item={...single,title:"在直角三角形ABC中，∠C=90°，∠A=50°，AB=10，AC=6，BC=8。"};
  expect(reviewQuizItems([item]).get(item.id)?.some(i=>i.kind==="condition")).toBe(true);
  expect(reviewLocally([{...task,item:{...single,options:[{id:"a",text:"5"},{id:"b",text:"10/2"}]}}])[0]?.findings[0]?.kind).toBe("options");
});
