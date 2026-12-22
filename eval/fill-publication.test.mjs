import { expect, it } from "vitest";
import { call, login, seedTeacher, startTestServer } from "../server/src/testing/harness.ts";
import { createFormBody, quizSchema } from "../server/src/testing/fixtures.ts";
import { fillPublicationProblem, LIMITS, validateForm } from "@intentform/schema";

const schemaFor = (title, answer, fillModes) => {
  const quiz = quizSchema();
  const item = quiz.items.find(i => i.type === "fill");
  return {
    meta: { ...quiz.meta, totalScore: item.score },
    items: [{ ...item, title, answer, fillModes }],
  };
};

it.each([
  ["____", ["甲".repeat(LIMITS.fillInputMax + 1)], undefined, "上限"],
  ["顶点坐标为____。", ["(-1,-3)", "（-1，-3）"], undefined, "1 个空"],
  ["____ 与 ____", ["1"], undefined, "2 个空"],
  ["____ 和 ____", ["一\n二", "三"], undefined, "移除换行"],
])("不可作答的填空允许保存，不允许发布 %s", async (title, answer, modes, reason) => {
  const app = await startTestServer();
  try {
    seedTeacher(app.db);
    const cookie = await login(app);
    const schema = schemaFor(title, answer, modes);
    const created = await call(app, "POST", "/api/forms", { cookie, body: createFormBody("quiz", schema) });
    expect(created.status).toBe(201);
    const path = "/api/forms/" + created.json.form.id;
    const published = await call(app, "POST", path + "/publish", {
      cookie, body: { versionId: created.json.version.id },
    });
    expect(published.status).toBe(400);
    expect(fillPublicationProblem(schema)).toContain(reason);
    const detail = await call(app, "GET", path, { cookie });
    expect(detail.json.form.status).toBe("draft");
    expect(detail.json.schema.items[0].answer).toEqual(answer);
  } finally {
    await app.close();
  }
});

it("显式判分方式不合法在读入阶段即被拒绝", () => {
  expect(validateForm(schemaFor("____", ["1/0"], ["fraction"])).ok).toBe(false);
});

it.each([
  ["____", ["甲".repeat(LIMITS.fillInputMax)]],
  ["____ 和 ＿＿", ["0", "2"]],
  ["依次填写两个值", ["1", "2"]],
  ["$x_1=\\underline{\\quad}$，$x_2=\\boxed{}$", ["3", "4"]],
  ["____ 和 ____", ["1/2", "1/2"]],
])("合法单空或多空可发布 %s", (title, answer) => {
  const schema = schemaFor(title, answer);
  expect(validateForm(schema).ok).toBe(true);
  expect(fillPublicationProblem(schema)).toBeNull();
});
