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
import { createRateLimiter } from "./rate-limit.ts";

import {
  FIGURE_ENGINE_VERSION,
  formSchema,
  type ApiErrorBody,
  type AssetUploadResponse,
  type CreateFormResponse,
  type CustomFigureSpec,
  type FigureGenerateResponse,
  type FormSchema,
  type ListFigureRecipesResponse,
  type SaveFigureRecipeResponse,
} from "@intentform/schema";
import {
  generateFigurePlan,
  resolveLlmMode,
  resolveLlmRuntimeConfig,
  silentLogger,
  type GenerateFigurePlanOptions,
} from "@intentform/llm";

import { createDefaultFigureExecutor, validateGeneratedSvg } from "./figure/index.ts";
import { createFigureHandler, createFigurePreviewHandler } from "./figure-route.ts";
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
      if (entry.expectedTemplate === "M01") {
        expect(res.json.spec).toMatchObject({ showVertex: false, showAxisOfSymmetry: false });
      }
      expect(res.json.legend).toEqual([]);
      expect(res.json.annotations ?? []).toEqual([]);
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
      expect(redrawn.json.alt).toBe("二次函数在坐标系中的图像");
      expect(redrawn.json.spec).toMatchObject({
        showVertex: false,
        showAxisOfSymmetry: false,
        showRoots: false,
        showYIntercept: false,
      });
      expect(redrawn.json.legend).toEqual([]);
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
        limiter: createRateLimiter(),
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
        limiter: createRateLimiter(),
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

const ONE_BY_ONE_PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

const SAMPLE_CUSTOM_SPEC: CustomFigureSpec = {
  templateId: "CUSTOM",
  subject: "physics",
  title: "凸透镜与平面镜组合光路",
  coordinateSystem: "canvas",
  primitives: [
    { kind: "component", part: "convex_lens", x: 40, y: 30, label: "L" },
    { kind: "component", part: "mirror", x: 78, y: 30, rotateDeg: 20, label: "M" },
    { kind: "segment", from: [12, 22], to: [40, 22], arrow: "end", emphasize: true },
    { kind: "segment", from: [40, 22], to: [76, 36], arrow: "end", emphasize: true },
    { kind: "note", x: 50, y: 8, text: "组合光路", align: "middle" },
  ],
};

