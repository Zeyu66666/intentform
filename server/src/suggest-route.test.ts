/**
 * `POST /api/forms/:id/suggest` —— 建议不写库。
 *
 * 这一组用例守的都是"模型说错了不该留下痕迹"这一类边界：
 * - 建议成功但**版本数不变、草稿指针不动**（写库只经 PATCH）；
 * - 基准版本过期回 409，而不是"按最新版猜"；
 * - `replay` 模式没有 `patch.v1` 录像时明确报错，不静默回空改动。
 */

import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  SCHEMA_VERSION,
  type CreateFormResponse,
  type FormDetailResponse,
  type SuggestPatchResponse,
} from "@intentform/schema";
import {
  PATCH_PROMPT_VERSION,
  createFixtureMeta,
  patchReplayRequirement,
  replayKey,
  resolveLlmRuntimeConfig,
  silentLogger,
  writeFixture,
  type LlmRuntimeConfig,
} from "@intentform/llm";
import { createApiApp } from "./app.ts";
import { openDatabase } from "./db/index.ts";
import { createFormBody, quizSchema } from "./testing/fixtures.ts";
import { call, login, seedTeacher, startTestServer, createTestEnv, type TestServer } from "./testing/harness.ts";

let server: TestServer | undefined;
const tempDirs: string[] = [];

async function boot(mode: string): Promise<{ app: TestServer; cookie: string }> {
  server = await startTestServer(createTestEnv({ LLM_MODE: mode }));
  seedTeacher(server.db);
  const cookie = await login(server);
  return { app: server, cookie };
}

async function bootWithConfig(config: LlmRuntimeConfig): Promise<{ app: TestServer; cookie: string }> {
  const env = createTestEnv({ LLM_MODE: config.mode });
  const db = openDatabase(env.databasePath);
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
  seedTeacher(server.db);
  const cookie = await login(server);
  return { app: server, cookie };
}

