/**
 * 提交与判分：正常判分、版本冲突、未知字段、重复选项、超大体、响应形状。
 *
 * 最重要的两条用例：
 * - 「旧版页面提交 → 409」——老师改题后，学生手上的旧标签页不能悄悄把旧题答案
 *   混进新版本的看板；
 * - 「响应体只有四个键」——多一个 `correct` 字段就等于给了学生一个刷分探针。
 */

import { afterEach, describe, expect, it } from "vitest";
import {
  COLLECTION_CLOSED_MESSAGE,
  DUPLICATE_SUBMISSION_MESSAGE,
  LIMITS,
  VERSION_CONFLICT_MESSAGE,
  type FillViewResponse,
  type FormRosterResponse,
  type SubmitResponse,
} from "@intentform/schema";
import { appendVersion, findVersion, publishVersion } from "./db/forms.ts";
import { formSchema } from "@intentform/schema";
import { createFormBody, quizSchema } from "./testing/fixtures.ts";
import {
  call,
  createPublishedQuiz,
  login,
  seedTeacher,
  startTestServer,
  TEST_APP_ORIGIN,
  type PublishedQuiz,
  type TestServer,
} from "./testing/harness.ts";

const CORRECT_ANSWERS = {
  "q-single": "op1",
  "q-multi": ["op1", "op3"],
  "q-fill": ["2", "x"],
  "q-number": "3.14",
};

let server: TestServer | undefined;

async function boot(): Promise<{ app: TestServer; cookie: string; quiz: PublishedQuiz }> {
  server = await startTestServer();
  seedTeacher(server.db);
  const cookie = await login(server);
  const quiz = await createPublishedQuiz(server, cookie);
  return { app: server, cookie, quiz };
}

afterEach(async () => {
  await server?.close();
  server = undefined;
});

function submitBody(slug: string, versionId: string, answers: Record<string, unknown>) {
  return { slug, formVersionId: versionId, answers };
}

