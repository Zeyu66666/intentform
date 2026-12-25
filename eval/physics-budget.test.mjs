import { expect, it } from "vitest";
import { paperProfile } from "@intentform/llm";
import { audit, compareStems, grade, replay, samples, usage } from "./physics-budget.mjs";

it("逐批校对哈希、命题消息与六次实际用量，分别标记每版超出配置上限的批次", async()=>{
  const rows=await audit();
  expect(rows.map(r=>[r.valid,r.graded,r.over])).toEqual([[8,6,[2,3,4]],[7,6,[1]],[8,6,[1,3]]]);
  expect(rows.map(r=>[r.input,r.output,r.reasoning])).toEqual([
    [61249,146463,143057],[46173,47823,44637],[41378,46196,42827],
  ]);
  expect(rows[2].chars).toBeLessThan(rows[1].chars/2);
  expect(usage(samples.slice(1).flat())).toMatchObject({calls:6,total:181570,reasoning:87464});
  const pairs=samples.map(compareStems);
  expect(pairs.flat().some(p=>p.exact)).toBe(false);
  expect(pairs.map(group=>group.filter(p=>p.dice>=0.70).map(p=>p.number))).toEqual([[],[5],[5]]);
  for(const calls of samples.slice(0,2)) {
    const titles=calls.flatMap(c=>c.reply.trim().split("\n").map(l=>JSON.parse(l).title));
    expect(paperProfile(titles)).toContain("双棒追及");
  }
});

it("同一份 v15 原始输出通过 v16 离线落位，避免超长题干触发重试和修复，保留教师提醒",async()=>{
  const before=await replay(samples[1],15);
  expect(before.terminal).toBe("error");
  expect(before.requests.map(r=>r.ids)).toEqual([[1,2,3,4,5,6],[7],[8],[8]]);
  expect(before.repairs).toEqual([["q08"]]);
  const after=await replay(samples[1],16);
  expect(after).toMatchObject({terminal:"done",repairs:[],totalScore:40,exact:true});
  expect(after.requests).toHaveLength(3);
  expect(after.questions.slice(0,7)).toEqual(before.questions);
  expect(grade(after.questions,1)).toBe(6);
  expect(after.notes).toEqual([["q04",["choiceRun"]],["q07",["physicsCalculus"]],["q08",["bypass"]]]);
  const current=await replay(samples[2],16);
  expect(current.requests).toHaveLength(3);
  expect(current.repairs).toEqual([]);
  expect(current.notes).toEqual([["q07",["physicsCalculus","bypass"]],["q08",["bypass"]]]);
});

it("低成本精简仅在有批次预算时启用，保留完整档、显式高推理与上游默认",async()=>{
  for(const opts of [{costMode:"quick"},{costMode:"standard"},{costMode:"full"},
    {reasoningEffort:"high"},{reasoningEffort:"default"}]) {
    const {requests,exact}=await replay(samples[2],16,opts);
    expect(exact).toBe(true);
    for(const r of requests) {
      const eligible=opts.costMode==="quick"||opts.costMode==="standard";
      expect(r.prompt.startsWith("你为意卷 IntentForm 生成原创测验")).toBe(eligible);
      expect(r.prompt).toContain("<<<REQUIREMENT\n");
      expect(r.prompt).toContain("<<<BATCH_SPECS\n");
      if(!eligible) expect(r.maxTokens).toBe(16384);
    }
  }
});