afterEach(async () => {
  await server?.close();
  server = undefined;
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

async function createForm(app: TestServer, cookie: string): Promise<CreateFormResponse> {
  const response = await call<CreateFormResponse>(app, "POST", "/api/forms", {
    body: createFormBody("quiz"),
    cookie,
  });
  expect(response.status).toBe(201);
  return response.json;
}

function countVersions(app: TestServer, formId: string): number {
  const row = app.db.prepare("SELECT COUNT(*) AS n FROM form_versions WHERE form_id = ?").get(formId) as
    | { n: number }
    | undefined;
  return row?.n ?? -1;
}

describe("POST /api/forms/:id/suggest", () => {
  it("mock 模式给出一组能应用的 ops，且版本库一个字没动", async () => {
    const { app, cookie } = await boot("mock");
    const created = await createForm(app, cookie);
    const before = countVersions(app, created.form.id);

    const response = await call<SuggestPatchResponse>(app, "POST", `/api/forms/${created.form.id}/suggest`, {
      body: { baseVersionId: created.version.id, instruction: "把第一题说得更口语一点" },
      cookie,
    });
    expect(response.status).toBe(200);
    expect(response.json.source).toBe("mock");
    expect(response.json.ops.length).toBeGreaterThan(0);
    // 改动条数 ≥ op 条数：改分值会连带改总分，`applyPatch` 会多报一条 meta 差异。
    expect(response.json.changes.length).toBeGreaterThanOrEqual(response.json.ops.length);
    expect(countVersions(app, created.form.id)).toBe(before);

    const detail = await call<FormDetailResponse>(app, "GET", `/api/forms/${created.form.id}`, { cookie });
    expect(detail.json.form.draftVersionId).toBe(created.version.id);
  });

  it("基准版本过期 → 409（建议必须基于界面上看到的那一版）", async () => {
    const { app, cookie } = await boot("mock");
    const created = await createForm(app, cookie);
    const response = await call(app, "POST", `/api/forms/${created.form.id}/suggest`, {
      body: { baseVersionId: "v_not_mine", instruction: "改题干" },
      cookie,
    });
    expect(response.status).toBe(409);
    expect(response.json).toMatchObject({ ok: false, error: "version_conflict" });
  });

  it("指令为空 → 400", async () => {
    const { app, cookie } = await boot("mock");
    const created = await createForm(app, cookie);
    const response = await call(app, "POST", `/api/forms/${created.form.id}/suggest`, {
      body: { baseVersionId: created.version.id, instruction: "   " },
      cookie,
    });
    expect(response.status).toBe(400);
  });

  it("replay 模式没有录像 → 明确报错，不静默回空改动", async () => {
    const { app, cookie } = await boot("replay");
    const created = await createForm(app, cookie);
    const response = await call(app, "POST", `/api/forms/${created.form.id}/suggest`, {
      body: { baseVersionId: created.version.id, instruction: "把第二题改成分值 8" },
      cookie,
    });
    expect(response.status).toBe(400);
    expect(String((response.json as { message?: string }).message)).toContain("回放");
  });

  it("replay 模式命中临时 fixtureDir 录像 → 返回 source=replay 且版本库不动", async () => {
    const fixtureDir = mkdtempSync(join(tmpdir(), "intentform-suggest-replay-"));
    tempDirs.push(fixtureDir);
    const config = resolveLlmRuntimeConfig("replay", {}, { fixtureDir });
    const { app, cookie } = await bootWithConfig(config);
    const created = await createForm(app, cookie);
    const before = countVersions(app, created.form.id);

    const instruction = "把第一道单选题分值改成 8";
    const requirement = patchReplayRequirement(quizSchema(), instruction);
    const hash = replayKey({
      requirement,
      model: config.model,
      promptVersion: PATCH_PROMPT_VERSION,
      schemaVersion: SCHEMA_VERSION,
    });
    const chunks = [{ d: '{"ops":[{"op":"setScore","itemId":"q-single","score":8}]}', dt: 0 }] as const;
    await writeFixture(
      fixtureDir,
      hash,
      chunks,
      createFixtureMeta(chunks, {
        requirement,
        model: config.model,
        promptVersion: PATCH_PROMPT_VERSION,
        schemaVersion: SCHEMA_VERSION,
        upstream: config.upstreamLabel,
        recordedAt: new Date("2026-11-27T00:00:00.000Z"),
        usage: null,
      }),
    );

    const hit = await call<SuggestPatchResponse>(app, "POST", `/api/forms/${created.form.id}/suggest`, {
      body: { baseVersionId: created.version.id, instruction },
      cookie,
    });
    expect(hit.status).toBe(200);
    expect(hit.json.source).toBe("replay");
    expect(hit.json.promptVersion).toBe(PATCH_PROMPT_VERSION);
    expect(hit.json.ops).toEqual([{ op: "setScore", itemId: "q-single", score: 8 }]);
    expect(hit.json.changes.length).toBeGreaterThanOrEqual(1);
    expect(countVersions(app, created.form.id)).toBe(before);
  });

  it("整表建议的 scope 是 form（旧行为不变）", async () => {
    const { app, cookie } = await boot("mock");
    const created = await createForm(app, cookie);
    const response = await call<SuggestPatchResponse>(app, "POST", `/api/forms/${created.form.id}/suggest`, {
      body: { baseVersionId: created.version.id, instruction: "改一下" },
      cookie,
    });
    expect(response.status).toBe(200);
    expect(response.json.scope).toEqual({ kind: "form" });
  });

  it("单题建议只改这一题：scope、ops 与 changes 都指向目标题", async () => {
    const { app, cookie } = await boot("mock");
    const created = await createForm(app, cookie);
    const detail = await call<FormDetailResponse>(app, "GET", `/api/forms/${created.form.id}`, { cookie });
    const target = detail.json.schema.items[1];
    if (target === undefined) throw new Error("测试表单至少要有两道题");

    const response = await call<SuggestPatchResponse>(app, "POST", `/api/forms/${created.form.id}/suggest`, {
      body: {
        baseVersionId: created.version.id,
        instruction: "把这题改简单点",
        targetItemId: target.id,
      },
      cookie,
    });
    expect(response.status).toBe(200);
    expect(response.json.scope).toEqual({ kind: "item", itemId: target.id });
    for (const op of response.json.ops) {
      expect(op.op === "addItem" ? "" : op.itemId).toBe(target.id);
    }
    // 题号只数题目、不数分节：fixture 第一项是分节，下标 1 的题是「第 1 题」。
    const targetOrdinal = detail.json.schema.items
      .slice(0, 2)
      .filter((item) => item.type !== "section").length;
    for (const change of response.json.changes) {
      expect(change.where.startsWith(`第 ${String(targetOrdinal)} 题`)).toBe(true);
    }
    // 建议仍不写库。
    expect(countVersions(app, created.form.id)).toBe(1);
  });

  it("目标题不存在 → 422，版本数不变", async () => {
    const { app, cookie } = await boot("mock");
    const created = await createForm(app, cookie);
    const before = countVersions(app, created.form.id);
    const response = await call(app, "POST", `/api/forms/${created.form.id}/suggest`, {
      body: {
        baseVersionId: created.version.id,
        instruction: "把这题改简单点",
        targetItemId: "q_missing",
      },
      cookie,
    });
    expect(response.status).toBe(422);
    expect(String((response.json as { message?: string }).message)).toContain("不存在");
    expect(countVersions(app, created.form.id)).toBe(before);
  });

  it("未登录 401", async () => {
    const { app, cookie } = await boot("mock");
    const created = await createForm(app, cookie);
    const response = await call(app, "POST", `/api/forms/${created.form.id}/suggest`, {
      body: { baseVersionId: created.version.id, instruction: "改题干" },
    });
    expect(response.status).toBe(401);
  });
});
