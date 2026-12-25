import {expect,it,vi} from "vitest";
import {reviewQuizItems, type IndependentReviewRequest, type ReviewTask} from "@intentform/schema";
import {resolveLlmRuntimeConfig} from "./config.ts";
import {independentlyReview} from "./independent-review.ts";
import type {FetchLike} from "./provider.ts";

const config=resolveLlmRuntimeConfig("live",{LLM_API_KEY:"test-only"});
const item={type:"fill",id:"q_1",title:"第一次的电压为____",required:true,answer:["0.40 V"],
  fillModes:["decimal"],explanation:"参考解析"} as const;
const task:ReviewTask={item,number:5,target:{action:"分类讨论",difficulty:"advanced"}};
const request:IndependentReviewRequest={kind:"quiz",mode:"model",tasks:[task]};
const answer={number:1,state:"solved",method:"读数",solution:"读出 0.4 V",basis:"只需读数",answers:["0.4 V"],level:"basic"};
const pair={number:5,check:"数值相同",concerns:[],repeat:null};

it("对同一题的解法难度有分歧时，清单和逐题档位都不报确定偏差",async()=>{
  const numeric={...item,title:"求2+3",answer:["5"]};
  const fetchImpl=responses(wire({...answer,level:"comprehensive",answers:["5"]}),wire(pair));
  const out=await independentlyReview({config,fetchImpl},{...request,tasks:[{...task,number:5,item:numeric}]});
  expect(out.rows[0]?.level).toBeNull();
  expect(out.rows[0]?.findings.map(f=>f.kind)).toEqual(["uncertain"]);
  expect(out.rows[0]?.basis).toMatch(/本地验算估计为基础.*独立解答估计为综合/u);
  const bindings=new Map([[numeric.id,{matched:true,conflicts:[],spec:{
    type:"fill",score:5,number:1,section:1,action:"比较",difficulty:"advanced",knowledgePoint:"kp1"}} as const]]);
  const issues=reviewQuizItems([{...numeric,knowledgePoint:"kp1"}],{bindings,independent:out.rows.map(r=>({...r,number:1}))});
  expect(issues.get(numeric.id)?.map(f=>f.kind)).toEqual(["uncertain"]);
});
it("未取得原图时不接受模型猜出的档位",async()=>{
  const q={...task,hasFigure:true,item:{...item,title:"如图所示，电压为____"}};
  const out=await independentlyReview({config,fetchImpl:responses(wire(answer),wire(pair))},{...request,tasks:[q]});
  expect(out.rows[0]?.level).toBeNull();
  expect(out.rows[0]?.findings.map(f=>f.kind)).toEqual(["figure"]);
  expect(out.rows[0]?.basis).toContain("原图");
});
it("长卷遇到上游拒绝请求时停止后续批次并逐题标记未完成",async()=>{
  const tasks=Array.from({length:20},(_,i)=>({...task,number:i+1,item:{...item,id:"q_"+i}}));
  const fetchImpl=vi.fn(responses(new Response("denied",{status:403})));
  const out=await independentlyReview({config,fetchImpl},{...request,tasks});
  expect(fetchImpl).toHaveBeenCalledTimes(1);
  expect(out.rows).toHaveLength(20);
  expect(out.rows.every(row=>row.source==="incomplete")).toBe(true);
  expect(JSON.stringify(out)).not.toContain("denied");
});
function wire(...entries:unknown[]):Response {
  const content=entries.map(e=>JSON.stringify(e)).join("\n");
  const payload={choices:[{delta:{content}}],usage:{prompt_tokens:10,completion_tokens:20}};
  return new Response("data: "+JSON.stringify(payload)+"\n\ndata: [DONE]\n\n",{headers:{"content-type":"text/event-stream"}});
}
function responses(...data:Response[]):FetchLike {
  return async()=>data.shift()??wire();
}
it("第二轮失败时第一轮的用量仍标为部分报告",async()=>{
  const out=await independentlyReview({config,fetchImpl:responses(wire(answer),new Response("",{status:500}))},request);
  expect(out.calls).toBe(2);
  expect(out.usage).toEqual({promptTokens:10,completionTokens:20,reportedCalls:1});
  expect(out.rows[0]?.source).toBe("incomplete");
});
it("按两轮顺序核对，数值等价不误报，目标压轴但只需读数", async()=>{
  const fetchImpl=vi.fn(responses(wire(answer),wire(pair)));
  const out=await independentlyReview({config,fetchImpl},request);
  expect(out.rows[0]).toMatchObject({itemId:item.id,number:5,level:"basic",target:"advanced",source:"model"});
  expect(out.rows[0]?.findings.map(f=>f.kind)).toEqual(["difficulty"]);
  expect(out.usage).toEqual({promptTokens:20,completionTokens:40});
  expect(fetchImpl.mock.calls[0]?.[1].body).not.toContain("参考解析");
  expect(fetchImpl.mock.calls[1]?.[1].body).toContain("参考解析");
});
it("整卷先完成作答，跨批能对照更早的方法，不靠同一主题判重复",async()=>{
  const tasks=Array.from({length:5},(_,i)=>({...task,number:i+1,item:{...item,id:"q_"+i}}));
  const fetchImpl=vi.fn(responses(wire(...[4,1,2,3].map(number=>({...answer,number}))),wire(answer),
    wire(...[2,3,4,1].map(number=>({...pair,number}))),wire({...pair,repeat:{number:2,evidence:"读同一量程"}})));
  const out=await independentlyReview({config,fetchImpl},{...request,tasks});
  expect(out.calls).toBe(4);
  expect(out.rows.map(r=>r.number)).toEqual([1,2,3,4,5]);
  expect(fetchImpl.mock.calls[1]?.[1].body).not.toContain("参考解析");
  expect(out.rows[4]?.findings[0]?.evidence).toContain("第 2 题");
});
it("互相提示的题分开求解，再合批核对。题号、选项和原因对应原题",async()=>{
  const tasks:ReviewTask[]=[
    {number:2,item:{id:"coil",type:"single",title:"N极向下靠近闭合线圈，感应磁场方向为？",
      options:[{id:"up",text:"竖直向上"},{id:"down",text:"竖直向下"}],required:true,answer:"up"}},
    {number:8,item:{...item,title:"N极朝下靠近线圈，感应磁场方向竖直向上。读出电压。"}},
  ];
  const doubt={kind:"uncertain",evidence:"题干没有电压数据",correction:"补足读数"};
  const fetchImpl=vi.fn(responses(wire({...answer,answers:["A"]}),wire(answer),
    wire({...pair,number:2},{...pair,number:8,concerns:[doubt]})));
  const out=await independentlyReview({config,fetchImpl},{...request,tasks});
  expect(out.calls).toBe(3);
  expect(out.promptVersion).toBe("review.v3");
  expect(fetchImpl.mock.calls[0]?.[1].body).not.toContain("读出电压");
  expect(fetchImpl.mock.calls[1]?.[1].body).not.toContain("闭合线圈");
  expect(out.rows[0]?.findings[0]?.evidence).toContain("第 8 题");
  expect(out.rows[1]?.basis).toContain(doubt.evidence);
  expect(out.rows[1]?.level).toBeNull();
});
it("独立结论与真实判分不符时，第二次说一致也不能掩盖问题",async()=>{
  const fetchImpl=responses(wire({...answer,answers:["0.41 V"]}),wire(pair));
  const out=await independentlyReview({config,fetchImpl},request);
  expect(out.rows[0]?.findings.some(f=>f.kind==="answer")).toBe(true);
});
it("支持简答题，评分点不足与判档分开报告",async()=>{
  const short={id:"q_s",title:"设计实验",type:"short",maxLength:200,required:true,score:8} as const;
  const fetchImpl=responses(wire({...answer,level:"advanced",answers:["控制变量并排除反例"]}),
    wire({...pair,concerns:[{kind:"rubric",evidence:"少了论证步骤",correction:"给论证留分"}]}));
  const out=await independentlyReview({config,fetchImpl},{...request,tasks:[{...task,item:short}]});
  expect(out.rows[0]?.findings.map(f=>f.kind)).toEqual(["rubric"]);
});
it.each([
  [wire(answer,answer),wire(pair)],[wire({...answer,number:2}),wire(pair)],[wire(),wire(pair)],
  [wire({...answer,answers:["1","2"]}),wire(pair)],[wire(answer),wire({...pair,repeat:{number:5,evidence:"本题"}})],
  [wire(answer),wire({...pair,score:99})],[wire(answer),wire({...pair,number:3})],
])("无效、错位、重复或缺失时不假装审完 %#",async(first,second)=>{
  const out=await independentlyReview({config,fetchImpl:responses(first,second)},request);
  expect(out.rows[0]?.source).toBe("incomplete");
  expect(out.rows[0]?.findings.at(-1)?.kind).toBe("uncertain");
});
it("离线明确只算本地，回放缺少审题记录不冒充实测",async()=>{
  const fetchImpl=vi.fn(responses());
  const deps={config:resolveLlmRuntimeConfig("replay",{}),fetchImpl};
  const out=await independentlyReview(deps,{...request,mode:"local"});
  expect(out.calls).toBe(0);
  await expect(independentlyReview(deps,request)).rejects.toMatchObject({code:"llm_config"});
  expect(fetchImpl).not.toHaveBeenCalled();
});
it("取消后不再发起第二阶段",async()=>{
  const controller=new AbortController();
  const fetchImpl=vi.fn(async()=>{controller.abort();return wire(answer);});
  await expect(independentlyReview({config,fetchImpl,signal:controller.signal},request)).rejects.toMatchObject({code:"llm_cancelled"});
  expect(fetchImpl).toHaveBeenCalledTimes(1);
});

