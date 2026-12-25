/**
 * 表单轻量名单路由测试（P47 N-10）：
 * - GET / POST /api/forms/:id/roster 鉴权与归属校验
 * - 文本与数组两种导入方式、归一化去重、重导入复用已有条目 id
 * - 隐私红线：超限或非法输入报错不回显学生姓名
 */

import { afterEach, describe, expect, it } from "vitest";
import type { FormRosterResponse } from "@intentform/schema";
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

describe("GET / POST /api/forms/:id/roster", () => {
  it("已交成员不能删除后重建。调整顺序、增删未交成员不影响成绩与 CSV", async () => {
    const { app, cookie, quiz } = await boot();
    const base = `/api/forms/${quiz.formId}`;
    const roster = (entries: string[]) =>
      call<FormRosterResponse>(app, "POST", base + "/roster", { cookie, body: { entries } });
    const original = await roster(["成员甲", "成员乙"]);
    const member = original.json.entries[0];
    const submit = async () => {
      const fill = await call<{ submitToken: string }>(app, "GET", "/f/" + quiz.slug);
      return call(app, "POST", "/api/submissions", { body: {
        slug: quiz.slug, formVersionId: quiz.versionId, submitToken: fill.json.submitToken,
        answers: { "q-single": "op1" }, rosterSubmitCode: member?.submitCode,
      } });
    };
    expect((await submit()).status).toBe(201);
    const csv = () => call(app, "GET", base + "/submissions.csv", { cookie });
    const before = await csv();
    for (const entries of [["成员乙"], ["成员丙"], []]) {
      const rejected = await roster(entries);
      expect(rejected.status).toBe(400);
      expect(rejected.text).not.toContain("成员甲");
      expect((await call(app, "GET", base + "/roster", { cookie })).json).toEqual(original.json);
    }
    expect((await roster(["成员丙", "成员甲"])).json.entries[1]).toEqual(member);
    expect((await submit()).status).toBe(409);
    expect((await csv()).text).toBe(before.text);
    const board = await call(app, "GET", base + "/submissions", { cookie });
    expect(board.json).toMatchObject({ summary: { count: 1, avgScore: 5 }, rosterStatus: { submittedCount: 1 } });
  });
  it("默认名单为空；支持文本导入去重并保序，再次导入复用已有成员 id", async () => {
    const { app, cookie, quiz } = await boot();

    const initial = await call<FormRosterResponse>(
      app,
      "GET",
      `/api/forms/${quiz.formId}/roster`,
      { cookie },
    );
    expect(initial.status).toBe(200);
    expect(initial.json).toEqual({ ok: true, entries: [], allowResubmit: false });

    const saved = await call<FormRosterResponse>(
      app,
      "POST",
      `/api/forms/${quiz.formId}/roster`,
      {
        body: { text: "张三，李四\n  张三  ; Alice\talice, 王五" },
        cookie,
      },
    );
    expect(saved.status).toBe(200);
    expect(saved.json.entries.map((entry) => entry.label)).toEqual([
      "张三",
      "李四",
      "Alice",
      "王五",
    ]);
    const aliceId = saved.json.entries.find((e) => e.label === "Alice")?.id;
    const zhangId = saved.json.entries.find((e) => e.label === "张三")?.id;
    expect(aliceId).toMatch(/^rst_[0-9a-f]{16}$/);
    expect(zhangId).toMatch(/^rst_[0-9a-f]{16}$/);

    // 调整顺序、删掉李四、新增赵六、大小写变化 ALICE -> 已有成员复用原 id
    const updated = await call<FormRosterResponse>(
      app,
      "POST",
      `/api/forms/${quiz.formId}/roster`,
      {
        body: { entries: ["ALICE", "赵六", "张三"] },
        cookie,
      },
    );
    expect(updated.status).toBe(200);
    expect(updated.json.entries.map((entry) => entry.label)).toEqual(["ALICE", "赵六", "张三"]);
    expect(updated.json.entries[0]?.id).toBe(aliceId);
    expect(updated.json.entries[2]?.id).toBe(zhangId);
    expect(updated.json.entries[1]?.id).not.toBe(aliceId);
    expect(updated.json.entries[1]?.id).not.toBe(zhangId);

    // 清空名单
    const cleared = await call<FormRosterResponse>(
      app,
      "POST",
      `/api/forms/${quiz.formId}/roster`,
      {
        body: { text: "   \n  " },
        cookie,
      },
    );
    expect(cleared.status).toBe(200);
    expect(cleared.json.entries).toEqual([]);
  });

  it("未登录 401，非本人表单 403，非法请求体与超长姓名 400 且不回显姓名", async () => {
    const { app, cookie, quiz } = await boot();

    const anon = await call(app, "GET", `/api/forms/${quiz.formId}/roster`);
    expect(anon.status).toBe(401);

    seedTeacher(app.db, "other@example.com");
    const otherCookie = await login(app, "other@example.com");
    const forbiddenGet = await call(app, "GET", `/api/forms/${quiz.formId}/roster`, {
      cookie: otherCookie,
    });
    expect(forbiddenGet.status).toBe(403);
    const forbiddenPost = await call(app, "POST", `/api/forms/${quiz.formId}/roster`, {
      body: { text: "张三" },
      cookie: otherCookie,
    });
    expect(forbiddenPost.status).toBe(403);

    const tooLongSecretName = `隐私姓名_${"甲".repeat(80)}`;
    const tooLong = await call(app, "POST", `/api/forms/${quiz.formId}/roster`, {
      body: { text: tooLongSecretName },
      cookie,
    });
    expect(tooLong.status).toBe(400);
    expect(tooLong.text).not.toContain("隐私姓名_");
    expect(tooLong.text).toContain("64");

    const invalidShape = await call(app, "POST", `/api/forms/${quiz.formId}/roster`, {
      body: { text: "张三", entries: ["张三"] },
      cookie,
    });
    expect(invalidShape.status).toBe(400);
  });
});
