import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { formSchema } from "@intentform/schema";
import { call, createPublishedQuiz, login, seedTeacher, startTestServer } from "../server/src/testing/harness.ts";

const teacherOnly=/"(?:answer|explanation|fillModes|knowledgePoint|reviewPlan|rubric|bloom|objectives|review)"\s*:|保证利润依次|故唯一|343\/12|临界距离|故容许误差/u;
const samples=[
  ["math",["c","a","d","b"],"-3.00","1/2","-0.5"],
  ["physics",["b","d","a","c"],"0.6","9：16","18:32"],
];

it.each(samples)("%s 示范卷在本地发卷、判分、人工录分、查看统计时隔离教师解答",
  async(subject,choices,q05,correct,wrong)=>{
    const schema=formSchema.parse(JSON.parse(readFileSync(new URL(
      "../docs/evidence/eval/variety-"+subject+".json",import.meta.url),"utf8")));
    const server=await startTestServer();
    try {
      seedTeacher(server.db);
      const cookie=await login(server);
      const {slug,versionId,formId}=await createPublishedQuiz(server,cookie,"quiz",schema);
      async function submit(q06) {
        const view=await call(server,"GET","/f/"+slug);
        expect(view.status).toBe(200);
        expect(view.text).not.toMatch(teacherOnly);
        const items=view.json.form.items;
        expect(items.map(q=>q.title)).toEqual(schema.items.map(q=>q.title));
        expect(items.filter(q=>q.type==="fill").map(q=>q.blankCount)).toEqual([1,1]);
        const [q01,q02,q03,q04]=choices;
        const result=await call(server,"POST","/api/submissions",{body:{
          slug,formVersionId:versionId,submitToken:view.json.submitToken,
          answers:{q01,q02,q03,q04,q05:[q05],q06:[q06],q07:"模拟作答甲",q08:"模拟作答乙"},
        }});
        expect(result.status).toBe(201);
        expect(result.text).not.toMatch(teacherOnly);
        return result.json;
      }
      const first=await submit(correct), second=await submit(wrong);
      expect(first).toMatchObject({score:24,maxScore:40,pendingScore:16});
      expect(second).toMatchObject({score:20,maxScore:40,pendingScore:16});
      const path="/api/forms/"+formId+"/submissions";
      for(const [itemId,score,pendingScore] of [["q07",7,8],["q08",6,0]]) {
        const grade=await call(server,"POST",path+"/"+first.submissionId+"/grades",{cookie,body:{itemId,score}});
        expect(grade.status).toBe(200);
        expect(grade.json.submission.pendingScore).toBe(pendingScore);
      }
      const report=await call(server,"GET",path,{cookie});
      expect(report.status).toBe(200);
      expect(report.json.rows.find(r=>r.submissionId===first.submissionId)).toMatchObject({score:37,pendingScore:0});
      expect(report.json.rows.find(r=>r.submissionId===second.submissionId)).toMatchObject({score:20,pendingScore:16});
      expect(report.json.itemStats.find(s=>s.itemId==="q06")).toMatchObject({rate:0.5,answered:2,total:2});
    } finally {
      await server.close();
    }
  });
