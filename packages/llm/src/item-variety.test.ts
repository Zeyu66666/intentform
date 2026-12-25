import { expect, it } from "vitest";
import type { BlueprintItemSpec, FormBlueprint } from "@intentform/schema";
import { buildBatchMessages } from "./generate-batches.ts";
import { itemVariety, repeatedPractice } from "./item-variety.ts";
import { buildPlanMessages } from "./plan.ts";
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

it("不同考点没有专项考法时按题型错开，只给本批固定建议",()=>{
  const rows=["辨识叙事视角","理解词义","判断语气","分析形象"].map((action,i)=>({
    ...heat,number:i+1,knowledgePoint:"k"+i,material:"阅读材料XYZ",action,type:"single" as const,
  }));
  const school={...plan,title:"语文阅读",items:[...rows].reverse()};
  const single=(s:BlueprintItemSpec)=>itemVariety(school,[s],0,"",22);
  const cues=rows.map(s=>single(s).split("可选：")[1]);
  expect(cues.every(Boolean)).toBe(true);
  expect(new Set(cues).size).toBe(4);
  expect(cues.join("")).not.toMatch(/XYZ|磁场|电流|函数/u);
  expect(itemVariety(school,rows,0,"按原题只换数字。",22)).toBe("");
  expect(itemVariety(school,rows,0,"",21)).toBe("");
  expect(itemVariety(school,[{...rows[0]!,number:4}],0,"",22)).toBe("");
});

it("只带本批相关的既有标签，不从旧卷引进冲突指令或原题",()=>{
  const tags=["双棒追及","转盘空载对照","磁铁靠近","用户自造标签XYZ"];
  expect(previousTopics(tags,[heat,charge])).toBe("");
  const hint=previousTopics(tags,[{...charge,action:"判断磁铁靠近时的方向"}]);
  expect(hint).toContain("磁铁靠近");
  expect(hint).not.toMatch(/转盘|双棒|XYZ|移远/u);
});

it("明确要求同构练习时规划、整卷、分批和教师单独换题都不强制换解法",()=>{
  const requirement="请安排同构训练，只换数字即可。XYZ";
  const specs=[heat,charge].map(s=>({...s,type:"short" as const,difficulty:"advanced" as const,
    action:"对导轨棒的临界状态判断是否可达"}));
  const bp={...plan,items:specs,typeMix:{short:2}};
  const entries=specs.map((spec,i)=>({spec,sectionTitle:"简答",recommendedId:"q0"+(i+1),slotIndex:i+1}));
  const input={kind:"quiz",requirement:"高三物理",instruction:"本次请只换数字。XYZ",mode:"single",targetItemId:"q01",
    blueprint:bp,existingItems:[{type:"section",id:"sec_1",title:"简答"},
      ...specs.map((s,i)=>({type:"short" as const,id:"q0"+(i+1),knowledgePoint:s.knowledgePoint,
        title:"原题"+i,maxLength:500,score:4,required:true}))]} as const;
  for (const messages of [
    buildPlanMessages(requirement),
    buildMessages(requirement,"generate.v21",bp,3),
    buildBatchMessages({requirement,entries:entries.slice(0,1),allEntries:entries,batchIndex:0,totalBatches:2,
      blueprint:bp,promptVersion:"generate.v21",variant:3,compactPrompt:true}),
    buildRegenerateMessages({input,targets:resolveRegenerateTargets(input),promptVersion:"regenerate.v12"}),
  ]) {
    expect(messages[0]!.content).not.toContain("XYZ");
    const text=messages.map(m=>m.content).join("\n");
    expect(text).toContain("保留");
    expect(text).toContain("XYZ");
    expect(text).not.toMatch(/同卷避重|换阻位置有误差|多道压轴应有不同|撞解题路径|重复同一条解题路径|严禁重复以下题干或解题路径|更换情景、数据与设问方式/u);
  }
  expect(buildMessages(requirement,"generate.v20",bp)[1]!.content).toContain("重复同一条解题路径");
  expect(buildPlanMessages("避免只换数字。")[0]!.content).toContain("多道压轴应有不同");
  for(const text of ["不要只换数字","不安排重复训练","请避免同构训练","无需反复练习","不得只改数据"]) {
    expect(repeatedPractice(bp,text),text).toBe(false);
  }
  expect(repeatedPractice({...bp,kind:"survey"},requirement)).toBe(false);
});
