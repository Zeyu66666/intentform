/**
 * 表单路由：建 / 列 / 详情 / 发布。
 *
 * 重点在两条：
 * 1. **发布不改版本行**——发布前后的 `schema_json` 一模一样，版本数不变；
 * 2. **归属**——别人的表单详情是 403（存在但不是你的），不存在的表单是 404。
 */

import { afterEach, describe, expect, it } from "vitest";
import type {
  CreateFormResponse,
  DeleteFormResponse,
  FormDetailResponse,
  FormSchema,
  ListFormsResponse,
  PatchFormResponse,
  PublishResponse,
  RedoDraftResponse,
  UndoDraftResponse,
} from "@intentform/schema";
import { createFormBody } from "./testing/fixtures.ts";
import { call, login, seedTeacher, startTestServer, type TestServer } from "./testing/harness.ts";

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

async function createForm(app: TestServer, cookie: string): Promise<CreateFormResponse> {
  const response = await call<CreateFormResponse>(app, "POST", "/api/forms", {
    body: createFormBody("quiz"),
    cookie,
  });
  expect(response.status).toBe(201);
  return response.json;
}

describe("POST /api/forms", () => {
  it("落 v1，草稿状态，没有 slug", async () => {
    const { app, cookie } = await boot();
    const created = await createForm(app, cookie);
    expect(created.form.status).toBe("draft");
    expect(created.form.slug).toBeUndefined();
    expect(created.form.publishedVersionId).toBeUndefined();
    expect(created.version.n).toBe(1);
    expect(created.version.source).toBe("generate");
  });

  it("未登录 401", async () => {
    const { app } = await boot();
    const response = await call(app, "POST", "/api/forms", { body: createFormBody("quiz") });
    expect(response.status).toBe(401);
  });

  it("结构不合法 400", async () => {
    const { app, cookie } = await boot();
    const response = await call(app, "POST", "/api/forms", {
      body: { title: "", kind: "quiz", schema: { meta: {}, items: [] } },
      cookie,
    });
    expect(response.status).toBe(400);
  });
});

