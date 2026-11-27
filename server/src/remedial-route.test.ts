/**
 * 薄弱点巩固卷蓝图路由测试（P46）。
 *
 * 重点覆盖：
 * 1. 基于聚合 `masteryMatrix` + 高频干扰项题干生成自洽巩固蓝图；
 * 2. **金丝雀隐私红线**：在简答与填空中提交唯一字符串 `CANARY_STUDENT_SECRET_991`，
 *    断言巩固卷蓝图响应体完全不包含该字符串；
 * 3. 鉴权、CSRF、跨版本隔离、未发布表单 404、问卷 422、非法载荷 400。
 */

import { afterEach, describe, expect, it } from "vitest";
import {
  API_PATHS,
  blueprintSchema,
  type CreateFormResponse,
  type RemedialBlueprintResponse,
  type SubmitResponse,
} from "@intentform/schema";
import { appendVersion, publishVersion } from "./db/forms.ts";
import { createFormBody, quizSchema } from "./testing/fixtures.ts";
import {
  call,
  createPublishedQuiz,
  login,
  seedTeacher,
  startTestServer,
  type PublishedQuiz,
  type TestServer,
} from "./testing/harness.ts";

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

async function submit(app: TestServer, quiz: PublishedQuiz, answers: Record<string, unknown>) {
  const response = await call<SubmitResponse>(app, "POST", "/api/submissions", {
    body: { slug: quiz.slug, formVersionId: quiz.versionId, answers },
  });
  expect(response.status).toBe(201);
  return response.json;
}