describe("POST /api/submissions", () => {
  it("全对得满分，响应只有 ok/submissionId/score/maxScore/pendingScore", async () => {
    const { app, quiz } = await boot();
    const response = await call<SubmitResponse>(app, "POST", "/api/submissions", {
      body: submitBody(quiz.slug, quiz.versionId, CORRECT_ANSWERS),
    });
    expect(response.status).toBe(201);
    expect(Object.keys(response.json).sort()).toEqual([
      "maxScore",
      "ok",
      "pendingScore",
      "score",
      "submissionId",
    ]);
    // 全卷自动判分：pendingScore 必须是 0，而不是"没这个字段"。
    expect(response.json).toMatchObject({ ok: true, score: 20, maxScore: 20, pendingScore: 0 });
    // 不回显学生答案、不告诉每题对错。
    expect(response.text).not.toContain("q-single");
    expect(response.text).not.toContain("op1");
  });

  it("学生端提交不需要登录（手机上没有账号），但缺少 CSRF 头会被拦", async () => {
    const { app, quiz } = await boot();
    const blocked = await call(app, "POST", "/api/submissions", {
      body: submitBody(quiz.slug, quiz.versionId, CORRECT_ANSWERS),
      csrf: false,
    });
    expect(blocked.status).toBe(403);
    const noOrigin = await call(app, "POST", "/api/submissions", {
      body: submitBody(quiz.slug, quiz.versionId, CORRECT_ANSWERS),
      origin: null,
    });
    expect(noOrigin.status).toBe(403);
    // 不带 cookie、带正确的 Origin 与自定义头 → 正常收卷。
    const ok = await call<SubmitResponse>(app, "POST", "/api/submissions", {
      body: submitBody(quiz.slug, quiz.versionId, CORRECT_ANSWERS),
    });
    expect(ok.status).toBe(201);
  });

  it("旧版本提交 → 409 version_conflict", async () => {
    const { app, cookie, quiz } = await boot();
    void cookie;
    // 造 v2 并发布，模拟「老师课后改了卷子」。
    const current = findVersion(app.db, quiz.formId, quiz.versionId);
    expect(current).toBeDefined();
    const v2 = appendVersion(app.db, {
      id: "v2_conflict",
      formId: quiz.formId,
      schemaJson: JSON.stringify(quizSchema()),
      source: "patch",
      parentId: quiz.versionId,
      promptVersion: "test",
      createdAt: new Date().toISOString(),
    });
    const owner = app.db
      .prepare<[string], { teacher_id: string }>("SELECT teacher_id FROM forms WHERE id = ?")
      .get(quiz.formId);
    expect(owner).toBeDefined();
    const published = publishVersion(app.db, {
      teacherId: owner?.teacher_id ?? "",
      formId: quiz.formId,
      versionId: v2.id,
      slug: quiz.slug,
      updatedAt: new Date().toISOString(),
    });
    expect(published).toBe(true);
    void cookie;

    const stale = await call(app, "POST", "/api/submissions", {
      body: submitBody(quiz.slug, quiz.versionId, CORRECT_ANSWERS),
    });
    expect(stale.status).toBe(409);
    expect(stale.json).toMatchObject({ ok: false, error: "version_conflict" });
    expect(stale.json).toMatchObject({ message: VERSION_CONFLICT_MESSAGE });

    const fresh = await call<SubmitResponse>(app, "POST", "/api/submissions", {
      body: submitBody(quiz.slug, v2.id, CORRECT_ANSWERS),
    });
    expect(fresh.status).toBe(201);
    expect(fresh.json.score).toBe(20);
  });

  it("未知字段 id → 400（改 DOM 加字段不能静默吞掉）", async () => {
    const { app, quiz } = await boot();
    const response = await call(app, "POST", "/api/submissions", {
      body: submitBody(quiz.slug, quiz.versionId, { ...CORRECT_ANSWERS, "q-evil": "x" }),
    });
    expect(response.status).toBe(400);
    expect(response.json).toMatchObject({ ok: false, error: "bad_request" });
  });

  it("多选重复选项 → 400", async () => {
    const { app, quiz } = await boot();
    const response = await call(app, "POST", "/api/submissions", {
      body: submitBody(quiz.slug, quiz.versionId, {
        ...CORRECT_ANSWERS,
        "q-multi": ["op1", "op1"],
      }),
    });
    expect(response.status).toBe(400);
  });

  it("未作答的必答题目得 0 分，但整份提交仍然留档", async () => {
    const { app, quiz } = await boot();
    const response = await call<SubmitResponse>(app, "POST", "/api/submissions", {
      body: submitBody(quiz.slug, quiz.versionId, { "q-single": "op1" }),
    });
    expect(response.status).toBe(201);
    expect(response.json).toMatchObject({ score: 5, maxScore: 20 });
    const count = app.db
      .prepare<[], { c: number }>("SELECT COUNT(*) AS c FROM submissions")
      .get();
    expect(count?.c).toBe(1);
  });

  it("超过 submissionMaxBytes 的请求体 → 413", async () => {
    const { app, quiz } = await boot();
    const huge = "x".repeat(LIMITS.submissionMaxBytes + 100);
    const response = await call(app, "POST", "/api/submissions", {
      rawBody: JSON.stringify(submitBody(quiz.slug, quiz.versionId, { "q-short": huge })),
    });
    expect(response.status).toBe(413);
    expect(response.json).toMatchObject({ ok: false, error: "payload_too_large" });
  });

  it("非法 JSON → 400 而不是 500", async () => {
    const { app } = await boot();
    const response = await call(app, "POST", "/api/submissions", { rawBody: "{not json" });
    expect(response.status).toBe(400);
  });

  it("不存在的 slug → 404", async () => {
    const { app, quiz } = await boot();
    const response = await call(app, "POST", "/api/submissions", {
      body: submitBody("zzzzzzzzzz", quiz.versionId, CORRECT_ANSWERS),
    });
    expect(response.status).toBe(404);
  });

  it("ip_hash 落库是摘要，不是明文 IP", async () => {
    const { app, quiz } = await boot();
    await call(app, "POST", "/api/submissions", {
      body: submitBody(quiz.slug, quiz.versionId, CORRECT_ANSWERS),
    });
    const row = app.db
      .prepare<[], { ip_hash: string }>("SELECT ip_hash FROM submissions LIMIT 1")
      .get();
    expect(row?.ip_hash).toMatch(/^[a-f0-9]{64}$/);
    expect(row?.ip_hash).not.toContain("127.0.0.1");
  });
});

describe("判分依据的版本", () => {
  it("只用提交携带版本的 schema：v2 改了答案，旧版提交按旧版判", async () => {
    const { app, quiz } = await boot();
    const modified = quizSchema();
    const items = modified.items.map((item) =>
      item.id === "q-single" ? { ...item, answer: "op2" } : item,
    );
    const v2Schema = formSchema.parse({ ...modified, items });
    const v2 = appendVersion(app.db, {
      id: "v2_grading",
      formId: quiz.formId,
      schemaJson: JSON.stringify(v2Schema),
      source: "patch",
      parentId: quiz.versionId,
      promptVersion: "test",
      createdAt: new Date().toISOString(),
    });
    const owner = app.db
      .prepare<[string], { teacher_id: string }>("SELECT teacher_id FROM forms WHERE id = ?")
      .get(quiz.formId);
    publishVersion(app.db, {
      teacherId: owner?.teacher_id ?? "",
      formId: quiz.formId,
      versionId: v2.id,
      slug: quiz.slug,
      updatedAt: new Date().toISOString(),
    });
    // 带了 v2 的版本号但用旧答案（op1）→ 应该是 15 分而不是 20。
    const response = await call<SubmitResponse>(app, "POST", "/api/submissions", {
      body: submitBody(quiz.slug, v2.id, CORRECT_ANSWERS),
    });
    expect(response.status).toBe(201);
    expect(response.json.score).toBe(15);
  });

  it("建表单的请求体本身就是合法的 createFormBody", async () => {
    // 顺手钉住 fixture 与契约一致（防止改 fixture 时忘了改 createFormBody）。
    const body = createFormBody("quiz");
    expect(body["kind"]).toBe("quiz");
  });
});

