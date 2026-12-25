import { request } from "node:http";
import { once } from "node:events";
import { afterEach, beforeEach, expect, it } from "vitest";
import { call, login, seedTeacher, startTestServer, TEST_APP_ORIGIN } from "../server/src/testing/harness.ts";
import { createFormBody } from "../server/src/testing/fixtures.ts";

let app, cookie, path, v1;
const api = (method, suffix, body) => call(app, method, path + suffix, { cookie, body });
const change = { op: "setAnswer", itemId: "q-single", answer: { type: "single", answer: "op2" } };
const patch = baseVersionId => ({ baseVersionId, ops: [change] });

beforeEach(async () => {
  app = await startTestServer();
  seedTeacher(app.db);
  cookie = await login(app);
  const created = await call(app, "POST", "/api/forms", { cookie, body: createFormBody("quiz") });
  path = "/api/forms/" + created.json.form.id;
  v1 = created.json.version.id;
});
afterEach(async () => { await app.close(); });

// 等待 HTTP 100 Continue 后再交错两个操作，不依赖固定延时。
async function overlap(method, suffix, body, other) {
  const data = Buffer.from(JSON.stringify(body));
  const req = request(app.baseUrl + path + suffix, {
    method, headers: {
      origin: TEST_APP_ORIGIN, cookie, "x-intentform-csrf": "1",
      "content-type": "application/json", "content-length": data.length, expect: "100-continue",
    },
  });
  const ready = once(req, "continue");
  const incoming = once(req, "response");
  req.write(data.subarray(0, 5));
  await ready;
  const first = await other();
  req.end(data.subarray(5));
  const [res] = await incoming;
  let text = "";
  res.setEncoding("utf8");
  for await (const chunk of res) text += chunk;
  return [first, { status: res.statusCode, json: JSON.parse(text) }];
}

it("交错首次发布只返回同一条有效链接", async () => {
  const body = { versionId: v1 };
  const [a, b] = await overlap("POST", "/publish", body, () => api("POST", "/publish", body));
  expect([a.status, b.status]).toEqual([200, 200]);
  expect(b.json.slug).toBe(a.json.slug);
  expect((await call(app, "GET", "/f/" + b.json.slug)).status).toBe(200);
});

it("旧窗口发布冲突，主动发布历史快照保留最新草稿", async () => {
  const [v2, old] = await overlap("POST", "/publish", { versionId: v1 },
    () => api("PATCH", "", patch(v1)));
  expect(old.status).toBe(409);
  expect((await api("POST", "/publish", { versionId: v1, expectedDraftVersionId: v1 })).status).toBe(409);
  expect((await api("GET", "")).json.form.publishedVersionId).toBeUndefined();
  const historical = await api("POST", "/publish", { versionId: v1, expectedDraftVersionId: v2.json.version.id });
  expect(historical.status).toBe(200);
  expect((await api("GET", "")).json.form).toMatchObject({
    draftVersionId: v2.json.version.id, publishedVersionId: v1,
  });
  const current = await api("POST", "/publish", { versionId: v2.json.version.id });
  expect(current.json.slug).toBe(historical.json.slug);
  const view = await call(app, "GET", "/f/" + current.json.slug);
  const submitted = await call(app, "POST", "/api/submissions", { body: {
    slug: current.json.slug, formVersionId: view.json.versionId, submitToken: view.json.submitToken,
    answers: { "q-single": "op2", "q-multi": ["op1", "op3"], "q-fill": ["2", "x"], "q-number": "3.14" },
  } });
  expect(submitted.json.score).toBe(20);
});

it.each(["patch", "undo", "redo"])("请求交错时 %s 不覆盖已保存答案", async action => {
  const save = id => api("PATCH", "", { baseVersionId: id,
    ops: [{ op: "setStem", itemId: "q-single", title: "新题干" }] });
  const v2 = await save(v1);
  const undo = action === "undo";
  const base = undo ? v2.json.version.id : v1;
  if (!undo) await api("POST", "/undo", { fromVersionId: v2.json.version.id });
  const [saved, stale] = await overlap(action === "patch" ? "PATCH" : "POST",
    action === "patch" ? "" : "/" + action,
    action === "patch" ? { baseVersionId: base, ops: [{ op: "setStem", itemId: "q-single", title: "冲突" }] }
      : { fromVersionId: base },
    () => api("PATCH", "", patch(base)));
  expect(saved.status).toBe(200);
  expect(stale.status).toBe(409);
  const current = await api("GET", "");
  expect(current.json.version.id).toBe(saved.json.version.id);
  expect(current.json.redoAvailable).toBe(false);
  expect(current.json.schema.items.find(i => i.id === "q-single").answer).toBe("op2");
  expect((await api("POST", "/undo", { fromVersionId: saved.json.version.id })).json.version.id).toBe(base);
});

it("指针写入失败时追加版本与重做栈一并回滚", async () => {
  const v2 = await api("PATCH", "", patch(v1));
  await api("POST", "/undo", { fromVersionId: v2.json.version.id });
  app.db.prepare(`CREATE TEMP TRIGGER test_failure BEFORE UPDATE OF draft_version_id ON forms
    BEGIN SELECT RAISE(ABORT, 'test rollback'); END`).run();
  expect((await api("PATCH", "", patch(v1))).status).toBe(500);
  expect(app.db.prepare("SELECT id FROM form_versions").all()).toHaveLength(2);
  app.db.prepare("DROP TRIGGER test_failure").run();
  expect((await api("POST", "/redo", { fromVersionId: v1 })).json.version.id).toBe(v2.json.version.id);
});