describe("POST /api/forms/:id/remedial-blueprint", () => {
  it("基于聚合掌握率与高频干扰项生成自洽巩固蓝图，且包含高频误选辨析线索", async () => {
    const { app, cookie, quiz } = await boot();
    // 两份提交都在单选误选 op2（选项二），形成明确高频干扰项
    await submit(app, quiz, {
      "q-single": "op2",
      "q-multi": ["op1"],
      "q-fill": ["2", "x"],
      "q-number": "3.14",
    });
    await submit(app, quiz, {
      "q-single": "op2",
      "q-multi": ["op1", "op2"],
      "q-fill": ["0", "x"],
      "q-number": "1.0",
    });

    const response = await call<RemedialBlueprintResponse>(
      app,
      "POST",
      API_PATHS.remedialBlueprint(quiz.formId),
      {
        body: {
          targets: [{ objectiveId: "kp-a", bloom: "remember" }],
          totalCount: 6,
        },
        cookie,
      },
    );
    expect(response.status).toBe(200);
    expect(response.json.ok).toBe(true);
    expect(response.json.versionId).toBe(quiz.versionId);
    expect(blueprintSchema.safeParse(response.json.blueprint).success).toBe(true);
    expect(response.json.blueprint.totalCount).toBe(6);
    expect(response.json.blueprint.kind).toBe("quiz");
    expect(response.json.blueprint.styleNotes).toContain("选项二");
    expect(response.json.requirement).toContain("选项二");
    expect(response.json.weakSummary).toContain("知识点 A");
  });

  it("金丝雀隐私测试：学生简答与填空原文 CANARY_STUDENT_SECRET_991 绝不泄露到蓝图响应", async () => {
    const { app, cookie, quiz } = await boot();
    const canary = "CANARY_STUDENT_SECRET_991";

    await submit(app, quiz, {
      "q-single": "op2",
      "q-multi": ["op2"],
      "q-fill": [canary, canary],
      "q-number": "0",
      "q-short": `学生私密作答 ${canary}`,
    });

    const response = await call<RemedialBlueprintResponse>(
      app,
      "POST",
      API_PATHS.remedialBlueprint(quiz.formId),
      {
        body: {
          targets: [
            { objectiveId: "kp-a", bloom: "apply" },
            { objectiveId: "kp-a", bloom: "remember" },
          ],
          totalCount: 6,
        },
        cookie,
      },
    );
    expect(response.status).toBe(200);
    expect(response.text).not.toContain(canary);
    expect(JSON.stringify(response.json)).not.toContain(canary);
  });

  it("严格按 versionId 隔离统计：v2 无提交时不会混入 v1 的高频错选", async () => {
    const { app, cookie, quiz } = await boot();
    await submit(app, quiz, { "q-single": "op2" });

    const v2 = appendVersion(app.db, {
      id: "v2_remedial",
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
    publishVersion(app.db, {
      teacherId: owner?.teacher_id ?? "",
      formId: quiz.formId,
      versionId: v2.id,
      slug: quiz.slug,
      updatedAt: new Date().toISOString(),
    });

    // 默认读 v2（无提交）
    const v2Res = await call<RemedialBlueprintResponse>(
      app,
      "POST",
      API_PATHS.remedialBlueprint(quiz.formId),
      {
        body: { targets: [{ objectiveId: "kp-a", bloom: "remember" }] },
        cookie,
      },
    );
    expect(v2Res.status).toBe(200);
    expect(v2Res.json.versionId).toBe(v2.id);
    expect(v2Res.json.blueprint.styleNotes).toContain("暂无数据");
    expect(v2Res.json.blueprint.styleNotes).not.toContain("选项二");

    // 显式指定 v1（有 1 份误选 op2）
    const v1Res = await call<RemedialBlueprintResponse>(
      app,
      "POST",
      API_PATHS.remedialBlueprint(quiz.formId),
      {
        body: {
          versionId: quiz.versionId,
          targets: [{ objectiveId: "kp-a", bloom: "remember" }],
        },
        cookie,
      },
    );
    expect(v1Res.status).toBe(200);
    expect(v1Res.json.versionId).toBe(quiz.versionId);
    expect(v1Res.json.blueprint.styleNotes).toContain("选项二");
  });

  it("未登录 401、越权 403、缺 CSRF 403、参数非法 400", async () => {
    const { app, cookie, quiz } = await boot();

    const anon = await call(app, "POST", API_PATHS.remedialBlueprint(quiz.formId), {
      body: { targets: [{ objectiveId: "kp-a" }] },
    });
    expect(anon.status).toBe(401);

    const noCsrf = await call(app, "POST", API_PATHS.remedialBlueprint(quiz.formId), {
      body: { targets: [{ objectiveId: "kp-a" }] },
      cookie,
      csrf: false,
    });
    expect(noCsrf.status).toBe(403);

    seedTeacher(app.db, "intruder@example.com");
    const intruderCookie = await login(app, "intruder@example.com");
    const forbidden = await call(app, "POST", API_PATHS.remedialBlueprint(quiz.formId), {
      body: { targets: [{ objectiveId: "kp-a" }] },
      cookie: intruderCookie,
    });
    expect(forbidden.status).toBe(403);

    const badBody = await call(app, "POST", API_PATHS.remedialBlueprint(quiz.formId), {
      body: { targets: [], totalCount: 6 },
      cookie,
    });
    expect(badBody.status).toBe(400);
  });

  it("未发布表单与未知版本回 404，问卷表单回 422", async () => {
    const { app, cookie, quiz } = await boot();

    const draft = await call<CreateFormResponse>(app, "POST", "/api/forms", {
      body: createFormBody("quiz"),
      cookie,
    });
    expect(draft.status).toBe(201);
    const unpubRes = await call(app, "POST", API_PATHS.remedialBlueprint(draft.json.form.id), {
      body: { targets: [{ objectiveId: "kp-a" }] },
      cookie,
    });
    expect(unpubRes.status).toBe(404);

    const badVersionRes = await call(app, "POST", API_PATHS.remedialBlueprint(quiz.formId), {
      body: { versionId: "v_nonexistent", targets: [{ objectiveId: "kp-a" }] },
      cookie,
    });
    expect(badVersionRes.status).toBe(404);

    const survey = await createPublishedQuiz(app, cookie, "survey");
    const surveyRes = await call(app, "POST", API_PATHS.remedialBlueprint(survey.formId), {
      body: { targets: [{ objectiveId: "kp-a" }] },
      cookie,
    });
    expect(surveyRes.status).toBe(422);
    expect(surveyRes.json).toMatchObject({ ok: false, error: "unprocessable" });
  });
});
