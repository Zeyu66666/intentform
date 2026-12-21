import { expect, it } from "vitest";
import {
  buildMessages, buildPlanMessages, buildRegenerateMessages, resolveRegenerateTargets,
} from "@intentform/llm";
import { blueprint, items, request, reproduce } from "./live-v18.mjs";

const version="generate.v22";
const assigned=s=>[...s.matchAll(/第(\d+)题(?:可选)?：/gu)].map(m=>Number(m[1])).sort((a,b)=>a-b);
const full=(text,v=version)=>buildMessages(request.requirement+text,v,blueprint,0)[0].content;
const all=[1,2,3,4,5,6,7,8];

it("按同一题型训练时服从教师，否定或要求防止重复时仍要轮换",async()=>{
  const text="请按同一题型重复训练。";
  expect(buildPlanMessages(text,{},"plan.v6")[0].content).toContain("多道压轴应有不同");
  expect(buildPlanMessages(text)[0].content).toContain("保留指定解法");
  expect(assigned(full(text,"generate.v21"))).toEqual([5,6,7,8]);
  expect(assigned(full(text))).toEqual([]);
  const rows=await reproduce({promptVersion:version},blueprint,request.requirement+text);
  expect(rows.every(b=>assigned(b.system).length===0)).toBe(true);
  expect(rows[1].system).toContain("- single:");
  for(const phrase of ["请不要按同一题型重复训练","防止同构训练","不能只改数据","不希望第5题只换数字",
    "避免同一解法反复练习","本卷无需重复训练","并非只换数字","禁止只换数值","不只换数字"]) {
    expect(assigned(full(phrase)),phrase).toEqual(all);
  }
});

it("指定训练的题位不覆盖其他题位，普通题、压轴和同批混排均有效",async()=>{
  const plan=buildPlanMessages("第5、6题只换数字。")[0].content;
  expect(plan).toContain("仅明确指定的训练题");
  expect(plan).toContain("多道压轴应有不同");
  for(const [text,kept] of [
    ["第5、6题只换数字。",[5,6]],["第2题和第4题安排重复训练。",[2,4]],
    ["第３至５题同构训练。",[3,4,5]],["前两题反复练习。",[1,2]],
    ["第7题只换数字，第8题不要只换数字。",[7]],["第1题只改数值。第七题同构训练。",[1,7]],
    ["仅填空题只换数据。",[5,6]],["第5、6题，只换数字即可。",[5,6]],
    ["第9题只换数字。",[]],["第3至999999999题只改数据。",[]],
  ]) {
    const expected=all.filter(id=>!kept.includes(id));
    expect(assigned(full(text)),text).toEqual(expected);
    const batches=await reproduce({promptVersion:version},blueprint,request.requirement+text);
    expect(batches.flatMap(b=>assigned(b.system)),text).toEqual(expected);
  }
  expect(assigned(full("第5、6题只换数字。","generate.v21"))).toEqual([]);
});

it("只为第 7 题保留训练，换第 8 题或一并补题仍拿到实验命题建议",()=>{
  const requirement=request.requirement+"第7题只换数字。";
  function prompt(mode,spec) {
    const input={kind:"quiz",requirement,blueprint,mode,existingItems:items,...spec};
    return buildRegenerateMessages({input,targets:resolveRegenerateTargets(input),promptVersion:"regenerate.v13"});
  }
  const same=prompt("single",{targetItemId:"q07"}),other=prompt("single",{targetItemId:"q08"});
  expect(assigned(same[0].content)).toEqual([]);
  expect(same[1].content).toContain("保留教师指定的解法");
  expect(assigned(other[0].content)).toEqual([8]);
  expect(other[1].content).toContain("更换情景");
  const both=prompt("missing",{missingNumbers:[7,8],existingItems:items.slice(0,-2)});
  expect(assigned(both[0].content)).toEqual([8]);
});
