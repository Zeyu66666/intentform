/**
 * `POST /api/forms/:id/figure` 端到端 HTTP 路由单测。
 *
 * 覆盖：
 * - 鉴权/归属/CSRF/乐观锁/参数校验（401 / 403 / 404 / 409 / 400 / 422）
 * - 4 类模板（M01 / M06 / P03 / P05）在 mock 模式下的端到端出图与 LRU 缓存命中
 * - `clarify` / `unsupported` 原样透传
 * - `specOverride` 跳过模型确定性重绘（`source: "deterministic"`, `promptVersion: "manual"`）
 * - 防泄漏间谍断言：`generateFigurePlan` 绝不收到 `answer` 或 `explanation`
 * - 渲染队列满时返回 429 `rate_limited`
 */

import { createServer } from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  formSchema,
  type ApiErrorBody,
  type CreateFormResponse,
  type FigureGenerateResponse,
  type FormSchema,
} from "@intentform/schema";
import {
  generateFigurePlan,
  resolveLlmMode,
  resolveLlmRuntimeConfig,
  silentLogger,
  type GenerateFigurePlanOptions,
} from "@intentform/llm";

import { createDefaultFigureExecutor, validateGeneratedSvg } from "./figure/index.ts";
import { createFigureHandler } from "./figure-route.ts";
import { createLlmRuntime } from "./llm-runtime.ts";
import {
  call,
  createTestEnv,
  login,
  seedTeacher,
  startTestServer,
  TEST_APP_ORIGIN,
  type TestServer,
} from "./testing/harness.ts";

let server: TestServer | undefined;

afterEach(async () => {
  await server?.close();
  server = undefined;
});

function scienceQuizSchema(): FormSchema {
  return formSchema.parse({
    meta: {
      version: 1,
      kind: "quiz",
      title: "理科学科配图测验",
      objectives: [
        { id: "kp-math", name: "数学函数与几何" },
        { id: "kp-phys", name: "物理力学与光学" },
      ],
      totalScore: 20,
    },
    items: [
      {
        id: "q-m01",
        type: "single",
        title: "已知二次函数 y = x^2 - 2x - 3，求其顶点坐标与对称轴",
        required: true,
        score: 5,
        bloom: "apply",
        knowledgePoint: "kp-math",
        options: [
          { id: "a", text: "顶点 (1, -4)，对称轴 x = 1" },
          { id: "b", text: "顶点 (-1, -4)，对称轴 x = -1" },
        ],
        answer: "a",
        explanation: "SECRET_EXPLANATION_M01 配方法得 (x-1)^2 - 4",
      },
      {
        id: "q-m06",
        type: "single",
        title: "在三角形 ABC 中，作底边 BC 上的高 AD，垂足为 D",
        required: true,
        score: 5,
        bloom: "understand",
        knowledgePoint: "kp-math",
        options: [
          { id: "a", text: "AD 垂直于 BC" },
          { id: "b", text: "AD 平行于 BC" },
        ],
        answer: "a",
        explanation: "SECRET_EXPLANATION_M06 高线垂直于对边",
      },
      {
        id: "q-p03",
        type: "single",
        title: "质量为 m 的物块静止在倾角为 30° 的粗糙斜面上，分析其受重力、支持力和摩擦力",
        required: true,
        score: 5,
        bloom: "analyze",
        knowledgePoint: "kp-phys",
        options: [
          { id: "a", text: "摩擦力沿斜面向上" },
          { id: "b", text: "摩擦力沿斜面向下" },
        ],
        answer: "a",
        explanation: "SECRET_EXPLANATION_P03 静止趋势向下，静摩擦力沿斜面向上",
      },
      {
        id: "q-p05",
        type: "single",
        title: "凸透镜焦距 f = 10cm，物体置于物距 u = 25cm 处，画出成像光路",
        required: true,
        score: 5,
        bloom: "apply",
        knowledgePoint: "kp-phys",
        options: [
          { id: "a", text: "成倒立缩小实像" },
          { id: "b", text: "成正立放大虚像" },
        ],
        answer: "a",
        explanation: "SECRET_EXPLANATION_P05 u > 2f 成倒立缩小实像",
      },
    ],
  });
}