describe("POST /api/forms/:id/figure/render", () => {
  it("鉴权、归属、CSRF、版本冲突、缺失题目与非法学科参数分别返回 401/403/404/409/400/422", async () => {
    const { app, cookie, formId, versionId } = await bootWithScienceForm();
    seedTeacher(app.db, "other@example.com");
    const otherCookie = await login(app, "other@example.com");

    const unauth = await call<ApiErrorBody>(app, "POST", `/api/forms/${formId}/figure/render`, {
      body: { baseVersionId: versionId, itemId: "q-m01", spec: SAMPLE_CUSTOM_SPEC },
    });
    expect(unauth.status).toBe(401);

    const noCsrf = await call<ApiErrorBody>(app, "POST", `/api/forms/${formId}/figure/render`, {
      body: { baseVersionId: versionId, itemId: "q-m01", spec: SAMPLE_CUSTOM_SPEC },
      cookie,
      csrf: false,
    });
    expect(noCsrf.status).toBe(403);

    const foreign = await call<ApiErrorBody>(app, "POST", `/api/forms/${formId}/figure/render`, {
      body: { baseVersionId: versionId, itemId: "q-m01", spec: SAMPLE_CUSTOM_SPEC },
      cookie: otherCookie,
    });
    expect(foreign.status).toBe(403);

    const conflict = await call<ApiErrorBody>(app, "POST", `/api/forms/${formId}/figure/render`, {
      body: { baseVersionId: "v_stale", itemId: "q-m01", spec: SAMPLE_CUSTOM_SPEC },
      cookie,
    });
    expect(conflict.status).toBe(409);
    expect(conflict.json.error).toBe("version_conflict");

    const missingItem = await call<ApiErrorBody>(app, "POST", `/api/forms/${formId}/figure/render`, {
      body: { baseVersionId: versionId, itemId: "q-unknown", spec: SAMPLE_CUSTOM_SPEC },
      cookie,
    });
    expect(missingItem.status).toBe(404);

    const badBody = await call<ApiErrorBody>(app, "POST", `/api/forms/${formId}/figure/render`, {
      body: { baseVersionId: versionId, itemId: "q-m01" },
      cookie,
    });
    expect(badBody.status).toBe(400);

    // 退化线段原语返回 422
    const invalidSemantic = await call<ApiErrorBody>(
      app,
      "POST",
      `/api/forms/${formId}/figure/render`,
      {
        body: {
          baseVersionId: versionId,
          itemId: "q-m01",
          spec: {
            templateId: "CUSTOM",
            subject: "math",
            coordinateSystem: "canvas",
            primitives: [{ kind: "segment", from: [10, 10], to: [10, 10] }],
          },
        },
        cookie,
      },
    );
    expect(invalidSemantic.status).toBe(422);
    expect(invalidSemantic.json.error).toBe("unprocessable");
    expect(invalidSemantic.json).toMatchObject({ message: "线段太短，请将两个端点分开。" });
  });

  it("支持 CUSTOM 独立确定性重渲染、透传 annotations 与 engineVersion 且命中 LRU 缓存", async () => {
    const { app, cookie, formId, versionId } = await bootWithScienceForm();
    const annotations = [
      { x: 0.32, y: 0.25, text: "凸透镜", anchor: "middle" as const, boxed: true },
      { x: 0.72, y: 0.28, text: "平面镜", anchor: "start" as const, boxed: false },
    ];

    const first = await call<FigureGenerateResponse>(
      app,
      "POST",
      `/api/forms/${formId}/figure/render`,
      {
        body: {
          baseVersionId: versionId,
          itemId: "q-p05",
          spec: SAMPLE_CUSTOM_SPEC,
          alt: "凸透镜与平面镜组合光路示意图",
          legend: [{ symbol: "L", text: "凸透镜" }],
          annotations,
        },
        cookie,
      },
    );
    expect(first.status).toBe(200);
    expect(first.json.status).toBe("ready");
    if (first.json.status === "ready") {
      expect(first.json.templateId).toBe("CUSTOM");
      expect(first.json.source).toBe("deterministic");
      expect(first.json.promptVersion).toBe("manual");
      expect(first.json.engineVersion).toBe(FIGURE_ENGINE_VERSION);
      expect(first.json.annotations).toEqual(annotations);
      expect(first.json.alt).toBe("凸透镜与平面镜组合光路示意图");
      expect(validateGeneratedSvg(first.json.svg)).toEqual({ ok: true });
    }

    const second = await call<FigureGenerateResponse>(
      app,
      "POST",
      `/api/forms/${formId}/figure/render`,
      {
        body: {
          baseVersionId: versionId,
          itemId: "q-p05",
          spec: SAMPLE_CUSTOM_SPEC,
          annotations,
        },
        cookie,
      },
    );
    expect(second.status).toBe(200);
    expect(second.json.status).toBe("ready");
    if (second.json.status === "ready" && first.json.status === "ready") {
      expect(second.json.cached).toBe(true);
      expect(second.json.svg).toBe(first.json.svg);
    }
  });
});