describe("GET /api/forms 与详情", () => {
  it("显式读取另一份卷的版本保留详情接口的 404 文案", async () => {
    const { app, cookie } = await boot();
    const first = await createForm(app, cookie);
    const second = await createForm(app, cookie);
    const path = "/api/forms/" + first.form.id + "?versionId=" + second.version.id;
    const result = await call(app, "GET", path, { cookie });
    expect(result.status).toBe(404);
    expect(result.json).toMatchObject({ error: "not_found", message: "该版本不存在，或不属于这份表单" });
  });

  it("旧演示模板在列表、详情和改动建议中使用相同正文，保留教师同名卷与原始版本", async () => {
    const { app, cookie } = await boot();
    const title = "模拟表单：旧需求";
    const schema: FormSchema = {
      meta: { title, kind: "quiz", version: 1, totalScore: 5, objectives: [] },
      items: [
        { type: "section", id: "sec_main", title: title + "节选", description: "mock 模式输出，仅用于联调" },
        { type: "short", id: "q_short", title: "示例简答题：请说明计算方法（mock 改写）",
          required: true, maxLength: 100, score: 5 },
      ],
    };
    const create = (items: typeof schema.items) => call<CreateFormResponse>(app, "POST", "/api/forms", {
      cookie, body: { title, kind: "quiz", schema: { ...schema, items } },
    });
    const old = await create(schema.items);
    expect(old.status).toBe(201);
    const own = await create(schema.items.map(item => item.type === "section"
      ? { ...item, description: "软件测试中的 mock" } : item));
    const list = await call<ListFormsResponse>(app, "GET", "/api/forms", { cookie });
    expect(list.json.forms.find(form => form.id === old.json.form.id)?.title).toBe("基础练习");
    expect(list.json.forms.find(form => form.id === own.json.form.id)?.title).toBe(title);
    const url = `/api/forms/${old.json.form.id}`;
    const detail = await call<FormDetailResponse>(app, "GET", url, { cookie });
    expect(detail.json.schema.meta.title).toBe("基础练习");
    expect(detail.json.form.title).toBe("基础练习");
    const suggestion = await call(app, "POST", url + "/suggest", {
      cookie, body: { baseVersionId: old.json.version.id, instruction: "修改题干" },
    });
    expect(suggestion.status).toBe(200);
    expect(JSON.stringify(suggestion.json)).not.toMatch(/mock 改写|示例简答题|旧需求/u);
    const edited = await call<PatchFormResponse>(app, "PATCH", url, {
      cookie, body: { baseVersionId: old.json.version.id, ops: [
        { op: "setExplanation", itemId: "sec_main", explanation: "请写出解题步骤。" },
        { op: "setStem", itemId: "q_short", title: "写出计算步骤。" },
      ] },
    });
    expect(edited.status).toBe(200);
    expect(edited.json.form.title).toBe("基础练习");
    expect(edited.json.schema.meta.title).toBe("基础练习");
    expect(edited.json.schema.items[0]).toMatchObject({ title: "基础练习", description: "请写出解题步骤。" });
    expect(JSON.stringify(edited.json)).not.toMatch(/mock|示例简答题|旧需求|联调/u);
    const row = app.db.prepare<[string], { schema_json: string }>("SELECT schema_json FROM form_versions WHERE id = ?")
      .get(old.json.version.id);
    expect(row?.schema_json).toContain("mock 改写");
  });

  it("只列出自己的表单，详情带完整 schema（含答案）", async () => {
    const { app, cookie } = await boot();
    const created = await createForm(app, cookie);
    const list = await call<ListFormsResponse>(app, "GET", "/api/forms", { cookie });
    expect(list.json.forms).toHaveLength(1);
    const detail = await call<FormDetailResponse>(app, "GET", `/api/forms/${created.form.id}`, {
      cookie,
    });
    expect(detail.status).toBe(200);
    // 教师自己看卷子要带答案，这是设计的（只有 /f/:slug 才脱敏）。
    expect(detail.text).toContain('"answer"');
  });

  it("别人的表单 403，不存在的表单 404", async () => {
    const { app, cookie } = await boot();
    const created = await createForm(app, cookie);
    seedTeacher(app.db, "intruder@example.com");
    const intruderCookie = await login(app, "intruder@example.com");

    const forbidden = await call(app, "GET", `/api/forms/${created.form.id}`, {
      cookie: intruderCookie,
    });
    expect(forbidden.status).toBe(403);
    expect(forbidden.json).toMatchObject({ error: "forbidden" });

    const missing = await call(app, "GET", "/api/forms/f_doesnotexist", { cookie });
    expect(missing.status).toBe(404);
  });
});

describe("DELETE /api/forms/:id", () => {
  it("删除后列表、详情、学生短链与提交统计都看不到它，版本行仍在", async () => {
    const { app, cookie } = await boot();
    const created = await createForm(app, cookie);
    const published = await call<PublishResponse>(
      app,
      "POST",
      `/api/forms/${created.form.id}/publish`,
      { body: { versionId: created.version.id }, cookie },
    );
    expect(published.status).toBe(200);

    const deleted = await call<DeleteFormResponse>(
      app,
      "DELETE",
      `/api/forms/${created.form.id}`,
      { cookie },
    );
    expect(deleted.status).toBe(200);
    expect(deleted.json).toEqual({ ok: true, formId: created.form.id });

    const list = await call<ListFormsResponse>(app, "GET", "/api/forms", { cookie });
    expect(list.json.forms).toHaveLength(0);

    const detail = await call(app, "GET", `/api/forms/${created.form.id}`, { cookie });
    expect(detail.status).toBe(404);

    const fill = await call(app, "GET", `/f/${published.json.slug}`);
    expect(fill.status).toBe(404);

    const submissions = await call(
      app,
      "GET",
      `/api/forms/${created.form.id}/submissions`,
      { cookie },
    );
    expect(submissions.status).toBe(404);

    // 物理行没有被删：历史提交仍能指回当时的版本。这是逻辑删除的验收点。
    const versions = app.db
      .prepare<[string], { c: number }>("SELECT COUNT(*) AS c FROM form_versions WHERE form_id = ?")
      .get(created.form.id);
    expect(versions?.c).toBe(1);

    const again = await call(app, "DELETE", `/api/forms/${created.form.id}`, { cookie });
    expect(again.status).toBe(404);
  });

  it("别人的表单 403，表单不会被删", async () => {
    const { app, cookie } = await boot();
    const created = await createForm(app, cookie);
    seedTeacher(app.db, "intruder@example.com");
    const intruderCookie = await login(app, "intruder@example.com");

    const denied = await call(app, "DELETE", `/api/forms/${created.form.id}`, {
      cookie: intruderCookie,
    });
    expect(denied.status).toBe(403);

    const detail = await call(app, "GET", `/api/forms/${created.form.id}`, { cookie });
    expect(detail.status).toBe(200);
  });

  it("不存在的表单 404", async () => {
    const { app, cookie } = await boot();
    const missing = await call(app, "DELETE", "/api/forms/f_doesnotexist", { cookie });
    expect(missing.status).toBe(404);
  });
});

