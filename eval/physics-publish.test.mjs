import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { formSchema, reviewQuizSchema } from "@intentform/schema";
import { call, createPublishedQuiz, login, seedTeacher, startTestServer } from "../server/src/testing/harness.ts";
import { grade, replay, samples } from "./physics-budget.mjs";

const schema=formSchema.parse(JSON.parse(readFileSync(new URL(
  "../docs/evidence/eval/physics-v16-edited.json", import.meta.url
),"utf8")));
const forbidden=/"(?:answer|fillModes|explanation|reviewPlan|rubric|knowledgePoint|bloom|objectives)"\s*:|最远只能趋近|两区间不相交/u;

it("校订物理卷在本地真实发布、两次交卷及人工批改的分数与可见范围",async()=>{
  const questions=schema.items.filter(q=>q.type!=="section");
  const raw=await replay(samples[2],16);
  expect(questions.map(q=>[q.id,q.type,q.score,q.knowledgePoint,q.answer,q.fillModes]))
    .toEqual(raw.questions.map(q=>[q.id,q.type,q.score,q.knowledgePoint,q.answer,q.fillModes]));
  expect(grade(questions,2)).toBe(6);
  expect(reviewQuizSchema(schema).size).toBe(0);
  const server=await startTestServer();
  try {
    seedTeacher(server.db);
    const cookie=await login(server);
    const {slug,versionId,formId}=await createPublishedQuiz(server,cookie,"quiz",schema);
    const submit=async q06=>{
      const view=await call(server,"GET","/f/"+slug);
      expect(view.status).toBe(200);
      expect(view.text).not.toMatch(forbidden);
      expect(view.json.form.items.filter(x=>x.type==="fill").map(x=>x.blankCount)).toEqual([2,2]);
      const answers={q01:"c",q02:"b",q03:"d",q04:"a",q05:["3.20","0.800"],q06,
        q07:"临界速度是 2.5 m/s，等号不能在有限时间内穿出。",q08:"取 1.5 m/s。"};
      const result=await call(server,"POST","/api/submissions",{body:{
        slug,formVersionId:versionId,submitToken:view.json.submitToken,answers,
      }});
      expect(result.status).toBe(201);
      expect(result.text).not.toMatch(forbidden);
      expect(result.json).not.toHaveProperty("review");
      return result.json;
    };
    const correct=await submit(["1∶3","3:4"]);
    expect(correct).toMatchObject({score:24,pendingScore:16,maxScore:40});
    expect(await submit(["2:6","3:4"])).toMatchObject({score:20,pendingScore:16,maxScore:40});
    const path="/api/forms/"+formId+"/submissions";
    for (const [itemId,score,pendingScore] of [["q07",4,8],["q08",2,0]]) {
      const result=await call(server,"POST",path+"/"+correct.submissionId+"/grades",{
        cookie,body:{itemId,score},
      });
      expect(result.status).toBe(200);
      expect(result.json.submission.pendingScore).toBe(pendingScore);
    }
    const report=await call(server,"GET",path,{cookie});
    expect(report.json.itemStats.find(s=>s.itemId==="q06")).toMatchObject({rate:0.5,answered:2,total:2});
    expect(report.json.rows.find(s=>s.submissionId===correct.submissionId))
      .toMatchObject({score:30,pendingScore:0});
  } finally {
    await server.close();
  }
});

it("核对校订题的临界速度、误差区间和最优补测点",()=>{
  const k=(1*0.5)**2/(0.20*0.80);
  expect(k*1.60).toBeCloseTo(2.5);
  expect(2/k).toBeCloseTo(1.28);
  expect(1/(2*k)).toBeCloseTo(0.32);
  expect(3-k*1.6).toBeCloseTo(0.5);
  const data=[[4,1.7,3.2],[10,1.4,2.0]];
  const intercepts=data.map(([r,p1,p2])=>{
    const gain=(p2-p1)*r/3;
    expect(gain).toBeCloseTo(2);
    expect(p1-gain/r).toBeCloseTo(1.2);
    return 2*p1-p2;
  });
  expect(Math.abs(intercepts[0]-intercepts[1])).toBeGreaterThan(2*3*0.02);
  const gap=v=>Math.abs((1.2+2*v*v/4)-(0.2+1.5*v));
  const grid=Array.from({length:1001},(_,i)=>1+i/1000);
  expect(grid.reduce((a,b)=>gap(a)>gap(b)?a:b)).toBe(1.5);
  expect(gap(1.5)).toBeCloseTo(0.125);
});
