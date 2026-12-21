import { expect, it } from "vitest";
import {
  buildMessages, buildRegenerateMessages, generateForm, resolveLlmRuntimeConfig, resolveRegenerateTargets,
} from "@intentform/llm";
import { blueprint, items, questions, request, reproduce } from "./live-v18.mjs";
import { report } from "./variety-v22.mjs";

it("四轮对照用同一份真实蓝图，手工蓝图单列，建议数与字节数分开核对",async()=>{
  const {recordedPlan:[old,current],manualPlans}=await report();
  expect([old.planMessageBytes,current.planMessageBytes]).toEqual([7933,7933]);
  expect(old.rounds.map(r=>r.distinct)).toEqual([4,5,5,5]);
  expect(current.rounds.map(r=>r.distinct)).toEqual([8,8,8,8]);
  expect([old.distinct,current.distinct]).toEqual([19,32]);
  expect([old.totalBytes,current.totalBytes]).toEqual([152607,89926]);
  expect(current.bySlot).toEqual(Array(8).fill(4));
  expect(manualPlans).toHaveLength(4);
  for(const row of manualPlans) expect(row.bySlot).toEqual(Array(8).fill(4));
});

const full=(variant,version="generate.v22")=>buildMessages(request.requirement,version,blueprint,variant)[0].content;
const cues=system=>[...system.matchAll(/第(\d+)题可选：([^。]+)/gu)].map(m=>[Number(m[1]),m[2]]);
const input={kind:"quiz",requirement:request.requirement,blueprint,existingItems:items};
const regenerate=(data,promptVersion="regenerate.v13")=>buildRegenerateMessages({
  input:data,targets:resolveRegenerateTargets(data),promptVersion,
})[0].content;

it("上一轮实际规划的物理卷每个普通题位都有独立考法，四轮不复用相同建议",async()=>{
  expect(cues(full(0,"generate.v21")).map(x=>x[0])).toEqual([5,6]);
  expect(full(1,"generate.v21")).toContain("第1、2、3、4题可选");
  const bySlot=Array.from({length:6},()=>new Set());
  for(const v of [0,1,2,3]) {
    const choices=cues(full(v));
    expect(choices.map(x=>x[0])).toEqual([1,2,3,4,5,6]);
    expect(new Set(choices.map(x=>x[1])).size).toBe(6);
    for(const [id,text] of choices) bySlot[id-1].add(text);
  }
  expect(bySlot.map(set=>set.size)).toEqual(Array(6).fill(4));
  const batches=await reproduce({promptVersion:"generate.v22"});
  expect(cues(batches[0].system)).toEqual(cues(full(0)));
  expect(batches.slice(1).map(b=>cues(b.system))).toEqual([[],[]]);
});

it("普通题的补题与换题只带对应的物理考法，旧版换题仍可回放",()=>{
  for(const number of [1,2,3,4]) {
    const targetItemId="q0"+number;
    const single={...input,mode:"single",targetItemId};
    const missing={...input,mode:"missing",missingNumbers:[number],existingItems:items.filter(i=>i.id!==targetItemId)};
    expect(cues(regenerate(missing))).toEqual([cues(full(0))[number-1]]);
    expect(cues(regenerate(single))).toEqual([cues(full(1))[number-1]]);
    expect(cues(regenerate(missing,"regenerate.v12"))).toEqual([]);
    expect(cues(regenerate({...single,instruction:"请只换数字。"}))).toEqual([]);
  }
});

const advice=(prompt,number)=>prompt.split("\n").find(line=>line.startsWith("第"+number+"题："));
const v22={promptVersion:"generate.v22"};
const budget=rows=>rows.map(r=>[r.ids,r.mode,r.limit]);
it("只给单独受保护的压轴简答精简题型规则，预算、思考和原题评分要求不变",async()=>{
  const legacy=await reproduce({promptVersion:"generate.v21"});
  const rows=await reproduce(v22);
  expect(budget(rows)).toEqual(budget(legacy));
  expect(rows.reduce((s,b)=>s+b.bytes,0)).toBeLessThan(legacy.reduce((s,b)=>s+b.bytes,0));
  for(const row of rows.slice(1)) {
    expect(row.system).toContain("只交付 BATCH_SPECS");
    expect(row.system).not.toMatch(/- single:|问卷|fillModes|TARGET_SPECS/u);
    for(const word of ["纯 NDJSON","short 不写 answer","合计恰为 score","所有小问","接受等价解法",
      "必要推导","自主转化","解题路线留给学生","最短解反查","勿向学生透露","核实定义域"]) {
      expect(row.system).toContain(word);
    }
  }
  expect(rows[1].system).toMatch(/闭合路径.*总电阻.*磁场/u);
  expect(rows[2].system).toMatch(/逐组核算.*限制外推/u);
  expect(rows[1].system).not.toContain("五组记录");
  expect(rows[2].system).not.toContain("指定速度");
});

