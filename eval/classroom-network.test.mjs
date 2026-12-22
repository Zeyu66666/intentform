import { expect, it } from "vitest";
import { call, createPublishedQuiz, createTestEnv, login, seedTeacher, startTestServer } from "../server/src/testing/harness.ts";

it("同出口两卷同时交卷，名单成员互不争用配额，错误码和重复请求仍受限", async () => {
  const app = await startTestServer(createTestEnv({ RATE_SUBMIT_PER_MIN: "1" }));
  try {
    seedTeacher(app.db);
    const cookie = await login(app);
    const prepare = async () => {
      const quiz = await createPublishedQuiz(app, cookie);
      const base = "/api/forms/" + quiz.formId;
      const members = Array.from({ length: 36 }, (_, i) => "成员" + i);
      const roster = await call(app, "POST", base + "/roster", { cookie, body: { entries: members } });
      const settings = await call(app, "POST", base + "/settings", { cookie, body: {
        closesAt: new Date(Date.now() + 45000).toISOString(),
      } });
      expect(settings.status).toBe(200);
      const bodies = await Promise.all(roster.json.entries.map(async entry => ({
        slug: quiz.slug, formVersionId: quiz.versionId,
        submitToken: (await call(app, "GET", "/f/" + quiz.slug)).json.submitToken,
        rosterSubmitCode: entry.submitCode, answers: { "q-single": "op1" },
      })));
      return { base, bodies };
    };
    const [a, b] = await Promise.all([prepare(), prepare()]);
    const post = (body, ip = "192.0.2.1") =>
      call(app, "POST", "/api/submissions", { body, headers: { "x-forwarded-for": ip } });
    expect((await post({ ...a.bodies[0], rosterSubmitCode: "invalidA" })).status).toBe(400);
    expect((await post({ ...a.bodies[0], rosterSubmitCode: "invalidB" }, "192.0.2.2")).status).toBe(429);
    const responses = await Promise.all([...a.bodies, ...b.bodies].map(body => post(body)));
    expect(responses.filter(r => r.status === 201)).toHaveLength(72);
    for (const { base, bodies } of [a, b]) {
      const limited = await post(bodies[0]);
      expect(limited.status).toBe(429);
      expect(Number(limited.headers.get("retry-after"))).toBeGreaterThan(0);
      const board = await call(app, "GET", base + "/submissions", { cookie });
      expect(board.json.summary.count).toBe(36);
    }
    const anonymous = await createPublishedQuiz(app, cookie);
    const body = { slug: anonymous.slug, formVersionId: anonymous.versionId, answers: {} };
    expect((await post(body)).status).toBe(201);
    expect((await post(body, "192.0.2.3")).status).toBe(429);
  } finally {
    await app.close();
  }
});
