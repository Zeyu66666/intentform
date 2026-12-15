/**
 * `POST /api/plan`（省赛 R-06）。
 *
 * mock 模式下蓝图是确定性实现，所以这里能断死具体数字：它验的是
 * 「请求怎么解析、品类怎么定、补答怎么拼、失败怎么拒」，不是模型质量。
 */

import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as llm from "@intentform/llm";

import {
  GENERATE_PRESETS,
  LIMITS,
  PLAN_REFERENCE_MAX_CHARS,
  SCHEMA_VERSION,
  type FormBlueprint,
  type PlanResponse,
} from "@intentform/schema";
import { createFixtureMeta, replayKey, resolveLlmRuntimeConfig, silentLogger, writeFixture } from "@intentform/llm";

import { createApiApp } from "./app.ts";
import { openDatabase } from "./db/index.ts";
import { call, createTestEnv, startTestServer, TEST_APP_ORIGIN, type TestServer } from "./testing/harness.ts";

let server: TestServer | undefined;
const tempDirs: string[] = [];

afterEach(async () => {
  await server?.close();
  server = undefined;
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

async function boot(): Promise<TestServer> {
  server = await startTestServer();
  return server;
}

describe("POST /api/plan", () => {
  it("浏览器离开后把取消信号传给正在运行的出题计划", async () => {
    const app = await boot();
    const controller = new AbortController();
    let signal: AbortSignal | undefined;
    let finish: () => void = () => {};
    const release = new Promise<void>(resolve => { finish = resolve; });
    const planning = vi.spyOn(llm, "planFormWithMeta").mockImplementationOnce(async (_deps, options) => {
      signal = options.signal;
      await release;
      throw Error("测试已结束");
    });
    const result = fetch(app.baseUrl + "/api/plan", {
      method: "POST", signal: controller.signal,
      headers: {origin: TEST_APP_ORIGIN, "content-type":"application/json", "x-intentform-csrf":"1"},
      body: JSON.stringify({requirement: "初三数学五道题"}),
    }).catch(() => null);
    try {
      await vi.waitFor(() => expect(signal?.aborted).toBe(false));
      controller.abort();
      await vi.waitFor(() => expect(signal?.aborted).toBe(true));
      expect(await result).toBeNull();
    } finally {
      controller.abort();
      finish();
      planning.mockRestore();
      await result;
    }
  });

  it("mock 模式给出确定性蓝图：题量/题型/总分从需求里读得出就读", async () => {
    const app = await boot();
    const response = await call<PlanResponse>(app, "POST", "/api/plan", {
      body: { requirement: "出 5 道单选题，每题 4 分，覆盖《顶点坐标》" },
    });
    expect(response.status).toBe(200);
    expect(response.json.ok).toBe(true);
    expect(response.json.kind).toBe("quiz");
    expect(response.json.blueprint.totalCount).toBe(5);
    expect(response.json.blueprint.typeMix.single).toBe(5);
    expect(response.json.blueprint.totalScore).toBe(20);
    expect(response.json.blueprint.knowledgePoints).toEqual([
      { id: "kp_mock_1", name: "顶点坐标" },
    ]);
    expect(response.json.blueprint.difficultyMix).toEqual({
      basic: 2,
      standard: 2,
      comprehensive: 1,
      advanced: 0,
    });
    expect(response.json.summary).toContain("5 题");
    // mock 是离线模式：即使请求没勾联网，回执也必须是 off。
    expect(response.json.searchStatus).toBe("off");
    expect(response.json.searchCount).toBe(0);
  });

  it("离线模式勾选联网也只回 off，且响应头回执 off", async () => {
    const app = await boot();
    const response = await call<PlanResponse>(app, "POST", "/api/plan", {
      body: { requirement: "出 5 道单选题", webSearch: true },
    });
    expect(response.status).toBe(200);
    expect(response.json.searchStatus).toBe("off");
    expect(response.json.searchCount).toBe(0);
    expect(response.headers.get("x-intentform-search")).toBe("off");
  });

  it("教师参考卷可以随规划提交；超长 400", async () => {
    const app = await boot();
    const accepted = await call<PlanResponse>(app, "POST", "/api/plan", {
      body: {
        requirement: "参照这份卷子出一份 5 题数学测验",
        reference: "一、选择题（每题 5 分）\n1. 已知函数 f(x)=x^2，求顶点。",
      },
    });
    expect(accepted.status).toBe(200);
    // 参考卷只用于规划，不会回显到响应里（避免把原文带出服务端）。
    expect(accepted.text).not.toContain("已知函数 f(x)=x^2");

    const tooLong = await call(app, "POST", "/api/plan", {
      body: { requirement: "出 5 题", reference: "题".repeat(PLAN_REFERENCE_MAX_CHARS + 1) },
    });
    expect(tooLong.status).toBe(400);
  });

  it("同一需求两次调用结果一致（确定性）", async () => {
    const app = await boot();
    const body = { requirement: "出 8 道题：4 道单选、4 道填空，共 40 分" };
    const first = await call<PlanResponse>(app, "POST", "/api/plan", { body });
    const second = await call<PlanResponse>(app, "POST", "/api/plan", { body });
    expect(second.json.blueprint).toEqual(first.json.blueprint);
  });

  it("补答会先拼进需求再规划（与生成用的是同一串）", async () => {
    const app = await boot();
    const response = await call<PlanResponse>(app, "POST", "/api/plan", {
      body: { requirement: "帮我出一份英语卷子", clarifications: [{ slot: "count", answer: "10 题" }] },
    });
    expect(response.status).toBe(200);
    expect(response.json.requirement).toContain("【教师补充的约束】");
    expect(response.json.requirement).toContain("题量：10 题");
    expect(response.json.blueprint.totalCount).toBe(10);
  });

  it("品类以请求为准：选了问卷，蓝图就是问卷、总分 0", async () => {
    const app = await boot();
    const response = await call<PlanResponse>(app, "POST", "/api/plan", {
      body: { requirement: "出 3 道单选题", kind: "survey" },
    });
    expect(response.json.kind).toBe("survey");
    expect(response.json.blueprint.kind).toBe("survey");
    expect(response.json.blueprint.totalScore).toBe(0);
  });

  it("空需求 / 非法 kind / 非法补答 → 400；超长 → 422", async () => {
    const app = await boot();
    const bad: readonly unknown[] = [
      { requirement: "   " },
      { requirement: 42 },
      {},
      { requirement: "出 5 题", kind: "exam" },
      { requirement: "出 5 题", clarifications: [{ slot: "subject", answer: "数学" }] },
    ];
    for (const body of bad) {
      const response = await call(app, "POST", "/api/plan", { body });
      expect(response.status, JSON.stringify(body)).toBe(400);
    }
    const over = await call(app, "POST", "/api/plan", {
      body: { requirement: "题".repeat(LIMITS.requirementMaxChars + 1) },
    });
    expect(over.status).toBe(422);
  });

  it("跨站写保护：没有自定义头 → 403", async () => {
    const app = await boot();
    const response = await call(app, "POST", "/api/plan", {
      body: { requirement: "出 5 道单选题" },
      csrf: false,
    });
    expect(response.status).toBe(403);
  });

  it("三条预置需求都能规划出结构（界面上的主线路径）", async () => {
    const app = await boot();
    for (const preset of GENERATE_PRESETS) {
      const response = await call<PlanResponse>(app, "POST", "/api/plan", {
        body: { requirement: preset.requirement },
      });
      expect(response.status).toBe(200);
      expect(response.json.blueprint.totalCount).toBeGreaterThan(0);
    }
  });

  it("replay 模式只读命中 plan.v3 旧录像时返回 legacyReplayNotice 提示", async () => {
    const fixtureDir = await mkdtemp(join(tmpdir(), "intentform-plan-legacy-"));
    tempDirs.push(fixtureDir);
    const requirement = "出 2 道二次函数单选题";
    const legacyBlueprint: FormBlueprint = {
      kind: "quiz",
      title: "二次函数小测",
      sections: [{ title: "基础题", count: 2 }],
      totalCount: 2,
      typeMix: { single: 2 },
      totalScore: 10,
      knowledgePoints: [{ id: "kp_quad", name: "二次函数" }],
    };
    const chunks = [{ d: `${JSON.stringify(legacyBlueprint)}\n`, dt: 0 }];
    const hash = replayKey({
      requirement,
      model: "deepseek-chat",
      promptVersion: "plan.v3",
      schemaVersion: SCHEMA_VERSION,
    });
    const meta = createFixtureMeta(chunks, {
      requirement,
      model: "deepseek-chat",
      promptVersion: "plan.v3",
      schemaVersion: SCHEMA_VERSION,
      upstream: "test:plan.v3",
      recordedAt: new Date("2026-12-08T00:00:00Z"),
      usage: { promptTokens: 10, completionTokens: 20 },
    });
    await writeFixture(fixtureDir, hash, chunks, meta);

    const env = createTestEnv({ LLM_MODE: "replay", LLM_REPLAY_SPEED: "instant" });
    const db = openDatabase(env.databasePath);
    const config = resolveLlmRuntimeConfig("replay", env.rawEnv, { fixtureDir });
    const apiApp = createApiApp({ db, env, llm: { config, logger: silentLogger } });
    const httpServer = createServer((req, res) => {
      if (apiApp.handle(req, res)) return;
      res.writeHead(404, { "content-type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ ok: false, error: "not_found" }));
    });
    await new Promise<void>((resolve) => {
      httpServer.listen(0, "127.0.0.1", resolve);
    });
    const address = httpServer.address();
    if (address === null || typeof address === "string") {
      throw new Error("test server failed to bind");
    }
    server = {
      baseUrl: `http://127.0.0.1:${String(address.port)}`,
      db,
      env,
      close: async (): Promise<void> => {
        httpServer.closeAllConnections();
        await new Promise<void>((resolve) => {
          httpServer.close(() => {
            resolve();
          });
        });
        db.close();
      },
    };
    const response = await call<PlanResponse>(server, "POST", "/api/plan", {
      body: { requirement },
    });
    expect(response.status).toBe(200);
    expect(response.json.ok).toBe(true);
    expect(response.json.blueprint.items).toBeUndefined();
    expect(response.json.legacyReplayNotice).toContain("plan.v3");
    expect(response.json.legacyReplayNotice).toContain("plan.v4");
  });
});