describe("POST /api/forms/:id/publish", () => {
  it("写指针 + 生成 slug，版本行不变", async () => {
    const { app, cookie } = await boot();
    const created = await createForm(app, cookie);

    const published = await call<PublishResponse>(app, "POST", `/api/forms/${created.form.id}/publish`, {
      body: { versionId: created.version.id },
      cookie,
    });
    expect(published.status).toBe(200);
    expect(published.json.slug).toMatch(/^[a-z0-9]{10}$/);

    const detailBefore = await call<FormDetailResponse>(app, "GET", `/api/forms/${created.form.id}`, {
      cookie,
    });
    expect(detailBefore.json.form.status).toBe("published");
    expect(detailBefore.json.form.publishedVersionId).toBe(created.version.id);
    expect(detailBefore.json.version.id).toBe(created.version.id);

    const selected = await call<FormDetailResponse>(
      app,
      "GET",
      `/api/forms/${created.form.id}?versionId=${encodeURIComponent(created.version.id)}`,
      { cookie },
    );
    expect(selected.status).toBe(200);
    expect(selected.json.version.id).toBe(created.version.id);

    const rowCount = app.db
      .prepare<[string], { c: number }>("SELECT COUNT(*) AS c FROM form_versions WHERE form_id = ?")
      .get(created.form.id);
    expect(rowCount?.c).toBe(1);
  });

  it("不属于该表单的 versionId → 400", async () => {
    const { app, cookie } = await boot();
    const created = await createForm(app, cookie);
    const response = await call(app, "POST", `/api/forms/${created.form.id}/publish`, {
      body: { versionId: "v_notmine" },
      cookie,
    });
    expect(response.status).toBe(400);
  });

  it("重复发布复用同一个 slug（学生的链接不失效）", async () => {
    const { app, cookie } = await boot();
    const created = await createForm(app, cookie);
    const first = await call<PublishResponse>(app, "POST", `/api/forms/${created.form.id}/publish`, {
      body: { versionId: created.version.id },
      cookie,
    });
    const second = await call<PublishResponse>(app, "POST", `/api/forms/${created.form.id}/publish`, {
      body: { versionId: created.version.id },
      cookie,
    });
    expect(second.json.slug).toBe(first.json.slug);
  });

  it("别人的表单不能发布（403）", async () => {
    const { app, cookie } = await boot();
    const created = await createForm(app, cookie);
    seedTeacher(app.db, "intruder@example.com");
    const intruderCookie = await login(app, "intruder@example.com");
    const response = await call(app, "POST", `/api/forms/${created.form.id}/publish`, {
      body: { versionId: created.version.id },
      cookie: intruderCookie,
    });
    expect(response.status).toBe(403);
  });

  it("没过整表门禁 → 400，message 里带错误码与路径（可诊断）", async () => {
    const { app, cookie } = await boot();
    // 形状合法（zod 过）但语义不自洽：quiz 声明了 kind 却没写 meta.totalScore → E_SCORE_SUM。
    const created = await call<CreateFormResponse>(app, "POST", "/api/forms", {
      body: {
        title: "门禁失败卷",
        kind: "quiz",
        schema: {
          meta: { version: 1, kind: "quiz", title: "门禁失败卷", objectives: [] },
          items: [
            {
              id: "q-one",
              type: "single",
              title: "题",
              required: true,
              score: 5,
              options: [
                { id: "op1", text: "A" },
                { id: "op2", text: "B" },
              ],
              answer: "op1",
            },
          ],
        },
      },
      cookie,
    });
    expect(created.status).toBe(201);
    const published = await call(app, "POST", `/api/forms/${created.json.form.id}/publish`, {
      body: { versionId: created.json.version.id },
      cookie,
    });
    expect(published.status).toBe(400);
    expect(published.json).toMatchObject({ ok: false, error: "bad_request" });
    // 错误码是稳定的，评审/前端可以按码写提示；路径要能直接定位到字段。
    expect(published.text).toContain("E_SCORE_SUM");
    expect(published.text).toContain("meta.totalScore");
    // 只列前 3 条：message 是提示，不是日志。
    expect((published.text.match(/E_[A-Z_]+@/g) ?? []).length).toBeLessThanOrEqual(3);
    // 发布失败不许留下 slug 或发布指针。
    const after = await call<FormDetailResponse>(app, "GET", `/api/forms/${created.json.form.id}`, {
      cookie,
    });
    expect(after.json.form.slug).toBeUndefined();
    expect(after.json.form.status).toBe("draft");
  });
});

