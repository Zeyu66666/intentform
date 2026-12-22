import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { formSchema, reviewQuizSchema, rubricPoints } from "@intentform/schema";
import { call, createPublishedQuiz, login, seedTeacher, startTestServer } from "../server/src/testing/harness.ts";
import { fixtures } from "./challenge-v17.mjs";

const hidden=/"(?:answer|explanation|review|reviewPlan|rubric|knowledgePoint|bloom|objectives|findings)"\s*:|40\/3|减半|两根为/u;

function exposesSolution(body) {
  // 全响应检查敏感字段与解答语句；纯数字片段不匹配随机生成的顶层标识和交卷令牌。
  const content=Object.fromEntries(Object.entries(body).filter(([key]) =>
    !["submitToken","formId","submissionId","versionId","slug"].includes(key)));
  return hidden.test(JSON.stringify(body)) || /1431|159/u.test(JSON.stringify(content));
}

it("随机标识可包含答案数字，题面、额外字段或提交回执泄露仍失败",()=>{
  const id={submitToken:"token159",formId:"f_1431",slug:"159",submissionId:"s_159",versionId:"v_1431"};
  expect(exposesSolution(id)).toBe(false);
  expect(exposesSolution({...id,form:{items:[{title:"结果是159"}]}})).toBe(true);
  expect(exposesSolution({...id,extra:1431})).toBe(true);
  expect(exposesSolution({...id,review:[]})).toBe(true);
  expect(exposesSolution({...id,form:{answer:"x"}})).toBe(true);
});

it.each(fixtures)("校订专项 $paper 用本地服务发卷、交卷、批分，学生只能看到题面",async f=>{
  const schema=formSchema.parse(JSON.parse(readFileSync(new URL(
    "../docs/evidence/eval/challenge-v17-"+f.subject+".json",import.meta.url),"utf8")));
  const qs=schema.items.filter(q=>q.type==="short");
  expect(qs).toHaveLength(2);
  expect(reviewQuizSchema(schema).size).toBe(0);
  expect(schema.meta.totalScore).toBe(16);
  for(const [i,q] of qs.entries()) {
    const original=JSON.parse(f.after[i].reply);
    expect(q.knowledgePoint).toBe(original.knowledgePoint);
    expect(q.score).toBe(original.score);
    expect(q.title).not.toBe(original.title);
    expect(q.explanation).not.toBe(original.explanation);
    expect(rubricPoints(q.explanation).reduce((a,b)=>a+b,0)).toBe(8);
    expect(schema.meta.reviewPlan[i].spec.difficulty).toBe("advanced");
    expect(schema.meta.reviewPlan[i].itemId).toBe(q.id);
  }
  const server=await startTestServer();
  try {
    seedTeacher(server.db);
    const cookie=await login(server);
    const {slug,versionId,formId}=await createPublishedQuiz(server,cookie,"quiz",schema);
    const view=await call(server,"GET","/f/"+slug);
    expect(view.status).toBe(200);
    expect(exposesSolution(view.json)).toBe(false);
    expect(view.json.form.items.filter(x=>x.type==="short").map(x=>x.title)).toEqual(qs.map(q=>q.title));
    const result=await call(server,"POST","/api/submissions",{body:{
      slug,formVersionId:versionId,submitToken:view.json.submitToken,
      answers:{q01:"本地验收作答一",q02:"本地验收作答二"},
    }});
    expect(result.status).toBe(201);
    expect(exposesSolution(result.json)).toBe(false);
    expect(result.json).toMatchObject({score:0,pendingScore:16,maxScore:16});
    const path="/api/forms/"+formId+"/submissions";
    for(const [itemId,score,pendingScore] of [["q01",7,8],["q02",6,0]]) {
      const grade=await call(server,"POST",path+"/"+result.json.submissionId+"/grades",{cookie,body:{itemId,score}});
      expect(grade.status).toBe(200);
      expect(grade.json.submission.pendingScore).toBe(pendingScore);
    }
    const report=await call(server,"GET",path,{cookie});
    expect(report.json.rows.find(s=>s.submissionId===result.json.submissionId))
      .toMatchObject({score:13,pendingScore:0});
  }finally{
    await server.close();
  }
});
