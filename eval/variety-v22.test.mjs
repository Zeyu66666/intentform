import { expect, it } from "vitest";
import { buildMessages, buildRegenerateMessages, resolveRegenerateTargets } from "@intentform/llm";
import { blueprint, items, request, reproduce } from "./live-v18.mjs";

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