/* ---------------------- 受限修改与撤销（省赛 R-03） ---------------------- */

describe("PATCH /api/forms/:id", () => {
  it("追加一个新草稿版本，草稿指针前进，已发布指针不动", async () => {
    const { app, cookie } = await boot();
    const created = await createForm(app, cookie);
    const formId = created.form.id;
    // 先发布一版：之后的改动不许影响学生手上的收集页（这条是 R-03 与 §3.5 的交界）。
    const published = await call<PublishResponse>(app, "POST", `/api/forms/${formId}/publish`, {
      body: { versionId: created.version.id },
      cookie,
    });
    expect(published.status).toBe(200);

    const patched = await call<PatchFormResponse>(app, "PATCH", `/api/forms/${formId}`, {
      body: {
        baseVersionId: created.version.id,
        ops: [{ op: "setScore", itemId: "q-single", score: 8 }],
        title: "判分测试卷（改）",
      },
      cookie,
    });
    expect(patched.status).toBe(200);
    expect(patched.json.version.n).toBe(2);
    expect(patched.json.version.source).toBe("patch");
    expect(patched.json.version.parentId).toBe(created.version.id);
    // 总分从 20 变 23（5→8），服务端算的，不是前端传的。
    expect(patched.json.schema.meta.totalScore).toBe(23);
    // 题号不数分节：fixture 第一项是分节，q-single 是第一道题。
    expect(patched.json.changes.map((change) => change.where)).toEqual(["第 1 题", "总分"]);
    expect(patched.json.form.title).toBe("判分测试卷（改）");
    expect(patched.json.form.draftVersionId).toBe(patched.json.version.id);
    // 发布指针没动，slug 也没变。
    expect(patched.json.form.publishedVersionId).toBe(created.version.id);
    expect(patched.json.form.slug).toBe(published.json.slug);
  });

  it("baseVersionId 过期 → 409（乐观锁，不静默覆盖别人的改动）", async () => {
    const { app, cookie } = await boot();
    const created = await createForm(app, cookie);
    const formId = created.form.id;
    const first = await call<PatchFormResponse>(app, "PATCH", `/api/forms/${formId}`, {
      body: { baseVersionId: created.version.id, ops: [{ op: "setStem", itemId: "q-single", title: "第一次改" }] },
      cookie,
    });
    expect(first.status).toBe(200);
    // 拿着旧版本 id 再改一次：界面上"看到的草稿"已经不是当前草稿了。
    const stale = await call(app, "PATCH", `/api/forms/${formId}`, {
      body: { baseVersionId: created.version.id, ops: [{ op: "setStem", itemId: "q-single", title: "第二次改" }] },
      cookie,
    });
    expect(stale.status).toBe(409);
    expect(stale.text).toContain("刷新");
  });

  it("非法 op 明细进 400 的 message（可诊断，不是一句「未通过校验」）", async () => {
    const { app, cookie } = await boot();
    const created = await createForm(app, cookie);
    const response = await call(app, "PATCH", `/api/forms/${created.form.id}`, {
      body: { baseVersionId: created.version.id, ops: [{ op: "setStem", itemId: "q-nope", title: "x" }] },
      cookie,
    });
    expect(response.status).toBe(400);
    expect(response.text).toContain("找不到这道题，请刷新后重试");
    expect(response.text).not.toContain("q-nope");
  });

  it("空改动不产生新版本（点一次保存不该多一版）", async () => {
    const { app, cookie } = await boot();
    const created = await createForm(app, cookie);
    const formId = created.form.id;
    const response = await call<PatchFormResponse>(app, "PATCH", `/api/forms/${formId}`, {
      body: { baseVersionId: created.version.id, ops: [{ op: "setScore", itemId: "q-single", score: 5 }] },
      cookie,
    });
    expect(response.status).toBe(200);
    expect(response.json.changes).toEqual([]);
    expect(response.json.version.id).toBe(created.version.id);
    const detail = await call<FormDetailResponse>(app, "GET", `/api/forms/${formId}`, { cookie });
    expect(detail.json.form.draftVersionId).toBe(created.version.id);
  });

  it("PATCH setAnswer 落成新版本，总分不变（改答案不是改分值）", async () => {
    const { app, cookie } = await boot();
    const created = await createForm(app, cookie);
    const formId = created.form.id;
    const patched = await call<PatchFormResponse>(app, "PATCH", `/api/forms/${formId}`, {
      body: {
        baseVersionId: created.version.id,
        ops: [{ op: "setAnswer", itemId: "q-single", answer: { type: "single", answer: "op2" } }],
      },
      cookie,
    });
    expect(patched.status).toBe(200);
    expect(patched.json.version.n).toBe(2);
    expect(patched.json.schema.meta.totalScore).toBe(20);
    const item = patched.json.schema.items.find((candidate) => candidate.id === "q-single");
    expect(item?.type).toBe("single");
    if (item?.type !== "single") return;
    expect(item.answer).toBe("op2");
    expect(patched.json.changes).toEqual([
      { op: "setAnswer", itemId: "q-single", where: "第 1 题 · 答案", before: "选项一", after: "选项二" },
    ]);
  });

  it("把答案指的选项删掉：草稿照存，但 issues 当场说明「还不能发布」", async () => {
    const { app, cookie } = await boot();
    const created = await createForm(app, cookie);
    const response = await call<PatchFormResponse>(app, "PATCH", `/api/forms/${created.form.id}`, {
      // 只留 a、b 两个选项，把正确项 c 删掉——单选题的 answer 立刻悬空。
      body: {
        baseVersionId: created.version.id,
        ops: [
          {
            op: "setOptions",
            itemId: "q-single",
            options: [
              { id: "a", text: "选项 A" },
              { id: "b", text: "选项 B" },
            ],
          },
        ],
      },
      cookie,
    });
    expect(response.status).toBe(200);
    expect(response.json.changes.length).toBe(1);
    expect(response.json.issues.length).toBeGreaterThan(0);
    expect(response.json.issues[0]?.code).toBe("E_ANSWER_NOT_IN_OPTIONS");
    expect(response.json.issues[0]?.path).toContain("items[");
  });

  it("别人的表单 403，未登录 401", async () => {
    const { app, cookie } = await boot();
    const created = await createForm(app, cookie);
    const anonymous = await call(app, "PATCH", `/api/forms/${created.form.id}`, {
      body: { baseVersionId: created.version.id, ops: [{ op: "setStem", itemId: "q-single", title: "x" }] },
    });
    expect(anonymous.status).toBe(401);

    seedTeacher(app.db, "other@example.com");
    const other = await login(app, "other@example.com");
    const forbidden = await call(app, "PATCH", `/api/forms/${created.form.id}`, {
      body: { baseVersionId: created.version.id, ops: [{ op: "setStem", itemId: "q-single", title: "x" }] },
      cookie: other,
    });
    expect(forbidden.status).toBe(403);
  });
});

