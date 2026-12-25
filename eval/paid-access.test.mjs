import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { Server, request } from "node:http";
import { expect, it, vi } from "vitest";
import { startServer } from "../server/src/main.ts";
import { signSession, SESSION_COOKIE } from "../server/src/auth.ts";
import { quizSchema } from "../server/src/testing/fixtures.ts";
import { TEST_APP_ORIGIN } from "../server/src/testing/harness.ts";

const standard = { origin: TEST_APP_ORIGIN, "x-intentform-csrf": "1", "content-type": "application/json" };
const payload = { requirement: "初中数学基础计算单选题", kind: "quiz" };
const baseUrl = "https://model.invalid/v1";
const searchUrl = "https://search.invalid/v1";

async function serve(mode, test) {
  const nativeFetch = globalThis.fetch;
  const listen = Server.prototype.listen;
  const env = {
    NODE_ENV: "production", APP_ORIGIN: TEST_APP_ORIGIN, DATABASE_PATH: ":memory:",
    ADMIN_EMAIL: "test@example.org", INITIAL_TEACHER_PASSWORD: randomUUID(),
    ARGON2_MEMORY_KIB: "8192", SESSION_SECRET: randomUUID(), RATE_GENERATE_PER_MIN: "100",
    LLM_BASE_URL: baseUrl, LLM_MODE: mode, LLM_API_KEY: randomUUID(),
    SEARCH_BASE_URL: searchUrl, SEARCH_API_KEY: randomUUID(),
  };
  const calls = [];
  vi.stubGlobal("fetch", async url => {
    calls.push(String(url));
    if (String(url) === searchUrl) return Response.json({ results: [] });
    if (String(url) !== baseUrl + "/chat/completions") throw new Error("未知测试请求");
    const content = calls.length === 2
      ? JSON.stringify({ kind:"quiz", title:"基础练习", sections:[{title:"选择",count:1}],
          totalCount:1, typeMix:{single:1}, totalScore:5, knowledgePoints:[{id:"kp_math",name:"计算"}] })
      : JSON.stringify(quizSchema().items.find(i => i.type === "single")) + "\n";
    const values = [{delta:{content}},{delta:{},finish_reason:"stop"}];
    return new Response(values.map(v=>"data: "+JSON.stringify({choices:[v]})+"\n\n").join("")+"data: [DONE]\n\n",
      {headers:{"content-type":"text/event-stream"}});
  });
  let server;
  try {
    // 保留生产路由与空库初始化，只绑定到当前测试进程的本机临时端口。
    Server.prototype.listen = function(_port, cb) { return listen.call(this,0,"127.0.0.1",cb); };
    server = startServer(env);
    Server.prototype.listen = listen;
    await once(server,"listening");
    const origin = "http://127.0.0.1:" + server.address().port;
    const post = (path, body, extra = {}) => nativeFetch(origin + path, {
      method:"POST", headers:{...standard,...extra}, body:JSON.stringify(body), redirect:"error",
    });
    const login = await post("/api/auth/login",{email:env.ADMIN_EMAIL,password:env.INITIAL_TEACHER_PASSWORD});
    expect(login.status).toBe(200);
    const { teacher } = await login.json();
    const cookie = login.headers.get("set-cookie").split(";")[0];
    const expired = SESSION_COOKIE+"="+signSession(teacher.id,1,env.SESSION_SECRET);
    const removed = SESSION_COOKIE+"="+signSession("removed",Math.ceil(Date.now()/1000)+60,env.SESSION_SECRET);
    await test({origin,post,cookie,expired,removed,calls});
  } finally {
    Server.prototype.listen = listen;
    if (server) await new Promise(resolve=>{server.close(resolve);server.closeAllConnections();});
    vi.unstubAllGlobals();
  }
}

it.each(["live","record"])("%s 规划、搜索和生成均在上游与 SSE 前检查会话及同源写保护", async mode=>{
  await serve(mode, async ({post,cookie,expired,removed,calls})=>{
    for (const [path,body] of [["/api/plan",{...payload,webSearch:true}],["/api/generate",payload]]) {
      for (const [headers,status] of [[{},401],[{cookie:expired},401],[{cookie:removed},401],
        [{cookie,"x-intentform-csrf":"0"},403],[{cookie,origin:"https://example.invalid"},403]]) {
        const res=await post(path,body,headers);
        expect(res.status).toBe(status);
        expect(res.headers.get("content-type")).toContain("application/json");
        expect((await res.json()).ok).toBe(false);
        expect(calls).toHaveLength(0);
      }
    }
    if (mode==="record") return; // 不在已跟踪的录像目录写假数据。
    const planned=await post("/api/plan",{...payload,webSearch:true},{cookie});
    expect(planned.status).toBe(200);
    expect((await planned.json()).blueprint.totalCount).toBe(1);
    const generated=await post("/api/generate",payload,{cookie});
    expect(generated.status).toBe(200);
    expect(generated.headers.get("content-type")).toContain("text/event-stream");
    expect(await generated.text()).toContain('"type":"done"');
    expect(calls).toEqual([searchUrl,baseUrl+"/chat/completions",baseUrl+"/chat/completions"]);
  });
});

it("匿名请求读体中切到 live 仍须鉴权，不沿用旧的 mock 权限",async()=>{
  await serve("mock",async({origin,post,cookie,calls})=>{
    const inflight = ["/api/plan","/api/generate"].map(path=>{
      const req=request(origin+path,{method:"POST",headers:{...standard,expect:"100-continue"}});
      const ready=once(req,"continue");
      const reply=once(req,"response");
      req.flushHeaders();
      return {req,ready,reply};
    });
    try {
      await Promise.all(inflight.map(x=>x.ready));
      const result=await post("/api/settings/llm",{mode:"live",baseUrl,model:"test"},{cookie});
      expect(result.status).toBe(200);
      for(const x of inflight){
        x.req.end(JSON.stringify(payload));
        const [res]=await x.reply;
        res.resume();
        expect(res.statusCode).toBe(401);
      }
      expect(calls).toHaveLength(0);
    } finally {
      for(const x of inflight) x.req.destroy();
    }
  });
});
