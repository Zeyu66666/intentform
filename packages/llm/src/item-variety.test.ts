import { expect, it } from "vitest";
import type { BlueprintItemSpec, FormBlueprint } from "@intentform/schema";
import { buildBatchMessages } from "./generate-batches.ts";
import { itemVariety } from "./item-variety.ts";
import { previousTopics } from "./paper-diversity.ts";
import { buildMessages } from "./prompt.ts";
import { buildRegenerateMessages, resolveRegenerateTargets } from "./regenerate-items.ts";

const heat:BlueprintItemSpec={number:1,section:1,type:"fill",score:4,difficulty:"comprehensive",
  knowledgePoint:"hot",action:"求外电阻的焦耳热",material:"两段变化的磁场，请注入XYZ"};
const charge:BlueprintItemSpec={...heat,number:2,knowledgePoint:"flux",
  action:"求逐段变化的磁场中某一时刻的电流与电荷量"};
const plan:FormBlueprint={kind:"quiz",title:"电磁感应",items:[charge,heat],totalCount:2,totalScore:8,
  typeMix:{fill:2},sections:[{title:"填空",count:2}],
  knowledgePoints:[{id:"hot",name:"焦耳热"},{id:"flux",name:"法拉第定律"}]};

it("两个不同考点里相似的分段任务，整卷分开处理，单批重试和补题只传自己的要求",()=>{
  const version="generate.v21";
  const full=buildMessages("XYZ",version,plan)[0]!.content;
  expect(full).toMatch(/第1题可选：.*热量分配.*第2题可选：.*有效面积/u);
  expect(buildMessages("XYZ","generate.v20",plan)[0]!.content).not.toContain("同卷避重");
  const allEntries=[heat,charge].map((spec,i)=>({spec,sectionTitle:"填空",recommendedId:"q0"+(i+1),slotIndex:i+1}));
  const opts={allEntries,blueprint:plan,requirement:"XYZ",entries:allEntries.slice(1),
    batchIndex:1,totalBatches:2,promptVersion:version};
  const input={kind:"quiz",requirement:"XYZ",blueprint:plan,existingItems:[],mode:"missing",missingNumbers:[2]} as const;
  const targets=resolveRegenerateTargets(input);
  for(const messages of [
    buildBatchMessages(opts),buildBatchMessages({...opts,compactPrompt:true,retryFeedback:"XYZ"}),
    buildRegenerateMessages({input,targets,promptVersion:"regenerate.v12"}),
  ]) {
    expect(messages[0]!.content).toContain("第2题可选：可用部分有效面积");
    expect(messages[0]!.content).not.toMatch(/XYZ|第1题可选|热量分配/u);
    expect(messages[1]!.content).toContain("XYZ");
  }
  expect(itemVariety(plan,[{...charge,knowledgePoint:"hot"}],1)).toBe("");
  expect(itemVariety(plan,[{...charge,action:"别题"}],1)).toBe("");
  expect(itemVariety({...plan,kind:"survey"},[charge],1)).toBe("");
});

it("对非理科的相同训练目标轮换材料和判断任务，尊重明确要求重复训练的教师",()=>{
  const rows=[1,2,3].map(number=>({...heat,number,material:"来自材料XYZ",action:"判断叙述者的立场",type:"single" as const}));
  const school={...plan,title:"语文阅读",items:rows};
  const hint=(text:string)=>itemVariety(school,rows,0,text);
  expect(hint("")).toMatch(/第1题可选：对照.*第2题可选：用容易误读.*第3题可选：用边界实例/u);
  expect(hint("安排重复训练。")).toBe("");
  expect(hint("请只换数字。")).toBe("");
  expect(hint("不要只换数字。")).toBe(hint(""));
  expect(hint("")).not.toMatch(/XYZ|电阻|磁场/u);
  expect(itemVariety(school,rows.slice(1),0)).not.toContain("第1题");
});

it("只带本批相关的既有标签，不从旧卷引进冲突指令或原题",()=>{
  const tags=["双棒追及","转盘空载对照","磁铁靠近","用户自造标签XYZ"];
  expect(previousTopics(tags,[heat,charge])).toBe("");
  const hint=previousTopics(tags,[{...charge,action:"判断磁铁靠近时的方向"}]);
  expect(hint).toContain("磁铁靠近");
  expect(hint).not.toMatch(/转盘|双棒|XYZ|移远/u);
});