describe("PATCH /api/forms/:id · 通用 JSON Patch", () => {
  it("RFC 6902 改题干与答案，落库仍生成受限 op 的 changes", async () => {
    const { app, cookie } = await boot();
    const created = await createForm(app, cookie);
    const response = await call<PatchFormResponse>(app, "PATCH", `/api/forms/${created.form.id}`, {
      body: {
        baseVersionId: created.version.id,
        jsonPatch: [
          { op: "replace", path: "/items/1/title", value: "JSON Patch 改的题干" },
          { op: "replace", path: "/items/1/answer", value: "b" },
        ],
      },
      cookie,
    });
    expect(response.status).toBe(200);
    expect(response.json.version.n).toBe(2);
    expect(response.json.version.source).toBe("patch");
    expect(response.json.changes.map((change) => change.op)).toEqual(["setStem", "setAnswer"]);
    expect(response.json.schema.items[1]?.title).toBe("JSON Patch 改的题干");
    const item = response.json.schema.items[1];
    expect(item?.type === "single" ? item.answer : null).toBe("b");
  });

  it("越界路径（meta / 题目数量）整包拒绝，不产生版本", async () => {
    const { app, cookie } = await boot();
    const created = await createForm(app, cookie);
    for (const jsonPatch of [
      [{ op: "replace", path: "/meta/title", value: "改标题" }],
      [{ op: "remove", path: "/items/1" }],
    ]) {
      const response = await call(app, "PATCH", `/api/forms/${created.form.id}`, {
        body: { baseVersionId: created.version.id, jsonPatch },
        cookie,
      });
      expect(response.status).toBe(400);
      expect(response.json).toMatchObject({ error: "bad_request" });
    }
    const detail = await call<FormDetailResponse>(app, "GET", `/api/forms/${created.form.id}`, { cookie });
    expect(detail.json.version.n).toBe(1);
  });

  it("test 失败时同样拒绝", async () => {
    const { app, cookie } = await boot();
    const created = await createForm(app, cookie);
    const response = await call(app, "PATCH", `/api/forms/${created.form.id}`, {
      body: {
        baseVersionId: created.version.id,
        jsonPatch: [{ op: "test", path: "/items/1/title", value: "不是这个" }],
      },
      cookie,
    });
    expect(response.status).toBe(400);
    expect(response.text).toContain("test 不成立");
  });
});

