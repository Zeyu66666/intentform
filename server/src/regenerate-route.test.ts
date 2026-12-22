import { afterEach, describe, expect, it } from "vitest";
import { createRateLimiter } from "./rate-limit.ts";
import { API_PATHS, type FormBlueprint, type RegenerateItemsResponse } from "@intentform/schema";
import { REGENERATE_ITEMS_PROMPT_VERSION } from "@intentform/llm";

import { createRegenerateItemsHandler } from "./regenerate-route.ts";
import {
  call,
  createTestEnv,
  login,
  seedTeacher,
  startTestServer,
  type TestServer,
} from "./testing/harness.ts";

let server: TestServer | undefined;

async function boot(
  llmMode: "mock" | "replay" = "mock",
): Promise<{ app: TestServer; cookie: string }> {
  server = await startTestServer(createTestEnv({ LLM_MODE: llmMode }));
  seedTeacher(server.db);
  const cookie = await login(server);
  return { app: server, cookie };
}

afterEach(async () => {
  await server?.close();
  server = undefined;
});

const SAMPLE_BLUEPRINT: FormBlueprint = {
  title: "高三数学测试卷",
  kind: "quiz",
  sections: [
    { title: "一、单项选择题", count: 1 },
    { title: "二、解答题", count: 1 },
  ],
  totalCount: 2,
  typeMix: { single: 1, short: 1 },
  totalScore: 20,
  knowledgePoints: [
    { id: "kp_func", name: "函数" },
    { id: "kp_geo", name: "几何" },
  ],
  items: [
    {
      number: 1,
      section: 1,
      score: 5,
      type: "single",
      knowledgePoint: "kp_func",
      difficulty: "basic",
      action: "计算函数值",
    },
    {
      number: 2,
      section: 2,
      score: 15,
      type: "short",
      knowledgePoint: "kp_geo",
      difficulty: "advanced",
      action: "完成立体几何证明",
      rubric: "证明 8 分，计算 7 分",
    },
  ],
};

const SAMPLE_EXISTING = [
  { type: "section", id: "sec_1", title: "一、单项选择题" },
  {
    type: "single",
    id: "q01",
    title: "旧第 1 题",
    required: true,
    score: 5,
    bloom: "understand",
    knowledgePoint: "kp_func",
    options: [
      { id: "a", text: "1" },
      { id: "b", text: "2" },
    ],
    explanation: "解析",
    answer: "a",
  },
];

