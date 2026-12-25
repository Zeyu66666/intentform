import {afterEach,expect,it} from "vitest";
import { API_PATHS, type IndependentReviewResponse } from "@intentform/schema";
import { call, createTestEnv, login, seedTeacher, startTestServer, type TestServer } from "./testing/harness.ts";

let app: TestServer | undefined;
afterEach(async()=>{await app?.close();app=undefined;});
async function setup() {
  const server=await startTestServer(createTestEnv({LLM_MODE:"replay"}));
  app=server;
  seedTeacher(server.db);
  return {server,cookie:await login(server)};
}
const path=API_PATHS.independentReview;
const item={id:"q01",title:"已知∠C=90°，∠A=50°，AB=10，AC=6，BC=8，求角B。",type:"short",explanation:"不应向学生显示的解析"};
const body={kind:"quiz",mode:"local",tasks:[{number:4,item}]};
it("教师鉴权和防跨站请求在审题前生效",async()=>{
  const {server,cookie}=await setup();
  expect((await call(server,"POST",path,{body})).status).toBe(401);
  expect((await call(server,"POST",path,{cookie,body,csrf:false})).status).toBe(403);
});
it("只返回教师证据，不写入表单和答卷，不回显输入",async()=>{
  const {server,cookie}=await setup();
  const out=await call<IndependentReviewResponse>(server,"POST",path,{cookie,body});
  expect(out.status).toBe(200);
  expect(out.json.rows[0]).toMatchObject({number:4,itemId:"q01",level:null,source:"local"});
  expect(out.json.rows[0]?.solution).toContain("53.13");
  expect(out.json.calls).toBe(0);
  expect(JSON.stringify(out.json)).not.toContain(item.explanation);
  expect(server.db.prepare("SELECT count(*) AS n FROM forms").get()).toEqual({n:0});
});
it("拒绝调查问卷、答卷和错位数据，离线不自行调用外部模型",async()=>{
  const {server,cookie}=await setup();
  for (const change of [{kind:"survey"},{mode:"model"},{tasks:[...body.tasks,...body.tasks]},{submissions:["private"]}]) {
    const out=await call(server,"POST",path,{cookie,body:{...body,...change}});
    expect(out.status).toBe(400);
    expect(JSON.stringify(out.json)).not.toContain("private");
  }
});
