import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { formSchema, rubricPoints, reviewQuizSchema } from "@intentform/schema";
import { call, createPublishedQuiz, login, seedTeacher, startTestServer } from "../server/src/testing/harness.ts";
import { original } from "./live-v18.mjs";

const edited=formSchema.parse(JSON.parse(readFileSync(new URL(
  "../docs/evidence/eval/live-v18-edited.json",import.meta.url),"utf8")));
const secret=/"(?:answer|explanation|fillModes|knowledgePoint|reviewPlan|rubric|bloom|objectives|review)"\s*:|速度差减半|反证|无穷多次|平方关系|40\.25|sqrt\{185\}/u;

it.each([["在线首稿",original,["0.3","0.02"]],["校订卷",edited,["0.150","0.07"]]])(
  "%s 经临时数据库发卷、交卷、录分和看板检查，学生端不含解答",async(_,schema,pair)=>{
    const server=await startTestServer();
    try {
      seedTeacher(server.db);
      const cookie=await login(server);
      const {slug,versionId,formId}=await createPublishedQuiz(server,cookie,"quiz",schema);
      const submit=async q06=>{
        const view=await call(server,"GET","/f/"+slug);
        expect(view.status).toBe(200);
        expect(view.text).not.toMatch(secret);
        expect(view.json.form.items.map(q=>q.title)).toEqual(schema.items.map(q=>q.title));
        expect(view.json.form.items.filter(q=>q.type==="fill").map(q=>q.blankCount)).toEqual([2,2]);
        const result=await call(server,"POST","/api/submissions",{body:{
          slug,formVersionId:versionId,submitToken:view.json.submitToken,
          answers:{q01:"b",q02:"a",q03:"c",q04:"b",q05:["2.20","0.050"],q06,
            q07:"模拟录分甲",q08:"模拟录分乙"},
        }});
        expect(result.status).toBe(201);
        expect(result.text).not.toMatch(secret);
        return result.json;
      };
      const success=await submit(pair);
      expect(success).toMatchObject({score:24,maxScore:40,pendingScore:16});
      expect(await submit([pair[0],"0.14"])).toMatchObject({score:20,maxScore:40,pendingScore:16});
      const path="/api/forms/"+formId+"/submissions";
      for(const [itemId,score,pendingScore] of [["q07",7,8],["q08",6,0]]) {
        const grade=await call(server,"POST",path+"/"+success.submissionId+"/grades",{cookie,body:{itemId,score}});
        expect(grade.status).toBe(200);
        expect(grade.json.submission.pendingScore).toBe(pendingScore);
      }
      const report=await call(server,"GET",path,{cookie});
      expect(report.json.rows.find(r=>r.submissionId===success.submissionId)).toMatchObject({score:37,pendingScore:0});
      expect(report.json.itemStats.find(s=>s.itemId==="q06")).toMatchObject({rate:0.5,answered:2,total:2});
    } finally {
      await server.close();
    }
  });

it("校订题保留原题号和分值，核实有效面积、电荷总量和逐项评分",()=>{
  const qs=edited.items.filter(q=>q.type!=="section");
  const shape=s=>s.items.map(q=>[q.id,q.type,q.score,q.knowledgePoint]);
  expect(shape(edited)).toEqual(shape(original));
  expect(reviewQuizSchema(edited).size).toBe(0);
  const ratio=100*0.010/10;
  expect(ratio*0.30/0.20).toBeCloseTo(Number(qs[5].answer[0]));
  expect(ratio*(0.40+0.30)).toBeCloseTo(Number(qs[5].answer[1]));
  for(const q of qs.slice(-2)) expect(rubricPoints(q.explanation)).toEqual([2,2,1,2,1]);
});

it("两端精确校准，中间读数兼容两种模型，核验所有分界和 2001 个补测速度",()=>{
  const q=edited.items.at(-1);
  const [speeds,watts]=q.title.split("\n")[1].split("，").map(s=>s.split("依次为")[1].replace("。","").split("、").map(Number));
  expect(speeds).toEqual([1,1.5,2,2.5,3]);
  expect(watts).toEqual([24,37,57.5,87.5,128]);
  const models=[2,3].map(p=>{
    const k=(watts.at(-1)-watts[0])/(speeds.at(-1)**p-speeds[0]**p);
    const idle=watts[0]-k*speeds[0]**p;
    return v=>idle+k*v**p;
  });
  const [a,b]=models;
  expect(speeds.map(a)).toEqual([24,40.25,63,92.25,128]);
  expect(speeds.map(b)).toEqual([24,33.5,52,82.5,128]);
  for(const model of models) {
    speeds.forEach((v,i)=>expect(Math.abs(model(v)-watts[i])).toBeLessThanOrEqual(i===0||i===4?0:5.5));
  }
  const end=(5+Math.sqrt(185))/8;
  for(const edge of [2,end]) {
    expect(a(edge)-5.5).toBeCloseTo(b(edge)+5.5,10);
    for(const v of [edge-1e-6,edge+1e-6]) {
      expect(Math.abs(a(v)-b(v))>11).toBe(2<v&&v<end);
    }
  }
  for(let n=0;n<=2000;n++) {
    const v=1+n/1000;
    const gap=Math.abs(a(v)-b(v));
    expect(gap).toBeCloseTo((v-1)*(3-v)*(4*v+3),10);
    expect(gap>11).toBe(v>2&&v<end);
  }
});