describe("GET/PUT/DELETE /api/forms/:id/figure/recipes", () => {
  it("支持保存、覆写、读取、删除配方，校验跨表单资产与学科语义，坏行隔离且删配方不伤资产", async () => {
    const { app, cookie, formId, versionId } = await bootWithScienceForm();
    seedTeacher(app.db, "other@example.com");
    const otherCookie = await login(app, "other@example.com");

    // 另一表单与资产用于测试跨表单隔离
    const otherForm = await call<CreateFormResponse>(app, "POST", "/api/forms", {
      body: { title: "其他表单", kind: "quiz", schema: scienceQuizSchema() },
      cookie,
    });
    expect(otherForm.status).toBe(201);
    const otherAsset = await call<AssetUploadResponse>(
      app,
      "POST",
      `/api/forms/${otherForm.json.form.id}/assets`,
      {
        body: { filename: "other.png", data: ONE_BY_ONE_PNG_BASE64 },
        cookie,
      },
    );
    expect(otherAsset.status).toBe(201);

    // 本表单上传合法资产
    const assetRes = await call<AssetUploadResponse>(app, "POST", `/api/forms/${formId}/assets`, {
      body: { filename: "fig.png", data: ONE_BY_ONE_PNG_BASE64 },
      cookie,
    });
    expect(assetRes.status).toBe(201);
    const assetId = assetRes.json.assetId;

    // 401 未登录 / 403 非 owner
    expect((await call<ApiErrorBody>(app, "GET", `/api/forms/${formId}/figure/recipes`)).status).toBe(
      401,
    );
    expect(
      (
        await call<ApiErrorBody>(app, "GET", `/api/forms/${formId}/figure/recipes`, {
          cookie: otherCookie,
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await call<ApiErrorBody>(app, "PUT", `/api/forms/${formId}/figure/recipes/q-p05`, {
          body: {
            assetId,
            spec: SAMPLE_CUSTOM_SPEC,
            alt: "光路图",
            legend: [],
          },
          cookie,
          csrf: false,
        })
      ).status,
    ).toBe(403);

    // 跨表单资产与不存在资产均被 400 拒绝
    const crossAsset = await call<ApiErrorBody>(
      app,
      "PUT",
      `/api/forms/${formId}/figure/recipes/q-p05`,
      {
        body: {
          assetId: otherAsset.json.assetId,
          spec: SAMPLE_CUSTOM_SPEC,
          alt: "跨表单资产",
          legend: [],
        },
        cookie,
      },
    );
    expect(crossAsset.status).toBe(400);

    const missingAsset = await call<ApiErrorBody>(
      app,
      "PUT",
      `/api/forms/${formId}/figure/recipes/q-p05`,
      {
        body: {
          assetId: "asset_not_exists",
          spec: SAMPLE_CUSTOM_SPEC,
          alt: "不存在资产",
          legend: [],
        },
        cookie,
      },
    );
    expect(missingAsset.status).toBe(400);

    // 非法学科语义返回 422
    const invalidSpec = await call<ApiErrorBody>(
      app,
      "PUT",
      `/api/forms/${formId}/figure/recipes/q-p05`,
      {
        body: {
          assetId,
          spec: {
            templateId: "CUSTOM",
            subject: "math",
            coordinateSystem: "cartesian",
            xMin: 5,
            xMax: 2,
            yMin: -5,
            yMax: 5,
            primitives: [{ kind: "point", x: 0, y: 0 }],
          },
          alt: "非法坐标系",
          legend: [],
        },
        cookie,
      },
    );
    expect(invalidSpec.status).toBe(422);

    // 正常保存配方
    const saved = await call<SaveFigureRecipeResponse>(
      app,
      "PUT",
      `/api/forms/${formId}/figure/recipes/q-p05`,
      {
        body: {
          assetId,
          spec: SAMPLE_CUSTOM_SPEC,
          alt: "凸透镜与平面镜组合光路",
          legend: [{ symbol: "L", text: "凸透镜" }],
          annotations: [{ x: 0.4, y: 0.25, text: "凸透镜", anchor: "middle", boxed: true }],
        },
        cookie,
      },
    );
    expect(saved.status).toBe(200);
    expect(saved.json.ok).toBe(true);
    expect(saved.json.recipe.itemId).toBe("q-p05");
    expect(saved.json.recipe.assetId).toBe(assetId);
    expect(saved.json.recipe.templateId).toBe("CUSTOM");
    expect(saved.json.recipe.templateVersion).toBe(FIGURE_ENGINE_VERSION);
    expect(saved.json.recipe.annotations).toHaveLength(1);

    // 注入一条损坏的数据库配方行，验证 GET 优雅跳过坏行不拖垮正常配方
    const teacherRow = app.db
      .prepare<[string], { teacher_id: string }>("SELECT teacher_id FROM forms WHERE id = ?")
      .get(formId);
    expect(teacherRow).toBeDefined();
    app.db
      .prepare(
        `INSERT INTO form_figure_recipes (
           form_id, item_id, teacher_id, asset_id, template_id, template_version,
           spec_json, alt, legend_json, annotations_json, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        formId,
        "q-corrupted",
        teacherRow!.teacher_id,
        assetId,
        "CUSTOM",
        FIGURE_ENGINE_VERSION,
        "{broken json",
        "坏行",
        "[]",
        "[]",
        "2026-11-27T00:00:00.000Z",
      );

    const listed = await call<ListFigureRecipesResponse>(
      app,
      "GET",
      `/api/forms/${formId}/figure/recipes`,
      { cookie },
    );
    expect(listed.status).toBe(200);
    expect(listed.json.ok).toBe(true);
    expect(listed.json.recipes).toHaveLength(1);
    expect(listed.json.recipes[0]?.itemId).toBe("q-p05");
    expect(listed.json.recipes[0]?.annotations[0]?.text).toBe("凸透镜");

    // 覆盖更新同一题配方
    const updated = await call<SaveFigureRecipeResponse>(
      app,
      "PUT",
      `/api/forms/${formId}/figure/recipes/q-p05`,
      {
        body: {
          assetId,
          spec: SAMPLE_CUSTOM_SPEC,
          alt: "更新后的组合光路",
          legend: [{ symbol: "M", text: "平面镜" }],
          annotations: [{ x: 0.75, y: 0.3, text: "平面镜", boxed: true }],
        },
        cookie,
      },
    );
    expect(updated.status).toBe(200);
    expect(updated.json.recipe.alt).toBe("更新后的组合光路");

    // 原 POST /figure 也可透传 annotationsOverride 与 engineVersion
    const genWithAnn = await call<FigureGenerateResponse>(
      app,
      "POST",
      `/api/forms/${formId}/figure`,
      {
        body: {
          baseVersionId: versionId,
          itemId: "q-p05",
          specOverride: SAMPLE_CUSTOM_SPEC,
          annotationsOverride: [{ x: 0.5, y: 0.2, text: "图内标注", boxed: true }],
        },
        cookie,
      },
    );
    expect(genWithAnn.status).toBe(200);
    expect(genWithAnn.json.status).toBe("ready");
    if (genWithAnn.json.status === "ready") {
      expect(genWithAnn.json.engineVersion).toBe(FIGURE_ENGINE_VERSION);
      expect(genWithAnn.json.annotations?.[0]?.text).toBe("图内标注");
    }

    // DELETE 删除配方：配方清空但资产仍可读（200）
    const deleted = await call<{ ok: true }>(
      app,
      "DELETE",
      `/api/forms/${formId}/figure/recipes/q-p05`,
      { cookie },
    );
    expect(deleted.status).toBe(200);
    expect(deleted.json).toEqual({ ok: true });

    const afterDelete = await call<ListFigureRecipesResponse>(
      app,
      "GET",
      `/api/forms/${formId}/figure/recipes`,
      { cookie },
    );
    expect(afterDelete.status).toBe(200);
    expect(afterDelete.json.recipes).toEqual([]);

    const assetStillThere = await fetch(`${app.baseUrl}/api/assets/${assetId}`, {
      headers: { cookie },
    });
    expect(assetStillThere.status).toBe(200);
  });
});

describe("POST /api/figure/preview 免落库预览与黑白极简门禁", () => {
  it("未登录返回 401，非法请求体返回 400，正常请求返回安全 SVG 且默认清空图例与自动标注", async () => {
    const env = createTestEnv();
    const llmEnv = { ...env.rawEnv, LLM_MODE: "mock" };
    const runtime = createLlmRuntime(resolveLlmRuntimeConfig(resolveLlmMode(llmEnv), llmEnv), llmEnv);

    const app = await startTestServer();
    seedTeacher(app.db);
    const cookie = await login(app);
    server = app;

    const spy = vi.fn(async (options: GenerateFigurePlanOptions) => {
      const base = await generateFigurePlan(options);
      if (base.status !== "ready") return base;
      // 模拟旧模型/回放仍返回冗余 legend 与 annotations 时，路由层必须默认清零
      return {
        ...base,
        legend: [{ symbol: "P-ABC", text: "三棱锥" }],
        annotations: [{ x: 0.5, y: 0.12, text: "底面 ABC", anchor: "middle" as const, boxed: true }],
      };
    });
    const previewHandler = createFigurePreviewHandler({ generatePlan: spy });

    const previewServer = createServer((req: IncomingMessage, res: ServerResponse) => {
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      void previewHandler({
        req,
        res,
        url,
        params: {},
        db: app.db,
        limiter: createRateLimiter(),
        env: app.env,
        llm: { config: runtime.config, logger: silentLogger },
      });
    });

    await new Promise<void>((resolve) => {
      previewServer.listen(0, "127.0.0.1", resolve);
    });
    try {
      const addr = previewServer.address();
      if (addr === null || typeof addr === "string") throw new Error("failed to bind");
      const baseUrl = `http://127.0.0.1:${String(addr.port)}`;

      // 401 未登录
      const unauth = await fetch(`${baseUrl}/api/figure/preview`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: TEST_APP_ORIGIN,
          "x-intentform-csrf": "1",
        },
        body: JSON.stringify({ itemId: "q1", stem: "在三角形 ABC 中作高 AD" }),
      });
      expect(unauth.status).toBe(401);

      // 400 空题干
      const badReq = await fetch(`${baseUrl}/api/figure/preview`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          cookie,
          origin: TEST_APP_ORIGIN,
          "x-intentform-csrf": "1",
        },
        body: JSON.stringify({ itemId: "q1", stem: "   " }),
      });
      expect(badReq.status).toBe(400);

      // 200 正常出图 + 零答案泄漏 + 自动剥离默认图例与图内标注
      const okRes = await fetch(`${baseUrl}/api/figure/preview`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          cookie,
          origin: TEST_APP_ORIGIN,
          "x-intentform-csrf": "1",
        },
        body: JSON.stringify({
          itemId: "q-m08",
          stem: "在三棱锥 P-ABC 中，PA 垂直底面 ABC",
          options: ["选项A", "选项B"],
          answer: "LEAK_ANSWER_FORBIDDEN",
          explanation: "LEAK_EXPLANATION_FORBIDDEN",
        }),
      });
      expect(okRes.status).toBe(200);
      const okJson = (await okRes.json()) as FigureGenerateResponse;
      expect(okJson.status).toBe("ready");
      if (okJson.status === "ready") {
        expect(okJson.templateId).toBe("M08");
        expect(okJson.legend).toEqual([]);
        expect(okJson.annotations).toBeUndefined();
        expect(validateGeneratedSvg(okJson.svg)).toEqual({ ok: true });
        expect(okJson.svg).not.toContain('stroke="#1d4ed8"');
        expect(okJson.svg).not.toContain('fill="#f8fafc"');
      }
      const passedInput = spy.mock.calls[0]?.[0]?.input;
      expect(JSON.stringify(passedInput)).not.toContain("LEAK_ANSWER_FORBIDDEN");
      expect(JSON.stringify(passedInput)).not.toContain("LEAK_EXPLANATION_FORBIDDEN");

      // 200 unsupported 透传
      const unsupportedRes = await fetch(`${baseUrl}/api/figure/preview`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          cookie,
          origin: TEST_APP_ORIGIN,
          "x-intentform-csrf": "1",
        },
        body: JSON.stringify({ itemId: "q-photo", stem: "请提供一张历史人物真实照片" }),
      });
      expect(unsupportedRes.status).toBe(200);
      const unsupportedJson = (await unsupportedRes.json()) as FigureGenerateResponse;
      expect(unsupportedJson.status).toBe("unsupported");
    } finally {
      previewServer.closeAllConnections();
      await new Promise<void>((resolve) => {
        previewServer.close(() => {
          resolve();
        });
      });
    }
  });
});
