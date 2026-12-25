import { it, expect, vi } from "vitest";
import { call, createPublishedQuiz, login, seedTeacher, startTestServer, TEST_APP_ORIGIN } from "../server/src/testing/harness.ts";
import { issueSubmitToken } from "../server/src/submit-token.ts";
import { createFillApi } from "../web/src/api/fill.ts";
import { createHttpClient } from "../web/src/api/http.ts";

it("超过两小时保留作答，换发原尝试一次，重试或并发重投只能计一次", async () => {
  const app = await startTestServer();
  try {
    seedTeacher(app.db);
    const cookie = await login(app);
    const quiz = await createPublishedQuiz(app, cookie);
    const submitToken = issueSubmitToken(quiz.slug, app.env.sessionSecret, Date.now() - 7201000);
    const request = { slug: quiz.slug, formVersionId: quiz.versionId, submitToken, answers: {
      "q-single": "op1", "q-multi": ["op1", "op3"], "q-fill": ["2","x"], "q-number": "3.14",
    } };
    const sent = [];
    const api = createFillApi(createHttpClient({ fetchImpl: (path, init) => {
      sent.push(JSON.parse(init.body));
      return fetch(app.baseUrl + path, { ...init, headers: { ...init.headers, origin: TEST_APP_ORIGIN } });
    } }));
    const { json } = await call(app, "POST", "/api/submissions", { body: request });
    expect(json.renewedSubmitToken).toBeTruthy();
    expect(await api.submit(request)).toMatchObject({ ok: true, data: { score: 20 } });
    expect(sent).toHaveLength(2);
    expect(sent[1]).toEqual({ ...request, submitToken: sent[1].submitToken });
    expect(sent[1].submitToken).not.toBe(submitToken);
    for (const token of [submitToken, json.renewedSubmitToken]) {
      const replay = await api.submit({ ...request, submitToken: token });
      expect(replay.failure.code).toBe("duplicate_submission");
    }
    expect(sent).toHaveLength(4);
    expect(app.db.prepare("SELECT COUNT(*) AS n FROM submissions").get().n).toBe(1);
    const bad = await api.submit({ ...request, submitToken: "invalid" });
    expect(bad.failure.renewedSubmitToken).toBeUndefined();
    const old = await api.submit({ ...request, formVersionId: "old" });
    expect(old.failure.code).toBe("version_conflict");
    await call(app, "POST", "/api/forms/" + quiz.formId + "/settings", { cookie, body: { collectionClosed: true } });
    expect((await api.submit(request)).failure.code).toBe("collection_closed");
    expect(sent).toHaveLength(7);
  } finally {
    await app.close();
  }
});

it("网络异常不重发，重复换发最多重试一次", async () => {
  const req = { slug: "slug", submitToken: "nonce.1.sig", formVersionId: "v1", answers: {} };
  const offline = vi.fn().mockRejectedValue(new Error());
  await createFillApi(createHttpClient({ fetchImpl: offline })).submit(req);
  expect(offline).toHaveBeenCalledTimes(1);
  const expired = vi.fn(async () => Response.json({
    ok: false, error: "bad_request", message: "expired", renewedSubmitToken: "nonce.2.sig",
  }, { status: 400 }));
  await createFillApi(createHttpClient({ fetchImpl: expired })).submit(req);
  expect(expired).toHaveBeenCalledTimes(2);
});
