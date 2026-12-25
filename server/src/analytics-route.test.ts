/**
 * 看板与 CSV。
 *
 * 三条硬规则在这里被钉住：
 * 1. 缺省看当前发布版；`?versionId=` 切历史版；**跨版本不合并**（v2 的看板看不到 v1 的提交）；
 * 2. `count === 0` 时 `avgScore` 是 `null`；
 * 3. CSV 表头 = 四列固定 + 字段 id，**没有 answer 列**，单元格按 RFC 4180 转义。
 */

import { afterEach, describe, expect, it } from "vitest";
import {
  BLOOM_LEVELS,
  CSV_BASE_COLUMNS,
  formSchema,
  type CreateFormResponse,
  type FillViewResponse,
  type FormRosterResponse,
  type PublishResponse,
  type SubmissionsResponse,
  type SubmitResponse,
} from "@intentform/schema";
import { appendVersion, publishVersion } from "./db/forms.ts";
import { quizSchema, scoredShortQuizSchema } from "./testing/fixtures.ts";
import {
  call,
  createPublishedQuiz,
  login,
  seedTeacher,
  startTestServer,
  type PublishedQuiz,
  type TestServer,
} from "./testing/harness.ts";

const ANSWERS = {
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

async function submit(app: TestServer, quiz: PublishedQuiz, answers: Record<string, unknown>) {
  const response = await call<SubmitResponse>(app, "POST", "/api/submissions", {
    body: { slug: quiz.slug, formVersionId: quiz.versionId, answers },
  });
  expect(response.status).toBe(201);
  return response.json;
}

describe("GET /api/forms/:id/submissions", () => {
  it("看板列出旧版待批入口，按原快照批完不污染新版", async () => {
    const { app, cookie } = await boot();
    const quiz = await createPublishedQuiz(app, cookie, "quiz", scoredShortQuizSchema());
    const old = await submit(app, quiz, { ...ANSWERS, "q-short": "旧版答卷" });
    const base = "/api/forms/" + quiz.formId;
    const change = await call<{ version: { id: string } }>(app, "PATCH", base, {
      cookie, body: { baseVersionId: quiz.versionId, ops: [{ op: "setScore", itemId: "q-short", score: 1 }] },
    });
    const versionId = change.json.version.id;
    expect((await call(app, "POST", base + "/publish", { cookie, body: { versionId } })).status).toBe(200);
    const board = (query = "") => call<SubmissionsResponse>(app, "GET", base + "/submissions" + query, { cookie });
    const current = (await board()).json;
    expect(current.versions).toEqual([
      { id: versionId, n: 2, published: true }, { id: quiz.versionId, n: 1, published: false },
    ]);
    expect(current.summary).toMatchObject({ count: 0, pendingCount: 0 });
    const query = "?versionId=" + quiz.versionId;
    expect((await board(query)).json.summary.pendingCount).toBe(1);
    const grade = await call(app, "POST", base + "/submissions/" + old.submissionId + "/grades", {
      cookie, body: { itemId: "q-short", score: 4 },
    });
    expect(grade.status).toBe(200);
    expect((await board(query)).json.summary).toMatchObject({ count: 1, pendingCount: 0, avgScore: 24 });
    expect((await board()).json.summary).toEqual(current.summary);
  });
  it("缺省看当前发布版：条数、平均分、满分都对", async () => {
    const { app, cookie, quiz } = await boot();
    await submit(app, quiz, ANSWERS); // 20 分
    await submit(app, quiz, { "q-single": "op1" }); // 5 分
    const response = await call<SubmissionsResponse>(
      app,
      "GET",
      `/api/forms/${quiz.formId}/submissions`,
      { cookie },
    );
    expect(response.status).toBe(200);
    expect(response.json.summary).toMatchObject({
      versionId: quiz.versionId,
      versionN: 1,
      count: 2,
      avgScore: 12.5,
      maxScore: 20,
    });
    expect(response.json.rows).toHaveLength(2);
    expect(response.json.coverageMatrix).toEqual({
      blooms: ["remember", "understand", "apply", "analyze", "evaluate", "create"],
      rows: [
        {
          objectiveId: "kp-a",
          objectiveName: "知识点 A",
          counts: { remember: 1, understand: 1, apply: 2, analyze: 0, evaluate: 0, create: 0 },
        },
      ],
    });
    // 行的键集合就是契约本身：**教师的看板可以看答案**（那是批改的前提），
    // 但键必须逐个点名——多出来的键（比如 `answer`、`knowledgePoint`）是回归。
    expect(Object.keys(response.json.rows[0] ?? {}).sort()).toEqual([
      "answers",
      "createdAt",
      "manualScores",
      "maxScore",
      "pendingScore",
      "score",
      "submissionId",
    ]);
  });

  it("还没有提交时 avgScore 是 null（不是 0）", async () => {
    const { app, cookie, quiz } = await boot();
    const response = await call<SubmissionsResponse>(
      app,
      "GET",
      `/api/forms/${quiz.formId}/submissions`,
      { cookie },
    );
    expect(response.json.summary.count).toBe(0);
    expect(response.json.summary.avgScore).toBeNull();
    expect(response.json.coverageMatrix.rows).toHaveLength(1);
    expect(Object.values(response.json.coverageMatrix.rows[0]?.counts ?? {})).toEqual([
      1,
      1,
      2,
      0,
      0,
      0,
    ]);
  });

  it("跨版本不合并：v2 的看板看不到 v1 的提交", async () => {
    const { app, cookie, quiz } = await boot();
    await submit(app, quiz, ANSWERS);
    const v2 = appendVersion(app.db, {
      id: "v2_analytics",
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

    const current = await call<SubmissionsResponse>(
      app,
      "GET",
      `/api/forms/${quiz.formId}/submissions`,
      { cookie },
    );
    expect(current.json.summary.versionId).toBe(v2.id);
    expect(current.json.summary.count).toBe(0);
    expect(current.json.summary.avgScore).toBeNull();
    // 逐题统计也按版本走（R-04）：v2 没有提交，rate 必须是 null 而不是 0。
    expect(current.json.itemStats.map((stat) => stat.rate)).toEqual([null, null, null, null]);

    const historical = await call<SubmissionsResponse>(
      app,
      "GET",
      `/api/forms/${quiz.formId}/submissions?versionId=${quiz.versionId}`,
      { cookie },
    );
    expect(historical.json.summary.versionId).toBe(quiz.versionId);
    expect(historical.json.summary.count).toBe(1);
    expect(historical.json.summary.avgScore).toBe(20);
    const csv = "/api/forms/" + quiz.formId + "/submissions.csv?format=teacher";
    const recentExport = await call(app, "GET", csv, { cookie });
    const previousExport = await call(app, "GET", csv + "&versionId=" + quiz.versionId, { cookie });
    expect(previousExport.status).toBe(200);
    expect(recentExport.text.trim().split("\r\n")).toHaveLength(1);
    expect(previousExport.text.trim().split("\r\n")).toHaveLength(2);
    expect(historical.json.itemStats.map((stat) => stat.rate)).toEqual([1, 1, 1, 1]);
  });

  it("未登录 401，别人的表单 403", async () => {
    const { app, cookie, quiz } = await boot();
    const anonymous = await call(app, "GET", `/api/forms/${quiz.formId}/submissions`);
    expect(anonymous.status).toBe(401);

    seedTeacher(app.db, "intruder@example.com");
    const intruder = await login(app, "intruder@example.com");
    const forbidden = await call(app, "GET", `/api/forms/${quiz.formId}/submissions`, {
      cookie: intruder,
    });
    expect(forbidden.status).toBe(403);
    void cookie;
  });

  it("未发布的表单没有看板（404，而不是编一个空版本）", async () => {
    const { app, cookie } = await boot();
    const created = await call<{ form: { id: string } }>(app, "POST", "/api/forms", {
      body: { title: "草稿卷", kind: "survey", schema: { meta: { version: 1, kind: "survey", title: "草稿卷", objectives: [] }, items: [] } },
      cookie,
    });
    const response = await call(app, "GET", `/api/forms/${created.json.form.id}/submissions`, {
      cookie,
    });
    expect(response.status).toBe(404);
  });
});

describe("GET /api/forms/:id/submissions.csv", () => {
  it("教师下载使用中文列名与实际作答，题号跳过分节，保留原始导出", async () => {
    const { app, cookie, quiz } = await boot();
    await submit(app, quiz, { ...ANSWERS, "q-single": "op2", "q-short": "=1+2" });
    const url = `/api/forms/${quiz.formId}/submissions.csv`;
    const readable = await call(app, "GET", `${url}?format=teacher`, { cookie });
    expect(readable.status).toBe(200);
    const [header, row] = readable.text.split("\r\n");
    expect(header).toContain("序号,提交时间（北京时间）,已得分,满分,待批改分值,第 1 题 · 单选");
    expect(row).toMatch(/^1,\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2},15,20,0,B\. 选项二,/u);
    expect(row).toContain("A. 选项一、C. 选项三");
    expect(row).toContain("'=1+2");
    expect(readable.text).not.toMatch(/q-single|op1|因为 A|submission_id|第一大题/u);
    const raw = await call(app, "GET", url, { cookie });
    expect(raw.text).toContain("q-single");
    expect(raw.text).toContain("op2");
  });


  it("表头是四列固定 + 字段 id，且没有 answer 列", async () => {
    const { app, cookie, quiz } = await boot();
    await submit(app, quiz, ANSWERS);
    const response = await call(app, "GET", `/api/forms/${quiz.formId}/submissions.csv`, {
      cookie,
    });
    expect(response.status).toBe(200);
    expect(response.contentType).toBe("text/csv; charset=utf-8");
    const header = response.text.split("\r\n")[0] ?? "";
    const columns = header.split(",");
    expect(columns.slice(0, 4)).toEqual([...CSV_BASE_COLUMNS]);
    expect(columns).toEqual([
      ...CSV_BASE_COLUMNS,
      "q-single",
      "q-multi",
      "q-fill",
      "q-number",
      "q-short",
    ]);
    expect(header).not.toContain("answer");
    // 数据行里也必须没有答案文本。
    expect(response.text).not.toContain('"answer"');
  });

  it("多选答案用 | 连接，含逗号/引号/换行的单元格被正确转义", async () => {
    const { app, cookie, quiz } = await boot();
    const nasty = 'a,b"c\nd';
    await call(app, "POST", "/api/submissions", {
      body: {
        slug: quiz.slug,
        formVersionId: quiz.versionId,
        answers: { ...ANSWERS, "q-short": nasty },
      },
    });
    const response = await call(app, "GET", `/api/forms/${quiz.formId}/submissions.csv`, {
      cookie,
    });
    const lines = response.text.split("\r\n");
    expect(lines[0]).toContain("q-multi");
    const body = lines.slice(1).join("\r\n");
    // 引号加倍、整格加引号：`"a,b""c\nd"`。
    expect(body).toContain('"a,b""c\nd"');
    // 多选两个选项用竖线连接。
    expect(body).toContain("op1|op3");
  });

  it("未登录 401", async () => {
    const { app, quiz } = await boot();
    const response = await call(app, "GET", `/api/forms/${quiz.formId}/submissions.csv`);
    expect(response.status).toBe(401);
  });
  it("survey 看板只返回回收统计，不返回均分语义或 0/0 占位", async () => {
    const { app, cookie } = await boot();
    const survey = await createPublishedQuiz(app, cookie, "survey");
    const before = await call<SubmissionsResponse>(
      app,
      "GET",
      `/api/forms/${survey.formId}/submissions`,
      { cookie },
    );
    expect(before.json.summary.kind).toBe("survey");
    expect(before.json.summary.count).toBe(0);
    expect(before.json.collectionStats).toEqual([
      { itemId: "s-short", title: "收获", type: "short", total: 0, answered: 0, rate: null },
      {
        itemId: "s-scale",
        title: "作业量",
        type: "scale",
        total: 0,
        answered: 0,
        rate: null,
        options: [1, 2, 3, 4, 5].map((value) => ({
          optionId: String(value),
          label: String(value),
          count: 0,
          rate: null,
        })),
      },
    ]);
    expect(before.json.itemStats).toEqual([]);

    await call(app, "POST", "/api/submissions", {
      body: {
        slug: survey.slug,
        formVersionId: survey.versionId,
        answers: { "s-short": "还行", "s-scale": "3" },
      },
    });
    const after = await call<SubmissionsResponse>(
      app,
      "GET",
      `/api/forms/${survey.formId}/submissions`,
      { cookie },
    );
    expect(after.json.summary).toMatchObject({ kind: "survey", count: 1, avgScore: 0, maxScore: 0 });
    expect(after.json.collectionStats).toEqual([
      { itemId: "s-short", title: "收获", type: "short", total: 1, answered: 1, rate: 1 },
      {
        itemId: "s-scale",
        title: "作业量",
        type: "scale",
        total: 1,
        answered: 1,
        rate: 1,
        options: [1, 2, 3, 4, 5].map((value) => ({
          optionId: String(value),
          label: String(value),
          count: value === 3 ? 1 : 0,
          rate: value === 3 ? 1 : 0,
        })),
      },
    ]);
  });

  it("单选/多选给出各选项分布：多选占比之和可超过 100%，分母仍是提交份数", async () => {
    const { app, cookie } = await boot();
    const schema = formSchema.parse({
      meta: { version: 1, kind: "survey", title: "分布", objectives: [] },
      items: [
        {
          id: "q-single",
          type: "single",
          title: "单选",
          required: true,
          options: [
            { id: "a", text: "甲" },
            { id: "b", text: "乙" },
          ],
        },
        {
          id: "q-multi",
          type: "multi",
          title: "多选",
          required: false,
          options: [
            { id: "a", text: "甲" },
            { id: "b", text: "乙" },
            { id: "c", text: "丙" },
          ],
        },
      ],
    });
    const survey = await createPublishedQuiz(app, cookie, "survey", schema);
    for (const answers of [
      { "q-single": "a", "q-multi": ["a", "b"] },
      { "q-single": "a", "q-multi": ["a"] },
    ]) {
      const submitted = await call(app, "POST", "/api/submissions", {
        body: { slug: survey.slug, formVersionId: survey.versionId, answers },
      });
      expect(submitted.status).toBe(201);
    }
    const response = await call<SubmissionsResponse>(
      app,
      "GET",
      `/api/forms/${survey.formId}/submissions`,
      { cookie },
    );
    const [single, multi] = response.json.collectionStats;
    expect(single?.options).toEqual([
      { optionId: "a", label: "甲", count: 2, rate: 1 },
      { optionId: "b", label: "乙", count: 0, rate: 0 },
    ]);
    // 多选：a 被两份都选了（100%），b 只被一份选（50%）——合计 150% 是多选语义。
    expect(multi?.options).toEqual([
      { optionId: "a", label: "甲", count: 2, rate: 1 },
      { optionId: "b", label: "乙", count: 1, rate: 0.5 },
      { optionId: "c", label: "丙", count: 0, rate: 0 },
    ]);
  });
});

/**
 *
 * 三个数各有各的坑，所以每个都要点名断言：
 * - **分母是提交份数**，未作答算没答对（不是"从分母里剔掉"）；
 * - `answered` 单列，教师才能分清"这题没人做"与"都做错了"；
 * - 零提交时 `rate` 是 `null`——`0` 会被读成"全班全错"，与 `avgScore: null` 同一条口径。
 */
describe("GET /api/forms/:id/submissions · 逐题正确率（R-04）", () => {
  async function statsOf(
    app: TestServer,
    cookie: string,
    formId: string,
  ): Promise<SubmissionsResponse["itemStats"]> {
    const response = await call<SubmissionsResponse>(
      app,
      "GET",
      `/api/forms/${formId}/submissions`,
      { cookie },
    );
    expect(response.status).toBe(200);
    return response.json.itemStats;
  }

  it("分母是提交份数，未作答按未答对计，answered 单列", async () => {
    const { app, cookie, quiz } = await boot();
    await submit(app, quiz, ANSWERS); // 四题全对
    await submit(app, quiz, { "q-single": "op1", "q-multi": ["op1"] }); // 单选对、多选错、后两题没做
    await submit(app, quiz, {}); // 整份没作答，仍然进分母

    expect(await statsOf(app, cookie, quiz.formId)).toEqual([
      {
        itemId: "q-single",
        title: "单选",
        score: 5,
        total: 3,
        answered: 2,
        correct: 2,
        rate: 0.6667,
        knowledgePoint: "kp-a",
        bloom: "remember",
        options: [
          { optionId: "op1", label: "选项一", count: 2, rate: 0.6667, isCorrect: true, isTopDistractor: false },
          { optionId: "op2", label: "选项二", count: 0, rate: 0, isCorrect: false, isTopDistractor: false },
        ],
      },
      {
        itemId: "q-multi",
        title: "多选",
        score: 5,
        total: 3,
        answered: 2,
        correct: 1,
        rate: 0.3333,
        knowledgePoint: "kp-a",
        bloom: "understand",
        options: [
          { optionId: "op1", label: "选项一", count: 2, rate: 0.6667, isCorrect: true, isTopDistractor: false },
          { optionId: "op2", label: "选项二", count: 0, rate: 0, isCorrect: false, isTopDistractor: false },
          { optionId: "op3", label: "选项三", count: 1, rate: 0.3333, isCorrect: true, isTopDistractor: false },
        ],
      },
      {
        itemId: "q-fill",
        title: "填空（两个空）",
        score: 5,
        total: 3,
        answered: 1,
        correct: 1,
        rate: 0.3333,
        knowledgePoint: "kp-a",
        bloom: "apply",
      },
      {
        itemId: "q-number",
        title: "数值题",
        score: 5,
        total: 3,
        answered: 1,
        correct: 1,
        rate: 0.3333,
        knowledgePoint: "kp-a",
        bloom: "apply",
      },
    ]);
  });

  it("还没有提交时 rate 是 null，不是 0", async () => {
    const { app, cookie, quiz } = await boot();
    const stats = await statsOf(app, cookie, quiz.formId);
    expect(stats).toHaveLength(4);
    for (const stat of stats) {
      expect(stat.total).toBe(0);
      expect(stat.answered).toBe(0);
      expect(stat.correct).toBe(0);
      expect(stat.rate).toBeNull();
    }
  });

  it("简答与分节不进统计：它们没有对错", async () => {
    const { app, cookie, quiz } = await boot();
    await submit(app, quiz, { ...ANSWERS, "q-short": "我的论述" });
    const ids = (await statsOf(app, cookie, quiz.formId)).map((stat) => stat.itemId);
    expect(ids).toEqual(["q-single", "q-multi", "q-fill", "q-number"]);
    expect(ids).not.toContain("q-short");
    expect(ids).not.toContain("sec-main");
  });

  it("survey 没有标准答案，itemStats 是空数组（不能显示 0%）", async () => {
    const { app, cookie } = await boot();
    const survey = await createPublishedQuiz(app, cookie, "survey");
    await call(app, "POST", "/api/submissions", {
      body: {
        slug: survey.slug,
        formVersionId: survey.versionId,
        answers: { "s-short": "还行", "s-scale": "3" },
      },
    });
    expect(await statsOf(app, cookie, survey.formId)).toEqual([]);
  });
});

describe("GET /api/forms/:id/submissions · 掌握率矩阵与前后测对比（P46）", () => {
  it("计算选项高频干扰项、客观题与人工批改简答的 masteryMatrix，且 survey 返回空矩阵", async () => {
    const { app, cookie } = await boot();
    const base = scoredShortQuizSchema();
    const schema = formSchema.parse({
      ...base,
      items: base.items.map((item) =>
        item.id === "q-short"
          ? { ...item, knowledgePoint: "kp-a", bloom: "analyze" as const }
          : item,
      ),
    });
    const quiz = await createPublishedQuiz(app, cookie, "quiz", schema);

    const sub1 = await submit(app, quiz, {
      "q-single": "op2", // 误选 op2
      "q-multi": ["op1", "op2"], // 误选 op2
      "q-fill": ["2", "x"],
      "q-number": "3.14",
      "q-short": "简答一",
    });
    const sub2 = await submit(app, quiz, {
      "q-single": "op2", // 再次误选 op2
      "q-multi": ["op1", "op3"],
      "q-fill": ["0", "y"],
      "q-number": "3.14",
      "q-short": "简答二",
    });

    const dashboardPath = `/api/forms/${quiz.formId}/submissions`;
    const before = await call<SubmissionsResponse>(app, "GET", dashboardPath, { cookie });
    expect(before.json.masteryMatrix?.rows[0]?.cells.analyze).toMatchObject({
      itemCount: 1, possibleScore: 0, rate: null, pendingCount: 2,
    });
    // 先批一份，待批分值不拉低能力得分率。
    const graded = await call(
      app,
      "POST",
      `/api/forms/${quiz.formId}/submissions/${sub1.submissionId}/grades`,
      { body: { itemId: "q-short", score: 4 }, cookie },
    );
    expect(graded.status).toBe(200);

    const response = await call<SubmissionsResponse>(
      app,
      "GET",
      `/api/forms/${quiz.formId}/submissions`,
      { cookie },
    );
    expect(response.status).toBe(200);

    // 单选高频干扰项 op2：2/2 选了 op2
    const singleStat = response.json.itemStats.find((s) => s.itemId === "q-single");
    expect(singleStat?.options).toEqual([
      { optionId: "op1", label: "选项一", count: 0, rate: 0, isCorrect: true, isTopDistractor: false },
      { optionId: "op2", label: "选项二", count: 2, rate: 1, isCorrect: false, isTopDistractor: true },
    ]);

    const matrix = response.json.masteryMatrix;
    expect(matrix).toBeDefined();
    expect(matrix?.blooms).toEqual([...BLOOM_LEVELS]);
    expect(matrix?.rows).toHaveLength(1);
    const row = matrix?.rows[0];
    expect(row?.objectiveId).toBe("kp-a");
    expect(row?.cells.remember).toEqual({
      objectiveId: "kp-a",
      bloom: "remember",
      itemCount: 1,
      earnedScore: 0,
      possibleScore: 10,
      rate: 0,
      topDistractor: {
        itemId: "q-single",
        itemTitle: "单选",
        optionLabel: "选项二",
        count: 2,
        rate: 1,
      },
    });
    expect(row?.cells.understand).toEqual({
      objectiveId: "kp-a",
      bloom: "understand",
      itemCount: 1,
      earnedScore: 5,
      possibleScore: 10,
      rate: 0.5,
      topDistractor: {
        itemId: "q-multi",
        itemTitle: "多选",
        optionLabel: "选项二",
        count: 1,
        rate: 0.5,
      },
    });
    // apply: q-fill(5分，1对1错=5) + q-number(5分，2对=10) => earned 15 / possible 20 = 0.75
    expect(row?.cells.apply).toEqual({
      objectiveId: "kp-a",
      bloom: "apply",
      itemCount: 2,
      earnedScore: 15,
      possibleScore: 20,
      rate: 0.75,
    });
    // analyze 目前只批了第一份，4/5。
    expect(row?.cells.analyze).toEqual({
      objectiveId: "kp-a",
      bloom: "analyze",
      itemCount: 1,
      earnedScore: 4,
      possibleScore: 5,
      rate: 0.8,
      pendingCount: 1,
    });
    expect(row?.cells.evaluate.rate).toBeNull();
    expect(row?.overallRate).toBe(0.5333); // 24 / 45
    const practice = await call<{ requirement: string }>(app, "POST", `/api/forms/${quiz.formId}/remedial-blueprint`, {
      cookie, body: { targets: [{objectiveId:"kp-a", bloom:"analyze"}] },
    });
    expect(practice.json.requirement).toContain("80%");
    // 第二份明确给 0 分后，分母才是两份简答的满分。
    const zero = await call(app, "POST", dashboardPath + "/" + sub2.submissionId + "/grades", {
      body: { itemId: "q-short", score: 0 }, cookie,
    });
    expect(zero.status).toBe(200);
    const complete = await call<SubmissionsResponse>(app, "GET", dashboardPath, { cookie });
    expect(complete.json.masteryMatrix?.rows[0]?.cells.analyze).toMatchObject({ possibleScore: 10, rate: 0.4 });
    expect(complete.json.masteryMatrix?.rows[0]?.overallRate).toBe(0.48);

    // survey 返回空矩阵
    const survey = await createPublishedQuiz(app, cookie, "survey");
    const surveyRes = await call<SubmissionsResponse>(
      app,
      "GET",
      `/api/forms/${survey.formId}/submissions`,
      { cookie },
    );
    expect(surveyRes.json.masteryMatrix).toEqual({ blooms: [...BLOOM_LEVELS], rows: [] });
  });

  it("跨版本不合并：v2 的 masteryMatrix 严格按 v2 提交计算（零提交时为 null）", async () => {
    const { app, cookie, quiz } = await boot();
    await submit(app, quiz, ANSWERS);

    const v2 = appendVersion(app.db, {
      id: "v2_mastery",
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

    const v2Res = await call<SubmissionsResponse>(
      app,
      "GET",
      `/api/forms/${quiz.formId}/submissions`,
      { cookie },
    );
    expect(v2Res.json.masteryMatrix?.rows[0]?.overallRate).toBeNull();
    expect(v2Res.json.masteryMatrix?.rows[0]?.cells.remember.rate).toBeNull();

    const v1Res = await call<SubmissionsResponse>(
      app,
      "GET",
      `/api/forms/${quiz.formId}/submissions?versionId=${quiz.versionId}`,
      { cookie },
    );
    expect(v1Res.json.masteryMatrix?.rows[0]?.overallRate).toBe(1);
  });

  it("原卷重新发布后，巩固练习仍和当时选择的版本比较", async () => {
    const { app, cookie, quiz } = await boot();
    await submit(app, quiz, { "q-single": "op2" });
    const save = async (versionId?: string) => {
      const created = await call<CreateFormResponse>(app, "POST", "/api/forms", {
        cookie, body: { title: "巩固练习", kind: "quiz", schema: quizSchema(), derivedFrom: quiz.formId,
          ...(versionId && { derivedFromVersionId: versionId }) },
      });
      expect(created.status).toBe(201);
      const base = `/api/forms/${created.json.form.id}`;
      const published = await call(app, "POST", base + "/publish", {
        cookie, body: { versionId: created.json.version.id },
      });
      expect(published.status).toBe(200);
      return base + "/submissions";
    };
    const derivedBefore = await save();
    const edited = await call<{ version: { id: string } }>(app, "PATCH", `/api/forms/${quiz.formId}`, {
      cookie, body: { baseVersionId: quiz.versionId, ops: [{ op: "setStem", itemId: "q-single", title: "第 2 版" }] },
    });
    expect(edited.status).toBe(200);
    const versionId = edited.json.version.id;
    const published = await call(app, "POST", `/api/forms/${quiz.formId}/publish`, {
      cookie, body: { versionId },
    });
    expect(published.status).toBe(200);
    await submit(app, { ...quiz, versionId }, ANSWERS);
    const derivedAfter = await save(quiz.versionId);
    for (const url of [derivedBefore, derivedAfter]) {
      const dash = await call<SubmissionsResponse>(app, "GET", url, { cookie });
      expect(dash.json.derivedFrom).toMatchObject({ sourceVersionN: 1, sourceSubmissionCount: 1, sourceRepublished: true });
      expect(dash.json.derivedFrom?.comparisons[0]?.beforeRate).toBe(0);
    }
    const current = await call<SubmissionsResponse>(app, "GET", await save(), { cookie });
    expect(current.json.derivedFrom?.sourceVersionN).toBe(2);
    expect(current.json.derivedFrom?.comparisons[0]?.beforeRate).toBe(1);
  });

  it("派生巩固卷看板自动计算与原测验的前后测对比 derivedFrom，原卷删除后自动省略", async () => {
    const { app, cookie, quiz: source } = await boot();
    // 原测验：1 份全错（0/20 = 0），1 份单选对（5/20 = 0.25） => kp-a overallRate = 5/40 = 0.125
    await submit(app, source, { "q-single": "op2" });
    await submit(app, source, { "q-single": "op1" });

    // 创建派生巩固卷并发布
    const derivedCreated = await call<CreateFormResponse>(app, "POST", "/api/forms", {
      body: {
        title: "巩固练习卷",
        kind: "quiz",
        schema: quizSchema(),
        derivedFrom: source.formId,
      },
      cookie,
    });
    expect(derivedCreated.status).toBe(201);
    const derivedPublished = await call<PublishResponse>(
      app,
      "POST",
      `/api/forms/${derivedCreated.json.form.id}/publish`,
      { body: { versionId: derivedCreated.json.version.id }, cookie },
    );
    expect(derivedPublished.status).toBe(200);

    // 巩固卷：1 份全对（20/20 = 1.0） => kp-a overallRate = 1.0, delta = +0.875
    await submit(
      app,
      {
        formId: derivedCreated.json.form.id,
        versionId: derivedCreated.json.version.id,
        slug: derivedPublished.json.slug,
      },
      ANSWERS,
    );

    const dashboard = await call<SubmissionsResponse>(
      app,
      "GET",
      `/api/forms/${derivedCreated.json.form.id}/submissions`,
      { cookie },
    );
    expect(dashboard.status).toBe(200);
    expect(dashboard.json.derivedFrom).toEqual({
      sourceFormId: source.formId,
      sourceFormTitle: "判分测试卷",
      sourceVersionN: 1,
      sourceSubmissionCount: 2,
      currentSubmissionCount: 1,
      comparisons: [
        {
          objectiveId: "kp-a",
          objectiveName: "知识点 A",
          beforeRate: 0.125,
          afterRate: 1,
          delta: 0.875,
        },
      ],
    });

    // 逻辑删除原测验后，派生卷看板仍正常返回，但不再附带 derivedFrom
    const deleted = await call(app, "DELETE", `/api/forms/${source.formId}`, { cookie });
    expect(deleted.status).toBe(200);
    const afterDelete = await call<SubmissionsResponse>(
      app,
      "GET",
      `/api/forms/${derivedCreated.json.form.id}/submissions`,
      { cookie },
    );
    expect(afterDelete.status).toBe(200);
    expect(afterDelete.json.derivedFrom).toBeUndefined();
  });
});

describe("P47 轻量名单看板、重交取最新口径与脱敏 CSV 导出", () => {
  it("匿名表单保持向后兼容：不输出 rosterStatus、行保持 7 键、CSV 不含 student_label", async () => {
    const { app, cookie, quiz } = await boot();
    await submit(app, quiz, ANSWERS);

    const dashboard = await call<SubmissionsResponse>(
      app,
      "GET",
      `/api/forms/${quiz.formId}/submissions`,
      { cookie },
    );
    expect(dashboard.status).toBe(200);
    expect(dashboard.json.rosterStatus).toBeUndefined();
    expect(Object.keys(dashboard.json.rows[0] ?? {}).sort()).toEqual([
      "answers",
      "createdAt",
      "manualScores",
      "maxScore",
      "pendingScore",
      "score",
      "submissionId",
    ]);

    const csv = await call(app, "GET", `/api/forms/${quiz.formId}/submissions.csv?redact=1`, {
      cookie,
    });
    const header = csv.text.split("\r\n")[0] ?? "";
    expect(header.split(",")).toEqual([
      ...CSV_BASE_COLUMNS,
      "q-single",
      "q-multi",
      "q-fill",
      "q-number",
      "q-short",
    ]);
  });

  it("启用名单与重交：看板取最后一次参与统计、输出已交/未交汇总，CSV 支持 student_label 与 redact=1 零原名泄露", async () => {
    const { app, cookie, quiz } = await boot();
    const rosterRes = await call<FormRosterResponse>(
      app,
      "POST",
      `/api/forms/${quiz.formId}/roster`,
      { body: { text: "张三\n李四\n王五" }, cookie },
    );
    const [zhang, li, wang] = rosterRes.json.entries;
    expect(zhang).toBeDefined();
    expect(li).toBeDefined();
    expect(wang).toBeDefined();

    await call(app, "POST", `/api/forms/${quiz.formId}/settings`, {
      body: { showAnswersAfterSubmit: false, rosterAllowResubmit: true },
      cookie,
    });

    // 张三先交 5 分，再重交 20 分；李四交 10 分（单选+多选）；王五未交
    const page_z1 = await call<FillViewResponse>(app, "GET", `/f/${quiz.slug}`);
    const z1 = await call<SubmitResponse>(app, "POST", "/api/submissions", {
      body: {
        slug: quiz.slug,
        formVersionId: quiz.versionId,
        answers: { "q-single": "op1" },
        rosterSubmitCode: zhang?.submitCode,
        submitToken: page_z1.json.submitToken,
      },
    });
    expect(z1.status).toBe(201);

    const page_z2 = await call<FillViewResponse>(app, "GET", `/f/${quiz.slug}`);
    const z2 = await call<SubmitResponse>(app, "POST", "/api/submissions", {
      body: {
        slug: quiz.slug,
        formVersionId: quiz.versionId,
        answers: ANSWERS,
        rosterSubmitCode: zhang?.submitCode,
        submitToken: page_z2.json.submitToken,
      },
    });
    expect(z2.status).toBe(201);

    const page_l1 = await call<FillViewResponse>(app, "GET", `/f/${quiz.slug}`);
    const l1 = await call<SubmitResponse>(app, "POST", "/api/submissions", {
      body: {
        slug: quiz.slug,
        formVersionId: quiz.versionId,
        answers: { "q-single": "op1", "q-multi": ["op1", "op3"] },
        rosterSubmitCode: li?.submitCode,
        submitToken: page_l1.json.submitToken,
      },
    });
    expect(l1.status).toBe(201);

    const dashboard = await call<SubmissionsResponse>(
      app,
      "GET",
      `/api/forms/${quiz.formId}/submissions`,
      { cookie },
    );
    expect(dashboard.status).toBe(200);
    // 有效统计按每人最后一次计：张三 20 + 李四 10 => count = 2, avgScore = 15
    expect(dashboard.json.summary).toMatchObject({
      count: 2,
      avgScore: 15,
      maxScore: 20,
    });
    // rows 保留全部 3 条提交，按 isLatest 标记有效记录
    expect(dashboard.json.rows).toHaveLength(3);
    expect(dashboard.json.rows[0]).toMatchObject({
      submissionId: z1.json.submissionId,
      rosterEntryId: zhang?.id,
      rosterLabel: "张三",
      isLatest: false,
    });
    expect(dashboard.json.rows[1]).toMatchObject({
      submissionId: z2.json.submissionId,
      rosterEntryId: zhang?.id,
      rosterLabel: "张三",
      isLatest: true,
    });
    expect(dashboard.json.rows[2]).toMatchObject({
      submissionId: l1.json.submissionId,
      rosterEntryId: li?.id,
      rosterLabel: "李四",
      isLatest: true,
    });

    // itemStats 分母也是 2（有效提交数）
    const fillStat = dashboard.json.itemStats.find((s) => s.itemId === "q-fill");
    expect(fillStat).toMatchObject({ total: 2, correct: 1, rate: 0.5 });

    // rosterStatus 汇总
    expect(dashboard.json.rosterStatus).toMatchObject({
      enabled: true,
      allowResubmit: true,
      total: 3,
      submittedCount: 2,
      missingCount: 1,
    });
    expect(dashboard.json.rosterStatus?.entries).toEqual([
      {
        entryId: zhang?.id,
        label: "张三",
        submitted: true,
        submissionCount: 2,
        latestSubmissionId: z2.json.submissionId,
        latestScore: 20,
        latestCreatedAt: dashboard.json.rows[1]?.createdAt,
      },
      {
        entryId: li?.id,
        label: "李四",
        submitted: true,
        submissionCount: 1,
        latestSubmissionId: l1.json.submissionId,
        latestScore: 10,
        latestCreatedAt: dashboard.json.rows[2]?.createdAt,
      },
      {
        entryId: wang?.id,
        label: "王五",
        submitted: false,
        submissionCount: 0,
      },
    ]);

    // 常规 CSV：包含 student_label 列，且仅导出每人最新有效提交（2 条数据行）
    const normalCsv = await call(app, "GET", `/api/forms/${quiz.formId}/submissions.csv`, {
      cookie,
    });
    expect(normalCsv.status).toBe(200);
    const normalLines = normalCsv.text.trim().split("\r\n");
    expect(normalLines).toHaveLength(3);
    expect(normalLines[0]?.split(",")).toEqual([
      ...CSV_BASE_COLUMNS,
      "student_label",
      "q-single",
      "q-multi",
      "q-fill",
      "q-number",
      "q-short",
    ]);
    expect(normalLines[1]).toContain(z2.json.submissionId);
    expect(normalLines[1]).toContain(",张三,");
    expect(normalLines[2]).toContain(l1.json.submissionId);
    expect(normalLines[2]).toContain(",李四,");

    // 脱敏 CSV（?redact=1）：按名单序号映射 学生#01 / 学生#02，零原名泄露
    const redactedCsv = await call(
      app,
      "GET",
      `/api/forms/${quiz.formId}/submissions.csv?redact=1`,
      { cookie },
    );
    expect(redactedCsv.status).toBe(200);
    const redactedLines = redactedCsv.text.trim().split("\r\n");
    expect(redactedLines).toHaveLength(3);
    expect(redactedLines[1]).toContain(",学生#01,");
    expect(redactedLines[2]).toContain(",学生#02,");
    expect(redactedCsv.text).not.toContain("张三");
    expect(redactedCsv.text).not.toContain("李四");
    expect(redactedCsv.text).not.toContain("王五");
    const table = await call(app, "GET", `/api/forms/${quiz.formId}/submissions.csv?redact=1&format=teacher`, { cookie });
    expect(table.text.trim().split("\r\n")).toHaveLength(3);
    expect(table.text).toContain("学生代号");
    expect(table.text).toContain("学生#01");
    expect(table.text).toContain("学生#02");
    expect(table.text).not.toMatch(/张三|李四|王五|student_label|q-single/u);
  });
});
