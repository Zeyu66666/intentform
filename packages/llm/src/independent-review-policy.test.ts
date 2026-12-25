import {expect,it,vi} from "vitest";
import type {IndependentReviewRequest,LlmCostMode,LlmReasoningEffort,ReviewTask} from "@intentform/schema";
import {resolveLlmRuntimeConfig} from "./config.ts";
import {independentlyReview} from "./independent-review.ts";
import type {FetchLike} from "./provider.ts";

const base=resolveLlmRuntimeConfig("mock",{});
const cfg=(costMode:LlmCostMode="standard",reasoningEffort:LlmReasoningEffort="high")=>({
  ...base,mode:"live" as const,apiKey:"test-only",costMode,reasoningEffort,
});
const item={type:"single",id:"q_basic",title:"下列哪个数是偶数？",required:true,
  options:[{id:"oddopt",text:"3"},{id:"anskey",text:"4"}],answer:"anskey",
  explanation:"仅供复核的标准解析"} as const;
const task:ReviewTask={number:1,item,target:{action:"直接识别偶数",difficulty:"basic"}};
const request:IndependentReviewRequest={kind:"quiz",mode:"model",tasks:[task]};
const answer={number:1,state:"solved",answers:["B"],method:"直接识别",solution:"4 是偶数",
  basis:"直接识别基础概念",level:"basic"} as const;
const pair={number:1,check:"答案与独立解答一致",concerns:[],repeat:null} as const;
const shortTask:ReviewTask={number:1,target:{action:"说明理由",difficulty:"basic"},
  item:{type:"short",id:"q_short",title:"说明你的判断理由",required:true,score:5,maxLength:200}};
const protectedTasks: readonly (readonly [string, ReviewTask])[]=[
  ["综合",{...task,target:{action:"综合判断",difficulty:"comprehensive"}}],
  ["压轴",{...task,target:{action:"压轴判断",difficulty:"advanced"}}],
  ["主观",shortTask],
  ["未知难度",{number:1,item}],
  ["图题标记",{...task,hasFigure:true}],
  ["题干引图",{number:1,item:{...item,title:"如图所示，哪个数是偶数？"},target:task.target}],
  ["配图",{...task,item:{...item,image:{assetId:"a_0000000000000000",alt:"数轴"}}}],
];

type Body={readonly reasoning_effort?:string;readonly messages:readonly {readonly content:string}[]};
function sentBody(call:readonly unknown[]|undefined):Body {
  const init=call?.[1] as {readonly body?:string}|undefined;
  return JSON.parse(init?.body ?? "{}") as Body;
}
function wire(...entries:unknown[]):Response {
  const content=entries.map(e=>JSON.stringify(e)).join("\n");
  const payload={choices:[{delta:{content}}],usage:{prompt_tokens:10,completion_tokens:20}};
  return new Response("data: "+JSON.stringify(payload)+"\n\ndata: [DONE]\n\n",
    {headers:{"content-type":"text/event-stream"}});
}
function responses(...data:Response[]):FetchLike {
  return async()=>data.shift()??wire();
}
async function efforts(
  target:ReviewTask, costMode:LlmCostMode="standard", reasoningEffort:LlmReasoningEffort="high",
  first:unknown=answer,
):Promise<(string|undefined)[]> {
  const fetchImpl=vi.fn(responses(wire(first),wire(pair)));
  await independentlyReview({config:cfg(costMode,reasoningEffort),fetchImpl},{...request,tasks:[target]});
  return fetchImpl.mock.calls.map(call=>sentBody(call).reasoning_effort);
}

it("明确基础客观题两轮维持完整核验并使用 low，首轮不泄露参考答案",async()=>{
  const fetchImpl=vi.fn(responses(wire(answer),wire(pair)));
  const out=await independentlyReview({config:cfg(),fetchImpl},request);
  expect(out.calls).toBe(2);
  expect(out.rows[0]).toMatchObject({source:"model",level:"basic",comparison:pair.check});
  const [first,second]=fetchImpl.mock.calls.map(sentBody);
  expect([first?.reasoning_effort,second?.reasoning_effort]).toEqual(["low","low"]);
  expect(JSON.stringify(first?.messages)).not.toMatch(/anskey|仅供复核的标准解析/u);
  expect(JSON.stringify(second?.messages)).toContain("仅供复核的标准解析");
});

