import { afterEach, describe, expect, it } from "vitest";
import {
  API_PATHS,
  type FigureGenerateResponse,
  type RewriteExplanationResponse,
} from "@intentform/schema";
import { REWRITE_EXPLANATION_PROMPT_VERSION } from "@intentform/llm";

import {
  call,
  login,
  seedTeacher,
  startTestServer,
  type TestServer,
} from "./testing/harness.ts";

let server: TestServer | undefined;

async function boot(): Promise<{ app: TestServer; cookie: string }> {
  server = await startTestServer();
  seedTeacher(server.db);
  const cookie = await login(server);
  return { app: server, cookie };
}

afterEach(async () => {
  await server?.close();
  server = undefined;
});

const SAMPLE_SINGLE = {
  type: "single",
  id: "q_rewrite_1",
  title: "计算 $3 \\times 4$ 等于多少？",
  required: true,
  score: 5,
  bloom: "apply",
  knowledgePoint: "kp_mul",
  options: [
    { id: "a", text: "12" },
    { id: "b", text: "7" },
  ],
  answer: "a",
  explanation: "旧错误解析：等于 7",
};

describe("POST /api/items/rewrite-explanation", () => {
  it("未登录教师请求返回 401 unauthorized", async () => {
    const { app } = await boot();
    const res = await call(app, "POST", API_PATHS.rewriteExplanation, {
      body: { item: SAMPLE_SINGLE },
    });
    expect(res.status).toBe(401);
    expect(res.json).toMatchObject({ ok: false, error: "unauthorized" });
  });

  it("已登录教师在 mock 模式下按新答案与 verifyReason 重写解析返回 200", async () => {
    const { app, cookie } = await boot();
    const res = await call<RewriteExplanationResponse>(
      app,
      "POST",
      API_PATHS.rewriteExplanation,
      {
        body: { item: SAMPLE_SINGLE, verifyReason: "3×4=12，对应选项 A" },
        cookie,
      },
    );
    expect(res.status).toBe(200);
    expect(res.json.ok).toBe(true);
    expect(res.json.source).toBe("mock");
    expect(res.json.promptVersion).toBe(REWRITE_EXPLANATION_PROMPT_VERSION);
    expect(res.json.explanation).toContain("3×4=12");
    expect(res.json.explanation).toContain("A");
  });

  it("拒绝 section/scale、缺少答案的客观题或答案不在选项内的请求（400 bad_request）", async () => {
    const { app, cookie } = await boot();

    const sectionRes = await call(app, "POST", API_PATHS.rewriteExplanation, {
      body: { item: { type: "section", id: "sec_1", title: "第一部分" } },
      cookie,
    });
    expect(sectionRes.status).toBe(400);

    const missingAnsRes = await call(app, "POST", API_PATHS.rewriteExplanation, {
      body: {
        item: {
          type: "single",
          id: "q_no_ans",
          title: "缺答案",
          required: true,
          options: [
            { id: "a", text: "1" },
            { id: "b", text: "2" },
          ],
        },
      },
      cookie,
    });
    expect(missingAnsRes.status).toBe(400);

    const badOptRes = await call(app, "POST", API_PATHS.rewriteExplanation, {
      body: {
        item: {
          ...SAMPLE_SINGLE,
          answer: "z",
        },
      },
      cookie,
    });
    expect(badOptRes.status).toBe(400);
  });

  it("app.ts 已接入 POST /api/figure/preview（须登录、返回可用预览 SVG）", async () => {
    const { app, cookie } = await boot();

    const unauth = await call(app, "POST", API_PATHS.previewFigure, {
      body: { itemId: "q_solid_1", stem: "在三棱锥 P-ABC 中，PA ⊥ 底面 ABC" },
    });
    expect(unauth.status).toBe(401);

    const ok = await call<FigureGenerateResponse>(app, "POST", API_PATHS.previewFigure, {
      body: {
        itemId: "q_solid_1",
        stem: "在三棱锥 P-ABC 中，PA ⊥ 底面 ABC，AB ⊥ BC",
        intent: "空间几何线框图",
      },
      cookie,
    });
    expect(ok.status).toBe(200);
    expect(ok.json.ok).toBe(true);
    expect(ok.json.status).toBe("ready");
    if (ok.json.status === "ready") {
      expect(ok.json.svg).toContain("<svg");
    }
  });
});