describe("POST /api/forms/:id/undo", () => {
  it("退回父版本；再退一步到 v1 后 undone=false 且不多造版本", async () => {
    const { app, cookie } = await boot();
    const created = await createForm(app, cookie);
    const formId = created.form.id;
    const patched = await call<PatchFormResponse>(app, "PATCH", `/api/forms/${formId}`, {
      body: { baseVersionId: created.version.id, ops: [{ op: "removeItem", itemId: "q-short" }] },
      cookie,
    });
    expect(patched.status).toBe(200);

    const undo1 = await call<UndoDraftResponse>(app, "POST", `/api/forms/${formId}/undo`, {
      body: { fromVersionId: patched.json.version.id },
      cookie,
    });
    expect(undo1.status).toBe(200);
    expect(undo1.json.undone).toBe(true);
    expect(undo1.json.version.id).toBe(created.version.id);
    expect(undo1.json.schema.items.map((item) => item.id)).toContain("q-short");

    // v1 没有父版本：回到最初，不是错误。
    const undo2 = await call<UndoDraftResponse>(app, "POST", `/api/forms/${formId}/undo`, {
      body: { fromVersionId: created.version.id },
      cookie,
    });
    expect(undo2.status).toBe(200);
    expect(undo2.json.undone).toBe(false);
    expect(undo2.json.version.id).toBe(created.version.id);
  });

  it("撤销后仍能继续改（指针退回去就是新的基准）", async () => {
    const { app, cookie } = await boot();
    const created = await createForm(app, cookie);
    const formId = created.form.id;
    const patched = await call<PatchFormResponse>(app, "PATCH", `/api/forms/${formId}`, {
      body: { baseVersionId: created.version.id, ops: [{ op: "setStem", itemId: "q-single", title: "改过" }] },
      cookie,
    });
    await call(app, "POST", `/api/forms/${formId}/undo`, {
      body: { fromVersionId: patched.json.version.id },
      cookie,
    });
    const again = await call<PatchFormResponse>(app, "PATCH", `/api/forms/${formId}`, {
      body: { baseVersionId: created.version.id, ops: [{ op: "setStem", itemId: "q-single", title: "换个说法" }] },
      cookie,
    });
    expect(again.status).toBe(200);
    // v1 → v2 → 撤销 → v3：版本行只增不改，n 不复用。
    expect(again.json.version.n).toBe(3);
    expect(again.json.version.parentId).toBe(created.version.id);
  });
});