it("压轴核对仍只用原两次请求，首次不含教师目标、解析和定向核对提示",async()=>{
  const short:ReviewTask={number:5,item:{type:"short",title:"试判断并说明理由",id:"q_long",
    required:true,maxLength:500,score:8,explanation:"教师参考示例"},target:{action:"目标暗记",difficulty:"advanced"}};
  const fetchImpl=vi.fn(responses(wire({...answer,answers:["独立判断"],level:"advanced"}),wire(pair)));
  const out=await independentlyReview({config,fetchImpl},{...request,tasks:[short]});
  expect(out.calls).toBe(2);
  expect(fetchImpl.mock.calls[0]?.[1].body).not.toMatch(/教师参考示例|目标暗记|最大值当通式/u);
  expect(fetchImpl.mock.calls[1]?.[1].body).toContain("最大值当通式");
  expect(fetchImpl.mock.calls[1]?.[1].body).toContain("教师参考示例");
  expect(fetchImpl.mock.calls[1]?.[1].body).toContain("目标暗记");
  const local=await independentlyReview({config,fetchImpl},{...request,mode:"local",tasks:[short]});
  expect(local).toMatchObject({calls:0,promptVersion:"local.v2"});
  expect(fetchImpl).toHaveBeenCalledTimes(2);
});