it.each(protectedTasks)("首轮保护%s的推理强度",async(_, target)=>{
  const fetchImpl=vi.fn(responses(wire(answer),wire(pair)));
  await independentlyReview({config:cfg(),fetchImpl},{...request,tasks:[target]});
  expect(sentBody(fetchImpl.mock.calls[0]).reasoning_effort).toBe("high");
});

it("混合批次不为省钱只降低部分题",async()=>{
  const tasks:ReviewTask[]=[task,{...task,number:2,item:{...item,id:"q_hard"},
    target:{action:"综合判断",difficulty:"comprehensive"}}];
  const fetchImpl=vi.fn(responses(wire(answer,{...answer,number:2}),wire(pair,{...pair,number:2})));
  await independentlyReview({config:cfg(),fetchImpl},{...request,tasks});
  expect(sentBody(fetchImpl.mock.calls[0]).reasoning_effort).toBe("high");
});

it("本地矛盾保持强度，纯基础重复题仍可降档",async()=>{
  const math={id:"q_math",type:"single",title:"2+3=____",required:true,
    options:[{id:"five",text:"5"},{id:"six",text:"6"}],answer:"five"} as const;
  const blind={...answer,answers:["A"]};
  const ambiguous={...math,options:[{id:"five",text:"5"},{id:"half",text:"10/2"}]};
  expect(await efforts({...task,item:ambiguous},"standard","high",blind)).toEqual(["high","high"]);
  const tasks:ReviewTask[]=[1,2].map(number=>({...task,number,item:{...math,id:"q_math"+number}}));
  const fetchImpl=vi.fn(responses(wire({...blind,number:1},{...blind,number:2}),
    wire({...pair,number:1},{...pair,number:2})));
  await independentlyReview({config:cfg(),fetchImpl},{...request,tasks});
  expect(fetchImpl.mock.calls.map(call=>sentBody(call).reasoning_effort)).toEqual(["low","low"]);
});

it.each([
  ["full","high","high"],["standard","default",undefined],["quick","low","low"],
] as const)("%s/%s 保留既有推理强度",async(costMode,effort,expected)=>{
  expect(await efforts(task,costMode,effort)).toEqual([expected,expected]);
});

it("第二轮标准档只降本地核对一致的客观题，快速档允许已解无冲突主观题",async()=>{
  expect(await efforts(task,"standard","high")).toEqual(["low","low"]);
  expect(await efforts(task,"standard","high",{...answer,answers:["A"]})).toEqual(["low","high"]);
  expect(await efforts(shortTask,"standard","high")).toEqual(["high","high"]);
  expect(await efforts(shortTask,"quick","high")).toEqual(["high","low"]);
  expect(await efforts(task,"quick","high",{...answer,answers:["A"]})).toEqual(["low","high"]);
  expect(await efforts(task,"quick","high",{...answer,state:"uncertain",answers:[],level:null}))
    .toEqual(["low","high"]);
});

it("目标基础但盲解判为综合时仍报告真实难度偏差",async()=>{
  const fetchImpl=vi.fn(responses(wire({...answer,level:"comprehensive"}),wire(pair)));
  const out=await independentlyReview({config:cfg(),fetchImpl},request);
  expect(out.rows[0]).toMatchObject({level:"comprehensive",target:"basic"});
  expect(out.rows[0]?.findings.map(f=>f.kind)).toContain("difficulty");
});

it("第二轮降为 low 后上游失败仍缺报并保留部分用量",async()=>{
  const fetchImpl=vi.fn(responses(wire(answer),new Response("",{status:500})));
  const out=await independentlyReview({config:cfg(),fetchImpl},request);
  expect(fetchImpl).toHaveBeenCalledTimes(2);
  expect(sentBody(fetchImpl.mock.calls[1]).reasoning_effort).toBe("low");
  expect(out.calls).toBe(2);
  expect(out.usage).toEqual({promptTokens:10,completionTokens:20,reportedCalls:1});
  expect(out.rows[0]).toMatchObject({source:"incomplete"});
  expect(out.rows[0]?.findings.at(-1)?.kind).toBe("uncertain");
});