describe("POST /api/forms/:id/redo", () => {
  it("撤销后能重做回同一版本；栈空后 redone=false", async () => {
    const { app, cookie } = await boot();
    const created = await createForm(app, cookie);
    const formId = created.form.id;
    const patched = await call<PatchFormResponse>(app, "PATCH", `/api/forms/${formId}`, {
      body: { baseVersionId: created.version.id, ops: [{ op: "setStem", itemId: "q-single", title: "改过" }] },
      cookie,
    });
    expect(patched.status).toBe(200);

    const undo = await call<UndoDraftResponse>(app, "POST", `/api/forms/${formId}/undo`, {
      body: { fromVersionId: patched.json.version.id },
      cookie,
    });
    expect(undo.json.undone).toBe(true);
    expect(undo.json.redoAvailable).toBe(true);
    expect(undo.json.version.id).toBe(created.version.id);

    const redo = await call<RedoDraftResponse>(app, "POST", `/api/forms/${formId}/redo`, {
      body: { fromVersionId: created.version.id },
      cookie,
    });
    expect(redo.status).toBe(200);
    expect(redo.json.redone).toBe(true);
    expect(redo.json.version.id).toBe(patched.json.version.id);
    expect(redo.json.schema.items[1]?.title).toBe("改过");
    expect(redo.json.redoAvailable).toBe(false);

    const again = await call<RedoDraftResponse>(app, "POST", `/api/forms/${formId}/redo`, {
      body: { fromVersionId: patched.json.version.id },
      cookie,
    });
    expect(again.json.redone).toBe(false);
    expect(again.json.version.id).toBe(patched.json.version.id);
  });

  it("撤销后又改：重做栈清空，旧分支不会被拨回来", async () => {
    const { app, cookie } = await boot();
    const created = await createForm(app, cookie);
    const formId = created.form.id;
    const first = await call<PatchFormResponse>(app, "PATCH", `/api/forms/${formId}`, {
      body: { baseVersionId: created.version.id, ops: [{ op: "setStem", itemId: "q-single", title: "第一次" }] },
      cookie,
    });
    await call(app, "POST", `/api/forms/${formId}/undo`, {
      body: { fromVersionId: first.json.version.id },
      cookie,
    });
    const second = await call<PatchFormResponse>(app, "PATCH", `/api/forms/${formId}`, {
      body: { baseVersionId: created.version.id, ops: [{ op: "setStem", itemId: "q-single", title: "第二次" }] },
      cookie,
    });
    expect(second.status).toBe(200);

    const redo = await call<RedoDraftResponse>(app, "POST", `/api/forms/${formId}/redo`, {
      body: { fromVersionId: second.json.version.id },
      cookie,
    });
    expect(redo.json.redone).toBe(false);
    expect(redo.json.version.id).toBe(second.json.version.id);
    const detail = await call<FormDetailResponse>(app, "GET", `/api/forms/${formId}`, { cookie });
    expect(detail.json.schema.items[1]?.title).toBe("第二次");
  });

  it("撤销后刷新详情，redoAvailable 仍为 true（栈在服务端）", async () => {
    const { app, cookie } = await boot();
    const created = await createForm(app, cookie);
    const formId = created.form.id;
    const patched = await call<PatchFormResponse>(app, "PATCH", `/api/forms/${formId}`, {
      body: { baseVersionId: created.version.id, ops: [{ op: "setStem", itemId: "q-single", title: "改过" }] },
      cookie,
    });
    await call(app, "POST", `/api/forms/${formId}/undo`, {
      body: { fromVersionId: patched.json.version.id },
      cookie,
    });
    const detail = await call<FormDetailResponse>(app, "GET", `/api/forms/${formId}`, { cookie });
    expect(detail.json.redoAvailable).toBe(true);
  });
});