async function bootWithScienceForm(): Promise<{
  app: TestServer;
  cookie: string;
  formId: string;
  versionId: string;
}> {
  const app = await startTestServer();
  seedTeacher(app.db);
  const cookie = await login(app);
  server = app;

  const created = await call<CreateFormResponse>(app, "POST", "/api/forms", {
    body: {
      title: "理科学科配图测验",
      kind: "quiz",
      schema: scienceQuizSchema(),
    },
    cookie,
  });
  expect(created.status).toBe(201);
  return {
    app,
    cookie,
    formId: created.json.form.id,
    versionId: created.json.version.id,
  };
}

describe("POST /api/forms/:id/figure", () => {
  it("鉴权、归属、CSRF、缺失表单/题目与版本冲突分别返回 401/403/404/409/400", async () => {
    const { app, cookie, formId, versionId } = await bootWithScienceForm();
    seedTeacher(app.db, "other@example.com");
    const otherCookie = await login(app, "other@example.com");

    // 401 未登录
    const unauth = await call<ApiErrorBody>(app, "POST", `/api/forms/${formId}/figure`, {
      body: { baseVersionId: versionId, itemId: "q-m01" },
    });
    expect(unauth.status).toBe(401);

    // 403 缺 CSRF
    const noCsrf = await call<ApiErrorBody>(app, "POST", `/api/forms/${formId}/figure`, {
      body: { baseVersionId: versionId, itemId: "q-m01" },
      cookie,
      csrf: false,
    });
    expect(noCsrf.status).toBe(403);

    // 403 非 owner
    const foreign = await call<ApiErrorBody>(app, "POST", `/api/forms/${formId}/figure`, {
      body: { baseVersionId: versionId, itemId: "q-m01" },
      cookie: otherCookie,
    });
    expect(foreign.status).toBe(403);

    // 404 不存在的表单
    const missingForm = await call<ApiErrorBody>(app, "POST", "/api/forms/f_does_not_exist/figure", {
      body: { baseVersionId: versionId, itemId: "q-m01" },
      cookie,
    });
    expect(missingForm.status).toBe(404);

    // 404 不存在的题目
    const missingItem = await call<ApiErrorBody>(app, "POST", `/api/forms/${formId}/figure`, {
      body: { baseVersionId: versionId, itemId: "q-missing" },
      cookie,
    });
    expect(missingItem.status).toBe(404);

    // 409 乐观锁冲突
    const conflict = await call<ApiErrorBody>(app, "POST", `/api/forms/${formId}/figure`, {
      body: { baseVersionId: "v_stale_version", itemId: "q-m01" },
      cookie,
    });
    expect(conflict.status).toBe(409);
    expect(conflict.json.error).toBe("version_conflict");

    // 400 非法请求体
    const badReq = await call<ApiErrorBody>(app, "POST", `/api/forms/${formId}/figure`, {
      body: { baseVersionId: "" },
      cookie,
    });
    expect(badReq.status).toBe(400);
  });

  it("4 类模板（M01 / M06 / P03 / P05）在 mock 模式下端到端出图且支持 LRU 缓存命中", async () => {
    const { app, cookie, formId, versionId } = await bootWithScienceForm();
    const cases = [
      { itemId: "q-m01", expectedTemplate: "M01" },
      { itemId: "q-m06", expectedTemplate: "M06" },
      { itemId: "q-p03", expectedTemplate: "P03" },
      { itemId: "q-p05", expectedTemplate: "P05" },
    ] as const;

    for (const entry of cases) {
      const res = await call<FigureGenerateResponse>(app, "POST", `/api/forms/${formId}/figure`, {
        body: { baseVersionId: versionId, itemId: entry.itemId },
        cookie,
      });
      expect(res.status).toBe(200);
      expect(res.json.status).toBe("ready");
      if (res.json.status !== "ready") continue;
      expect(res.json.templateId).toBe(entry.expectedTemplate);
      expect(res.json.source).toBe("mock");
      expect(res.json.width).toBe(560);
      expect(res.json.height).toBe(340);
      expect(res.json.alt.length).toBeGreaterThan(0);
      expect(res.json.legend.length).toBeGreaterThan(0);
      expect(validateGeneratedSvg(res.json.svg)).toEqual({ ok: true });
    }

    // 同一教师同一题二次请求命中缓存
    const second = await call<FigureGenerateResponse>(app, "POST", `/api/forms/${formId}/figure`, {
      body: { baseVersionId: versionId, itemId: "q-m01" },
      cookie,
    });
    expect(second.status).toBe(200);
    expect(second.json.status).toBe("ready");
    if (second.json.status === "ready") {
      expect(second.json.cached).toBe(true);
    }
  });

  it("clarify 与 unsupported 经 stemOverride 原样回 200", async () => {
    const { app, cookie, formId, versionId } = await bootWithScienceForm();

    const clarify = await call<FigureGenerateResponse>(app, "POST", `/api/forms/${formId}/figure`, {
      body: { baseVersionId: versionId, itemId: "q-m01", stemOverride: "请画一张图" },
      cookie,
    });
    expect(clarify.status).toBe(200);
    expect(clarify.json.status).toBe("clarify");
    if (clarify.json.status === "clarify") {
      expect(clarify.json.question.length).toBeGreaterThan(0);
      expect(clarify.json.hints.length).toBeGreaterThan(0);
    }

    const unsupported = await call<FigureGenerateResponse>(app, "POST", `/api/forms/${formId}/figure`, {
      body: {
        baseVersionId: versionId,
        itemId: "q-m01",
        stemOverride: "请提供一张历史人物真实照片",
      },
      cookie,
    });
    expect(unsupported.status).toBe(200);
    expect(unsupported.json.status).toBe("unsupported");
    if (unsupported.json.status === "unsupported") {
      expect(unsupported.json.reason.length).toBeGreaterThan(0);
      expect(unsupported.json.suggestion.length).toBeGreaterThan(0);
    }
  });

  it("specOverride 跳过模型走确定性重绘，非法学科参数返回 422", async () => {
    const { app, cookie, formId, versionId } = await bootWithScienceForm();

    const initial = await call<FigureGenerateResponse>(app, "POST", `/api/forms/${formId}/figure`, {
      body: { baseVersionId: versionId, itemId: "q-m01" },
      cookie,
    });
    expect(initial.status).toBe(200);
    expect(initial.json.status).toBe("ready");
    const originalSvg = initial.json.status === "ready" ? initial.json.svg : "";

    const redrawn = await call<FigureGenerateResponse>(app, "POST", `/api/forms/${formId}/figure`, {
      body: {
        baseVersionId: versionId,
        itemId: "q-m01",
        specOverride: {
          templateId: "M01",
          a: -2,
          b: 4,
          c: 6,
          xMin: -3,
          xMax: 5,
          showAxisOfSymmetry: true,
          showVertex: true,
          showRoots: true,
          showYIntercept: true,
        },
        altOverride: "开口向下的抛物线",
      },
      cookie,
    });
    expect(redrawn.status).toBe(200);
    expect(redrawn.json.status).toBe("ready");
    if (redrawn.json.status === "ready") {
      expect(redrawn.json.source).toBe("deterministic");
      expect(redrawn.json.promptVersion).toBe("manual");
      expect(redrawn.json.alt).toBe("开口向下的抛物线");
      expect(redrawn.json.svg).not.toBe(originalSvg);
      expect(validateGeneratedSvg(redrawn.json.svg)).toEqual({ ok: true });
    }

    // 学科语义非法（a = 0）回 422
    const invalid = await call<ApiErrorBody>(app, "POST", `/api/forms/${formId}/figure`, {
      body: {
        baseVersionId: versionId,
        itemId: "q-m01",
        specOverride: {
          templateId: "M01",
          a: 0,
          b: 1,
          c: 1,
          xMin: -4,
          xMax: 4,
        },
      },
      cookie,
    });
    expect(invalid.status).toBe(422);
    expect(invalid.json.error).toBe("unprocessable");
  });

  it("防泄漏间谍断言：generateFigurePlan 绝不收到 answer 或 explanation", async () => {
    const env = createTestEnv();
    const llmEnv = { ...env.rawEnv, LLM_MODE: "mock" };
    const runtime = createLlmRuntime(resolveLlmRuntimeConfig(resolveLlmMode(llmEnv), llmEnv), llmEnv);

    const app = await startTestServer();
    seedTeacher(app.db);
    const cookie = await login(app);
    server = app;

    const spy = vi.fn((options: GenerateFigurePlanOptions) => generateFigurePlan(options));
    const customHandler = createFigureHandler({ generatePlan: spy });

    const created = await call<CreateFormResponse>(app, "POST", "/api/forms", {
      body: {
        title: "含机密答案的测验",
        kind: "quiz",
        schema: scienceQuizSchema(),
      },
      cookie,
    });
    expect(created.status).toBe(201);

    const spyServer = createServer((req: IncomingMessage, res: ServerResponse) => {
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      void customHandler({
        req,
        res,
        url,
        params: { id: created.json.form.id },
        db: app.db,
        env: app.env,
        llm: { config: runtime.config, logger: silentLogger },
      });
    });

    await new Promise<void>((resolve) => {
      spyServer.listen(0, "127.0.0.1", resolve);
    });
    try {
      const addr = spyServer.address();
      if (addr === null || typeof addr === "string") throw new Error("failed to bind");
      const response = await fetch(
        `http://127.0.0.1:${String(addr.port)}/api/forms/${created.json.form.id}/figure`,
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            cookie,
            origin: TEST_APP_ORIGIN,
            "x-intentform-csrf": "1",
          },
          body: JSON.stringify({
            baseVersionId: created.json.version.id,
            itemId: "q-m01",
            intent: "突出顶点和对称轴",
          }),
        },
      );
      expect(response.status).toBe(200);
      expect(spy).toHaveBeenCalledTimes(1);
      const passedInput = spy.mock.calls[0]?.[0]?.input;
      expect(passedInput).toBeDefined();
      const serialized = JSON.stringify(passedInput);
      expect(serialized).toContain("y = x^2 - 2x - 3");
      expect(serialized).toContain("突出顶点和对称轴");
      expect(serialized).not.toContain("SECRET_EXPLANATION_M01");
      expect(serialized).not.toContain('"answer"');
      expect(serialized).not.toContain('"explanation"');
    } finally {
      spyServer.closeAllConnections();
      await new Promise<void>((resolve) => {
        spyServer.close(() => {
          resolve();
        });
      });
    }
  });

  it("渲染队列满载时返回 429 rate_limited", async () => {
    const app = await startTestServer();
    seedTeacher(app.db);
    const cookie = await login(app);
    server = app;

    const created = await call<CreateFormResponse>(app, "POST", "/api/forms", {
      body: {
        title: "队列饱和测试",
        kind: "quiz",
        schema: scienceQuizSchema(),
      },
      cookie,
    });
    expect(created.status).toBe(201);

    const tinyQueueHandler = createFigureHandler({
      executor: createDefaultFigureExecutor({
        maxRunning: 1,
        maxWaiting: 0,
        taskDelayMs: 50,
      }),
    });

    const queueServer = createServer((req: IncomingMessage, res: ServerResponse) => {
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      void tinyQueueHandler({
        req,
        res,
        url,
        params: { id: created.json.form.id },
        db: app.db,
        env: app.env,
      });
    });

    await new Promise<void>((resolve) => {
      queueServer.listen(0, "127.0.0.1", resolve);
    });
    try {
      const addr = queueServer.address();
      if (addr === null || typeof addr === "string") throw new Error("failed to bind");
      const postSpec = (a: number) =>
        fetch(`http://127.0.0.1:${String(addr.port)}/api/forms/${created.json.form.id}/figure`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            cookie,
            origin: TEST_APP_ORIGIN,
            "x-intentform-csrf": "1",
          },
          body: JSON.stringify({
            baseVersionId: created.json.version.id,
            itemId: "q-m01",
            specOverride: {
              templateId: "M01",
              a,
              b: 0,
              c: 0,
              xMin: -4,
              xMax: 4,
            },
          }),
        });

      const [r1, r2] = await Promise.all([postSpec(1), postSpec(2)]);
      const statuses = [r1.status, r2.status].sort((lhs, rhs) => lhs - rhs);
      expect(statuses).toEqual([200, 429]);
      const rejected = r1.status === 429 ? r1 : r2;
      expect(rejected.headers.get("retry-after")).toBeTruthy();
      const errJson = (await rejected.json()) as ApiErrorBody;
      expect(errJson.error).toBe("rate_limited");
    } finally {
      queueServer.closeAllConnections();
      await new Promise<void>((resolve) => {
        queueServer.close(() => {
          resolve();
        });
      });
    }
  });
});