describe("提交成功的响应语义", () => {
  it("201 带 Location 指向该表单的提交列表，且响应体不多一个字段", async () => {
    const { app, quiz } = await boot();
    const response = await fetch(`${app.baseUrl}/api/submissions`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: TEST_APP_ORIGIN,
        "x-intentform-csrf": "1",
      },
      body: JSON.stringify(submitBody(quiz.slug, quiz.versionId, CORRECT_ANSWERS)),
    });
    expect(response.status).toBe(201);
    // 契约里没有「按 id 读单条提交」的接口，所以 Location 指向集合而不是 `/api/submissions/<id>`。
    expect(response.headers.get("location")).toBe(`/api/forms/${quiz.formId}/submissions`);
    const body = (await response.json()) as Record<string, unknown>;
    expect(Object.keys(body).sort()).toEqual([
      "maxScore",
      "ok",
      "pendingScore",
      "score",
      "submissionId",
    ]);
  });

  it("形状不合法时回中文 400，不把 zod 的英文原文抛给前端", async () => {
    const { app } = await boot();
    const response = await call(app, "POST", "/api/submissions", {
      body: { slug: "", formVersionId: "", answers: {} },
    });
    expect(response.status).toBe(400);
    expect(response.json).toMatchObject({ ok: false, error: "bad_request" });
    expect(response.text).not.toMatch(/String must|Required|Too small/);
  });
});