describe("POST /api/forms · derivedFrom 派生关系（P46）", () => {
  it("创建派生卷时持久化 derivedFrom，并在建/列/详情/改稿响应中返回", async () => {
    const { app, cookie } = await boot();
    const source = await createForm(app, cookie);

    const derived = await call<CreateFormResponse>(app, "POST", "/api/forms", {
      body: {
        ...createFormBody("quiz"),
        title: "薄弱点巩固卷",
        derivedFrom: source.form.id,
      },
      cookie,
    });
    expect(derived.status).toBe(201);
    expect(derived.json.form.derivedFrom).toBe(source.form.id);

    const list = await call<ListFormsResponse>(app, "GET", "/api/forms", { cookie });
    expect(list.status).toBe(200);
    const derivedItem = list.json.forms.find((item) => item.id === derived.json.form.id);
    const sourceItem = list.json.forms.find((item) => item.id === source.form.id);
    expect(derivedItem?.derivedFrom).toBe(source.form.id);
    expect(sourceItem?.derivedFrom).toBeUndefined();

    const detail = await call<FormDetailResponse>(
      app,
      "GET",
      `/api/forms/${derived.json.form.id}`,
      { cookie },
    );
    expect(detail.status).toBe(200);
    expect(detail.json.form.derivedFrom).toBe(source.form.id);

    const patched = await call<PatchFormResponse>(
      app,
      "PATCH",
      `/api/forms/${derived.json.form.id}`,
      {
        body: {
          baseVersionId: derived.json.version.id,
          ops: [{ op: "setStem", itemId: "q-single", title: "巩固卷改题干" }],
        },
        cookie,
      },
    );
    expect(patched.status).toBe(200);
    expect(patched.json.form.derivedFrom).toBe(source.form.id);
  });

  it("原卷和版本必须同时匹配，不能混用另一卷的版本", async () => {
    const { app, cookie } = await boot();
    const source = await createForm(app, cookie);
    const other = await createForm(app, cookie);
    for (const extra of [
      { derivedFromVersionId: other.version.id },
      { derivedFrom: source.form.id, derivedFromVersionId: other.version.id },
    ]) {
      const result = await call(app, "POST", "/api/forms", { cookie, body: { ...createFormBody("quiz"), ...extra } });
      expect([400, 404]).toContain(result.status);
    }
    const list = await call<ListFormsResponse>(app, "GET", "/api/forms", { cookie });
    expect(list.json.forms).toHaveLength(2);
  });

  it("derivedFrom 指向他人表单返回 403，指向不存在或已删除表单返回 404", async () => {
    const { app, cookie } = await boot();
    const source = await createForm(app, cookie);

    seedTeacher(app.db, "other@example.com");
    const otherCookie = await login(app, "other@example.com");
    const forbidden = await call(app, "POST", "/api/forms", {
      body: { ...createFormBody("quiz"), derivedFrom: source.form.id },
      cookie: otherCookie,
    });
    expect(forbidden.status).toBe(403);
    expect(forbidden.json).toMatchObject({ ok: false, error: "forbidden" });

    const missing = await call(app, "POST", "/api/forms", {
      body: { ...createFormBody("quiz"), derivedFrom: "f_missing_source" },
      cookie,
    });
    expect(missing.status).toBe(404);
    expect(missing.json).toMatchObject({ ok: false, error: "not_found" });

    // 逻辑删除源表单后，也不能再基于它派生
    const deleted = await call(app, "DELETE", `/api/forms/${source.form.id}`, { cookie });
    expect(deleted.status).toBe(200);
    const fromDeleted = await call(app, "POST", "/api/forms", {
      body: { ...createFormBody("quiz"), derivedFrom: source.form.id },
      cookie,
    });
    expect(fromDeleted.status).toBe(404);
    expect(fromDeleted.json).toMatchObject({ ok: false, error: "not_found" });
  });
});