describe("POST /api/items/regenerate", () => {
  it("未登录教师请求返回 401 unauthorized", async () => {
    const { app } = await boot("mock");
    const res = await call(app, "POST", API_PATHS.regenerateItems, {
      body: {
        requirement: "高三数学测试卷",
        kind: "quiz",
        mode: "single",
        existingItems: SAMPLE_EXISTING,
        targetItemId: "q01",
      },
    });
    expect(res.status).toBe(401);
    expect(res.json).toMatchObject({ ok: false, error: "unauthorized" });
  });

  it("已登录教师在 mock 模式下支持 single 重生成与 missing 缺题补齐", async () => {
    const { app, cookie } = await boot("mock");

    const singleRes = await call<RegenerateItemsResponse>(app, "POST", API_PATHS.regenerateItems, {
      cookie,
      body: {
        requirement: "高三数学测试卷",
        kind: "quiz",
        mode: "single",
        blueprint: SAMPLE_BLUEPRINT,
        existingItems: SAMPLE_EXISTING,
        targetItemId: "q01",
      },
    });
    expect(singleRes.status).toBe(200);
    expect(singleRes.json.ok).toBe(true);
    expect(singleRes.json.mode).toBe("single");
    expect(singleRes.json.promptVersion).toBe(REGENERATE_ITEMS_PROMPT_VERSION);
    expect(singleRes.json.items).toHaveLength(1);
    expect(singleRes.json.items[0]?.item.id).toBe("q01");

    const missingRes = await call<RegenerateItemsResponse>(app, "POST", API_PATHS.regenerateItems, {
      cookie,
      body: {
        requirement: "高三数学测试卷",
        kind: "quiz",
        mode: "missing",
        blueprint: SAMPLE_BLUEPRINT,
        existingItems: SAMPLE_EXISTING,
        missingNumbers: [2],
      },
    });
    expect(missingRes.status).toBe(200);
    expect(missingRes.json.items).toHaveLength(1);
    expect(missingRes.json.items[0]?.number).toBe(2);
    expect(missingRes.json.items[0]?.section).toBe(2);
    expect(missingRes.json.items[0]?.item.type).toBe("short");
  });

  it("参数不合法返回 400；replay 模式显式返回 400 而非静默 mock", async () => {
    const { app, cookie } = await boot("replay");

    const badReq = await call(app, "POST", API_PATHS.regenerateItems, {
      cookie,
      body: {
        requirement: "高三数学测试卷",
        kind: "quiz",
        mode: "missing",
        existingItems: SAMPLE_EXISTING,
      },
    });
    expect(badReq.status).toBe(400);

    // P1-7：missingNumbers 越界与 kind 不一致均被契约拒绝（400）。
    const outOfRange = await call(app, "POST", API_PATHS.regenerateItems, {
      cookie,
      body: {
        requirement: "高三数学测试卷",
        kind: "quiz",
        mode: "missing",
        blueprint: SAMPLE_BLUEPRINT,
        existingItems: SAMPLE_EXISTING,
        missingNumbers: [3],
      },
    });
    expect(outOfRange.status).toBe(400);

    const kindMismatch = await call(app, "POST", API_PATHS.regenerateItems, {
      cookie,
      body: {
        requirement: "高三数学测试卷",
        kind: "survey",
        mode: "single",
        blueprint: SAMPLE_BLUEPRINT,
        existingItems: SAMPLE_EXISTING,
        targetItemId: "q01",
      },
    });
    expect(kindMismatch.status).toBe(400);

    const replayRes = await call(app, "POST", API_PATHS.regenerateItems, {
      cookie,
      body: {
        requirement: "高三数学测试卷",
        kind: "quiz",
        mode: "single",
        existingItems: SAMPLE_EXISTING,
        targetItemId: "q01",
      },
    });
    expect(replayRes.status).toBe(400);
    expect(replayRes.json).toMatchObject({ ok: false, error: "bad_request" });
  });

  it("P2-2：未知非 LlmError 异常返回固定兜底文案，绝不把内部原始异常文案透传给客户端", async () => {
    const handler = createRegenerateItemsHandler({
      regenerate: async () => {
        throw new Error("ECONNREFUSED 10.0.0.8:5432 secret-internal-stack");
      },
    });
    const { app, cookie } = await boot("mock");
    let statusCode = 0;
    let payload = "";
    const req = new (await import("node:events")).EventEmitter() as unknown as import("node:http").IncomingMessage;
    Object.assign(req, {
      method: "POST",
      headers: { "content-type": "application/json", cookie },
      [Symbol.asyncIterator]: async function* () {
        yield Buffer.from(
          JSON.stringify({
            requirement: "高三数学测试卷",
            kind: "quiz",
            mode: "single",
            existingItems: SAMPLE_EXISTING,
            targetItemId: "q01",
          }),
        );
      },
    });
    const res = new (await import("node:events")).EventEmitter() as unknown as import("node:http").ServerResponse;
    Object.assign(res, {
      statusCode: 0,
      writableEnded: false,
      destroyed: false,
      setHeader: () => res,
      writeHead: (code: number) => {
        statusCode = code;
        return res;
      },
      end: (chunk?: string) => {
        statusCode = statusCode === 0 ? res.statusCode : statusCode;
        payload = chunk ?? "";
        (res as unknown as { writableEnded: boolean }).writableEnded = true;
      },
    });

    await handler({
      req,
      res,
      db: app.db,
      limiter: createRateLimiter(),
      env: app.env,
      params: {},
      url: new URL("http://127.0.0.1/api/items/regenerate"),
      llm: {
        config: (await import("@intentform/llm")).resolveLlmRuntimeConfig("mock", {}, {}),
        logger: () => undefined,
      },
    });

    expect(statusCode).toBe(500);
    expect(payload).toContain("题目重生成失败，请稍后重试");
    expect(payload).not.toContain("10.0.0.8");
    expect(payload).not.toContain("secret-internal-stack");
  });
});