describe("P47 课堂交付：收卷控制、一次性令牌防重放与轻量名单校验", () => {
  it("手动收卷与过截止时间均返回 403 collection_closed", async () => {
    const { app, cookie, quiz } = await boot();

    await call(app, "POST", `/api/forms/${quiz.formId}/settings`, {
      body: { showAnswersAfterSubmit: false, collectionClosed: true },
      cookie,
    });
    const manualClosed = await call(app, "POST", "/api/submissions", {
      body: submitBody(quiz.slug, quiz.versionId, CORRECT_ANSWERS),
    });
    expect(manualClosed.status).toBe(403);
    expect(manualClosed.json).toEqual({
      ok: false,
      error: "collection_closed",
      message: COLLECTION_CLOSED_MESSAGE,
    });

    // 关闭手动收卷但设置已过期的截止时间 -> 仍返回 403 collection_closed
    await call(app, "POST", `/api/forms/${quiz.formId}/settings`, {
      body: {
        showAnswersAfterSubmit: false,
        collectionClosed: false,
        closesAt: "2020-01-01T00:00:00.000Z",
      },
      cookie,
    });
    const deadlineClosed = await call(app, "POST", "/api/submissions", {
      body: submitBody(quiz.slug, quiz.versionId, CORRECT_ANSWERS),
    });
    expect(deadlineClosed.status).toBe(403);
    expect(deadlineClosed.json).toMatchObject({
      ok: false,
      error: "collection_closed",
    });

    // 清空截止时间后恢复可提交
    await call(app, "POST", `/api/forms/${quiz.formId}/settings`, {
      body: { showAnswersAfterSubmit: false, collectionClosed: false, closesAt: null },
      cookie,
    });
    const reopened = await call<SubmitResponse>(app, "POST", "/api/submissions", {
      body: submitBody(quiz.slug, quiz.versionId, CORRECT_ANSWERS),
    });
    expect(reopened.status).toBe(201);
  });

  it("submitToken 单次消费防重放：首次 201，重放 409 duplicate_submission，伪造令牌 400", async () => {
    const { app, quiz } = await boot();
    const fill = await call<FillViewResponse>(app, "GET", `/f/${quiz.slug}`);
    const token = fill.json.submitToken;
    expect(token).toBeDefined();

    const first = await call<SubmitResponse>(app, "POST", "/api/submissions", {
      body: { ...submitBody(quiz.slug, quiz.versionId, CORRECT_ANSWERS), submitToken: token },
    });
    expect(first.status).toBe(201);
    expect(Object.keys(first.json).sort()).toEqual([
      "maxScore",
      "ok",
      "pendingScore",
      "score",
      "submissionId",
    ]);

    const replay = await call(app, "POST", "/api/submissions", {
      body: { ...submitBody(quiz.slug, quiz.versionId, CORRECT_ANSWERS), submitToken: token },
    });
    expect(replay.status).toBe(409);
    expect(replay.json).toEqual({
      ok: false,
      error: "duplicate_submission",
      message: DUPLICATE_SUBMISSION_MESSAGE,
    });

    const forged = await call(app, "POST", "/api/submissions", {
      body: {
        ...submitBody(quiz.slug, quiz.versionId, CORRECT_ANSWERS),
        submitToken: "00000000000000000000000000000000.9999999999.ffffffff",
      },
    });
    expect(forged.status).toBe(400);
    expect(forged.json).toMatchObject({ ok: false, error: "bad_request" });
  });

  it("启用轻量名单后校验身份且不回显非法输入；默认禁重交，开启重交后可刷新令牌再交", async () => {
    const { app, cookie, quiz } = await boot();
    const rosterRes = await call<FormRosterResponse>(
      app,
      "POST",
      `/api/forms/${quiz.formId}/roster`,
      { body: { text: "张三\n李四" }, cookie },
    );
    const zhang = rosterRes.json.entries[0];
    const li = rosterRes.json.entries[1];
    expect(zhang).toBeDefined();
    expect(li).toBeDefined();

    // 缺少名单身份 -> 400
    const missingIdentity = await call(app, "POST", "/api/submissions", {
      body: submitBody(quiz.slug, quiz.versionId, CORRECT_ANSWERS),
    });
    expect(missingIdentity.status).toBe(400);

    // 不在名单中 -> 400 且绝不回显输入姓名
    const unknownName = await call(app, "POST", "/api/submissions", {
      body: {
        ...submitBody(quiz.slug, quiz.versionId, CORRECT_ANSWERS),
        rosterLabel: "陌生人SecretName",
      },
    });
    expect(unknownName.status).toBe(400);
    expect(unknownName.text).not.toContain("陌生人SecretName");
    expect(unknownName.json).toMatchObject({
      ok: false,
      error: "bad_request",
      message: "该成员不在当前名单中，请核对后重试",
    });

    // rosterEntryId 与 rosterLabel 不指向同一人 -> 400
    const mismatched = await call(app, "POST", "/api/submissions", {
      body: {
        ...submitBody(quiz.slug, quiz.versionId, CORRECT_ANSWERS),
        rosterEntryId: zhang?.id,
        rosterLabel: li?.label,
      },
    });
    expect(mismatched.status).toBe(400);

    // 正常提交（使用归一化姓名匹配）
    const fill1 = await call<FillViewResponse>(app, "GET", `/f/${quiz.slug}`);
    const first = await call<SubmitResponse>(app, "POST", "/api/submissions", {
      body: {
        ...submitBody(quiz.slug, quiz.versionId, { "q-single": "op1" }),
        submitToken: fill1.json.submitToken,
        rosterLabel: "  张三  ",
      },
    });
    expect(first.status).toBe(201);

    // 未开启重交，即使刷新页面换新 token 也拦截同一成员重交（且不误消费新 token）
    const fill2 = await call<FillViewResponse>(app, "GET", `/f/${quiz.slug}`);
    const blockedResubmit = await call(app, "POST", "/api/submissions", {
      body: {
        ...submitBody(quiz.slug, quiz.versionId, CORRECT_ANSWERS),
        submitToken: fill2.json.submitToken,
        rosterEntryId: zhang?.id,
      },
    });
    expect(blockedResubmit.status).toBe(409);
    expect(blockedResubmit.json).toMatchObject({
      ok: false,
      error: "duplicate_submission",
    });

    // 同一份未被误消费的 fill2 token 给李四提交应能正常成功
    const liOk = await call<SubmitResponse>(app, "POST", "/api/submissions", {
      body: {
        ...submitBody(quiz.slug, quiz.versionId, CORRECT_ANSWERS),
        submitToken: fill2.json.submitToken,
        rosterEntryId: li?.id,
      },
    });
    expect(liOk.status).toBe(201);

    // 教师开启重交后，张三刷新令牌可重交
    await call(app, "POST", `/api/forms/${quiz.formId}/settings`, {
      body: { showAnswersAfterSubmit: false, rosterAllowResubmit: true },
      cookie,
    });
    const fill3 = await call<FillViewResponse>(app, "GET", `/f/${quiz.slug}`);
    const secondZhang = await call<SubmitResponse>(app, "POST", "/api/submissions", {
      body: {
        ...submitBody(quiz.slug, quiz.versionId, CORRECT_ANSWERS),
        submitToken: fill3.json.submitToken,
        rosterEntryId: zhang?.id,
      },
    });
    expect(secondZhang.status).toBe(201);
  });
});