it("看图、全卷证明、同构训练、未知学科或教师提高档位时保留完整规则",async()=>{
  for(const overrides of [{costMode:"full"},{costMode:"quick"},{reasoningEffort:"medium"},
    {reasoningEffort:"high"},{reasoningEffort:"default"}]) {
    const rows=await reproduce({...v22,...overrides});
    expect(rows.filter(b=>b.ids.includes(7)||b.ids.includes(8)).every(b=>b.system.includes("- single:"))).toBe(true);
  }
  for(const extra of ["全卷都要证明。","请安排重复训练。","需看图。"]) {
    const rows=await reproduce(v22,blueprint,request.requirement+extra);
    expect(rows.find(b=>b.ids.includes(7)).system).toContain("- single:");
  }
  for(const material of ["根据装置图判断","不能不配图","不配图也要看图","请自行设计实验方案"]) {
    const copy=structuredClone(blueprint);
    copy.items[6].material+="。"+material;
    const rows=await reproduce(v22,copy);
    expect(rows.find(b=>b.ids.includes(7)).system).toContain("- single:");
    expect(rows.find(b=>b.ids.includes(8)).system).not.toContain("- single:");
  }
  const unknown=structuredClone(blueprint);
  Object.assign(unknown.items[6],{material:"自主构造",action:"证明唯一性",rubric:"检验完备性"});
  expect((await reproduce(v22,unknown))[1].system).toContain("- single:");
});

it("首轮漏掉一道压轴，仅该题重试，恢复完整规则，不替教师降档",async()=>{
  const config={...resolveLlmRuntimeConfig("mock",{}),...v22,costMode:"standard",reasoningEffort:"low",
    model:request.model,maxTokens:12288,generationCallLimit:4};
  const calls=[],events=[];
  const source={label:"live",async *stream({messages,reasoningEffort,disableThinking}) {
    const [system,user]=messages.map(m=>m.content);
    const ids=JSON.parse(/<<<BATCH_SPECS\n(.+)\nBATCH_SPECS>>>/u.exec(user)[1]).map(s=>s.number);
    const skip=ids.includes(7)&&!calls.some(c=>c.ids.includes(7));
    calls.push({ids,system,user,reasoningEffort,disableThinking});
    if (!skip) for(const id of ids) yield {kind:"content",delta:JSON.stringify(questions[id-1])+"\n",tMs:0};
  }};
  for await (const e of generateForm({config,source,repair:async()=>{throw new Error("意外修复");}},
    {kind:"quiz",requirement:request.requirement,blueprint,verifyAnswers:false})) events.push(e);
  expect(events.at(-1).type).toBe("done");
  expect(calls.map(c=>c.ids)).toEqual([[1,2,3,4,5,6],[7],[8],[7]]);
  const [first,retry]=calls.filter(c=>c.ids.includes(7));
  expect(first.system).not.toContain("- single:");
  expect(retry.system).toContain("- single:");
  expect(retry.user).toContain("RETRY_FEEDBACK");
  expect(advice(first.system,7)).toBe(advice(retry.system,7));
  for(const c of [first,retry]) {
    expect(c.reasoningEffort).toBe("low");
    expect(c.disableThinking).not.toBe(true);
  }
});

it("给定恒力和摩擦的棒不变成求拉力，五组同条件实验不自行加档或补测",()=>{
  expect(advice(full(1,"generate.v21"),7)).toContain("全部外力");
  expect(advice(full(3,"generate.v21"),8)).toContain("两档装置");
  const motions=[],experiments=[];
  for(const v of [0,1,2,3]) {
    const motion=advice(full(v),7),experiment=advice(full(v),8);
    expect(motion).toMatch(/恒力.*摩擦.*有限正时间.*高中/u);
    expect(motion).not.toMatch(/全部外力|全部拉力|两个不同的初速|任一恒值/u);
    expect(experiment).toMatch(/五组.*控制量.*线性.*平方.*误差基准.*速度范围/u);
    expect(experiment).not.toMatch(/两档|补测|精确校准|多测/u);
    motions.push(motion);
    experiments.push(experiment);
  }
  expect(new Set(motions).size).toBe(4);
  expect(new Set(experiments).size).toBe(4);
  for(const number of [7,8]) {
    const targetItemId="q0"+number;
    const m=regenerate({...input,mode:"missing",missingNumbers:[number],existingItems:items.filter(x=>x.id!==targetItemId)});
    const s=regenerate({...input,mode:"single",targetItemId});
    expect(advice(m,number)).toBe(advice(full(0),number));
    expect(advice(s,number)).toBe(advice(full(1),number));
    expect(advice(s,15-number)).toBeUndefined();
  }
});
