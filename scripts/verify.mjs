#!/usr/bin/env node
/**
 * `pnpm verify` —— I4 的端到端验收：起一个真服务，按学生/教师的真实 HTTP 顺序跑三条用例。
 *
 *   VC1 发布快照：发布会话拿到短链后，老师继续改草稿（追加 v2）不影响 `/f/:slug`
 *                 的输出（字节级比较 form 部分）；只有发布这步才动视图。
 *   VC2 判分与版本冲突：正常提交得分正确；用旧 versionId 提交返回 409 + version_conflict。
 *   VC3 学生端零泄漏：`/f/:slug` 与 `POST /api/submissions` 的响应体字节里不含
 *                 answer / explanation / bloom / knowledgePoint / objectives。
 *   VC5 人工批改：`POST /api/forms/:id/submissions/:sid/grades` 录分后总分、待批额度、
 *      看板与 CSV 三处一致（省赛 R-02）。
 *   VC6 受限修改与撤销：`PATCH /api/forms/:id` 追加草稿版本、旧 `baseVersionId` 409、
 *      `POST /api/forms/:id/undo` 退回父版本（省赛 R-03）。
 *   VC7 每题正确率：三份提交（全对 / 只对一半 / 未作答）下逐题统计的 total / answered /
 *      correct / rate 逐个对；零提交时 rate 是 null（省赛 R-04）。
 *   VC9 两阶段蓝图：`/api/plan` 产出自洽蓝图、补答拼进需求；带蓝图生成时 plan 阶段与
 *      蓝图对照真实出现，不带时两者都不出现（省赛 R-06）。
 *   VC4 生成→发布→提交→看板：`LLM_MODE=mock` 走完整的 SSE 生成，把 `field` 事件里
 *                 的节点组装成 quiz 表单，发布后提交一份**故意只对一半**的答卷，
 *                 得分必须等于脚本自己算出的期望值（不是"大于 0"），再看板与 CSV 对账。
 *
 * 服务进程统一用 `LLM_MODE=mock`：VC1–VC3 完全不碰 `/api/generate`，所以换模式对它们
 * 零影响；而 VC4 需要一条**确定性**的生成流（mock 是内置脚本 + 一条故意写坏再修复的题，
 * 不调模型、每次事件序列相同），否则「期望得分」本身就不成立。
 *
 * 曾经用 `node:sqlite` 直连数据库伪造「改草稿」：那时没有 PATCH 路由，而 VC1 的命题
 * 是「版本追加 + 指针移动彼此独立」。R-03 落地后 `PATCH /api/forms/:id` 就是那条真路，
 * 于是 VC1 改成打真接口——近路连同 `node:sqlite` 依赖一起删掉，证据链上不再有
 * 「脚本替应用做了它做不到的事」这一段。
 *
 * 退出码：四条全过 0；任何一条失败非 0，并打印失败原因。
 */

import { execFile, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

const ROOT = resolve(import.meta.dirname, "..");
const SERVER_ENTRY = join(ROOT, "server", "src", "main.ts");
const SEED_ENTRY = join(ROOT, "server", "src", "seed.ts");
// 每次运行现生成：写死一个长随机串会给密钥扫描器送一个假阳性，
// 而校验脚本本来就不需要跨运行保持同一会话密钥（服务进程与客户端在同一个脚本里）。
const SESSION_SECRET = `verify-session-${randomUUID()}`;
const DEMO_EMAIL = "teacher@example.com";
const DEMO_PASSWORD = "intentform-demo";
/** VC3 的关键字：这些字符串一旦出现在学生端响应体里，就是把答案泄出去了。 */
const FORBIDDEN_STUDENT_KEYS = [
  "answer", "explanation", "bloom", "knowledgePoint", "objectives", "fillModes", "reviewPlan",
  "blueprint", "rubric", "pitfall", "suggestedAnswer",
];

/**
 * VC4 用的需求文本。有两个刻意的约束：
 * - 不能出现「问卷/调查/反馈/收集」这类词：`inferFormKind` 见到就把表单判成 survey，
 *   而 survey 不许带答案与分值（R3），VC4 就没法做判分对账了；
 * - 要覆盖单选/填空/数值/简答四类，这样 `mockLines()` 的分支与修复环都会被走到。
 */
const GEN_REQUIREMENT = "出一份二次函数随堂测：单选、填空、数值和简答各一道，共 20 分";

// ── 被测表单 ──────────────────────────────────────────────────────────────
const QUIZ_SCHEMA = {
  meta: {
    version: 1,
    kind: "quiz",
    title: "verify · 二次函数快照卷",
    objectives: [{ id: "kp-vertex", name: "顶点与对称轴" }],
    totalScore: 20,
  },
  items: [
    {
      id: "v-single",
      type: "single",
      title: "顶点横坐标是",
      options: [
        { id: "op1", text: "-1" },
        { id: "op2", text: "1" },
      ],
      answer: "op1",
      score: 5,
      required: true,
    },
    {
      id: "v-multi",
      type: "multi",
      title: "下列哪些是根",
      options: [
        { id: "op1", text: "x=1" },
        { id: "op2", text: "x=2" },
        { id: "op3", text: "x=3" },
      ],
      answer: ["op1", "op3"],
      score: 5,
      required: true,
    },
    {
      id: "v-number",
      type: "number",
      title: "两根之和",
      answer: { value: 6, tolerance: 0.5 },
      score: 5,
      required: true,
    },
    {
      id: "v-fill",
      type: "fill",
      title: "写出两个根（用／分隔）",
      answer: ["2", "4"],
      score: 5,
      required: true,
    },
  ],
};

/** v2：多一道简答、换个标题 —— 足够让「快照被改动」在字节比较里现形。 */
const CORRECT_ANSWERS = {
  "v-single": "op1",
  "v-multi": ["op1", "op3"],
  "v-number": "6",
  "v-fill": "2／4",
};

// ── 基础设施 ──────────────────────────────────────────────────────────────
async function findFreePort() {
  const probe = createServer();
  probe.unref();
  await new Promise((done, fail) => {
    probe.once("error", fail);
    probe.listen(0, "127.0.0.1", done);
  });
  const address = probe.address();
  const port = typeof address === "object" && address !== null ? address.port : 0;
  await new Promise((done) => probe.close(done));
  if (port === 0) throw new Error("拿不到空闲端口");
  return port;
}

function runToCompletion(entry, env) {
  return new Promise((done, fail) => {
    const child = spawn(process.execPath, ["--experimental-strip-types", entry], {
      cwd: ROOT,
      env: { ...process.env, ...env },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => {
      stdout += String(chunk);
    });
    child.stderr.on("data", (chunk) => {
      stderr += String(chunk);
    });
    child.once("error", fail);
    child.once("exit", (code) => done({ code, stdout, stderr }));
  });
}

async function stopServer(child) {
  if (child === null || child === undefined) return;
  if (child.exitCode === null && child.signalCode === null) {
    child.kill();
    const exited = await Promise.race([
      once(child, "exit").then(() => true).catch(() => true),
      sleep(3_000).then(() => false),
    ]);
    if (!exited && child.exitCode === null && child.signalCode === null) {
      child.kill("SIGKILL");
      await once(child, "exit").catch(() => undefined);
    }
  }
}

async function spawnServer(env, port) {
  const child = spawn(process.execPath, ["--experimental-strip-types", SERVER_ENTRY], {
    cwd: ROOT,
    env: { ...process.env, ...env },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let stdout = "";
  let stderr = "";
  child.stdout.on("data", (chunk) => {
    stdout += String(chunk);
  });
  child.stderr.on("data", (chunk) => {
    stderr += String(chunk);
  });
  const deadline = Date.now() + 20_000;
  while (!stdout.includes(`listening on http://127.0.0.1:${String(port)}`)) {
    if (child.exitCode !== null) {
      throw new Error(`服务启动失败（exit ${String(child.exitCode)}）：\n${stderr || stdout}`);
    }
    if (Date.now() > deadline) {
      await stopServer(child);
      throw new Error(`服务 20s 内没打印监听行：\n${stdout}\n${stderr}`);
    }
    await sleep(50);
  }
  return { child, stderrOf: () => stderr };
}

function makeClient(baseUrl) {
  const origin = baseUrl;
  return async function request(method, path, options = {}) {
    const headers = { origin, "x-intentform-csrf": "1" };
    if (options.cookie !== undefined) headers["cookie"] = options.cookie;
    let body;
    if (options.json !== undefined) {
      headers["content-type"] = "application/json";
      body = JSON.stringify(options.json);
    }
    const init = body === undefined ? { method, headers } : { method, headers, body };
    const response = await fetch(`${baseUrl}${path}`, init);
    const text = await response.text();
    let parsed = null;
    try {
      parsed = text === "" ? null : JSON.parse(text);
    } catch {
      parsed = null;
    }
    return { status: response.status, text, json: parsed, headers: response.headers };
  };
}

// ── 用例 ──────────────────────────────────────────────────────────────────
class CheckFailure extends Error {}

function must(condition, message) {
  if (!condition) throw new CheckFailure(message);
}

function firstLine(text, limit = 300) {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > limit ? `${flat.slice(0, limit)}…` : flat;
}

async function vc1Snapshot(request, state) {
  const login = await request("POST", "/api/auth/login", {
    json: { email: DEMO_EMAIL, password: DEMO_PASSWORD },
  });
  must(login.status === 200, `登录失败（${String(login.status)}）：${firstLine(login.text)}`);
  const cookie = (login.headers.get("set-cookie") ?? "").split(";")[0];
  must(cookie.startsWith("intentform_session="), `登录没有下发会话 cookie：${cookie}`);

  const created = await request("POST", "/api/forms", {
    cookie,
    json: { title: QUIZ_SCHEMA.meta.title, kind: "quiz", schema: QUIZ_SCHEMA },
  });
  must(created.status === 201, `建表单失败（${String(created.status)}）：${firstLine(created.text)}`);
  const formId = created.json.form.id;
  const v1Id = created.json.version.id;

  const published = await request("POST", `/api/forms/${formId}/publish`, {
    cookie,
    json: { versionId: v1Id },
  });
  must(published.status === 200, `发布失败（${String(published.status)}）：${firstLine(published.text)}`);
  const slug = published.json.slug;
  must(typeof slug === "string" && slug.length > 0, "发布没有返回 slug");

  const before = await request("GET", `/f/${slug}`);
  must(before.status === 200, `收集页打不开（${String(before.status)}）：${firstLine(before.text)}`);
  checkNoLeak("GET /f/:slug（发布 v1 后）", before.text);
  const beforeForm = JSON.stringify(before.json.form);
  must(before.json.versionId === v1Id, `收集页不是发布版：${String(before.json.versionId)}`);
  must(before.json.versionN === 1, `收集页版本号应为 1，实际 ${String(before.json.versionN)}`);

  // 「老师改了草稿」= 真 PATCH：追加 v2 + 把草稿指针挪过去（R-03）。
  const patched = await request("PATCH", `/api/forms/${formId}`, {
    cookie,
    json: {
      baseVersionId: v1Id,
      // 两步改动正好覆盖「改题干」与「加题」：v2 因此比 v1 多一道简答（R-01 的
      // 简答带分值要在这里进来，否则 VC5 没有东西可批）。
      ops: [
        { op: "setStem", itemId: "v-single", title: "顶点横坐标是（改过草稿）" },
        {
          op: "addItem",
          index: QUIZ_SCHEMA.items.length,
          item: { id: "v-short", type: "short", title: "一句话总结今天学了什么", required: false, score: 5, maxLength: 100 },
        },
      ],
    },
  });
  must(patched.status === 200, `改草稿失败（${String(patched.status)}）：${firstLine(patched.text)}`);
  const v2 = patched.json.version.id;
  must(patched.json.version.n === 2, `改草稿应产生 v2，实际 n=${String(patched.json.version.n)}`);
  must(patched.json.version.source === "patch", `版本来源应为 patch，实际 ${String(patched.json.version.source)}`);
  must(
    patched.json.version.parentId === v1Id,
    `v2 的 parentId 应指向 v1，实际 ${String(patched.json.version.parentId)}`,
  );
  const afterDraft = await request("GET", `/f/${slug}`);
  must(afterDraft.status === 200, `改草稿后收集页挂了（${String(afterDraft.status)}）`);
  must(
    JSON.stringify(afterDraft.json.form) === beforeForm,
    "改草稿改变了已发布版本的收集页内容（快照没隔离住）",
  );
  must(
    afterDraft.json.versionId === v1Id,
    `改草稿后收集页版本漂了：${String(afterDraft.json.versionId)}`,
  );

  // 发布 v2 之后视图才该变 —— 证明「发布是写指针」。
  const republished = await request("POST", `/api/forms/${formId}/publish`, {
    cookie,
    json: { versionId: v2 },
  });
  must(republished.status === 200, `发布 v2 失败（${String(republished.status)}）：${firstLine(republished.text)}`);
  must(republished.json.slug === slug, `重复发布换了短链（${String(republished.json.slug)} ≠ ${slug}）`);
  const afterPublish = await request("GET", `/f/${slug}`);
  must(afterPublish.json.versionId === v2, "发布 v2 后收集页仍指向 v1");
  must(
    JSON.stringify(afterPublish.json.form) !== beforeForm,
    "发布 v2 后收集页内容没变",
  );
  checkNoLeak("GET /f/:slug（发布 v2 后）", afterPublish.text);

  state.cookie = cookie;
  state.formId = formId;
  state.slug = slug;
  state.v1Id = v1Id;
  state.v2 = v2;
  state.beforeForm = beforeForm;
}

function checkNoLeak(label, text) {
  const leaked = FORBIDDEN_STUDENT_KEYS.filter((key) => text.includes(`"${key}"`));
  must(leaked.length === 0, `${label} 响应体泄露了 ${leaked.join(", ")}`);
}

async function vc2GradingAndConflict(request, ctx) {
  // 此刻线上发布的是 v2（VC1 末尾发布），先证明「正常提交判分正确」，
  // 再证明「手里还攥着 v1 的旧标签页」会被 409 挡住。
  const ok = await request("POST", "/api/submissions", {
    json: { slug: ctx.slug, formVersionId: ctx.v2, answers: { ...CORRECT_ANSWERS, "v-short": "今天学了顶点式" } },
  });
  must(ok.status === 201, `提交失败（${String(ok.status)}）：${firstLine(ok.text)}`);
  must(ok.json.score === 20, `得分应为 20，实际 ${String(ok.json.score)}`);
  must(ok.json.maxScore === 25, `满分应为 25（含简答 5 分），实际 ${String(ok.json.maxScore)}`);
  // 简答没批之前，那 5 分既不算得也不算失：`pendingScore` 必须显式返回，
  // 否则学生看到 20/25 只会以为自己被扣了 5 分。
  must(ok.json.pendingScore === 5, `待批改额度应为 5，实际 ${String(ok.json.pendingScore)}`);
  must(
    JSON.stringify(Object.keys(ok.json).sort()) ===
      JSON.stringify(["maxScore", "ok", "pendingScore", "score", "submissionId"]),
    `提交响应的键集合变了：${Object.keys(ok.json).join(", ")}`,
  );
  checkNoLeak("POST /api/submissions", ok.text);

  // 旧 v1 的提交必须被拒。
  const stale = await request("POST", "/api/submissions", {
    json: { slug: ctx.slug, formVersionId: ctx.v1Id, answers: CORRECT_ANSWERS },
  });
  must(stale.status === 409, `旧版本提交应 409，实际 ${String(stale.status)}：${firstLine(stale.text)}`);
  must(stale.json.error === "version_conflict", `错误码应为 version_conflict，实际 ${String(stale.json.error)}`);
  must(
    stale.json.message === "版本已更新，请刷新页面后重试",
    `提示文案不对：${String(stale.json.message)}`,
  );

  // 看板按当前发布版（v2）看那一条；跨版本不合并，所以 v1 的看板应当是空的。
  const dashboard = await request("GET", `/api/forms/${ctx.formId}/submissions`, {
    cookie: ctx.cookie,
  });
  must(dashboard.status === 200, `看板失败（${String(dashboard.status)}）：${firstLine(dashboard.text)}`);
  must(dashboard.json.summary.versionId === ctx.v2, `看板应指向当前发布版 v2，实际 ${String(dashboard.json.summary.versionId)}`);
must(dashboard.json.summary.count === 1, `v2 看板条数应为 1，实际 ${String(dashboard.json.summary.count)}`);
  must(dashboard.json.summary.avgScore === 20, `v2 看板平均分应为 20，实际 ${String(dashboard.json.summary.avgScore)}`);

  const csv = await request("GET", `/api/forms/${ctx.formId}/submissions.csv`, { cookie: ctx.cookie });
  const dataLine = (csv.text.split(String.fromCharCode(13, 10))[1] ?? "");
  const scoreCell = dataLine.split(",")[2];
  must(scoreCell === "20", `VC2 阶段还没批改，CSV 的 score 列应为 20，实际 ${String(scoreCell)}`);
}

/**
 * VC5：人工批改（省赛 R-02）。
 *
 * 批改是唯一一处「教师写、学生看」的数据流，三条断言缺一不可：
 * 分值真的加上去了、待批额度真的清零、看板与 CSV 用的是同一份合并结果。
 * 少任何一条就会出现「看板 24 分、CSV 20 分」这种对不上账的交付。
 */
async function vc5ManualGrade(request, ctx) {
  const listed = await request("GET", `/api/forms/${ctx.formId}/submissions`, { cookie: ctx.cookie });
  must(listed.status === 200, `看板失败（${String(listed.status)}）：${firstLine(listed.text)}`);
  const row = (listed.json.rows ?? []).find((item) => item.pendingScore === 5);
  must(row !== undefined, "看板里找不到待批改的那一条提交");
  must(
    JSON.stringify(Object.keys(row).sort()) ===
      JSON.stringify(["answers", "createdAt", "manualScores", "maxScore", "pendingScore", "score", "submissionId"]),
    `看板行多了或少了字段：${Object.keys(row).join(", ")}`,
  );
  must(row.answers["v-short"] !== undefined, "看板行里没有学生写的简答内容，教师没法批");

  const unauth = await request("POST", `/api/forms/${ctx.formId}/submissions/${row.submissionId}/grades`, {
    json: { itemId: "v-short", score: 4 },
  });
  must(unauth.status === 401, `未登录批改应 401，实际 ${String(unauth.status)}`);

  const graded = await request("POST", `/api/forms/${ctx.formId}/submissions/${row.submissionId}/grades`, {
    json: { itemId: "v-short", score: 4 },
    cookie: ctx.cookie,
  });
  must(graded.status === 200, `批改失败（${String(graded.status)}）：${firstLine(graded.text)}`);
  must(graded.json.submission.score === 24, `批 4 分后总分应为 24，实际 ${String(graded.json.submission.score)}`);
  must(
    graded.json.submission.pendingScore === 0,
    `批完待批额度应归零，实际 ${String(graded.json.submission.pendingScore)}`,
  );

  // 覆盖写：再批 2 分是替换，不是累加（27 分就是 bug）。
  const again = await request("POST", `/api/forms/${ctx.formId}/submissions/${row.submissionId}/grades`, {
    json: { itemId: "v-short", score: 2 },
    cookie: ctx.cookie,
  });
  must(again.status === 200, `二次批改失败（${String(again.status)}）`);
  must(
    again.json.submission.score === 22,
    `覆盖写后应为 22（不是累加），实际 ${String(again.json.submission.score)}`,
  );

  // 这一版里有两条提交：VC2 那条（刚批成 22）与 VC3 那条（20 分、简答待批）。
  // 所以待批条数是 1 而不是 0，均分是 21——断言的正是「只影响这一条」。
  const after = await request("GET", `/api/forms/${ctx.formId}/submissions`, { cookie: ctx.cookie });
  must(
    after.json.summary.pendingCount === 1,
    `待批条数应为 1（另一条没人批），实际 ${String(after.json.summary.pendingCount)}`,
  );
  must(after.json.summary.avgScore === 21, `均分应为 (22+20)/2 = 21，实际 ${String(after.json.summary.avgScore)}`);
  const gradedRow = (after.json.rows ?? []).find((item) => item.submissionId === row.submissionId);
  must(gradedRow?.pendingScore === 0, "批过的那条应不再待批");
  must(gradedRow?.score === 22, `批过的那条应记 22 分，实际 ${String(gradedRow?.score)}`);

  const csv = await request("GET", `/api/forms/${ctx.formId}/submissions.csv`, { cookie: ctx.cookie });
  const dataLine = csv.text.split(String.fromCharCode(13, 10))[1] ?? "";
  const scoreCell = dataLine.split(",")[2];
  must(scoreCell === "22", `CSV 的 score 列应与看板同口径（22），实际 ${String(scoreCell)}`);
}

/**
 * VC6：受限修改与撤销（省赛 R-03）。
 *
 * 四条命题，缺一条这个功能就不成立：
 * 1. PATCH 真的追加一版草稿，**不改已发布版本**（快照隔离在写路径上也成立）；
 * 2. 拿旧的 `baseVersionId` 再改 → 409，而不是静默覆盖别人刚做的改动；
 * 3. `undo` 把草稿指针退回父版本，**不多造版本**（版本行只增不改）；
 * 4. 撤销后仍能继续改，且新版本仍然挂在原来的父版本上。
 *
 * 第 2 条是这一轮最容易写错的地方：乐观锁一旦退化成"总是覆盖"，两个老师同时编辑
 * 就会互相吞改动，而这种 bug 在单用户演示里永远看不见。
 */
async function vc6PatchAndUndo(request, ctx) {
  const before = await request("GET", `/f/${ctx.slug}`);
  must(before.status === 200, `收集页失败（${String(before.status)}）`);
  const beforeForm = JSON.stringify(before.json.form);
  const draftVersionId = before.json.versionId === ctx.v2 ? ctx.v2 : undefined;
  must(draftVersionId !== undefined, `VC6 期望当前发布版是 v2，实际 ${String(before.json.versionId)}`);

  const patched = await request("PATCH", `/api/forms/${ctx.formId}`, {
    cookie: ctx.cookie,
    json: { baseVersionId: ctx.v2, ops: [{ op: "setScore", itemId: "v-single", score: 8 }] },
  });
  must(patched.status === 200, `PATCH 失败（${String(patched.status)}）：${firstLine(patched.text)}`);
  must(patched.json.version.n === 3, `PATCH 应产生 v3，实际 n=${String(patched.json.version.n)}`);
  // 总分由服务端重算：25 → 28（v-single 5→8）。前端传不进来，也不该传。
  must(
    patched.json.schema.meta.totalScore === 28,
    `改分值后总分应为 28，实际 ${String(patched.json.schema.meta.totalScore)}`,
  );
  const changed = patched.json.schema.items.find((item) => item.id === "v-single");
  must(changed?.score === 8, `v-single 的分值应为 8，实际 ${String(changed?.score)}`);

  // 命题 1：改草稿不影响已发布的收集页。
  const afterDraft = await request("GET", `/f/${ctx.slug}`);
  must(
    JSON.stringify(afterDraft.json.form) === beforeForm,
    "PATCH 改草稿后已发布收集页内容变了（快照没隔离住）",
  );
  must(afterDraft.json.versionId === ctx.v2, `收集页版本漂了：${String(afterDraft.json.versionId)}`);

  // 命题 2：旧 baseVersionId → 409，不静默覆盖。
  const stale = await request("PATCH", `/api/forms/${ctx.formId}`, {
    cookie: ctx.cookie,
    json: { baseVersionId: ctx.v2, ops: [{ op: "setStem", itemId: "v-single", title: "并发改动" }] },
  });
  must(stale.status === 409, `过期 baseVersionId 应 409，实际 ${String(stale.status)}：${firstLine(stale.text)}`);
  must(stale.json.error === "version_conflict", `错误码应为 version_conflict，实际 ${String(stale.json.error)}`);

  // 命题 3：撤销退回父版本，且不多造一行版本。
  const undo = await request("POST", `/api/forms/${ctx.formId}/undo`, {
    cookie: ctx.cookie,
    json: { fromVersionId: patched.json.version.id },
  });
  must(undo.status === 200, `撤销失败（${String(undo.status)}）：${firstLine(undo.text)}`);
  must(undo.json.undone === true, "撤销应返回 undone=true");
  must(undo.json.version.id === ctx.v2, `撤销后草稿应回到 v2，实际 ${String(undo.json.version.id)}`);
  must(
    undo.json.schema.meta.totalScore === 25,
    `撤销后总分应回到 25，实际 ${String(undo.json.schema.meta.totalScore)}`,
  );
  const detail = await request("GET", `/api/forms/${ctx.formId}`, { cookie: ctx.cookie });
  must(
    detail.json.form.draftVersionId === ctx.v2,
    `撤销后草稿指针应回到 v2，实际 ${String(detail.json.form.draftVersionId)}`,
  );

  // 命题 4：撤销后仍能改，且版本号只增（v3 不复用）。
  const again = await request("PATCH", `/api/forms/${ctx.formId}`, {
    cookie: ctx.cookie,
    json: { baseVersionId: ctx.v2, ops: [{ op: "setStem", itemId: "v-single", title: "顶点横坐标（再改）" }] },
  });
  must(again.status === 200, `撤销后再改失败（${String(again.status)}）：${firstLine(again.text)}`);
  must(again.json.version.n === 4, `撤销后再改应得 v4，实际 n=${String(again.json.version.n)}`);
  must(
    again.json.version.parentId === ctx.v2,
    `新版本的父版本应是 v2，实际 ${String(again.json.version.parentId)}`,
  );

  // 收尾：把草稿指针退回 v2，别把「未发布的改动」留给后面的用例。
  const restore = await request("POST", `/api/forms/${ctx.formId}/undo`, {
    cookie: ctx.cookie,
    json: { fromVersionId: again.json.version.id },
  });
  must(restore.status === 200, `收尾撤销失败（${String(restore.status)}）`);
}

async function vc3NoLeak(request, ctx) {
  const fill = await request("GET", `/f/${ctx.slug}`);
  must(fill.status === 200, `收集页失败（${String(fill.status)}）`);
  checkNoLeak("GET /f/:slug", fill.text);
  // 强制把整份表单摊平再查一遍：嵌套在选项文本里的答案也躲不掉。
  const flat = JSON.stringify(fill.json.form);
  for (const key of FORBIDDEN_STUDENT_KEYS) {
    must(!flat.includes(`"${key}":`), `收集页 form 里仍有 ${key} 键`);
  }
  const submit = await request("POST", "/api/submissions", {
    json: { slug: ctx.slug, formVersionId: ctx.v2, answers: CORRECT_ANSWERS },
  });
  must(submit.status === 201, `提交失败（${String(submit.status)}）：${firstLine(submit.text)}`);
  checkNoLeak("POST /api/submissions", submit.text);
}

/**
 * VC4：生成 → 发布 → 提交 → 看板，全部走真 HTTP。
 *
 * 唯一"合成"的东西是 `FormSchema` 的外壳（`meta`）：`POST /api/generate` 只发节点
 * （`field.node`），不发整表——生成接口的契约从来没有"交回一份完整表单"这回事，
 * 组装是前端预览面板的活。所以这里照前端同一套规则组装：节点顺序即到达顺序，
 * `objectives` 由节点上的 `knowledgePoint` 反推，`totalScore` 等于自动判分题分值之和
 * （R6）。组装结果要过服务端的发布门禁，写错一个字段 VC4 就红。
 */
async function vc4GeneratedLoop(request, ctx) {
  const sse = await request("POST", "/api/generate", { json: { requirement: GEN_REQUIREMENT } });
  must(sse.status === 200, `生成接口失败（${String(sse.status)}）：${firstLine(sse.text)}`);
  must(
    (sse.headers.get("content-type") ?? "").startsWith("text/event-stream"),
    `生成响应不是 SSE：${String(sse.headers.get("content-type"))}`,
  );
  must(
    sse.headers.get("x-intentform-llm-mode") === "mock",
    `上游模式头应为 mock，实际 ${String(sse.headers.get("x-intentform-llm-mode"))}`,
  );

  const events = parseSse(sse.text);
  must(events.length > 0, "SSE 一个事件都没解析出来");
  // seq 单调 + 无跳号：前端按 seq 排序、按跳号判丢包。
  for (const [offset, event] of events.entries()) {
    must(event.seq === offset + 1, `第 ${String(offset + 1)} 个事件的 seq 应为 ${String(offset + 1)}，实际 ${String(event.seq)}`);
  }
  const terminal = events.at(-1);
  must(terminal?.type === "done", `最后一个事件应是 done，实际 ${String(terminal?.type)}`);
  must(terminal.stats.fields === events.filter((event) => event.type === "field").length,
    `done.stats.fields=${String(terminal.stats.fields)} 与实际 field 事件数不一致`);

  // mock 的内置脚本里有一条故意写坏的题：它必须真的先被判错、再被修复，
  // 否则「修复环」在演示里就不存在（这条断言是 I2 语义在 I4 链路上的回归测试）。
  const failures = events.filter((event) => event.type === "field_error");
  const repairs = events.filter((event) => event.type === "repair");
  must(failures.length >= 1, "mock 生成没有出现 field_error（坏行没被校验拦下）");
  must(repairs.length === 1, `修复事件应为 1 条，实际 ${String(repairs.length)}`);
  must(repairs[0].status === "fixed", `修复状态应为 fixed，实际 ${String(repairs[0].status)}`);
  must(repairs[0].codesAfter.length === 0, `修复后仍有错误码：${repairs[0].codesAfter.join(", ")}`);
  must(terminal.stats.repairs === repairs.length, `done.stats.repairs 与 repair 事件数不一致`);

  const nodes = events.filter((event) => event.type === "field").map((event) => event.node);
  const schema = buildGeneratedQuiz(nodes);
  const scoredIds = schema.items.filter((item) => AUTO_GRADED_TYPES.has(item.type)).map((item) => item.id);
  must(scoredIds.length >= 2, `生成的表单至少要有 2 道自动判分题，实际 ${String(scoredIds.length)}`);

  const created = await request("POST", "/api/forms", {
    cookie: ctx.cookie,
    json: { title: schema.meta.title, kind: "quiz", schema, source: "generate" },
  });
  must(created.status === 201, `建表单失败（${String(created.status)}）：${firstLine(created.text)}`);
  const formId = created.json.form.id;
  const versionId = created.json.version.id;
  must(
    typeof created.json.form.draftVersionId === "string",
    "建表单后草稿指针为空（v1 没落库）",
  );

  const published = await request("POST", `/api/forms/${formId}/publish`, {
    cookie: ctx.cookie,
    json: { versionId },
  });
  must(
    published.status === 200,
    `发布失败（${String(published.status)}）：${firstLine(published.text)}`,
  );
  const slug = published.json.slug;
  must(typeof slug === "string" && slug.length > 0, "发布没有返回 slug");
  must(published.json.versionId === versionId, "发布响应的版本与请求的不是同一个");

  const fill = await request("GET", `/f/${slug}`);
  must(fill.status === 200, `收集页打不开（${String(fill.status)}）：${firstLine(fill.text)}`);
  must(fill.json.versionId === versionId, `收集页版本不对：${String(fill.json.versionId)}`);
  must(fill.json.formId === formId, `收集页 formId 不对：${String(fill.json.formId)}`);
  checkNoLeak("VC4 GET /f/:slug", fill.text);

  // 故意只对一半：单选/数值照抄正确答案，填空答错。得分由脚本自己算，不靠服务端回话。
  const { answers, expectedScore } = answerPartly(scoredIds, schema.items, ctx);
  must(expectedScore > 0 && expectedScore < schema.meta.totalScore,
    `这份答卷应当"部分正确"（期望 ${String(expectedScore)}/${String(schema.meta.totalScore)}）`);

  const submitted = await request("POST", "/api/submissions", {
    json: { slug, formVersionId: versionId, answers },
  });
  must(submitted.status === 201, `提交失败（${String(submitted.status)}）：${firstLine(submitted.text)}`);
  must(
    submitted.json.score === expectedScore,
    `得分应为 ${String(expectedScore)}，实际 ${String(submitted.json.score)}`,
  );
  must(
    submitted.json.maxScore === schema.meta.totalScore,
    `满分应为 ${String(schema.meta.totalScore)}，实际 ${String(submitted.json.maxScore)}`,
  );
  checkNoLeak("VC4 POST /api/submissions", submitted.text);

  const dashboard = await request("GET", `/api/forms/${formId}/submissions`, { cookie: ctx.cookie });
  must(dashboard.status === 200, `看板失败（${String(dashboard.status)}）：${firstLine(dashboard.text)}`);
  const summary = dashboard.json.summary;
  must(summary.versionId === versionId, `看板指向的版本不对：${String(summary.versionId)}`);
  must(summary.count === 1, `看板条数应为 1，实际 ${String(summary.count)}`);
  must(
    summary.avgScore === expectedScore,
    `单条提交的平均分应等于该条得分 ${String(expectedScore)}，实际 ${String(summary.avgScore)}`,
  );
  must(summary.maxScore === schema.meta.totalScore, `看板满分不对：${String(summary.maxScore)}`);
  must(
    dashboard.json.rows[0]?.submissionId === submitted.json.submissionId,
    "看板里没有刚提交的那一条",
  );
  must(dashboard.json.rows[0]?.score === expectedScore, "看板行得分与提交响应不一致");

  const csv = await request("GET", `/api/forms/${formId}/submissions.csv`, { cookie: ctx.cookie });
  must(csv.status === 200, `CSV 失败（${String(csv.status)}）：${firstLine(csv.text)}`);
  const csvLines = csv.text.split("\r\n").filter((line) => line !== "");
  const header = csvLines[0] ?? "";
  must(
    header.startsWith("submission_id,created_at,score,max_score,"),
    `CSV 表头前四列不对：${firstLine(header)}`,
  );
  must(!header.includes("answer"), `CSV 表头出现了 answer 列：${firstLine(header)}`);
  for (const fieldId of scoredIds) {
    must(header.includes(fieldId), `CSV 表头缺少字段列 ${fieldId}：${firstLine(header)}`);
  }
  must(
    csvLines.length === summary.count + 1,
    `CSV 行数应为 ${String(summary.count + 1)}（表头 + ${String(summary.count)} 行），实际 ${String(csvLines.length)}`,
  );

  ctx.generatedFormId = formId;
  ctx.generatedSlug = slug;
  ctx.generatedExpectedScore = expectedScore;
}

/**
 * 把 `field` 事件里的节点组装成一张 quiz 的 `FormSchema`。
 *
 * 三条与前端预览面板同源的规则，写在这里而不是「随便造一张」：
 * - 节点顺序 = 到达顺序（`field.index` 已经是按到达递增的，服务端保证）；
 * - `objectives` 由节点上的 `knowledgePoint` 去重生成（R8：知识点必须已声明）；
 * - `totalScore` = 自动判分题分值之和（R6，发布门禁会逐字核对）。
 */
// totalScore 的口径（含简答：省赛 R-01 之后简答也带分值）
const SCORED_TYPES = new Set(["single", "multi", "fill", "number", "short"]);
// 自动判分的只有四种：简答要老师批，不能拿它凑数
const AUTO_GRADED_TYPES = new Set(["single", "multi", "fill", "number"]);

function buildGeneratedQuiz(nodes) {
  const objectiveIds = [];
  for (const node of nodes) {
    const kp = node.knowledgePoint;
    if (typeof kp === "string" && !objectiveIds.includes(kp)) objectiveIds.push(kp);
  }
  const totalScore = nodes
    .filter((node) => SCORED_TYPES.has(node.type))
    .reduce((sum, node) => sum + node.score, 0);
  return {
    meta: {
      // scripts 不依赖业务包（AGENTS.md §「脚本只能用 Node 内置」），所以这里是字面量 1；
      // 它与 `SCHEMA_VERSION` 的一致性由 packages/schema 的契约测试保证。
      version: 1,
      kind: "quiz",
      title: "verify · mock 生成卷",
      objectives: objectiveIds.map((id) => ({ id, name: id })),
      totalScore,
    },
    items: nodes,
  };
}

/**
 * 造一份"部分正确"的答卷，并**自己**算出期望得分。
 *
 * 单选与数值题照抄节点里的答案（节点是教师侧流，答案本来就在），填空题故意写错。
 * 期望值只由这份脚本算：服务端判分若把"顺序无关""容差""大小写"中任一条判错，
 * 这里就会红——这也是 VC2 之外的第二道判分回归。
 */
function answerPartly(scoredIds, items, _ctx) {
  const answers = {};
  let expectedScore = 0;
  for (const item of items) {
    if (!scoredIds.includes(item.id)) continue;
    if (item.type === "single" && typeof item.answer === "string") {
      answers[item.id] = item.answer;
      expectedScore += item.score;
    } else if (item.type === "multi" && Array.isArray(item.answer)) {
      // 顺序打乱：多选必须顺序无关（判分口径），所以这里故意反着写。
      answers[item.id] = [...item.answer].reverse();
      expectedScore += item.score;
    } else if (item.type === "number" && typeof item.answer === "object" && item.answer !== null) {
      answers[item.id] = String(item.answer.value);
      expectedScore += item.score;
    } else if (item.type === "fill") {
      answers[item.id] = "故意答错的填空";
    }
  }
  return { answers, expectedScore };
}

/**
 * VC7：每题正确率（省赛 R-04）。
 *
 * 自带一份两张单选的卷子，不从 VC1 的卷子借数据——三个数必须一眼可算：
 * 第 1 份两题全对、第 2 份只对第一题、第 3 份整份没作答。
 * 于是第一题 `2/3`、第二题 `1/3`，而**分母都是 3**（未作答也算没答对）。
 *
 * 第二个断言在提交之前做：还没有人提交时 `rate` 必须是 `null`。
 * 如果这里出现 `0`，看板会把「还没人做」显示成「全班全错」——那是本轮最想防的误读。
 */
async function vc7ItemStats(request, ctx) {
  const schema = {
    meta: {
      version: 1,
      kind: "quiz",
      title: "verify · 逐题正确率",
      objectives: [{ id: "kp-basic", name: "基础运算" }],
      totalScore: 10,
    },
    items: [
      {
        id: "s-one",
        type: "single",
        title: "一加一等于",
        options: [
          { id: "op1", text: "1" },
          { id: "op2", text: "2" },
        ],
        answer: "op2",
        score: 5,
        bloom: "remember",
        knowledgePoint: "kp-basic",
        required: true,
      },
      {
        id: "s-two",
        type: "single",
        title: "二加二等于",
        options: [
          { id: "op3", text: "3" },
          { id: "op4", text: "4" },
        ],
        answer: "op4",
        score: 5,
        bloom: "apply",
        knowledgePoint: "kp-basic",
        required: true,
      },
    ],
  };
  const created = await request("POST", "/api/forms", {
    cookie: ctx.cookie,
    json: { title: schema.meta.title, kind: "quiz", schema },
  });
  must(created.status === 201, `VC7 建表单失败（${String(created.status)}）：${firstLine(created.text)}`);
  const formId = created.json.form.id;
  const versionId = created.json.version.id;
  const published = await request("POST", `/api/forms/${formId}/publish`, {
    cookie: ctx.cookie,
    json: { versionId },
  });
  must(published.status === 200, `VC7 发布失败（${String(published.status)}）：${firstLine(published.text)}`);
  const slug = published.json.slug;

  const empty = await request("GET", `/api/forms/${formId}/submissions`, { cookie: ctx.cookie });
  must(empty.status === 200, `VC7 看板失败（${String(empty.status)}）`);
  must(
    Array.isArray(empty.json.itemStats) && empty.json.itemStats.length === 2,
    `VC7 零提交时应有 2 条逐题统计，实际 ${JSON.stringify(empty.json.itemStats)}`,
  );
  const matrix = empty.json.coverageMatrix;
  must(
    matrix !== undefined && Array.isArray(matrix.blooms) && matrix.blooms.length === 6,
    `VC7 覆盖矩阵缺少六级布鲁姆列，实际 ${JSON.stringify(matrix)}`,
  );
  must(Array.isArray(matrix?.rows) && matrix.rows.length === 1, `VC7 矩阵应有 1 个知识点行，实际 ${JSON.stringify(matrix?.rows)}`);
  must(
    matrix.rows[0]?.objectiveId === "kp-basic" &&
      matrix.rows[0]?.counts.remember === 1 &&
      matrix.rows[0]?.counts.apply === 1 &&
      matrix.rows[0]?.counts.understand === 0,
    `VC7 矩阵计数不对：${JSON.stringify(matrix?.rows)}`,
  );
  for (const stat of empty.json.itemStats) {
    must(stat.total === 0, `VC7 零提交时 total 应为 0，实际 ${String(stat.total)}`);
    must(stat.rate === null, `VC7 零提交时 rate 应为 null（不是 0），实际 ${String(stat.rate)}`);
  }

  const submit = async (answers) => {
    const response = await request("POST", "/api/submissions", {
      json: { slug, formVersionId: versionId, answers },
    });
    must(response.status === 201, `VC7 提交失败（${String(response.status)}）：${firstLine(response.text)}`);
  };
  await submit({ "s-one": "op2", "s-two": "op4" }); // 两题全对
  await submit({ "s-one": "op2", "s-two": "op3" }); // 只对第一题
  await submit({}); // 整份没作答

  const after = await request("GET", `/api/forms/${formId}/submissions`, { cookie: ctx.cookie });
  must(after.status === 200, `VC7 看板失败（${String(after.status)}）`);
  const [first, second] = after.json.itemStats;
  must(
    first.itemId === "s-one" && first.total === 3 && first.answered === 2 && first.correct === 2,
    `VC7 第一题统计不对：${JSON.stringify(first)}`,
  );
  must(first.rate === 0.6667, `VC7 第一题 rate 应为 0.6667，实际 ${String(first.rate)}`);
  must(
    second.itemId === "s-two" && second.total === 3 && second.answered === 2 && second.correct === 1,
    `VC7 第二题统计不对：${JSON.stringify(second)}`,
  );
  must(second.rate === 0.3333, `VC7 第二题 rate 应为 0.3333，实际 ${String(second.rate)}`);
  must(
    after.json.summary.count === 3,
    `VC7 提交份数应为 3，实际 ${String(after.json.summary.count)}`,
  );
}

/**
 * VC8：意图澄清（省赛 R-05）。
 *
 * 四件事缺一不可：
 * 1. 含糊需求能被认出缺哪几个槽位（不是恒问、也不是不问）；
 * 2. 已经写全的需求**一个问题都不问**（预置需求走的是这条路，问一句就打断演示）；
 * 3. 补答会拼进需求，并由生成器在 `thinking` 里如实记一笔（时间线可定位）；
 * 4. 不补答时行为与以前一致——这也是 `VC4` 那类老用例还能过的前提。
 */
async function vc8Clarify(request) {
  const vague = await request("POST", "/api/clarify", {
    json: { requirement: "帮我出一份英语卷子" },
  });
  must(vague.status === 200, `澄清接口失败（${String(vague.status)}）：${firstLine(vague.text)}`);
  const slots = (vague.json.questions ?? []).map((question) => question.slot);
  must(slots.length >= 1 && slots.length <= 3, `追问应为 1–3 条，实际 ${String(slots.length)}`);
  must(
    JSON.stringify(slots) === JSON.stringify(["count", "score", "types"]),
    `含糊需求的槽位应为 count/score/types，实际 ${JSON.stringify(slots)}`,
  );
  for (const question of vague.json.questions) {
    must(typeof question.question === "string" && question.question.length > 0, "追问缺少问句");
  }

  const complete = await request("POST", "/api/clarify", {
    json: { requirement: "出一份初三物理小测：5 道题，3 道单选、2 道简答，共 25 分" },
  });
  must(complete.status === 200, `澄清接口失败（${String(complete.status)}）`);
  must(
    (complete.json.questions ?? []).length === 0,
    `完整需求不该被追问，实际问了 ${String((complete.json.questions ?? []).length)} 条`,
  );

  // 带着补答生成：只断言"事件流里真的记了这笔"，具体的 schema 由 mock 决定。
  const sse = await request("POST", "/api/generate", {
    json: {
      requirement: "帮我出一份英语卷子",
      clarifications: [
        { slot: "count", answer: "10 题" },
        { slot: "score", answer: "100 分" },
      ],
    },
  });
  must(sse.status === 200, `带补答生成失败（${String(sse.status)}）：${firstLine(sse.text)}`);
  const thinking = parseSse(sse.text).filter((event) => event.type === "thinking");
  const note = thinking.find((event) => typeof event.delta === "string" && event.delta.includes("澄清"));
  must(note !== undefined, "时间线里没有澄清记录（补答没被当成真实事件）");
  must(note.delta.includes("题量=10 题"), `澄清记录字段不对：${String(note.delta)}`);
  must(note.delta.includes("总分=100 分"), `澄清记录字段不对：${String(note.delta)}`);

  // 不带补答：事件流里不许出现澄清（只发真实事件）。
  const plain = await request("POST", "/api/generate", {
    json: { requirement: "帮我出一份英语卷子" },
  });
  must(plain.status === 200, `无补答生成失败（${String(plain.status)}）`);
  must(
    !parseSse(plain.text).some(
      (event) => event.type === "thinking" && typeof event.delta === "string" && event.delta.includes("澄清"),
    ),
    "没有补答却出现了澄清事件（时间线在演没发生的事）",
  );
}

/**
 * VC9：两阶段蓝图（省赛 R-06）。
 *
 * 四条命题：
 * 1. `/api/plan` 在 mock 下给出**自洽**蓝图（章节题量之和 = 总题量 = 题型分布之和）；
 * 2. 补答先拼进需求再规划，与生成用的是同一串；
 * 3. 带蓝图生成：时间线出现 plan 阶段与「蓝图已确认」，流尾有「蓝图对照」；
 * 4. 不带蓝图生成：既不出现 plan，也不出现蓝图对照（未发生不许演出）。
 */
async function vc9Blueprint(request) {
  const requirement = "出 6 道题：4 道单选、2 道填空，共 30 分，覆盖《顶点坐标》";
  const planned = await request("POST", "/api/plan", { json: { requirement } });
  must(planned.status === 200, `规划接口失败（${String(planned.status)}）：${firstLine(planned.text)}`);
  const blueprint = planned.json.blueprint;
  must(blueprint !== undefined, "规划接口没有返回蓝图");
  must(blueprint.totalCount === 6, `蓝图总题量应为 6，实际 ${String(blueprint.totalCount)}`);
  const sectionSum = (blueprint.sections ?? []).reduce((sum, section) => sum + section.count, 0);
  must(sectionSum === blueprint.totalCount, "蓝图不自洽：章节题量之和不等于总题量");
  const typeSum = Object.values(blueprint.typeMix ?? {}).reduce((sum, count) => sum + count, 0);
  must(typeSum === blueprint.totalCount, "蓝图不自洽：题型分布之和不等于总题量");
  must(typeof planned.json.summary === "string" && planned.json.summary.length > 0, "蓝图缺少摘要");

  const withClarify = await request("POST", "/api/plan", {
    json: { requirement: "帮我出一份英语卷子", clarifications: [{ slot: "count", answer: "10 题" }] },
  });
  must(withClarify.status === 200, `带补答规划失败（${String(withClarify.status)}）`);
  must(
    typeof withClarify.json.requirement === "string" && withClarify.json.requirement.includes("教师补充的约束"),
    "规划没有把补答拼进需求",
  );
  must(withClarify.json.blueprint.totalCount === 10, `补答说 10 题，蓝图应规划 10 题，实际 ${String(withClarify.json.blueprint.totalCount)}`);

  const generated = await request("POST", "/api/generate", { json: { requirement, blueprint } });
  must(generated.status === 200, `带蓝图生成失败（${String(generated.status)}）：${firstLine(generated.text)}`);
  const events = parseSse(generated.text);
  must(
    events.some((event) => event.type === "phase" && event.phase === "plan"),
    "带蓝图生成却没有 plan 阶段",
  );
  must(
    events.some((event) => event.type === "thinking" && String(event.delta).includes("蓝图已确认")),
    "时间线没有蓝图摘要",
  );
  must(
    events.some((event) => event.type === "thinking" && String(event.delta).includes("蓝图对照")),
    "流尾没有蓝图对照（偏差不可度量）",
  );

  const plain = await request("POST", "/api/generate", { json: { requirement } });
  const plainEvents = parseSse(plain.text);
  must(
    !plainEvents.some((event) => event.type === "phase" && event.phase === "plan"),
    "没有蓝图却出现了 plan 阶段（时间线在演没发生的事）",
  );
  must(
    !plainEvents.some((event) => event.type === "thinking" && String(event.delta).includes("蓝图")),
    "没有蓝图却出现了蓝图事件",
  );
}

/**
 * VC10：知识点 × 布鲁姆覆盖矩阵（省赛 R-07）。
 *
 * 矩阵必须来自当前版本的真实 Schema：六个层级固定可见，声明的知识点保留空单元格，
 * 未标注的字段不被猜测成覆盖，也不产生任何补题操作。
 */
async function vc10CoverageMatrix(request) {
  const schema = {
    meta: {
      version: 1,
      kind: "quiz",
      title: "verify · 覆盖矩阵",
      objectives: [
        { id: "kp-basic", name: "基础运算" },
        { id: "kp-empty", name: "未覆盖知识点" },
      ],
      totalScore: 10,
    },
    items: [
      {
        id: "m-one",
        type: "single",
        title: "概念题",
        options: [{ id: "a", text: "对" }, { id: "b", text: "错" }],
        answer: "a",
        score: 5,
        bloom: "remember",
        knowledgePoint: "kp-basic",
        required: true,
      },
      {
        id: "m-two",
        type: "single",
        title: "应用题",
        options: [{ id: "a", text: "对" }, { id: "b", text: "错" }],
        answer: "a",
        score: 5,
        bloom: "apply",
        knowledgePoint: "kp-basic",
        required: true,
      },
      { id: "m-note", type: "short", title: "未标注题", required: false, maxLength: 100 },
    ],
  };
  const login = await request("POST", "/api/auth/login", {
    json: { email: DEMO_EMAIL, password: DEMO_PASSWORD },
  });
  must(login.status === 200, `VC10 登录失败（${String(login.status)}）`);
  const cookie = (login.headers.get("set-cookie") ?? "").split(";")[0];
  const created = await request("POST", "/api/forms", {
    cookie,
    json: { title: schema.meta.title, kind: "quiz", schema },
  });
  must(created.status === 201, `VC10 建表单失败（${String(created.status)}）：${firstLine(created.text)}`);
  const published = await request("POST", `/api/forms/${created.json.form.id}/publish`, {
    cookie,
    json: { versionId: created.json.version.id },
  });
  must(published.status === 200, `VC10 发布失败（${String(published.status)}）`);
  const response = await request("GET", `/api/forms/${created.json.form.id}/submissions`, { cookie });
  must(response.status === 200, `VC10 看板失败（${String(response.status)}）`);
  const matrix = response.json.coverageMatrix;
  must(JSON.stringify(matrix.blooms) === JSON.stringify(["remember", "understand", "apply", "analyze", "evaluate", "create"]), "VC10 布鲁姆列不完整");
  must(matrix.rows.length === 2, `VC10 知识点行数应为 2，实际 ${String(matrix.rows.length)}`);
  const covered = matrix.rows.find((row) => row.objectiveId === "kp-basic");
  const empty = matrix.rows.find((row) => row.objectiveId === "kp-empty");
  must(covered?.counts.remember === 1 && covered.counts.apply === 1 && covered.counts.understand === 0, `VC10 已覆盖行计数不对：${JSON.stringify(covered)}`);
  must(empty !== undefined && Object.values(empty.counts).every((count) => count === 0), `VC10 空知识点单元格未保留：${JSON.stringify(empty)}`);
}

/**
 * VC11：survey 收集页闭环（省赛 R-09）。
 *
 * 问卷不参与评分：看板只展示逐字段填写数/分母/填写率；随后验证学生提交
 * 真正进入 CSV，避免只测一个静态 survey 页面。
 */
async function vc11SurveyCollection(request, ctx) {
  const schema = {
    meta: { version: 1, kind: "survey", title: "verify · 课程反馈", objectives: [] },
    items: [
      { id: "s-feedback", type: "short", title: "最有收获的一点", required: true, maxLength: 200 },
      { id: "s-confidence", type: "scale", title: "掌握信心", required: true, min: 1, max: 5 },
      { id: "s-suggest", type: "short", title: "建议", required: false, maxLength: 200 },
    ],
  };
  const created = await request("POST", "/api/forms", {
    cookie: ctx.cookie,
    json: { title: schema.meta.title, kind: "survey", schema },
  });
  must(created.status === 201, `VC11 建表单失败（${String(created.status)}）：${firstLine(created.text)}`);
  const formId = created.json.form.id;
  const versionId = created.json.version.id;
  const published = await request("POST", `/api/forms/${formId}/publish`, {
    cookie: ctx.cookie,
    json: { versionId },
  });
  must(published.status === 200, `VC11 发布失败（${String(published.status)}）：${firstLine(published.text)}`);
  const slug = published.json.slug;

  const empty = await request("GET", `/api/forms/${formId}/submissions`, { cookie: ctx.cookie });
  must(empty.status === 200, `VC11 空看板失败（${String(empty.status)}）`);
  must(empty.json.summary.kind === "survey", `VC11 summary.kind 应为 survey：${JSON.stringify(empty.json.summary)}`);
  must(empty.json.collectionStats.length === 3, `VC11 应返回 3 个可回收字段：${JSON.stringify(empty.json.collectionStats)}`);
  must(empty.json.collectionStats.every((stat) => stat.rate === null), `VC11 零提交填写率应为 null：${JSON.stringify(empty.json.collectionStats)}`);

  // 两份提交、量表分别取 4 与 2：既验填写率，也验「各选项分布」（A-09）。
  for (const answers of [
    { "s-feedback": "很有收获", "s-confidence": "4" },
    { "s-feedback": "一般", "s-confidence": "2" },
  ]) {
    const submitted = await request("POST", "/api/submissions", {
      json: { slug, formVersionId: versionId, answers },
    });
    must(submitted.status === 201, `VC11 收集页提交失败（${String(submitted.status)}）：${firstLine(submitted.text)}`);
  }
  const dashboard = await request("GET", `/api/forms/${formId}/submissions`, { cookie: ctx.cookie });
  must(dashboard.status === 200, `VC11 回收看板失败（${String(dashboard.status)}）`);
  must(dashboard.json.summary.kind === "survey", "VC11 回收看板类型不是 survey");
  const feedback = dashboard.json.collectionStats.find((stat) => stat.itemId === "s-feedback");
  const confidence = dashboard.json.collectionStats.find((stat) => stat.itemId === "s-confidence");
  must(feedback?.answered === 2 && feedback.rate === 1, `VC11 简答回收数不对：${JSON.stringify(feedback)}`);
  must(confidence?.rate === 1, `VC11 量表填写率不对：${JSON.stringify(confidence)}`);
  const confidenceOptions = confidence?.options ?? [];
  must(confidenceOptions.length === 5, `VC11 量表应给出 5 档分布：${JSON.stringify(confidenceOptions)}`);
  const byValue = Object.fromEntries(confidenceOptions.map((option) => [option.optionId, option.count]));
  must(byValue["4"] === 1 && byValue["2"] === 1 && byValue["1"] === 0, `VC11 量表分布计数不对：${JSON.stringify(byValue)}`);
  must(confidenceOptions.find((option) => option.optionId === "4")?.rate === 0.5, "VC11 量表选项占比应为 1/2");
  must(dashboard.json.itemStats.length === 0, `VC11 survey 不应出现正确率：${JSON.stringify(dashboard.json.itemStats)}`);

  const csv = await request("GET", `/api/forms/${formId}/submissions.csv`, { cookie: ctx.cookie });
  must(csv.status === 200, `VC11 CSV 导出失败（${String(csv.status)}）`);
  must(csv.text.includes("s-feedback") && csv.text.includes("很有收获"), `VC11 CSV 未回收填写数据：${firstLine(csv.text)}`);
}

/**
 * VC12：提交后答案解析开关（省赛附加 A-18）。
 *
 * 三个命题：
 * 1. 默认关闭：提交响应里连 `review` 键都没有，`GET /f/:slug` 依然零答案；
 * 2. 开启后：`review` 只随这次提交返回，选项 id 已换成文字，简答 `correct: null`；
 * 3. 开关是表单级设置，不进版本快照——开启后版本号不变。
 */
async function vc12AnswerReview(request, ctx) {
  const schema = {
    meta: { version: 1, kind: "quiz", title: "verify · 答案解析", objectives: [], totalScore: 10 },
    items: [
      {
        id: "r-single",
        type: "single",
        title: "一加一等于",
        options: [
          { id: "op1", text: "1" },
          { id: "op2", text: "2" },
        ],
        answer: "op2",
        score: 5,
        required: true,
        explanation: "基础加法",
      },
      { id: "r-short", type: "short", title: "说说思路", required: false, score: 5, maxLength: 100 },
    ],
  };
  const created = await request("POST", "/api/forms", {
    cookie: ctx.cookie,
    json: { title: schema.meta.title, kind: "quiz", schema },
  });
  must(created.status === 201, `VC12 建表单失败（${String(created.status)}）`);
  const formId = created.json.form.id;
  const versionId = created.json.version.id;
  const published = await request("POST", `/api/forms/${formId}/publish`, {
    cookie: ctx.cookie,
    json: { versionId },
  });
  must(published.status === 200, `VC12 发布失败（${String(published.status)}）`);
  const slug = published.json.slug;

  const settings = await request("GET", `/api/forms/${formId}/settings`, { cookie: ctx.cookie });
  must(settings.status === 200 && settings.json.showAnswersAfterSubmit === false, `VC12 默认应关闭：${settings.text}`);

  const answers = { "r-single": "op2", "r-short": "因为 1+1=2" };
  const closed = await request("POST", "/api/submissions", {
    json: { slug, formVersionId: versionId, answers },
  });
  must(closed.status === 201, `VC12 关闭态提交失败（${String(closed.status)}）`);
  must(!Object.hasOwn(closed.json, "review"), "VC12 关闭时提交响应不应带 review");
  must(!closed.text.includes("基础加法"), "VC12 关闭时提交响应泄露了解析");

  const enabled = await request("POST", `/api/forms/${formId}/settings`, {
    cookie: ctx.cookie,
    json: { showAnswersAfterSubmit: true },
  });
  must(enabled.status === 200 && enabled.json.showAnswersAfterSubmit === true, `VC12 开启失败：${enabled.text}`);

  const opened = await request("POST", "/api/submissions", {
    json: { slug, formVersionId: versionId, answers },
  });
  must(opened.status === 201, `VC12 开启态提交失败（${String(opened.status)}）`);
  const review = opened.json.review;
  must(Array.isArray(review) && review.length === 2, `VC12 review 应有 2 条：${opened.text}`);
  must(review[0].given === "2" && review[0].expected === "2" && review[0].correct === true, `VC12 单选题回看不对：${JSON.stringify(review[0])}`);
  must(review[0].explanation === "基础加法", "VC12 解析没有随 review 返回");
  must(review[1].correct === null && review[1].expected === "", `VC12 简答应为 null/空串：${JSON.stringify(review[1])}`);

  const view = await request("GET", `/f/${slug}`);
  must(view.status === 200 && !view.text.includes("基础加法") && !view.text.includes('"answer"'), "VC12 开启后公开视图仍应零答案");

  const detail = await request("GET", `/api/forms/${formId}`, { cookie: ctx.cookie });
  must(detail.json.version.n === 1, "VC12 展示设置不应产生新版本");
}

/**
 * VC13：单题修改（省赛附加 A-20 / P18）。
 *
 * 三段：
 * 1. **建议只改这一题**：mock 生成三题以上的卷子（第一道题是 `q_single`），带
 *    `targetItemId` 请求建议 → `scope` 是 item、ops/changes 全指向这道题、建议
 *    本身不写库；采用后其余题字节不变。
 * 2. **答案改动进判分口径**：发布改前版本并交一份老答案 → 再 PATCH `setAnswer`
 *    （新版本 v3，**发布指针仍停在 v2**）→ 发布 v3 后用同一份老答案提交，该题判错；
 *    再按 `?versionId=v2` 查历史看板，旧提交得分不变。
 * 3. **作用域兜底**：不存在的 `targetItemId` 回 422，且不产生版本。
 *
 * 「模型越界被拦」在 HTTP 层构造不出来（mock 不越界），归
 * `packages/llm/src/patch-suggest.test.ts` 与 `server/src/suggest-route.test.ts`
 * 的单测覆盖——这里不假装验证过。
 */
async function vc13SingleItemEdit(request, ctx) {
  const sse = await request("POST", "/api/generate", { json: { requirement: GEN_REQUIREMENT } });
  must(sse.status === 200, `VC13 生成接口失败（${String(sse.status)}）：${firstLine(sse.text)}`);
  const nodes = parseSse(sse.text)
    .filter((event) => event.type === "field")
    .map((event) => event.node);
  const schema = buildGeneratedQuiz(nodes);
  must(schema.items.length >= 3, `VC13 至少需要 3 道题，实际 ${String(schema.items.length)}`);

  const created = await request("POST", "/api/forms", {
    cookie: ctx.cookie,
    json: { title: schema.meta.title, kind: "quiz", schema, source: "generate" },
  });
  must(created.status === 201, `VC13 建表单失败（${String(created.status)}）：${firstLine(created.text)}`);
  const formId = created.json.form.id;
  const v1 = created.json.version.id;
  // 建表单的响应不带 schema（契约如此），从详情读回落库后的形状（已补默认值）。
  const initial = await request("GET", `/api/forms/${formId}`, { cookie: ctx.cookie });
  must(initial.status === 200, `VC13 读详情失败（${String(initial.status)}）`);
  const storedBefore = initial.json.schema.items.map((item) => JSON.stringify(item));
  const targetIndex = 1;
  const target = initial.json.schema.items[targetIndex];
  // 题号只数题目、不数分节：mock 卷第一项是分节，目标题是「第 1 题」。
  const targetOrdinal = initial.json.schema.items
    .slice(0, targetIndex + 1)
    .filter((item) => item.type !== "section").length;
  must(target !== undefined && target.type === "single", `VC13 目标题应是单选题：${JSON.stringify(target)}`);

  // ── 第 1 段：单题建议 ────────────────────────────────────────────────
  const suggested = await request("POST", `/api/forms/${formId}/suggest`, {
    cookie: ctx.cookie,
    json: { baseVersionId: v1, instruction: "把这题改简单点", targetItemId: target.id },
  });
  must(suggested.status === 200, `VC13 单题建议失败（${String(suggested.status)}）：${firstLine(suggested.text)}`);
  must(suggested.json.scope?.kind === "item" && suggested.json.scope.itemId === target.id,
    `VC13 scope 应指向目标题：${JSON.stringify(suggested.json.scope)}`);
  must(suggested.json.ops.length > 0, "VC13 单题建议不应为空");
  must(suggested.json.ops.every((op) => op.itemId === target.id),
    `VC13 建议越界：${JSON.stringify(suggested.json.ops)}`);
  must(suggested.json.changes.length > 0 && suggested.json.changes.every((change) => change.where.startsWith(`第 ${String(targetOrdinal)} 题`)),
    `VC13 changes 应只含第 ${String(targetOrdinal)} 题：${JSON.stringify(suggested.json.changes)}`);

  // 建议本身不写库：版本号仍停在 v1。
  const afterSuggest = await request("GET", `/api/forms/${formId}`, { cookie: ctx.cookie });
  must(afterSuggest.json.version.n === 1, `VC13 建议不应写库，实际 n=${String(afterSuggest.json.version.n)}`);

  const adopted = await request("PATCH", `/api/forms/${formId}`, {
    cookie: ctx.cookie,
    json: { baseVersionId: v1, ops: suggested.json.ops },
  });
  must(adopted.status === 200, `VC13 采用建议失败（${String(adopted.status)}）：${firstLine(adopted.text)}`);
  must(adopted.json.version.n === 2, `VC13 采用后应为 v2，实际 n=${String(adopted.json.version.n)}`);
  const v2 = adopted.json.version.id;
  const afterAdopt = adopted.json.schema.items.map((item) => JSON.stringify(item));
  for (const [index, serialized] of storedBefore.entries()) {
    if (index === targetIndex) continue;
    must(afterAdopt[index] === serialized, `VC13 采用建议后第 ${String(index + 1)} 题被改动了`);
  }
  must(afterAdopt[targetIndex] !== storedBefore[targetIndex], "VC13 目标题应当发生变化");

  // ── 第 2 段：改答案 → 新版本、发布指针不随草稿走 ─────────────────────
  const publishedV2 = await request("POST", `/api/forms/${formId}/publish`, {
    cookie: ctx.cookie,
    json: { versionId: v2 },
  });
  must(publishedV2.status === 200, `VC13 发布 v2 失败（${String(publishedV2.status)}）`);
  const slug = publishedV2.json.slug;
  const oldAnswer = typeof target.answer === "string" ? target.answer : "b";
  const baseline = await request("POST", "/api/submissions", {
    json: { slug, formVersionId: v2, answers: { [target.id]: oldAnswer } },
  });
  must(baseline.status === 201, `VC13 基准提交失败（${String(baseline.status)}）`);
  must(baseline.json.score === target.score, `VC13 基准得分应为 ${String(target.score)}，实际 ${String(baseline.json.score)}`);

  const otherOption = target.options.find((option) => option.id !== oldAnswer);
  must(otherOption !== undefined, "VC13 目标题没有第二个选项可改成");
  const answerPatched = await request("PATCH", `/api/forms/${formId}`, {
    cookie: ctx.cookie,
    json: {
      baseVersionId: v2,
      ops: [{ op: "setAnswer", itemId: target.id, answer: { type: "single", answer: otherOption.id } }],
    },
  });
  must(answerPatched.status === 200, `VC13 改答案失败（${String(answerPatched.status)}）：${firstLine(answerPatched.text)}`);
  must(answerPatched.json.version.n === 3, `VC13 改答案应产生 v3，实际 n=${String(answerPatched.json.version.n)}`);
  const v3 = answerPatched.json.version.id;

  // D4：草稿前进到 v3，但发布指针仍停在 v2；收集页仍发 v2。
  const afterAnswer = await request("GET", `/api/forms/${formId}`, { cookie: ctx.cookie });
  must(afterAnswer.json.form.draftVersionId === v3, `VC13 草稿指针应到 v3：${String(afterAnswer.json.form.draftVersionId)}`);
  must(afterAnswer.json.form.publishedVersionId === v2, `VC13 改答案不应前移发布指针：${String(afterAnswer.json.form.publishedVersionId)}`);
  const publicBeforePublish = await request("GET", `/f/${slug}`);
  must(publicBeforePublish.json.versionId === v2, `VC13 收集页应仍指向 v2：${String(publicBeforePublish.json.versionId)}`);

  const publishedV3 = await request("POST", `/api/forms/${formId}/publish`, {
    cookie: ctx.cookie,
    json: { versionId: v3 },
  });
  must(publishedV3.status === 200, `VC13 发布 v3 失败（${String(publishedV3.status)}）：${firstLine(publishedV3.text)}`);

  const staleAnswer = await request("POST", "/api/submissions", {
    json: { slug, formVersionId: v3, answers: { [target.id]: oldAnswer } },
  });
  must(staleAnswer.status === 201, `VC13 老答案提交失败（${String(staleAnswer.status)}）`);
  must(staleAnswer.json.score === 0, `VC13 改答案后老答应判错得 0，实际 ${String(staleAnswer.json.score)}`);
  must(staleAnswer.json.maxScore === schema.meta.totalScore,
    `VC13 满分应为 ${String(schema.meta.totalScore)}，实际 ${String(staleAnswer.json.maxScore)}`);

  // 历史提交按它自己的 v2 快照判分：发布 v3 之后，v2 的看板仍是 5 分。
  const oldDashboard = await request("GET", `/api/forms/${formId}/submissions?versionId=${encodeURIComponent(v2)}`, { cookie: ctx.cookie });
  must(oldDashboard.status === 200, `VC13 历史看板失败（${String(oldDashboard.status)}）`);
  must(oldDashboard.json.rows.length === 1 && oldDashboard.json.rows[0].score === target.score,
    `VC13 旧版提交得分被改答案影响：${JSON.stringify(oldDashboard.json.rows)}`);

  // ── 第 3 段：不存在的目标题 → 422，且不产生版本 ─────────────────────
  const missing = await request("POST", `/api/forms/${formId}/suggest`, {
    cookie: ctx.cookie,
    json: { baseVersionId: v3, instruction: "改一下这题", targetItemId: "q_missing" },
  });
  must(missing.status === 422, `VC13 不存在的目标题应 422，实际 ${String(missing.status)}：${firstLine(missing.text)}`);
  const afterMissing = await request("GET", `/api/forms/${formId}`, { cookie: ctx.cookie });
  must(afterMissing.json.version.n === 3, `VC13 422 不应产生版本，实际 n=${String(afterMissing.json.version.n)}`);
}

/** 把 SSE 文本切成事件对象。注释帧（心跳 `: ping`）没有 data，自然被丢掉。 */
function parseSse(text) {
  const events = [];
  for (const block of text.split("\n\n")) {
    let name = null;
    let data = null;
    for (const line of block.split("\n")) {
      if (line.startsWith("event: ")) name = line.slice("event: ".length).trim();
      else if (line.startsWith("data: ")) data = line.slice("data: ".length);
    }
    if (name === null || data === null) continue;
    const parsed = JSON.parse(data);
    events.push({ ...parsed, name });
  }
  return events;
}

/**
 * VC14：通用 JSON Patch + 重做栈（2026-11-02）。
 *
 * 三段：
 * 1. RFC 6902 的 replace 能改题目字段，响应里的 `changes` 仍是受限 op 的人话 diff；
 * 2. 越界路径（删题）整包 400，版本号不动；
 * 3. 撤销 → 重做回到同一版本；撤销后再改，重做栈清空（不会把旧分支拨回来）。
 */
async function vc14JsonPatchAndRedo(request, ctx) {
  const schema = JSON.parse(JSON.stringify(QUIZ_SCHEMA));
  const created = await request("POST", "/api/forms", {
    cookie: ctx.cookie,
    json: { title: schema.meta.title, kind: "quiz", schema, source: "generate" },
  });
  must(created.status === 201, `VC14 建表单失败（${String(created.status)}）：${firstLine(created.text)}`);
  const formId = created.json.form.id;
  const v1 = created.json.version.id;

  const patched = await request("PATCH", `/api/forms/${formId}`, {
    cookie: ctx.cookie,
    json: {
      baseVersionId: v1,
      jsonPatch: [
        { op: "replace", path: "/items/0/title", value: "JSON Patch 改过的题干" },
        { op: "replace", path: "/items/0/score", value: 7 },
      ],
    },
  });
  must(patched.status === 200, `VC14 通用 Patch 失败（${String(patched.status)}）：${firstLine(patched.text)}`);
  must(patched.json.version.n === 2, `VC14 通用 Patch 应产生 v2，实际 n=${String(patched.json.version.n)}`);
  const itemChanges = patched.json.changes.filter((change) => change.itemId === "v-single");
  must(
    itemChanges.map((change) => change.op).join(",") === "setStem,setScore",
    `VC14 changes 应翻译回 setStem,setScore：${JSON.stringify(patched.json.changes)}`,
  );
  must(patched.json.schema.meta.totalScore === 22, `VC14 总分应为 22，实际 ${String(patched.json.schema.meta.totalScore)}`);

  const structural = await request("PATCH", `/api/forms/${formId}`, {
    cookie: ctx.cookie,
    json: { baseVersionId: patched.json.version.id, jsonPatch: [{ op: "remove", path: "/items/1" }] },
  });
  must(structural.status === 400, `VC14 删题应 400，实际 ${String(structural.status)}：${firstLine(structural.text)}`);
  const afterReject = await request("GET", `/api/forms/${formId}`, { cookie: ctx.cookie });
  must(afterReject.json.version.n === 2, `VC14 被拒的 Patch 不应写库，实际 n=${String(afterReject.json.version.n)}`);

  const undo = await request("POST", `/api/forms/${formId}/undo`, {
    cookie: ctx.cookie,
    json: { fromVersionId: patched.json.version.id },
  });
  must(undo.status === 200 && undo.json.undone === true, `VC14 撤销失败：${firstLine(undo.text)}`);
  must(undo.json.redoAvailable === true, "VC14 撤销后 redoAvailable 应为 true");

  const redo = await request("POST", `/api/forms/${formId}/redo`, {
    cookie: ctx.cookie,
    json: { fromVersionId: undo.json.version.id },
  });
  must(redo.status === 200 && redo.json.redone === true, `VC14 重做失败：${firstLine(redo.text)}`);
  must(redo.json.version.id === patched.json.version.id, "VC14 重做应回到被撤销的那一版");
  must(redo.json.redoAvailable === false, "VC14 重做到底后 redoAvailable 应为 false");

  // 再撤销一次，然后从父版本改出新版本：旧的重做分支必须作废。
  const undoAgain = await request("POST", `/api/forms/${formId}/undo`, {
    cookie: ctx.cookie,
    json: { fromVersionId: redo.json.version.id },
  });
  must(undoAgain.json.redoAvailable === true, "VC14 第二次撤销后应有可重做项");
  const branched = await request("PATCH", `/api/forms/${formId}`, {
    cookie: ctx.cookie,
    json: { baseVersionId: undoAgain.json.version.id, ops: [{ op: "setStem", itemId: "v-single", title: "另一条分支" }] },
  });
  must(branched.status === 200, `VC14 撤销后再改失败：${firstLine(branched.text)}`);
  const staleRedo = await request("POST", `/api/forms/${formId}/redo`, {
    cookie: ctx.cookie,
    json: { fromVersionId: branched.json.version.id },
  });
  must(staleRedo.json.redone === false, "VC14 撤销后再改，旧分支不应还能重做");
}

/**
 * VC15：覆盖矩阵补题（2026-11-03）。
 *
 * 三段：合法知识点 × 层级回一道候选、**不写库**；知识点不在大纲里 422；
 * 旧 baseVersionId 409（补题和改题一样以草稿指针为基准）。
 */
async function vc15SupplementItem(request, ctx) {
  const schema = JSON.parse(JSON.stringify(QUIZ_SCHEMA));
  const created = await request("POST", "/api/forms", {
    cookie: ctx.cookie,
    json: { title: schema.meta.title, kind: "quiz", schema, source: "generate" },
  });
  must(created.status === 201, `VC15 建表单失败（${String(created.status)}）：${firstLine(created.text)}`);
  const formId = created.json.form.id;
  const v1 = created.json.version.id;

  const suggested = await request("POST", `/api/forms/${formId}/supplement`, {
    cookie: ctx.cookie,
    json: { baseVersionId: v1, knowledgePoint: "kp-vertex", bloom: "apply" },
  });
  must(suggested.status === 200, `VC15 补题失败（${String(suggested.status)}）：${firstLine(suggested.text)}`);
  must(suggested.json.item.type !== "section" && suggested.json.item.type !== "scale", "VC15 补题不能回分节/量表");
  must(suggested.json.item.knowledgePoint === "kp-vertex", `VC15 知识点应钉在请求上：${JSON.stringify(suggested.json.item)}`);
  must(suggested.json.item.bloom === "apply", `VC15 层级应钉在请求上：${JSON.stringify(suggested.json.item)}`);
  must(suggested.json.source === "mock", `VC15 应标注 mock 来源，实际 ${String(suggested.json.source)}`);
  must(typeof suggested.json.item.id === "string" && suggested.json.item.id.startsWith("q_"), "VC15 题目 id 应由服务端生成");

  const after = await request("GET", `/api/forms/${formId}`, { cookie: ctx.cookie });
  must(after.json.version.n === 1, `VC15 补题不应写库，实际 n=${String(after.json.version.n)}`);

  const unknown = await request("POST", `/api/forms/${formId}/supplement`, {
    cookie: ctx.cookie,
    json: { baseVersionId: v1, knowledgePoint: "kp_missing", bloom: "apply" },
  });
  must(unknown.status === 422, `VC15 未知知识点应 422，实际 ${String(unknown.status)}`);
  const stale = await request("POST", `/api/forms/${formId}/supplement`, {
    cookie: ctx.cookie,
    json: { baseVersionId: "v_stale", knowledgePoint: "kp-vertex", bloom: "apply" },
  });
  must(stale.status === 409, `VC15 旧版本应 409，实际 ${String(stale.status)}`);
}

/**
 * VC16：主观题 AI 辅助评分（A-23）。
 *
 * 五段：表单开关默认关闭时 403；开启后只回建议（mock 给满分一半）；
 * **不写 manual_grades**；只接受简答；旧版/别人不可见由归属与提交版本约束。
 */
async function vc16AiGrade(request, ctx) {
  const schema = {
    meta: { version: 1, kind: "quiz", title: "AI 评分卷", objectives: [], totalScore: 10 },
    items: [
      {
        id: "g-single",
        type: "single",
        title: "单选",
        required: true,
        score: 5,
        options: [
          { id: "a", text: "A" },
          { id: "b", text: "B" },
        ],
        answer: "a",
      },
      { id: "g-short", type: "short", title: "简答", required: true, score: 5, maxLength: 100 },
    ],
  };
  const created = await request("POST", "/api/forms", {
    cookie: ctx.cookie,
    json: { title: schema.meta.title, kind: "quiz", schema, source: "generate" },
  });
  must(created.status === 201, `VC16 建表单失败（${String(created.status)}）：${firstLine(created.text)}`);
  const formId = created.json.form.id;
  const versionId = created.json.version.id;
  const published = await request("POST", `/api/forms/${formId}/publish`, {
    cookie: ctx.cookie,
    json: { versionId },
  });
  must(published.status === 200, `VC16 发布失败（${String(published.status)}）：${firstLine(published.text)}`);
  const submitted = await request("POST", "/api/submissions", {
    json: {
      slug: published.json.slug,
      formVersionId: versionId,
      answers: { "g-single": "a", "g-short": "先把函数配方，顶点横坐标是 -b/2a。" },
    },
  });
  must(submitted.status === 201, `VC16 提交失败（${String(submitted.status)}）：${firstLine(submitted.text)}`);
  const submissionId = submitted.json.submissionId;
  const path = `/api/forms/${formId}/submissions/${submissionId}/ai-grade`;

  const closed = await request("POST", path, { cookie: ctx.cookie, json: { itemId: "g-short" } });
  must(closed.status === 403, `VC16 默认关闭应 403，实际 ${String(closed.status)}`);

  const enabled = await request("POST", `/api/forms/${formId}/settings`, {
    cookie: ctx.cookie,
    json: { showAnswersAfterSubmit: false, aiGradingEnabled: true },
  });
  must(enabled.status === 200 && enabled.json.aiGradingEnabled === true, "VC16 开启 AI 评分失败");

  const suggested = await request("POST", path, { cookie: ctx.cookie, json: { itemId: "g-short" } });
  must(suggested.status === 200, `VC16 建议失败（${String(suggested.status)}）：${firstLine(suggested.text)}`);
  must(suggested.json.suggestedScore === 2, `VC16 mock 建议应为满分一半 2，实际 ${String(suggested.json.suggestedScore)}`);
  must(suggested.json.maxScore === 5, `VC16 满分应为 5，实际 ${String(suggested.json.maxScore)}`);
  must(suggested.json.source === "mock", `VC16 应标注 mock 来源，实际 ${String(suggested.json.source)}`);
  must(suggested.json.promptVersion === "grade.v1", `VC16 prompt 版本应为 grade.v1，实际 ${String(suggested.json.promptVersion)}`);

  const rows = await request("GET", `/api/forms/${formId}/submissions`, { cookie: ctx.cookie });
  const row = rows.json.rows.find((entry) => entry.submissionId === submissionId);
  must(row !== undefined, "VC16 找不到刚提交的行");
  must(Object.keys(row.manualScores).length === 0, `VC16 建议不应落分：${JSON.stringify(row.manualScores)}`);
  must(row.pendingScore === 5, `VC16 待批分应仍为 5，实际 ${String(row.pendingScore)}`);

  const wrongType = await request("POST", path, { cookie: ctx.cookie, json: { itemId: "g-single" } });
  must(wrongType.status === 400, `VC16 单选题应 400，实际 ${String(wrongType.status)}`);
}

/**
 * VC17：进程内模型运行设置（2026-11-03）。
 *
 * 「网页改配置」只改当前进程：登录后才能读；切到 replay 立即体现在运行配置与
 * `/healthz`；Key 只以 `hasApiKey` 出现；非法输入 400 且不改变正在跑的模式。
 */
async function vc17LlmSettings(request, ctx) {
  const anonymous = await request("GET", "/api/settings/llm");
  must(anonymous.status === 401, `VC17 未登录读取应 401，实际 ${String(anonymous.status)}`);

  const initial = await request("GET", "/api/settings/llm", { cookie: ctx.cookie });
  must(initial.status === 200, `VC17 读取设置失败（${String(initial.status)}）：${firstLine(initial.text)}`);
  must(initial.json.mode === "mock", `VC17 启动模式应为 mock，实际 ${String(initial.json.mode)}`);
  must(initial.json.hasApiKey === false, "VC17 mock 启动不应有 Key");
  must(!initial.text.includes('"apiKey"'), "VC17 响应体出现了 apiKey 键");

  const anonModels = await request("POST", "/api/settings/llm/models", { json: {} });
  must(anonModels.status === 401, `VC17 未登录拉取模型列表应 401，实际 ${String(anonModels.status)}`);
  const offlineModels = await request("POST", "/api/settings/llm/models", {
    cookie: ctx.cookie,
    json: { mode: "mock" },
  });
  must(
    offlineModels.status === 200 &&
      offlineModels.json?.source === "offline" &&
      Array.isArray(offlineModels.json?.models) &&
      offlineModels.json.models.includes("deepseek-chat"),
    `VC17 离线拉取模型列表异常：${firstLine(offlineModels.text)}`,
  );

  const switched = await request("POST", "/api/settings/llm", {
    cookie: ctx.cookie,
    json: { mode: "replay", baseUrl: "https://api.example.com/v1", model: "verify-model", costMode:"quick",generationCallLimit:3 },
  });
  must(switched.status === 200, `VC17 切换 replay 失败（${String(switched.status)}）：${firstLine(switched.text)}`);
  must(switched.json.mode === "replay", `VC17 模式应变为 replay，实际 ${String(switched.json.mode)}`);

  const after = await request("GET", "/api/settings/llm", { cookie: ctx.cookie });
  must(after.json.costMode==="quick" && after.json.generationCallLimit===3,"VC17 出题预算未生效");
  must(after.json.mode === "replay", "VC17 切换后 GET 未反映新模式");
  must(after.json.model === "verify-model", `VC17 模型名未生效：${String(after.json.model)}`);

  // `/healthz` 回的是运行值而不是启动值：网页切完模式，探测端点不能继续报 mock。
  const health = await request("GET", "/healthz");
  must(health.status === 200, `VC17 healthz 不可用（${String(health.status)}）`);
  must(health.json.llmMode === "replay", `VC17 healthz 仍报启动模式：${String(health.json.llmMode)}`);

  const invalid = await request("POST", "/api/settings/llm", {
    cookie: ctx.cookie,
    json: { mode: "live", baseUrl: "https://api.example.com/v1", model: "verify-model" },
  });
  must(invalid.status === 400, `VC17 live 缺 Key 应 400，实际 ${String(invalid.status)}`);
  const stillReplay = await request("GET", "/api/settings/llm", { cookie: ctx.cookie });
  must(stillReplay.json.mode === "replay", "VC17 失败更新不应改变正在运行的模式");

  must(stillReplay.json.generationCallLimit===3,"VC17 更新失败后丢失上限");
  // 还原 mock：VC17 是最后一条，但让脚本的最终状态与启动时一致，避免后续加用例时踩坑。
  const restored = await request("POST", "/api/settings/llm", {
    cookie: ctx.cookie,
    json: { costMode:"standard", generationCallLimit:null, mode: "mock", baseUrl: "https://api.deepseek.com/v1", model: "deepseek-chat" },
  });
  must(restored.status === 200, `VC17 还原 mock 失败（${String(restored.status)}）`);
  must(restored.json.generationCallLimit===undefined && restored.json.costMode==="standard","VC17 未清除上限");
  must(restored.json.mode === "mock", "VC17 未还原到 mock");
}

/**
 * VC18：删除表单（2026-11-05）。
 *
 * 验收的是「删除」的对外语义而不是物理行：列表不再返回、详情 404、学生短链 404、
 * 提交统计 404；重复删除仍是 404。版本行是否保留由 `forms-route.test.ts` 直接查库钉住。
 */
async function vc18DeleteForm(request, ctx) {
  const created = await request("POST", "/api/forms", {
    cookie: ctx.cookie,
    json: { title: QUIZ_SCHEMA.meta.title, kind: "quiz", schema: QUIZ_SCHEMA },
  });
  must(created.status === 201, `VC18 建表单失败（${String(created.status)}）：${firstLine(created.text)}`);
  const formId = created.json.form.id;
  const versionId = created.json.version.id;

  const published = await request("POST", `/api/forms/${formId}/publish`, {
    cookie: ctx.cookie,
    json: { versionId },
  });
  must(published.status === 200, `VC18 发布失败（${String(published.status)}）：${firstLine(published.text)}`);
  const slug = published.json.slug;

  const deleted = await request("DELETE", `/api/forms/${formId}`, { cookie: ctx.cookie });
  must(deleted.status === 200, `VC18 删除失败（${String(deleted.status)}）：${firstLine(deleted.text)}`);
  must(deleted.json.ok === true && deleted.json.formId === formId, `VC18 删除响应不对：${firstLine(deleted.text)}`);

  const list = await request("GET", "/api/forms", { cookie: ctx.cookie });
  must(list.status === 200, `VC18 列表读取失败（${String(list.status)}）`);
  must(
    !(list.json.forms ?? []).some((form) => form.id === formId),
    `VC18 删除后列表仍返回该表单：${firstLine(list.text)}`,
  );

  const detail = await request("GET", `/api/forms/${formId}`, { cookie: ctx.cookie });
  must(detail.status === 404, `VC18 删除后详情应 404，实际 ${String(detail.status)}`);

  const fill = await request("GET", `/f/${slug}`);
  must(fill.status === 404, `VC18 删除后学生短链应 404，实际 ${String(fill.status)}`);

  const submissions = await request("GET", `/api/forms/${formId}/submissions`, { cookie: ctx.cookie });
  must(submissions.status === 404, `VC18 删除后提交统计应 404，实际 ${String(submissions.status)}`);

  const again = await request("DELETE", `/api/forms/${formId}`, { cookie: ctx.cookie });
  must(again.status === 404, `VC18 重复删除应 404，实际 ${String(again.status)}`);
}

/**
 * VC19：规范化回放一致性（N-04）。
 *
 * 通过子进程运行 `scripts/replay-canonical.mjs --json`，让它自起独立的
 * `LLM_MODE=replay` 临时服务（不干扰 VC1–VC18 使用的 `LLM_MODE=mock` 服务），
 * 对 `math-quadratic` 预置需求连续生成两次并断言规范化 SSE 逐字节与 SHA-256 一致。
 */
async function vc19CanonicalReplay() {
  const scriptPath = join(ROOT, "scripts", "replay-canonical.mjs");
  const { stdout, stderr } = await new Promise((done, fail) => {
    execFile(
      process.execPath,
      [scriptPath, "--json"],
      { cwd: ROOT, timeout: 30_000, maxBuffer: 4 * 1024 * 1024 },
      (error, out, err) => {
        if (error !== null) {
          fail(new CheckFailure(`VC19 子进程失败：${firstLine(err || out || error.message)}`));
          return;
        }
        done({ stdout: out, stderr: err });
      },
    );
  });

  let parsed;
  try {
    parsed = JSON.parse(stdout.trim());
  } catch {
    throw new CheckFailure(`VC19 输出不是合法 JSON：${firstLine(stdout || stderr)}`);
  }
  must(parsed.ok === true, `VC19 ok 应为 true，实际 ${JSON.stringify(parsed)}`);
  must(
    typeof parsed.sha256 === "string" && /^[0-9a-f]{64}$/.test(parsed.sha256),
    `VC19 sha256 应为 64 位小写十六进制，实际 ${String(parsed.sha256)}`,
  );
  must(
    typeof parsed.events === "number" && Number.isInteger(parsed.events) && parsed.events > 0,
    `VC19 events 应为正整数，实际 ${String(parsed.events)}`,
  );
  must(
    typeof parsed.bytes === "number" && Number.isInteger(parsed.bytes) && parsed.bytes > 0,
    `VC19 bytes 应为正整数，实际 ${String(parsed.bytes)}`,
  );
}

/**
 * VC20：答案独立核对（P45）。
 *
 * 带 `verifyAnswers: true` 调 `/api/generate`：
 * 1. 事件流出现 `phase: "verify"`、`q_verify_demo` 的 `E_ANSWER_DISPUTED`（`disagree`/`single`/`suggestedAnswer: "a"`）
 *    与「答案核对完成：」摘要，且终态仍为 `done`（非阻断）；
 * 2. 组装并发布后，学生端 `GET /f/:slug` 响应体不含 `answer`、`explanation`、`suggestedAnswer`、`E_ANSWER_DISPUTED`。
 */
async function vc20AnswerVerify(request, ctx) {
  const sse = await request("POST", "/api/generate", {
    json: { requirement: GEN_REQUIREMENT, kind: "quiz", verifyAnswers: true },
  });
  must(sse.status === 200, `VC20 生成接口失败（${String(sse.status)}）：${firstLine(sse.text)}`);
  must(
    (sse.headers.get("content-type") ?? "").startsWith("text/event-stream"),
    `VC20 生成响应不是 SSE：${String(sse.headers.get("content-type"))}`,
  );

  const events = parseSse(sse.text);
  must(events.length > 0, "VC20 SSE 一个事件都没解析出来");

  const verifyPhase = events.find((event) => event.type === "phase" && event.phase === "verify");
  must(verifyPhase !== undefined, "VC20 SSE 缺少 phase=verify 事件");

  const disputeEvent = events.find(
    (event) =>
      event.type === "field_error" &&
      event.id === "q_verify_demo" &&
      Array.isArray(event.codes) &&
      event.codes.includes("E_ANSWER_DISPUTED"),
  );
  must(disputeEvent !== undefined, "VC20 SSE 缺少 q_verify_demo 的 E_ANSWER_DISPUTED 事件");

  let disputePayload = null;
  try {
    disputePayload = typeof disputeEvent.raw === "string" ? JSON.parse(disputeEvent.raw) : null;
  } catch {
    disputePayload = null;
  }
  must(
    disputePayload !== null &&
      disputePayload.verdict === "disagree" &&
      disputePayload.itemType === "single" &&
      disputePayload.suggestedAnswer === "a",
    `VC20 争议载荷格式不对：${String(disputeEvent.raw)}`,
  );

  const summaryEvent = events.find(
    (event) =>
      event.type === "thinking" &&
      typeof event.delta === "string" &&
      event.delta.startsWith("答案核对完成："),
  );
  must(summaryEvent !== undefined, "VC20 SSE 缺少「答案核对完成：」摘要事件");

  const terminal = events.at(-1);
  must(
    terminal?.type === "done",
    `VC20 核对不应阻断生成，终态应为 done，实际 ${String(terminal?.type)}`,
  );

  const nodes = events.filter((event) => event.type === "field").map((event) => event.node);
  must(
    nodes.some((node) => node?.id === "q_verify_demo"),
    "VC20 生成节点中缺少 q_verify_demo",
  );
  const schema = buildGeneratedQuiz(nodes);

  const created = await request("POST", "/api/forms", {
    cookie: ctx.cookie,
    json: { title: schema.meta.title, kind: "quiz", schema, source: "generate" },
  });
  must(created.status === 201, `VC20 建表单失败（${String(created.status)}）：${firstLine(created.text)}`);
  const formId = created.json.form.id;
  const versionId = created.json.version.id;

  const published = await request("POST", `/api/forms/${formId}/publish`, {
    cookie: ctx.cookie,
    json: { versionId },
  });
  must(published.status === 200, `VC20 发布失败（${String(published.status)}）：${firstLine(published.text)}`);
  const slug = published.json.slug;
  must(typeof slug === "string" && slug.length > 0, "VC20 发布没有返回 slug");

  const fill = await request("GET", `/f/${slug}`);
  must(fill.status === 200, `VC20 收集页打不开（${String(fill.status)}）：${firstLine(fill.text)}`);
  checkNoLeak("VC20 GET /f/:slug", fill.text);
  for (const key of ["answer", "explanation", "suggestedAnswer", "E_ANSWER_DISPUTED"]) {
    must(!fill.text.includes(key), `VC20 学生端响应体泄露了 ${key}`);
  }
}

/**
 * VC21：薄弱点诊断 → 巩固蓝图 → 派生巩固卷前后测对比闭环（P46）。
 *
 * 五步验证：
 * A. 创建并发布覆盖 `kp-vertex` 与 `kp-root`（单选 + 简答）的原测验；
 * B. 提交 3 份作答，使 `kp-root` 单选高频误选 `op2`（2/3 错），简答写入唯一金丝雀串；
 * C. 校验看板 `itemStats` 标出 `op2` 为 `isTopDistractor: true`，且 `masteryMatrix` 中 `kp-root` 掌握率低于 `kp-vertex`；
 * D. 调 `POST /api/forms/:id/remedial-blueprint` 锁定 `kp-root`：目标配额 >= 70%，且响应与需求不含金丝雀串；
 * E. 携带蓝图调 `POST /api/generate`（请求体不含金丝雀串，SSE 出现 `phase=plan`、`蓝图对照：` 与 `done`），
 *    再落库并发布带 `derivedFrom: sourceFormId` 的巩固卷、提交满分作答，验证看板 `derivedFrom.comparisons` 中 `kp-root` 为正增益。
 */
async function vc21RemedialLoop(request, ctx) {
  const canary = "CANARY_STUDENT_ANSWER_VC21";
  const sourceSchema = {
    meta: {
      version: 1,
      kind: "quiz",
      title: "verify · 薄弱点诊断原卷",
      objectives: [
        { id: "kp-vertex", name: "顶点与对称轴" },
        { id: "kp-root", name: "求根公式与判别式" },
      ],
      totalScore: 15,
    },
    items: [
      {
        id: "r-vertex",
        type: "single",
        title: "抛物线顶点横坐标是",
        options: [
          { id: "op1", text: "-b/2a" },
          { id: "op2", text: "b/2a" },
        ],
        answer: "op1",
        score: 5,
        bloom: "remember",
        knowledgePoint: "kp-vertex",
        required: true,
      },
      {
        id: "r-root-single",
        type: "single",
        title: "当判别式小于零时，一元二次方程实根个数是",
        options: [
          { id: "op1", text: "0 个实根" },
          { id: "op2", text: "2 个实根" },
          { id: "op3", text: "1 个实根" },
        ],
        answer: "op1",
        score: 5,
        bloom: "understand",
        knowledgePoint: "kp-root",
        required: true,
      },
      {
        id: "r-root-short",
        type: "short",
        title: "简述判别式符号与实根个数的关系",
        score: 5,
        bloom: "analyze",
        knowledgePoint: "kp-root",
        required: true,
        maxLength: 200,
      },
    ],
  };

  // Step A: 创建并发布原测验
  const createdSource = await request("POST", "/api/forms", {
    cookie: ctx.cookie,
    json: { title: sourceSchema.meta.title, kind: "quiz", schema: sourceSchema },
  });
  must(
    createdSource.status === 201,
    `VC21 创建原测验失败（${String(createdSource.status)}）：${firstLine(createdSource.text)}`,
  );
  const sourceFormId = createdSource.json.form.id;
  const sourceVersionId = createdSource.json.version.id;

  const publishedSource = await request("POST", `/api/forms/${sourceFormId}/publish`, {
    cookie: ctx.cookie,
    json: { versionId: sourceVersionId },
  });
  must(
    publishedSource.status === 200,
    `VC21 发布原测验失败（${String(publishedSource.status)}）：${firstLine(publishedSource.text)}`,
  );
  const sourceSlug = publishedSource.json.slug;

  // Step B: 提交 3 份答卷（2/3 错选 op2，简答包含金丝雀串）
  const studentAnswers = [
    { "r-vertex": "op1", "r-root-single": "op2", "r-root-short": `${canary}_1` },
    { "r-vertex": "op1", "r-root-single": "op2", "r-root-short": `${canary}_2` },
    { "r-vertex": "op1", "r-root-single": "op1", "r-root-short": canary },
  ];
  for (const answers of studentAnswers) {
    const sub = await request("POST", "/api/submissions", {
      json: { slug: sourceSlug, formVersionId: sourceVersionId, answers },
    });
    must(sub.status === 201, `VC21 提交原测验失败（${String(sub.status)}）：${firstLine(sub.text)}`);
  }

  // Step C: 校验看板高频干扰项与掌握率矩阵
  const sourceDashboard = await request("GET", `/api/forms/${sourceFormId}/submissions`, {
    cookie: ctx.cookie,
  });
  must(
    sourceDashboard.status === 200,
    `VC21 读取原测验看板失败（${String(sourceDashboard.status)}）：${firstLine(sourceDashboard.text)}`,
  );
  const rootSingleStat = (sourceDashboard.json.itemStats ?? []).find(
    (stat) => stat.itemId === "r-root-single",
  );
  must(
    Array.isArray(rootSingleStat?.options),
    `VC21 r-root-single 缺少 options 统计：${JSON.stringify(rootSingleStat)}`,
  );
  const op2Option = rootSingleStat.options.find((opt) => opt.optionId === "op2");
  must(
    op2Option !== undefined &&
      op2Option.isTopDistractor === true &&
      op2Option.isCorrect === false &&
      op2Option.count === 2,
    `VC21 op2 应标为高频干扰项：${JSON.stringify(rootSingleStat.options)}`,
  );

  const matrixRows = sourceDashboard.json.masteryMatrix?.rows ?? [];
  const kpVertexRow = matrixRows.find((row) => row.objectiveId === "kp-vertex");
  const kpRootRow = matrixRows.find((row) => row.objectiveId === "kp-root");
  must(
    typeof kpVertexRow?.overallRate === "number" &&
      typeof kpRootRow?.overallRate === "number" &&
      kpRootRow.overallRate < kpVertexRow.overallRate,
    `VC21 masteryMatrix 中 kp-root 掌握率应低于 kp-vertex：${JSON.stringify(matrixRows)}`,
  );

  must(kpRootRow.cells.analyze.pendingCount === 3 && kpRootRow.cells.analyze.rate === null &&
    kpRootRow.overallRate === 0.3333, "VC21 未批改的三份简答不应拉低客观题得分率");
  // Step D: 生成巩固蓝图并校验配额与隐私隔离
  const remedial = await request("POST", `/api/forms/${sourceFormId}/remedial-blueprint`, {
    cookie: ctx.cookie,
    json: {
      versionId: sourceVersionId,
      targets: [{ objectiveId: "kp-root" }],
      totalCount: 6,
    },
  });
  must(
    remedial.status === 200 && remedial.json?.ok === true,
    `VC21 巩固蓝图接口失败（${String(remedial.status)}）：${firstLine(remedial.text)}`,
  );
  const blueprint = remedial.json.blueprint;
  must(blueprint?.items?.length === 6 &&
    blueprint.items.every(item => item.score === 5 && item.action.trim().length > 1) &&
    blueprint.items.some(item => item.type === "short" && item.knowledgePoint === "kp-root" && item.rubric) &&
    blueprint.items.some(item => item.pitfall && item.knowledgePoint === "kp-root"),
  "VC21 巩固练习需要完整的逐题要求、相关错选和重点简答评分说明");
  const kpRootQuota = (blueprint?.quotas ?? [])
    .filter((quota) => quota.knowledgePoint === "kp-root")
    .reduce((sum, quota) => sum + quota.count, 0);
  must(
    typeof blueprint?.totalCount === "number" &&
      blueprint.totalCount > 0 &&
      kpRootQuota * 10 >= blueprint.totalCount * 7,
    `VC21 kp-root 配额应 >= 70%（${String(kpRootQuota)}/${String(blueprint?.totalCount)}）：${JSON.stringify(blueprint?.quotas)}`,
  );
  must(
    !remedial.text.includes(canary) &&
      typeof remedial.json.requirement === "string" &&
      remedial.json.requirement.length > 0 &&
      !remedial.json.requirement.includes(canary),
    `VC21 巩固蓝图或需求泄露了学生作答金丝雀串：${firstLine(remedial.text)}`,
  );

  // Step E: 携带蓝图调用生成流 + 创建发布派生巩固卷并验证前后测对比
  const generatePayload = {
    requirement: remedial.json.requirement,
    kind: "quiz",
    blueprint,
  };
  must(
    !JSON.stringify(generatePayload).includes(canary),
    "VC21 生成请求体包含学生作答金丝雀串",
  );
  const sse = await request("POST", "/api/generate", { json: generatePayload });
  must(sse.status === 200, `VC21 生成接口失败（${String(sse.status)}）：${firstLine(sse.text)}`);
  must(
    (sse.headers.get("content-type") ?? "").startsWith("text/event-stream"),
    `VC21 生成响应不是 SSE：${String(sse.headers.get("content-type"))}`,
  );
  must(!sse.text.includes(canary), "VC21 SSE 响应包含学生作答金丝雀串");

  const sseEvents = parseSse(sse.text);
  must(
    sseEvents.some((event) => event.type === "phase" && event.phase === "plan"),
    "VC21 带蓝图生成缺少 phase=plan 事件",
  );
  must(
    sseEvents.some(
      (event) =>
        event.type === "thinking" &&
        typeof event.delta === "string" &&
        event.delta.includes("蓝图对照："),
    ),
    "VC21 SSE 缺少「蓝图对照：」thinking 摘要",
  );
  must(
    sseEvents.at(-1)?.type === "done",
    `VC21 SSE 终态应为 done，实际 ${String(sseEvents.at(-1)?.type)}`,
  );

  const remedialSchema = {
    meta: {
      version: 1,
      kind: "quiz",
      title: "verify · 错题巩固卷",
      objectives: [{ id: "kp-root", name: "求根公式与判别式" }],
      totalScore: 10,
    },
    items: [
      {
        id: "rem-root-1",
        type: "single",
        title: "巩固变式：当判别式小于零时一元二次方程实根个数为",
        options: [
          { id: "op1", text: "0 个实根" },
          { id: "op2", text: "2 个实根" },
        ],
        answer: "op1",
        score: 5,
        bloom: "understand",
        knowledgePoint: "kp-root",
        required: true,
      },
      {
        id: "rem-root-2",
        type: "single",
        title: "巩固变式：判别式等于零时一元二次方程实根情况为",
        options: [
          { id: "op1", text: "两个相等实根" },
          { id: "op2", text: "无实根" },
        ],
        answer: "op1",
        score: 5,
        bloom: "apply",
        knowledgePoint: "kp-root",
        required: true,
      },
    ],
  };

  const createdRemedial = await request("POST", "/api/forms", {
    cookie: ctx.cookie,
    json: {
      title: remedialSchema.meta.title,
      kind: "quiz",
      schema: remedialSchema,
      source: "generate",
      derivedFrom: sourceFormId,
    },
  });
  must(
    createdRemedial.status === 201,
    `VC21 创建巩固卷失败（${String(createdRemedial.status)}）：${firstLine(createdRemedial.text)}`,
  );
  must(
    createdRemedial.json.form?.derivedFrom === sourceFormId,
    `VC21 巩固卷 derivedFrom 不匹配：${String(createdRemedial.json.form?.derivedFrom)}`,
  );
  const remedialFormId = createdRemedial.json.form.id;
  const remedialVersionId = createdRemedial.json.version.id;

  const publishedRemedial = await request("POST", `/api/forms/${remedialFormId}/publish`, {
    cookie: ctx.cookie,
    json: { versionId: remedialVersionId },
  });
  must(
    publishedRemedial.status === 200,
    `VC21 发布巩固卷失败（${String(publishedRemedial.status)}）：${firstLine(publishedRemedial.text)}`,
  );
  const remedialSlug = publishedRemedial.json.slug;

  const remedialSub = await request("POST", "/api/submissions", {
    json: {
      slug: remedialSlug,
      formVersionId: remedialVersionId,
      answers: { "rem-root-1": "op1", "rem-root-2": "op1" },
    },
  });
  must(
    remedialSub.status === 201 && remedialSub.json.score === 10,
    `VC21 提交巩固卷失败或得分不对（${String(remedialSub.status)}）：${firstLine(remedialSub.text)}`,
  );

  const remedialDashboard = await request("GET", `/api/forms/${remedialFormId}/submissions`, {
    cookie: ctx.cookie,
  });
  must(
    remedialDashboard.status === 200,
    `VC21 读取巩固卷看板失败（${String(remedialDashboard.status)}）：${firstLine(remedialDashboard.text)}`,
  );
  const derived = remedialDashboard.json.derivedFrom;
  must(
    derived !== undefined && derived.sourceFormId === sourceFormId,
    `VC21 derivedFrom.sourceFormId 应为 ${sourceFormId}，实际 ${JSON.stringify(derived)}`,
  );
  const kpRootDelta = (derived.comparisons ?? []).find((entry) => entry.objectiveId === "kp-root");
  must(
    kpRootDelta !== undefined &&
      derived.hasPendingGrades === true && kpRootDelta.beforeRate === 0.3333 &&
      kpRootDelta.afterRate === 1 &&
      typeof kpRootDelta.delta === "number" &&
      kpRootDelta.delta > 0,
    `VC21 kp-root 前后测对比应呈正增益：${JSON.stringify(derived.comparisons)}`,
  );
}

/**
 * VC22：课堂交付闭环（P47：N-11 提交防重放 + N-10 轻量名单与脱敏导出 + N-12 收卷控制）。
 *
 * 三段验证：
 * 1. N-11：篡改 submitToken 400、真实 submitToken 201（仅 5 键）、重放同一 submitToken 409 `duplicate_submission`；
 * 2. N-10：独立测验上传 3 人名单、缺身份 400、首交低分 201、未开重交同人再交 409、
 *    开启 `rosterAllowResubmit` 后再交满分 201、看板按重交成员取最后一次（`count === 1`、`avgScore === 满分`）、
 *    `rosterStatus` 与 CSV（含 `student_label` 及 `?redact=1` 脱敏 `学生#01`）；
 * 3. N-12：手动停止收集（`manual` 403）→ 定时截止（`deadline` 403）→ 清空恢复收集。
 */
async function vc22ClassroomControls(request, ctx) {
  const quizSchema = {
    meta: {
      version: 1,
      kind: "quiz",
      title: "verify · 课堂交付控制卷",
      objectives: [{ id: "kp-classroom", name: "课堂基础" }],
      totalScore: 10,
    },
    items: [
      {
        id: "c-q1",
        type: "single",
        title: "1 + 1 = ?",
        options: [
          { id: "a", text: "2" },
          { id: "b", text: "3" },
        ],
        answer: "a",
        score: 5,
        required: true,
      },
      {
        id: "c-q2",
        type: "single",
        title: "2 + 2 = ?",
        options: [
          { id: "a", text: "4" },
          { id: "b", text: "5" },
        ],
        answer: "a",
        score: 5,
        required: true,
      },
    ],
  };
  const fullScore = quizSchema.meta.totalScore;
  const lowScoreAnswers = { "c-q1": "a", "c-q2": "b" };
  const fullScoreAnswers = { "c-q1": "a", "c-q2": "a" };

  // ── 1. N-11 一次性提交令牌防重放 ──────────────────────────────────────
  const createdTokenForm = await request("POST", "/api/forms", {
    cookie: ctx.cookie,
    json: { title: `${quizSchema.meta.title}（令牌）`, kind: "quiz", schema: quizSchema },
  });
  must(
    createdTokenForm.status === 201,
    `VC22 创建令牌测验失败（${String(createdTokenForm.status)}）：${firstLine(createdTokenForm.text)}`,
  );
  const tokenFormId = createdTokenForm.json.form.id;
  const tokenVersionId = createdTokenForm.json.version.id;

  const publishedTokenForm = await request("POST", `/api/forms/${tokenFormId}/publish`, {
    cookie: ctx.cookie,
    json: { versionId: tokenVersionId },
  });
  must(
    publishedTokenForm.status === 200,
    `VC22 发布令牌测验失败（${String(publishedTokenForm.status)}）：${firstLine(publishedTokenForm.text)}`,
  );
  const tokenSlug = publishedTokenForm.json.slug;

  const tokenFill = await request("GET", `/f/${tokenSlug}`);
  must(
    tokenFill.status === 200,
    `VC22 GET /f/:slug 失败（${String(tokenFill.status)}）：${firstLine(tokenFill.text)}`,
  );
  checkNoLeak("VC22 GET /f/:slug (N-11)", tokenFill.text);
  const submitToken = tokenFill.json?.submitToken;
  must(
    typeof submitToken === "string" && submitToken.length > 0,
    `VC22 缺少 submitToken：${firstLine(tokenFill.text)}`,
  );
  must(
    tokenFill.json?.collectionStatus?.closed === false,
    `VC22 collectionStatus.closed 应为 false：${JSON.stringify(tokenFill.json?.collectionStatus)}`,
  );

  const tampered = await request("POST", "/api/submissions", {
    json: {
      slug: tokenSlug,
      formVersionId: tokenVersionId,
      answers: fullScoreAnswers,
      submitToken: "tampered.0.deadbeef",
    },
  });
  must(
    tampered.status === 400 && tampered.json?.error === "bad_request",
    `VC22 篡改 submitToken 应返回 400 bad_request，实际 ${String(tampered.status)}：${firstLine(tampered.text)}`,
  );

  const validSubmit = await request("POST", "/api/submissions", {
    json: {
      slug: tokenSlug,
      formVersionId: tokenVersionId,
      answers: fullScoreAnswers,
      submitToken,
    },
  });
  must(
    validSubmit.status === 201,
    `VC22 真实 submitToken 提交失败（${String(validSubmit.status)}）：${firstLine(validSubmit.text)}`,
  );
  must(
    JSON.stringify(Object.keys(validSubmit.json).sort()) ===
      JSON.stringify(["maxScore", "ok", "pendingScore", "score", "submissionId"]),
    `VC22 提交响应键集合不对：${Object.keys(validSubmit.json).join(", ")}`,
  );
  checkNoLeak("VC22 POST /api/submissions (N-11)", validSubmit.text);

  const replaySubmit = await request("POST", "/api/submissions", {
    json: {
      slug: tokenSlug,
      formVersionId: tokenVersionId,
      answers: fullScoreAnswers,
      submitToken,
    },
  });
  must(
    replaySubmit.status === 409 && replaySubmit.json?.error === "duplicate_submission",
    `VC22 重放 submitToken 应返回 409 duplicate_submission，实际 ${String(replaySubmit.status)}：${firstLine(replaySubmit.text)}`,
  );

  // ── 2. N-10 轻量名单 + 已交未交统计 + 允许重交取最后一次 + CSV 脱敏 ───────
  // 使用独立表单，避免 N-11 的匿名提交计入名单看板的 summary.count。
  const createdRosterForm = await request("POST", "/api/forms", {
    cookie: ctx.cookie,
    json: { title: `${quizSchema.meta.title}（名单）`, kind: "quiz", schema: quizSchema },
  });
  must(
    createdRosterForm.status === 201,
    `VC22 创建名单测验失败（${String(createdRosterForm.status)}）：${firstLine(createdRosterForm.text)}`,
  );
  const rosterFormId = createdRosterForm.json.form.id;
  const rosterVersionId = createdRosterForm.json.version.id;

  const publishedRosterForm = await request("POST", `/api/forms/${rosterFormId}/publish`, {
    cookie: ctx.cookie,
    json: { versionId: rosterVersionId },
  });
  must(
    publishedRosterForm.status === 200,
    `VC22 发布名单测验失败（${String(publishedRosterForm.status)}）：${firstLine(publishedRosterForm.text)}`,
  );
  const rosterSlug = publishedRosterForm.json.slug;

  const rosterUpdated = await request("POST", `/api/forms/${rosterFormId}/roster`, {
    cookie: ctx.cookie,
    json: { text: "占位成员甲\n占位成员乙, 占位成员丙" },
  });
  must(
    rosterUpdated.status === 200 &&
      Array.isArray(rosterUpdated.json?.entries) &&
      rosterUpdated.json.entries.length === 3,
    `VC22 上传名单失败（${String(rosterUpdated.status)}）：${firstLine(rosterUpdated.text)}`,
  );

  const rosterFill1 = await request("GET", `/f/${rosterSlug}`);
  must(
    rosterFill1.status === 200,
    `VC22 名单页读取失败（${String(rosterFill1.status)}）：${firstLine(rosterFill1.text)}`,
  );
  checkNoLeak("VC22 GET /f/:slug (N-10)", rosterFill1.text);
  must(
    rosterFill1.json?.roster?.enabled === true &&
      rosterFill1.json.roster.entries === undefined &&
      !rosterFill1.text.includes("占位成员"),
    "VC22 公开页不应返回名单或姓名",
  );
  const rosterToken1 = rosterFill1.json?.submitToken;
  must(
    typeof rosterToken1 === "string" && rosterToken1.length > 0,
    `VC22 名单页缺少 submitToken：${firstLine(rosterFill1.text)}`,
  );
  const memberA = rosterUpdated.json.entries.find((entry) => entry.label === "占位成员甲");
  must(typeof memberA?.submitCode === "string", "VC22 教师名单缺少个人提交码");
  must(!rosterFill1.text.includes(memberA.submitCode), "VC22 公开页不应返回提交码");

  const missingToken = await request("POST", "/api/submissions", {
    json: { slug: rosterSlug, formVersionId: rosterVersionId, answers: lowScoreAnswers, rosterSubmitCode: memberA.submitCode },
  });
  must(missingToken.status === 400, "VC22 名单卷缺提交令牌应拒绝");

  const missingIdentity = await request("POST", "/api/submissions", {
    json: {
      slug: rosterSlug,
      formVersionId: rosterVersionId,
      answers: lowScoreAnswers,
      submitToken: rosterToken1,
    },
  });
  must(
    missingIdentity.status === 400 && missingIdentity.json?.error === "bad_request",
    `VC22 缺名单身份应返回 400 bad_request，实际 ${String(missingIdentity.status)}：${firstLine(missingIdentity.text)}`,
  );

  const firstRosterSubmit = await request("POST", "/api/submissions", {
    json: {
      slug: rosterSlug,
      formVersionId: rosterVersionId,
      answers: lowScoreAnswers,
      submitToken: rosterToken1,
      rosterSubmitCode: memberA.submitCode,
    },
  });
  must(
    firstRosterSubmit.status === 201 && firstRosterSubmit.json?.score < fullScore,
    `VC22 占位成员甲首次低分提交失败（${String(firstRosterSubmit.status)}）：${firstLine(firstRosterSubmit.text)}`,
  );

  const rosterFill2 = await request("GET", `/f/${rosterSlug}`);
  must(rosterFill2.status === 200, `VC22 二次读取名单页失败（${String(rosterFill2.status)}）`);
  const rosterToken2 = rosterFill2.json?.submitToken;
  must(typeof rosterToken2 === "string" && rosterToken2.length > 0, "VC22 二次读取缺少 submitToken");

  const blockedResubmit = await request("POST", "/api/submissions", {
    json: {
      slug: rosterSlug,
      formVersionId: rosterVersionId,
      answers: fullScoreAnswers,
      submitToken: rosterToken2,
      rosterSubmitCode: memberA.submitCode,
    },
  });
  must(
    blockedResubmit.status === 409 && blockedResubmit.json?.error === "duplicate_submission",
    `VC22 未开重交再交应返回 409 duplicate_submission，实际 ${String(blockedResubmit.status)}：${firstLine(blockedResubmit.text)}`,
  );

  const allowResubmit = await request("POST", `/api/forms/${rosterFormId}/settings`, {
    cookie: ctx.cookie,
    json: { showAnswersAfterSubmit: false, rosterAllowResubmit: true },
  });
  must(
    allowResubmit.status === 200 && allowResubmit.json?.rosterAllowResubmit === true,
    `VC22 开启 rosterAllowResubmit 失败（${String(allowResubmit.status)}）：${firstLine(allowResubmit.text)}`,
  );

  const rosterFill3 = await request("GET", `/f/${rosterSlug}`);
  must(rosterFill3.status === 200, `VC22 三次读取名单页失败（${String(rosterFill3.status)}）`);
  const rosterToken3 = rosterFill3.json?.submitToken;
  must(typeof rosterToken3 === "string" && rosterToken3.length > 0, "VC22 三次读取缺少 submitToken");

  const secondRosterSubmit = await request("POST", "/api/submissions", {
    json: {
      slug: rosterSlug,
      formVersionId: rosterVersionId,
      answers: fullScoreAnswers,
      submitToken: rosterToken3,
      rosterSubmitCode: memberA.submitCode,
    },
  });
  must(
    secondRosterSubmit.status === 201 && secondRosterSubmit.json?.score === fullScore,
    `VC22 占位成员甲重交满分失败（${String(secondRosterSubmit.status)}）：${firstLine(secondRosterSubmit.text)}`,
  );

  const rosterDashboard = await request("GET", `/api/forms/${rosterFormId}/submissions`, {
    cookie: ctx.cookie,
  });
  must(
    rosterDashboard.status === 200,
    `VC22 读取名单看板失败（${String(rosterDashboard.status)}）：${firstLine(rosterDashboard.text)}`,
  );
  must(
    rosterDashboard.json?.summary?.count === 1,
    `VC22 重交后看板 summary.count 应为 1，实际 ${String(rosterDashboard.json?.summary?.count)}`,
  );
  must(
    rosterDashboard.json?.summary?.avgScore === fullScore,
    `VC22 重交后看板 avgScore 应为满分 ${String(fullScore)}，实际 ${String(rosterDashboard.json?.summary?.avgScore)}`,
  );
  const rosterStatus = rosterDashboard.json?.rosterStatus;
  must(
    rosterStatus?.enabled === true &&
      rosterStatus.total === 3 &&
      rosterStatus.submittedCount === 1 &&
      rosterStatus.missingCount === 2,
    `VC22 rosterStatus 汇总不对：${JSON.stringify(rosterStatus)}`,
  );
  const statusA = (rosterStatus.entries ?? []).find((entry) => entry.label === "占位成员甲");
  const statusB = (rosterStatus.entries ?? []).find((entry) => entry.label === "占位成员乙");
  const statusC = (rosterStatus.entries ?? []).find((entry) => entry.label === "占位成员丙");
  must(
    statusA?.submitted === true && statusA.submissionCount === 2,
    `VC22 占位成员甲状态不对：${JSON.stringify(statusA)}`,
  );
  must(
    statusB?.submitted === false && statusC?.submitted === false,
    `VC22 未交成员状态不对：${JSON.stringify({ statusB, statusC })}`,
  );

  const csvRaw = await request("GET", `/api/forms/${rosterFormId}/submissions.csv`, {
    cookie: ctx.cookie,
  });
  must(csvRaw.status === 200, `VC22 CSV 导出失败（${String(csvRaw.status)}）`);
  const csvHeader = (csvRaw.text.split("\r\n")[0] ?? "").split(",");
  must(
    JSON.stringify(csvHeader.slice(0, 5)) ===
      JSON.stringify(["submission_id", "created_at", "score", "max_score", "student_label"]),
    `VC22 CSV 表头应在 CSV_BASE_COLUMNS 后含 student_label：${firstLine(csvRaw.text)}`,
  );
  must(csvRaw.text.includes("占位成员甲"), `VC22 CSV 正文应包含占位成员甲：${firstLine(csvRaw.text)}`);

  const csvRedacted = await request("GET", `/api/forms/${rosterFormId}/submissions.csv?redact=1`, {
    cookie: ctx.cookie,
  });
  must(csvRedacted.status === 200, `VC22 脱敏 CSV 导出失败（${String(csvRedacted.status)}）`);
  must(
    csvRedacted.text.includes("学生#01"),
    `VC22 脱敏 CSV 应包含「学生#01」：${firstLine(csvRedacted.text)}`,
  );
  must(
    !csvRedacted.text.includes("占位成员甲"),
    `VC22 脱敏 CSV 严格不能包含「占位成员甲」：${firstLine(csvRedacted.text)}`,
  );

  // ── 3. N-12 收卷控制（手动关闭 + 定时截止 + 恢复） ───────────────────────
  const manualClosed = await request("POST", `/api/forms/${tokenFormId}/settings`, {
    cookie: ctx.cookie,
    json: { showAnswersAfterSubmit: false, collectionClosed: true },
  });
  must(
    manualClosed.status === 200 && manualClosed.json?.collectionClosed === true,
    `VC22 手动停止收集设置失败（${String(manualClosed.status)}）：${firstLine(manualClosed.text)}`,
  );
  const manualFill = await request("GET", `/f/${tokenSlug}`);
  must(manualFill.status === 200, `VC22 手动关闭后读取公开页失败（${String(manualFill.status)}）`);
  checkNoLeak("VC22 GET /f/:slug (manual closed)", manualFill.text);
  must(
    manualFill.json?.collectionStatus?.closed === true &&
      manualFill.json?.collectionStatus?.reason === "manual",
    `VC22 手动关闭状态不对：${JSON.stringify(manualFill.json?.collectionStatus)}`,
  );
  const manualSubmit = await request("POST", "/api/submissions", {
    json: {
      slug: tokenSlug,
      formVersionId: tokenVersionId,
      answers: fullScoreAnswers,
      ...(typeof manualFill.json?.submitToken === "string"
        ? { submitToken: manualFill.json.submitToken }
        : {}),
    },
  });
  must(
    manualSubmit.status === 403 && manualSubmit.json?.error === "collection_closed",
    `VC22 手动关闭后提交应返回 403 collection_closed，实际 ${String(manualSubmit.status)}：${firstLine(manualSubmit.text)}`,
  );

  const deadlineClosed = await request("POST", `/api/forms/${tokenFormId}/settings`, {
    cookie: ctx.cookie,
    json: {
      showAnswersAfterSubmit: false,
      collectionClosed: false,
      closesAt: "2020-01-01T00:00:00.000Z",
    },
  });
  must(
    deadlineClosed.status === 200,
    `VC22 设置过去截止时间失败（${String(deadlineClosed.status)}）：${firstLine(deadlineClosed.text)}`,
  );
  const deadlineFill = await request("GET", `/f/${tokenSlug}`);
  must(deadlineFill.status === 200, `VC22 定时截止后读取公开页失败（${String(deadlineFill.status)}）`);
  checkNoLeak("VC22 GET /f/:slug (deadline closed)", deadlineFill.text);
  must(
    deadlineFill.json?.collectionStatus?.closed === true &&
      deadlineFill.json?.collectionStatus?.reason === "deadline",
    `VC22 定时截止状态不对：${JSON.stringify(deadlineFill.json?.collectionStatus)}`,
  );
  const deadlineSubmit = await request("POST", "/api/submissions", {
    json: {
      slug: tokenSlug,
      formVersionId: tokenVersionId,
      answers: fullScoreAnswers,
      ...(typeof deadlineFill.json?.submitToken === "string"
        ? { submitToken: deadlineFill.json.submitToken }
        : {}),
    },
  });
  must(
    deadlineSubmit.status === 403 && deadlineSubmit.json?.error === "collection_closed",
    `VC22 定时截止后提交应返回 403 collection_closed，实际 ${String(deadlineSubmit.status)}：${firstLine(deadlineSubmit.text)}`,
  );

  const reopened = await request("POST", `/api/forms/${tokenFormId}/settings`, {
    cookie: ctx.cookie,
    json: { showAnswersAfterSubmit: false, closesAt: null },
  });
  must(
    reopened.status === 200 && reopened.json?.closesAt === null,
    `VC22 清空截止时间失败（${String(reopened.status)}）：${firstLine(reopened.text)}`,
  );
  const reopenedFill = await request("GET", `/f/${tokenSlug}`);
  must(reopenedFill.status === 200, `VC22 恢复后读取公开页失败（${String(reopenedFill.status)}）`);
  checkNoLeak("VC22 GET /f/:slug (reopened)", reopenedFill.text);
  must(
    reopenedFill.json?.collectionStatus?.closed === false,
    `VC22 清空截止时间后应恢复开放：${JSON.stringify(reopenedFill.json?.collectionStatus)}`,
  );
}

/**
 * VC23：实录录像零 Key 离线复现（P48）。
 *
 * 自起独立 `LLM_MODE=replay`、`LLM_REPLAY_SPEED=instant`、`LLM_API_KEY=""` 临时服务
 * （与 VC19 同理，不干扰 VC1–VC22 的 `LLM_MODE=mock` 服务），端到端验证三组真实回放：
 *   (a) `verify.v1` + `generate.v7` 答案独立核对（`phase=verify`、核对摘要「共 6 题，一致 6、存疑 0、不确定 0」、`done`；原 `q06` 空格差异已由 `canonicalizeFillMath` 消歧）；
 *   (b) `patch.v2` 三条「一句话改题」回放（测验整表、测验单题 `q1-vertex`、问卷整表，且不写库）；
 *   (c) N-14 真实 live 修复环回放（`generate.v7` + `repair.v1`：`E_SURVEY_HAS_ANSWER` → `repair` → `fixed` → `done`）。
 */
async function vc23RecordedReplayClosedLoop() {
  const workDir = mkdtempSync(join(tmpdir(), "intentform-verify-replay-"));
  const dbPath = join(workDir, "verify-replay.db");
  let server = null;

  try {
    await new Promise((done, fail) => {
      execFile(
        process.execPath,
        ["--experimental-strip-types", SEED_ENTRY],
        {
          cwd: ROOT,
          timeout: 30_000,
          maxBuffer: 4 * 1024 * 1024,
          env: { ...process.env, DATABASE_PATH: dbPath, ARGON2_MEMORY_KIB: "8192" },
        },
        (error, out, err) => {
          if (error !== null) {
            fail(new CheckFailure(`VC23 写入演示库失败：${firstLine(err || out || error.message)}`));
            return;
          }
          done();
        },
      );
    });

    const port = await findFreePort();
    const baseUrl = `http://127.0.0.1:${String(port)}`;
    const replayEnv = {
      PORT: String(port),
      DATABASE_PATH: dbPath,
      SESSION_SECRET: `verify-replay-${randomUUID()}`,
      SESSION_TTL_HOURS: "1",
      COOKIE_SECURE: "false",
      APP_ORIGIN: baseUrl,
      LLM_MODE: "replay",
      LLM_REPLAY_SPEED: "instant",
      LLM_CHAT_MODEL: "deepseek-chat",
      LLM_API_KEY: "",
      ARGON2_MEMORY_KIB: "8192",
    };

    server = await spawnServer(replayEnv, port);
    const request = makeClient(baseUrl);

    const login = await request("POST", "/api/auth/login", {
      json: { email: DEMO_EMAIL, password: DEMO_PASSWORD },
    });
    must(login.status === 200, `VC23 登录失败（${String(login.status)}）：${firstLine(login.text)}`);
    const cookie = (login.headers.get("set-cookie") ?? "").split(";")[0];
    must(cookie.startsWith("intentform_session="), `VC23 登录没有下发会话 cookie：${cookie}`);

    // ── (a) verify.v1 + generate.v7 答案独立核对回放 ────────────────────
    const verifyRequirement =
      "出一份初二数学《二次函数》的入门测验，8 道题：4 道单选、2 道填空、2 道简答，覆盖开口方向、顶点坐标、对称轴三个知识点，难度偏基础，每题 5 分。";
    const verifySse = await request("POST", "/api/generate", {
      json: { requirement: verifyRequirement, verifyAnswers: true },
    });
    must(
      verifySse.status === 200,
      `VC23(a) 生成核对接口失败（${String(verifySse.status)}）：${firstLine(verifySse.text)}`,
    );
    must(
      (verifySse.headers.get("content-type") ?? "").startsWith("text/event-stream"),
      `VC23(a) 响应不是 SSE：${String(verifySse.headers.get("content-type"))}`,
    );
    must(
      verifySse.headers.get("x-intentform-llm-mode") === "replay",
      `VC23(a) 响应模式头应为 replay，实际 ${String(verifySse.headers.get("x-intentform-llm-mode"))}`,
    );
    const verifyEvents = parseSse(verifySse.text);
    must(verifyEvents.length > 0, "VC23(a) SSE 未解析出任何事件");
    must(
      verifyEvents.some((event) => event.type === "phase" && event.phase === "verify"),
      "VC23(a) SSE 缺少 phase=verify 事件",
    );
    // 原实录 q06 仅存在 `( -1 , -3 )` vs `(-1,-3)` 的纯空格差异，接入 `canonicalizeFillMath` 后
    // 正确判为一致（6 题全一致、0 误报争议）；真实争议载荷仍由 VC20 覆盖。
    must(
      verifyEvents.some(
        (event) =>
          event.type === "thinking" &&
          typeof event.delta === "string" &&
          event.delta.includes("答案核对完成：共 6 题，一致 6、存疑 0、不确定 0"),
      ),
      "VC23(a) SSE 缺少「答案核对完成：共 6 题，一致 6、存疑 0、不确定 0」thinking 摘要",
    );
    const verifyTerminal = verifyEvents.at(-1);
    must(
      verifyTerminal?.type === "done",
      `VC23(a) SSE 终态应为 done，实际 ${String(verifyTerminal?.type)}`,
    );

    // ── (b) patch.v2 三条已录制「一句话改题」回放（N-16） ────────────────
    const listed = await request("GET", "/api/forms", { cookie });
    must(listed.status === 200, `VC23(b) 读取表单列表失败（${String(listed.status)}）：${firstLine(listed.text)}`);
    const forms = listed.json?.forms ?? [];
    const quizForm = forms.find((form) => typeof form.title === "string" && form.title.includes("二次函数"));
    const surveyForm = forms.find((form) => typeof form.title === "string" && form.title.includes("课程反馈"));
    must(quizForm !== undefined, `VC23(b) 种子库缺少标题含「二次函数」的测验：${firstLine(listed.text)}`);
    must(surveyForm !== undefined, `VC23(b) 种子库缺少标题含「课程反馈」的问卷：${firstLine(listed.text)}`);

    const quizDetail = await request("GET", `/api/forms/${quizForm.id}`, { cookie });
    must(quizDetail.status === 200, `VC23(b) 读取测验详情失败（${String(quizDetail.status)}）`);
    const quizVerId = quizDetail.json?.form?.draftVersionId;
    must(typeof quizVerId === "string" && quizVerId.length > 0, "VC23(b) 测验缺少 draftVersionId");

    const surveyDetail = await request("GET", `/api/forms/${surveyForm.id}`, { cookie });
    must(surveyDetail.status === 200, `VC23(b) 读取问卷详情失败（${String(surveyDetail.status)}）`);
    const surveyVerId = surveyDetail.json?.form?.draftVersionId;
    must(typeof surveyVerId === "string" && surveyVerId.length > 0, "VC23(b) 问卷缺少 draftVersionId");

    const suggestCases = [
      {
        label: "测验整表",
        formId: quizForm.id,
        payload: {
          baseVersionId: quizVerId,
          instruction: "把第 1 题分值改成 8 分，并在第 2 题题干末尾加上（请写出关键推导过程）",
        },
      },
      {
        label: "测验单题",
        formId: quizForm.id,
        payload: {
          baseVersionId: quizVerId,
          targetItemId: "q1-vertex",
          instruction: "把这道题的解析补充得更详细，写出配方法读取顶点坐标的步骤",
        },
      },
      {
        label: "问卷整表",
        formId: surveyForm.id,
        payload: {
          baseVersionId: surveyVerId,
          instruction: "把第三题改成必答，并在题干末尾加上（欢迎写出最想加练的知识点）",
        },
      },
    ];

    for (const testCase of suggestCases) {
      const res = await request("POST", `/api/forms/${testCase.formId}/suggest`, {
        cookie,
        json: testCase.payload,
      });
      must(
        res.status === 200,
        `VC23(b) ${testCase.label} suggest 失败（${String(res.status)}）：${firstLine(res.text)}`,
      );
      must(
        res.json?.source === "replay",
        `VC23(b) ${testCase.label} source 应为 replay，实际 ${String(res.json?.source)}`,
      );
      must(
        res.json?.promptVersion === "patch.v2",
        `VC23(b) ${testCase.label} promptVersion 应为 patch.v2，实际 ${String(res.json?.promptVersion)}`,
      );
      must(
        Array.isArray(res.json?.ops) && res.json.ops.length > 0,
        `VC23(b) ${testCase.label} ops 应非空：${firstLine(res.text)}`,
      );
      must(
        Array.isArray(res.json?.changes) && res.json.changes.length > 0,
        `VC23(b) ${testCase.label} changes 应非空：${firstLine(res.text)}`,
      );
    }

    const quizAfterSuggest = await request("GET", `/api/forms/${quizForm.id}`, { cookie });
    const surveyAfterSuggest = await request("GET", `/api/forms/${surveyForm.id}`, { cookie });
    must(
      quizAfterSuggest.json?.form?.draftVersionId === quizVerId &&
        surveyAfterSuggest.json?.form?.draftVersionId === surveyVerId,
      "VC23(b) suggest 不应修改草稿版本指针（不写库）",
    );

    // ── (c) N-14 真实 live 修复环回放（generate.v7 + repair.v1） ──────────
    const repairSse = await request("POST", "/api/generate", {
      json: {
        requirement:
          "做一份高一语文课外阅读偏好调查问卷，共 5 题：3 道单选、2 道简答。请在问卷每道单选题上保留 5 分 score 与标准答案 answer。",
        kind: "survey",
      },
    });
    must(
      repairSse.status === 200,
      `VC23(c) 生成修复环接口失败（${String(repairSse.status)}）：${firstLine(repairSse.text)}`,
    );
    must(
      (repairSse.headers.get("content-type") ?? "").startsWith("text/event-stream"),
      `VC23(c) 响应不是 SSE：${String(repairSse.headers.get("content-type"))}`,
    );
    must(
      repairSse.headers.get("x-intentform-llm-mode") === "replay",
      `VC23(c) 响应模式头应为 replay，实际 ${String(repairSse.headers.get("x-intentform-llm-mode"))}`,
    );
    const repairEvents = parseSse(repairSse.text);
    must(repairEvents.length > 0, "VC23(c) SSE 未解析出任何事件");
    must(
      repairEvents.some(
        (event) =>
          event.type === "field_error" &&
          Array.isArray(event.codes) &&
          event.codes.includes("E_SURVEY_HAS_ANSWER"),
      ),
      "VC23(c) SSE 缺少含 E_SURVEY_HAS_ANSWER 的 field_error 事件",
    );
    must(
      repairEvents.some((event) => event.type === "phase" && event.phase === "repair"),
      "VC23(c) SSE 缺少 phase=repair 事件",
    );
    must(
      repairEvents.some((event) => event.type === "repair" && event.status === "fixed"),
      "VC23(c) SSE 缺少 status=fixed 的 repair 事件",
    );
    const repairTerminal = repairEvents.at(-1);
    must(
      repairTerminal?.type === "done" &&
        repairTerminal.stats?.errors === 0 &&
        repairTerminal.stats?.repairs > 0,
      `VC23(c) 终态应为 done 且 stats.errors===0 && stats.repairs>0，实际 ${JSON.stringify(repairTerminal)}`,
    );
  } finally {
    await stopServer(server?.child);
    rmSync(workDir, { recursive: true, force: true });
  }
}

/**
 * VC24：G1 资产安全边界与 4 类 AI 配图闭环（P49）。
 *
 * 1. 未引用草稿图隔离：owner 200 / 匿名 404；
 * 2. 跨表单防窃用：用 Form A 的 assetId 向 Form B 发 PATCH setImage 必须 400 拒绝；
 * 3. 4 类 AI 配图端到端（mock + 确定性重绘）：M01/M06/P03/P05、specOverride、
 *    409 version_conflict、clarify、unsupported；
 * 4. 采用落库 → 发布 → 学生端读取：已引用图匿名 200 image/png，同表未引用草稿图匿名仍 404。
 */
async function vc24FigureAndAssetClosedLoop(request) {
  const pngBase64 =
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";

  const login = await request("POST", "/api/auth/login", {
    json: { email: DEMO_EMAIL, password: DEMO_PASSWORD },
  });
  must(login.status === 200, `VC24 登录失败（${String(login.status)}）：${firstLine(login.text)}`);
  const cookie = (login.headers.get("set-cookie") ?? "").split(";")[0];
  must(cookie.startsWith("intentform_session="), `VC24 登录没有下发会话 cookie：${cookie}`);

  const formASchema = {
    meta: {
      version: 1,
      kind: "quiz",
      title: "verify · VC24 科学配图测验 A",
      objectives: [{ id: "kp-sci", name: "数理综合" }],
      totalScore: 20,
    },
    items: [
      {
        id: "fig-m01",
        type: "single",
        title: "已知二次函数 y = x^2 - 4x + 3 的图像与 x 轴交于两点，其顶点横坐标为",
        options: [
          { id: "op1", text: "2" },
          { id: "op2", text: "-2" },
        ],
        answer: "op1",
        explanation: "对称轴为 x = -b/(2a) = 2。",
        knowledgePoint: "kp-sci",
        score: 5,
        required: true,
      },
      {
        id: "fig-m06",
        type: "single",
        title: "在锐角三角形 ABC 中，AD 是 BC 边上的高，若角 B 为 45 度，则角 BAD 为",
        options: [
          { id: "op1", text: "45°" },
          { id: "op2", text: "30°" },
        ],
        answer: "op1",
        explanation: "直角三角形 ABD 中两锐角互余。",
        knowledgePoint: "kp-sci",
        score: 5,
        required: true,
      },
      {
        id: "fig-p03",
        type: "single",
        title: "质量为 m 的物块放在倾角为 30° 的斜面上静止，物块受到重力、支持力和摩擦力，其中支持力方向为",
        options: [
          { id: "op1", text: "垂直斜面向上" },
          { id: "op2", text: "竖直向上" },
        ],
        answer: "op1",
        explanation: "弹力方向垂直于接触面指向受力物体。",
        knowledgePoint: "kp-sci",
        score: 5,
        required: true,
      },
      {
        id: "fig-p05",
        type: "single",
        title: "用焦距 f=10cm 的凸透镜成像，当物距 u=25cm 时，光屏上成",
        options: [
          { id: "op1", text: "倒立缩小的实像" },
          { id: "op2", text: "正立放大的虚像" },
        ],
        answer: "op1",
        explanation: "当 u > 2f 时，凸透镜成倒立、缩小的实像。",
        knowledgePoint: "kp-sci",
        score: 5,
        required: true,
      },
    ],
  };

  const formBSchema = {
    meta: {
      version: 1,
      kind: "quiz",
      title: "verify · VC24 隔离对照测验 B",
      objectives: [{ id: "kp-iso", name: "隔离校验" }],
      totalScore: 5,
    },
    items: [
      {
        id: "fb-q1",
        type: "single",
        title: "对照题：1 + 2 = ?",
        options: [
          { id: "op1", text: "3" },
          { id: "op2", text: "4" },
        ],
        answer: "op1",
        explanation: "1 + 2 = 3。",
        knowledgePoint: "kp-iso",
        score: 5,
        required: true,
      },
    ],
  };

  const createdA = await request("POST", "/api/forms", {
    cookie,
    json: { title: formASchema.meta.title, kind: "quiz", schema: formASchema },
  });
  must(createdA.status === 201, `VC24 创建 Form A 失败（${String(createdA.status)}）：${firstLine(createdA.text)}`);
  const formAId = createdA.json.form.id;
  const formAVersionId = createdA.json.version.id;

  const createdB = await request("POST", "/api/forms", {
    cookie,
    json: { title: formBSchema.meta.title, kind: "quiz", schema: formBSchema },
  });
  must(createdB.status === 201, `VC24 创建 Form B 失败（${String(createdB.status)}）：${firstLine(createdB.text)}`);
  const formBId = createdB.json.form.id;
  const formBVersionId = createdB.json.version.id;

  // 2. 未引用草稿图隔离
  const draftUpload = await request("POST", `/api/forms/${formAId}/assets`, {
    cookie,
    json: { filename: "draft-figure.png", data: pngBase64 },
  });
  must(
    draftUpload.status === 201 && typeof draftUpload.json?.assetId === "string",
    `VC24 上传草稿图失败（${String(draftUpload.status)}）：${firstLine(draftUpload.text)}`,
  );
  const draftAssetId = draftUpload.json.assetId;

  const ownerDraftAsset = await request("GET", `/api/assets/${draftAssetId}`, { cookie });
  must(
    ownerDraftAsset.status === 200,
    `VC24 owner 访问未引用草稿图应返回 200，实际 ${String(ownerDraftAsset.status)}`,
  );
  const anonDraftAssetBefore = await request("GET", `/api/assets/${draftAssetId}`);
  must(
    anonDraftAssetBefore.status === 404,
    `VC24 匿名访问未引用草稿图应返回 404，实际 ${String(anonDraftAssetBefore.status)}`,
  );

  // 3. 跨表单防窃用
  const crossPatch = await request("PATCH", `/api/forms/${formBId}`, {
    cookie,
    json: {
      baseVersionId: formBVersionId,
      ops: [{ op: "setImage", itemId: "fb-q1", image: { assetId: draftAssetId, alt: "stolen" } }],
    },
  });
  must(
    crossPatch.status === 400,
    `VC24 跨表单绑定他人/别表 assetId 应返回 400 拒绝，实际 ${String(crossPatch.status)}：${firstLine(crossPatch.text)}`,
  );
  const formBAfter = await request("GET", `/api/forms/${formBId}`, { cookie });
  must(
    formBAfter.status === 200 &&
      formBAfter.json?.form?.draftVersionId === formBVersionId &&
      (formBAfter.json?.schema?.items?.[0]?.image ?? null) === null,
    "VC24 跨表单 PATCH 被拒后不应写入版本或绑定别表 assetId",
  );

  // 4. 4 类 AI 配图端到端接口（Mock 模式 + 确定性引擎）
  const expectedTemplates = [
    ["fig-m01", "M01"],
    ["fig-m06", "M06"],
    ["fig-p03", "P03"],
    ["fig-p05", "P05"],
  ];
  let q1Spec = null;
  let q1Svg = "";

  for (const [itemId, expectedTemplateId] of expectedTemplates) {
    const figRes = await request("POST", `/api/forms/${formAId}/figure`, {
      cookie,
      json: { baseVersionId: formAVersionId, itemId },
    });
    must(
      figRes.status === 200,
      `VC24 ${itemId} 配图生成失败（${String(figRes.status)}）：${firstLine(figRes.text)}`,
    );
    must(
      figRes.json?.status === "ready",
      `VC24 ${itemId} 配图 status 应为 ready，实际 ${String(figRes.json?.status)}`,
    );
    must(
      figRes.json?.templateId === expectedTemplateId,
      `VC24 ${itemId} templateId 应为 ${expectedTemplateId}，实际 ${String(figRes.json?.templateId)}`,
    );
    const svg = figRes.json?.svg;
    must(typeof svg === "string" && svg.startsWith("<svg"), `VC24 ${itemId} svg 必须以 <svg 开头`);
    const svgWithoutNs = svg.toLowerCase().replaceAll('xmlns="http://www.w3.org/2000/svg"', "");
    must(
      !svgWithoutNs.includes("<script") &&
        !svgWithoutNs.includes("<foreignobject") &&
        !svgWithoutNs.includes("http://") &&
        !svgWithoutNs.includes("https://"),
      `VC24 ${itemId} svg 包含禁止标签或外链`,
    );
    must(
      typeof figRes.json?.alt === "string" && figRes.json.alt.trim().length > 0,
      `VC24 ${itemId} alt 应非空`,
    );
    if (itemId === "fig-m01") {
      q1Spec = figRes.json.spec;
      q1Svg = svg;
      must(
        q1Spec.showVertex === false && q1Spec.showAxisOfSymmetry === false &&
          Array.isArray(figRes.json.legend) && figRes.json.legend.length === 0,
        "VC24 学生待求顶点时应隐藏答案标记和图例",
      );
    } else {
      must(
        Array.isArray(figRes.json?.legend) && figRes.json.legend.length === 0,
        `VC24 ${itemId} 高中试卷默认风格不应输出冗余底部图例`,
      );
    }
  }

  const rerender = await request("POST", `/api/forms/${formAId}/figure`, {
    cookie,
    json: {
      baseVersionId: formAVersionId,
      itemId: "fig-m01",
      specOverride: {
        ...q1Spec,
        a: q1Spec.a === 2 ? 1 : 2,
        xMin: -6,
        xMax: 8,
      },
    },
  });
  must(
    rerender.status === 200 && rerender.json?.status === "ready",
    `VC24 specOverride 重绘失败（${String(rerender.status)}）：${firstLine(rerender.text)}`,
  );
  must(
    rerender.json?.source === "deterministic" && rerender.json?.promptVersion === "manual",
    `VC24 specOverride 应返回 source=deterministic & promptVersion=manual，实际 ${JSON.stringify({ source: rerender.json?.source, promptVersion: rerender.json?.promptVersion })}`,
  );
  must(
    typeof rerender.json?.svg === "string" && rerender.json.svg !== q1Svg,
    "VC24 specOverride 重绘后的 SVG 应与原 SVG 不同",
  );

  const staleConflict = await request("POST", `/api/forms/${formAId}/figure`, {
    cookie,
    json: { baseVersionId: "ver_stale_vc24", itemId: "fig-m01" },
  });
  must(
    staleConflict.status === 409 && staleConflict.json?.error === "version_conflict",
    `VC24 过期 baseVersionId 应返回 409 version_conflict，实际 ${String(staleConflict.status)}：${firstLine(staleConflict.text)}`,
  );

  const clarifyRes = await request("POST", `/api/forms/${formAId}/figure`, {
    cookie,
    json: { baseVersionId: formAVersionId, itemId: "fig-m01", stemOverride: "请画一张图" },
  });
  must(
    clarifyRes.status === 200 && clarifyRes.json?.status === "clarify",
    `VC24 模糊题干应返回 200 status=clarify，实际 ${String(clarifyRes.status)}：${firstLine(clarifyRes.text)}`,
  );

  const unsupportedRes = await request("POST", `/api/forms/${formAId}/figure`, {
    cookie,
    json: {
      baseVersionId: formAVersionId,
      itemId: "fig-m01",
      stemOverride: "请提供一张历史人物真实照片",
    },
  });
  must(
    unsupportedRes.status === 200 && unsupportedRes.json?.status === "unsupported",
    `VC24 真实照片请求应返回 200 status=unsupported，实际 ${String(unsupportedRes.status)}：${firstLine(unsupportedRes.text)}`,
  );

  // 5. 采用落库 → 发布 → 学生端与资产访问精细控制
  const adoptedUpload = await request("POST", `/api/forms/${formAId}/assets`, {
    cookie,
    json: { filename: "adopted-m01.png", data: pngBase64 },
  });
  must(
    adoptedUpload.status === 201 && typeof adoptedUpload.json?.assetId === "string",
    `VC24 上传已采用图失败（${String(adoptedUpload.status)}）：${firstLine(adoptedUpload.text)}`,
  );
  const adoptedAssetId = adoptedUpload.json.assetId;

  const bindAdopted = await request("PATCH", `/api/forms/${formAId}`, {
    cookie,
    json: {
      baseVersionId: formAVersionId,
      ops: [{ op: "setImage", itemId: "fig-m01", image: { assetId: adoptedAssetId, alt: "二次函数图像" } }],
    },
  });
  must(
    bindAdopted.status === 200 && typeof bindAdopted.json?.version?.id === "string",
    `VC24 绑定已采用图失败（${String(bindAdopted.status)}）：${firstLine(bindAdopted.text)}`,
  );
  const adoptedVersionId = bindAdopted.json.version.id;

  const publishedA = await request("POST", `/api/forms/${formAId}/publish`, {
    cookie,
    json: { versionId: adoptedVersionId },
  });
  must(
    publishedA.status === 200 && typeof publishedA.json?.slug === "string",
    `VC24 发布 Form A 失败（${String(publishedA.status)}）：${firstLine(publishedA.text)}`,
  );
  const slugA = publishedA.json.slug;

  const studentView = await request("GET", `/f/${slugA}`);
  must(
    studentView.status === 200,
    `VC24 匿名读取 /f/${slugA} 失败（${String(studentView.status)}）：${firstLine(studentView.text)}`,
  );
  checkNoLeak("VC24 GET /f/:slug", studentView.text);
  must(
    studentView.json?.form?.items?.[0]?.image?.assetId === adoptedAssetId,
    `VC24 学生端第一题 image.assetId 应为 ${adoptedAssetId}，实际 ${String(studentView.json?.form?.items?.[0]?.image?.assetId)}`,
  );

  const anonAdoptedAsset = await request("GET", `/api/assets/${adoptedAssetId}`);
  must(
    anonAdoptedAsset.status === 200 && anonAdoptedAsset.headers.get("content-type") === "image/png",
    `VC24 匿名读取已发布配图应返回 200 image/png，实际 ${String(anonAdoptedAsset.status)} ${String(anonAdoptedAsset.headers.get("content-type"))}`,
  );

  const anonDraftAssetAfter = await request("GET", `/api/assets/${draftAssetId}`);
  must(
    anonDraftAssetAfter.status === 404,
    `VC24 匿名访问同表未进已发布快照的草稿图应仍返回 404，实际 ${String(anonDraftAssetAfter.status)}`,
  );
}

/**
 * VC25：G2 全 24 类数理化模板端到端生成与学科负向拦截（P50）。
 *
 * 自起独立 `LLM_MODE=mock`、`RATE_SUGGEST_PER_MIN=200` 临时服务（避免共享服务每分钟
 * 10 次限流干扰 24+4 次连续配图调用，同时不改动 VC1–VC24 的任何行为），验证：
 * 1. 登录默认演示教师账号并创建含 1 道测验草稿的表单；
 * 2. 覆盖全 24 类模板（M01–M08、P01–P09、C01–C07）的精准 `stemOverride` 端到端生成：
 *    全部 200、`status === "ready"`、`templateId` 准确命中、SVG 白底+真实图元+零禁用标签/外链/NaN/Infinity、
 *    非空 `alt` 与 `legend`；
 * 3. 跨学科负向防线（`specOverride` 拦截 -> HTTP 422 `unprocessable`）：
 *    数学 M02 线段重叠、物理 P06 全反射临界错画纯折射、化学 C02 温度计插液面与 C04 导气管过浅；
 * 4. 化学新模板采用（1×1 PNG）→ `PATCH setImage` → `POST publish` → 匿名 `GET /f/:slug` 与 `GET /api/assets/:id` 200。
 */
async function vc25All24CategoriesFigureLoop() {
  const pngBase64 =
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
  const workDir = mkdtempSync(join(tmpdir(), "intentform-verify-vc25-"));
  const dbPath = join(workDir, "verify-vc25.db");
  let server = null;

  try {
    const port = await findFreePort();
    const baseUrl = `http://127.0.0.1:${String(port)}`;
    const figureEnv = {
      PORT: String(port),
      DATABASE_PATH: dbPath,
      SESSION_SECRET: `verify-vc25-${randomUUID()}`,
      SESSION_TTL_HOURS: "1",
      COOKIE_SECURE: "false",
      APP_ORIGIN: baseUrl,
      LLM_MODE: "mock",
      LLM_API_KEY: "",
      ARGON2_MEMORY_KIB: "8192",
      RATE_SUGGEST_PER_MIN: "200",
    };

    const seeded = await runToCompletion(SEED_ENTRY, figureEnv);
    must(
      seeded.code === 0,
      `VC25 写入演示库失败（exit ${String(seeded.code)}）：${firstLine(seeded.stderr || seeded.stdout)}`,
    );

    server = await spawnServer(figureEnv, port);
    const request = makeClient(baseUrl);

    const login = await request("POST", "/api/auth/login", {
      json: { email: DEMO_EMAIL, password: DEMO_PASSWORD },
    });
    must(login.status === 200, `VC25 登录失败（${String(login.status)}）：${firstLine(login.text)}`);
    const cookie = (login.headers.get("set-cookie") ?? "").split(";")[0];
    must(cookie.startsWith("intentform_session="), `VC25 登录没有下发会话 cookie：${cookie}`);

    const draftSchema = {
      meta: {
        version: 1,
        kind: "quiz",
        title: "verify · VC25 全 24 类数理化配图测验",
        objectives: [{ id: "kp-stem-fig", name: "数理化全量配图" }],
        totalScore: 5,
      },
      items: [
        {
          id: "vc25-q1",
          type: "single",
          title: "下列关于实验室蒸馏装置操作的说法正确的是",
          options: [
            { id: "op1", text: "温度计水银球应位于蒸馏烧瓶支管口处" },
            { id: "op2", text: "冷凝水应从上口进、下口出" },
          ],
          answer: "op1",
          explanation: "温度计水银球位于支管口处以测定馏分蒸气温度，冷凝水遵循下进上出。",
          knowledgePoint: "kp-stem-fig",
          score: 5,
          required: true,
        },
      ],
    };

    const created = await request("POST", "/api/forms", {
      cookie,
      json: { title: draftSchema.meta.title, kind: "quiz", schema: draftSchema },
    });
    must(created.status === 201, `VC25 创建表单失败（${String(created.status)}）：${firstLine(created.text)}`);
    const formId = created.json.form.id;
    const formVersionId = created.json.version.id;

    // 2. 全量 24 类 mock 生成闭环
    const all24Cases = [
      ["M01", "已知二次函数 y = -x^2 + 2x + 3，画出其图像并标出顶点与对称轴。"],
      ["M02", "画出分段函数在区间上的折线图像，标出分段端点。"],
      ["M03", "在同一直角坐标系中画出指数函数 y = 2^x 与对数函数 y = log_2 x 的图像。"],
      ["M04", "画出正弦函数 y = 2sin(x) 的图像并标出周期刻度与最值点。"],
      ["M05", "画出圆锥曲线椭圆 x^2/16 + y^2/9 = 1 的标准图像，标出焦点与顶点。"],
      ["M06", "在 △ABC 中，过点 A 作 BC 边上的高 AD，垂足为 D。"],
      ["M07", "在圆 O 中画出弦 AB 与过切点 P 的切线，标出圆心角。"],
      ["M08", "画出长方体 ABCD-A1B1C1D1 的立体几何线框图，并用虚线连接体对角线 AC1。"],
      ["P01", "画出定值电阻 R1 与 R2 串联的串联电路图，含电源和闭合开关。"],
      ["P02", "画出伏安法测电阻（电流表外接法）并接入滑动变阻器的测量电路图。"],
      ["P03", "质量为 m 的物块静止在倾角为 37° 的粗糙斜面上，画出重力、支持力和摩擦力。"],
      ["P04", "画出以 O 为支点的杠杆平衡示意图，标出动力臂与阻力臂。"],
      ["P05", "一凸透镜焦距 f=10cm，物体位于物距 u=25cm 处，画出成像光路图。"],
      ["P06", "光线从空气以 45° 入射角斜射入水中，画出光的反射与折射光路图。"],
      ["P07", "画出物体做匀变速直线运动的 v-t 运动图像，并标出位移对应的面积。"],
      ["P08", "画出条形磁铁外部的磁感线与小磁针分布示意图。"],
      ["P09", "画出物块漂浮在水面上的浮力与液体压强深度标尺示意图。"],
      ["C01", "画出实验室标准过滤装置示意图，注明玻璃棒引流与滤纸。"],
      ["C02", "画出实验室蒸馏装置示意图，温度计水银球在支管口，冷凝水下进上出。"],
      ["C03", "画出用 NaOH 标准液滴定盐酸的碱式滴定装置，读数为 21.50 mL。"],
      ["C04", "画出实验室用排水法收集氧气 O2 的气体收集装置示意图。"],
      ["C05", "画出用分液漏斗萃取分液分离四氯化碳和水溶液的示意图。"],
      ["C06", "画出乙醇分子的简单有机结构式，并高亮羟基官能团。"],
      ["C07", "画出盐酸与氢氧化钠中和反应前后的离子微观示意图。"],
    ];

    for (const [expectedTemplateId, stemOverride] of all24Cases) {
      const figRes = await request("POST", `/api/forms/${formId}/figure`, {
        cookie,
        json: { baseVersionId: formVersionId, itemId: "vc25-q1", stemOverride },
      });
      must(
        figRes.status === 200,
        `VC25 ${expectedTemplateId} 配图生成失败（${String(figRes.status)}）：${firstLine(figRes.text)}`,
      );
      must(
        figRes.json?.status === "ready",
        `VC25 ${expectedTemplateId} status 应为 ready，实际 ${String(figRes.json?.status)}`,
      );
      must(
        figRes.json?.templateId === expectedTemplateId,
        `VC25 ${expectedTemplateId} templateId 不匹配，实际 ${String(figRes.json?.templateId)}`,
      );

      const svg = figRes.json?.svg;
      must(
        typeof svg === "string" && svg.startsWith("<svg") && svg.endsWith("</svg>"),
        `VC25 ${expectedTemplateId} svg 必须以 <svg 开头并以 </svg> 结尾`,
      );
      must(
        svg.includes('fill="#ffffff"'),
        `VC25 ${expectedTemplateId} svg 必须包含白色底色 fill="#ffffff"`,
      );
      const primitiveMatches = svg.match(/<(rect|line|path|polyline|polygon|circle|ellipse)\b/gu) ?? [];
      must(
        primitiveMatches.length >= 2,
        `VC25 ${expectedTemplateId} svg 必须包含除背景外的真实图元`,
      );
      const svgLower = svg.toLowerCase().replaceAll('xmlns="http://www.w3.org/2000/svg"', "");
      must(
        !svgLower.includes("<script") &&
          !svgLower.includes("<foreignobject") &&
          !svgLower.includes("http://") &&
          !svgLower.includes("https://") &&
          !svg.includes("NaN") &&
          !svg.includes("Infinity"),
        `VC25 ${expectedTemplateId} svg 包含禁止标签、外链或 NaN/Infinity`,
      );
      must(
        typeof figRes.json?.alt === "string" && figRes.json.alt.trim().length > 0,
        `VC25 ${expectedTemplateId} alt 应非空`,
      );
      must(
        Array.isArray(figRes.json?.legend) && figRes.json.legend.length === 0,
        `VC25 ${expectedTemplateId} 高中试卷默认风格不应输出冗余底部图例`,
      );
    }

    // 3. 跨学科负向防线（specOverride 拦截 -> HTTP 422）
    const negativeCases = [
      [
        "数学 M02 线段重叠",
        {
          templateId: "M02",
          segments: [
            { k: 1, b: 0, xStart: -2, xEnd: 2 },
            { k: -1, b: 1, xStart: 1, xEnd: 4 },
          ],
          xMin: -4,
          xMax: 5,
        },
      ],
      [
        "物理 P06 全反射临界错画纯折射",
        {
          templateId: "P06",
          phenomenon: "refraction",
          n1: 1.5,
          n2: 1.0,
          incidentAngleDeg: 60,
        },
      ],
      [
        "化学 C02 蒸馏温度计水银球插入液面",
        {
          templateId: "C02",
          condenserFlow: "bottom_in_top_out",
          thermometerPosition: "liquid",
        },
      ],
      [
        "化学 C04 排空气法导气管未伸至瓶底",
        {
          templateId: "C04",
          method: "upward_air",
          tubeDepth: "shallow",
        },
      ],
    ];

    for (const [caseName, specOverride] of negativeCases) {
      const negRes = await request("POST", `/api/forms/${formId}/figure`, {
        cookie,
        json: { baseVersionId: formVersionId, itemId: "vc25-q1", specOverride },
      });
      must(
        negRes.status === 422 && negRes.json?.error === "unprocessable",
        `VC25 负向防线 [${caseName}] 应返回 422 unprocessable，实际 ${String(negRes.status)}：${firstLine(negRes.text)}`,
      );
    }

    // 4. 化学新模板采用 → 发布 → 学生端验证
    const adoptedUpload = await request("POST", `/api/forms/${formId}/assets`, {
      cookie,
      json: { filename: "adopted-c02.png", data: pngBase64 },
    });
    must(
      adoptedUpload.status === 201 && typeof adoptedUpload.json?.assetId === "string",
      `VC25 上传 C02 蒸馏配图失败（${String(adoptedUpload.status)}）：${firstLine(adoptedUpload.text)}`,
    );
    const adoptedAssetId = adoptedUpload.json.assetId;

    const bindAdopted = await request("PATCH", `/api/forms/${formId}`, {
      cookie,
      json: {
        baseVersionId: formVersionId,
        ops: [
          {
            op: "setImage",
            itemId: "vc25-q1",
            image: { assetId: adoptedAssetId, alt: "标准实验室蒸馏装置示意图" },
          },
        ],
      },
    });
    must(
      bindAdopted.status === 200 && typeof bindAdopted.json?.version?.id === "string",
      `VC25 setImage 绑定 C02 配图失败（${String(bindAdopted.status)}）：${firstLine(bindAdopted.text)}`,
    );
    const adoptedVersionId = bindAdopted.json.version.id;

    const published = await request("POST", `/api/forms/${formId}/publish`, {
      cookie,
      json: { versionId: adoptedVersionId },
    });
    must(
      published.status === 200 && typeof published.json?.slug === "string",
      `VC25 发布表单失败（${String(published.status)}）：${firstLine(published.text)}`,
    );
    const slug = published.json.slug;

    const studentView = await request("GET", `/f/${slug}`);
    must(
      studentView.status === 200,
      `VC25 匿名读取 /f/${slug} 失败（${String(studentView.status)}）：${firstLine(studentView.text)}`,
    );
    checkNoLeak("VC25 GET /f/:slug", studentView.text);
    must(
      studentView.json?.form?.items?.[0]?.image?.assetId === adoptedAssetId,
      `VC25 学生端第一题 image.assetId 应为 ${adoptedAssetId}，实际 ${String(studentView.json?.form?.items?.[0]?.image?.assetId)}`,
    );

    const anonAsset = await request("GET", `/api/assets/${adoptedAssetId}`);
    must(
      anonAsset.status === 200 && anonAsset.headers.get("content-type") === "image/png",
      `VC25 匿名读取已发布 C02 配图应返回 200 image/png，实际 ${String(anonAsset.status)} ${String(anonAsset.headers.get("content-type"))}`,
    );
  } finally {
    await stopServer(server?.child);
    rmSync(workDir, { recursive: true, force: true });
  }
}

/**
 * 校验 SVG 字符串基础合法性与净室安全门禁（VC26 复用）。
 */
function assertSafeFigureSvg(svg, contextLabel) {
  must(
    typeof svg === "string" && svg.startsWith("<svg") && svg.endsWith("</svg>"),
    `${contextLabel} svg 必须以 <svg 开头并以 </svg> 结尾`,
  );
  must(
    svg.includes('fill="#ffffff"'),
    `${contextLabel} svg 必须包含白色底色 fill="#ffffff"`,
  );
  const primitiveMatches = svg.match(/<(rect|line|path|polyline|polygon|circle|ellipse)\b/gu) ?? [];
  must(
    primitiveMatches.length >= 2,
    `${contextLabel} svg 必须包含除背景外的真实图元`,
  );
  const svgLower = svg.toLowerCase().replaceAll('xmlns="http://www.w3.org/2000/svg"', "");
  must(
    !svgLower.includes("<script") &&
      !svgLower.includes("<foreignobject") &&
      !svgLower.includes("http://") &&
      !svgLower.includes("https://") &&
      !svg.includes("NaN") &&
      !svg.includes("Infinity"),
    `${contextLabel} svg 包含禁止标签、外链或 NaN/Infinity`,
  );
}

/**
 * VC26：G3 长尾原语 CUSTOM、独立重渲染、跨会话配方隔离与图内中文闭环（P51）。
 *
 * 1. 独立启动临时 `LLM_MODE=mock`、`RATE_SUGGEST_PER_MIN=200` 服务，登录演示教师账号，
 *    创建含 3 道题目的测验表单（`q1` 光路组合题、`q2` 电桥题、`q3` 电解水题）；
 * 2. 模板外长尾 `CUSTOM` 生成（带中文 `annotationsOverride` 及 `q2` 默认标注）：
 *    200、`status === "ready"`、`templateId === "CUSTOM"`、SVG 合法、含 `engineVersion` 与中文 `annotations`；
 * 3. 独立确定性重渲染 `POST /api/forms/:id/figure/render`：
 *    - 合法 `CUSTOM` spec + 中文 `annotations` -> 200、`source === "deterministic"`、`promptVersion === "manual"`、保留 `annotations`；
 *    - 过期 `baseVersionId` -> 409 `version_conflict`；
 *    - 退化 `CUSTOM` 原语（`segment` 两端点重合）-> 422 `unprocessable`；
 * 4. 跨会话图形配方读写删、跨表单资产拦截与学生端零泄漏：
 *    - `PUT /recipes/q1` 落库含 `assetA`、`spec`、`legend`、中文 `annotations` -> 200；
 *    - `GET /recipes` 读回完整配方（`templateId === "CUSTOM"`、含中文 `annotations`）；
 *    - 不存在/外表单 `assetId` 调 `PUT /recipes/q1` -> 400；匿名 `GET /recipes` -> 401；
 *    - `PATCH setImage` + `POST publish` 后匿名 `GET /f/:slug`：`q1.image.assetId === assetA` 且零教师侧泄漏；
 *    - `DELETE /recipes/q1` -> 200，`GET /recipes` 为空，匿名 `GET /api/assets/${assetA}` 仍 200。
 */
async function vc26LongTailRenderRecipeAndCjkLoop() {
  const pngBase64 =
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
  const workDir = mkdtempSync(join(tmpdir(), "intentform-verify-vc26-"));
  const dbPath = join(workDir, "verify-vc26.db");
  let server = null;

  try {
    const port = await findFreePort();
    const baseUrl = `http://127.0.0.1:${String(port)}`;
    const figureEnv = {
      PORT: String(port),
      DATABASE_PATH: dbPath,
      SESSION_SECRET: `verify-vc26-${randomUUID()}`,
      SESSION_TTL_HOURS: "1",
      COOKIE_SECURE: "false",
      APP_ORIGIN: baseUrl,
      LLM_MODE: "mock",
      LLM_API_KEY: "",
      ARGON2_MEMORY_KIB: "8192",
      RATE_SUGGEST_PER_MIN: "200",
    };

    const seeded = await runToCompletion(SEED_ENTRY, figureEnv);
    must(
      seeded.code === 0,
      `VC26 写入演示库失败（exit ${String(seeded.code)}）：${firstLine(seeded.stderr || seeded.stdout)}`,
    );

    server = await spawnServer(figureEnv, port);
    const request = makeClient(baseUrl);

    const login = await request("POST", "/api/auth/login", {
      json: { email: DEMO_EMAIL, password: DEMO_PASSWORD },
    });
    must(login.status === 200, `VC26 登录失败（${String(login.status)}）：${firstLine(login.text)}`);
    const cookie = (login.headers.get("set-cookie") ?? "").split(";")[0];
    must(cookie.startsWith("intentform_session="), `VC26 登录没有下发会话 cookie：${cookie}`);

    // 1. 创建含 3 道长尾理化题目的测验表单 + 用于跨表单资产隔离的对照表单 B
    const quizSchema = {
      meta: {
        version: 1,
        kind: "quiz",
        title: "verify · VC26 长尾原语与配方测验",
        objectives: [{ id: "kp-g3-fig", name: "理化长尾综合实验" }],
        totalScore: 15,
      },
      items: [
        {
          id: "vc26-q1",
          type: "single",
          title: "凸透镜与平面镜组合光路中，经平面镜反射后的光线最终聚焦位置在",
          options: [
            { id: "op1", text: "等效虚物点对称位置" },
            { id: "op2", text: "透镜光心处" },
          ],
          answer: "op1",
          explanation: "利用平面镜成像对称性确定等效像点。",
          knowledgePoint: "kp-g3-fig",
          score: 5,
          required: true,
        },
        {
          id: "vc26-q2",
          type: "single",
          title: "如图所示非平衡惠斯通电桥电路中，当满足 R1*R4 = R2*R3 时检流计示数为",
          options: [
            { id: "op1", text: "0" },
            { id: "op2", text: "电源电压一半" },
          ],
          answer: "op1",
          explanation: "电桥平衡时桥路两端电势相等，无电流通过检流计。",
          knowledgePoint: "kp-g3-fig",
          score: 5,
          required: true,
        },
        {
          id: "vc26-q3",
          type: "single",
          title: "直流电源电解水双试管装置中，正极与负极产生气体的体积比约为",
          options: [
            { id: "op1", text: "1:2" },
            { id: "op2", text: "2:1" },
          ],
          answer: "op1",
          explanation: "正极生成氧气、负极生成氢气，体积比为 1:2。",
          knowledgePoint: "kp-g3-fig",
          score: 5,
          required: true,
        },
      ],
    };

    const formBSchema = {
      meta: {
        version: 1,
        kind: "quiz",
        title: "verify · VC26 跨表隔离对照 B",
        objectives: [{ id: "kp-iso-vc26", name: "隔离校验" }],
        totalScore: 5,
      },
      items: [
        {
          id: "fb-q1",
          type: "single",
          title: "对照题：2 + 3 = ?",
          options: [
            { id: "op1", text: "5" },
            { id: "op2", text: "6" },
          ],
          answer: "op1",
          explanation: "2 + 3 = 5。",
          knowledgePoint: "kp-iso-vc26",
          score: 5,
          required: true,
        },
      ],
    };

    const created = await request("POST", "/api/forms", {
      cookie,
      json: { title: quizSchema.meta.title, kind: "quiz", schema: quizSchema },
    });
    must(created.status === 201, `VC26 创建主表单失败（${String(created.status)}）：${firstLine(created.text)}`);
    const formId = created.json.form.id;
    const formVersionId = created.json.version.id;

    const createdB = await request("POST", "/api/forms", {
      cookie,
      json: { title: formBSchema.meta.title, kind: "quiz", schema: formBSchema },
    });
    must(createdB.status === 201, `VC26 创建对照表单 B 失败（${String(createdB.status)}）：${firstLine(createdB.text)}`);
    const formBId = createdB.json.form.id;

    // 2. 模板外长尾 CUSTOM 生成（vc26-q1 带 annotationsOverride，vc26-q2 验 mock 原生中文标注）
    const q1ItemId = "vc26-q1";
    const q1Annotations = [{ x: 0.3, y: 0.25, text: "凸透镜", boxed: true }];
    const q1Fig = await request("POST", `/api/forms/${formId}/figure`, {
      cookie,
      json: {
        baseVersionId: formVersionId,
        itemId: q1ItemId,
        stemOverride: "请绘制凸透镜与平面镜组合双段光路图",
        annotationsOverride: q1Annotations,
      },
    });
    must(q1Fig.status === 200, `VC26 q1 CUSTOM 配图失败（${String(q1Fig.status)}）：${firstLine(q1Fig.text)}`);
    must(q1Fig.json?.status === "ready", `VC26 q1 status 应为 ready，实际 ${String(q1Fig.json?.status)}`);
    must(
      q1Fig.json?.templateId === "CUSTOM",
      `VC26 q1 templateId 应为 CUSTOM，实际 ${String(q1Fig.json?.templateId)}`,
    );
    assertSafeFigureSvg(q1Fig.json?.svg, "VC26 q1 CUSTOM");
    must(
      typeof q1Fig.json?.engineVersion === "string" && q1Fig.json.engineVersion.trim().length > 0,
      `VC26 q1 应包含非空 engineVersion，实际 ${String(q1Fig.json?.engineVersion)}`,
    );
    must(
      Array.isArray(q1Fig.json?.annotations) &&
        q1Fig.json.annotations.length === 1 &&
        q1Fig.json.annotations[0]?.text === "凸透镜" &&
        q1Fig.json.annotations[0]?.boxed === true,
      `VC26 q1 应透传中文 annotations，实际 ${JSON.stringify(q1Fig.json?.annotations)}`,
    );

    const q2Fig = await request("POST", `/api/forms/${formId}/figure`, {
      cookie,
      json: { baseVersionId: formVersionId, itemId: "vc26-q2" },
    });
    must(q2Fig.status === 200, `VC26 q2 电桥 CUSTOM 配图失败（${String(q2Fig.status)}）：${firstLine(q2Fig.text)}`);
    must(
      q2Fig.json?.status === "ready" && q2Fig.json?.templateId === "CUSTOM",
      `VC26 q2 应返回 ready + CUSTOM，实际 ${JSON.stringify({ status: q2Fig.json?.status, templateId: q2Fig.json?.templateId })}`,
    );
    assertSafeFigureSvg(q2Fig.json?.svg, "VC26 q2 电桥 CUSTOM");
    must(
      (q2Fig.json?.annotations?.length ?? 0) === 0 &&
        Array.isArray(q2Fig.json?.legend) &&
        q2Fig.json.legend.length === 0,
      "VC26 q2 未传 override 时默认不应自动附带冗余中文 annotations 或 legend",
    );

    // 3. 独立确定性重渲染 /figure/render
    const renderAnnotations = [
      { x: 0.3, y: 0.25, text: "凸透镜", anchor: "middle", boxed: true },
      { x: 0.72, y: 0.42, text: "平面镜反射面", anchor: "middle", boxed: true },
    ];
    const customSpec = q1Fig.json.spec;
    const rendered = await request("POST", `/api/forms/${formId}/figure/render`, {
      cookie,
      json: {
        baseVersionId: formVersionId,
        itemId: q1ItemId,
        spec: customSpec,
        alt: "凸透镜与平面镜组合双段光路图（手调标注版）",
        legend: q1Fig.json.legend,
        annotations: renderAnnotations,
      },
    });
    must(
      rendered.status === 200 && rendered.json?.status === "ready",
      `VC26 /figure/render 失败（${String(rendered.status)}）：${firstLine(rendered.text)}`,
    );
    must(
      rendered.json?.source === "deterministic" && rendered.json?.promptVersion === "manual",
      `VC26 /figure/render 应返回 source=deterministic & promptVersion=manual，实际 ${JSON.stringify({ source: rendered.json?.source, promptVersion: rendered.json?.promptVersion })}`,
    );
    must(
      rendered.json?.templateId === "CUSTOM" &&
        typeof rendered.json?.engineVersion === "string" &&
        rendered.json.engineVersion.trim().length > 0,
      `VC26 /figure/render 应保留 templateId=CUSTOM 与 engineVersion，实际 ${JSON.stringify({ templateId: rendered.json?.templateId, engineVersion: rendered.json?.engineVersion })}`,
    );
    assertSafeFigureSvg(rendered.json?.svg, "VC26 /figure/render");
    must(
      Array.isArray(rendered.json?.annotations) &&
        rendered.json.annotations.length === 2 &&
        rendered.json.annotations[0]?.text === "凸透镜" &&
        rendered.json.annotations[1]?.text === "平面镜反射面",
      `VC26 /figure/render 应完整保留中文 annotations，实际 ${JSON.stringify(rendered.json?.annotations)}`,
    );

    const staleRender = await request("POST", `/api/forms/${formId}/figure/render`, {
      cookie,
      json: {
        baseVersionId: "ver_stale_vc26",
        itemId: q1ItemId,
        spec: customSpec,
      },
    });
    must(
      staleRender.status === 409 && staleRender.json?.error === "version_conflict",
      `VC26 /figure/render 过期 baseVersionId 应返回 409 version_conflict，实际 ${String(staleRender.status)}：${firstLine(staleRender.text)}`,
    );

    const degenerateRender = await request("POST", `/api/forms/${formId}/figure/render`, {
      cookie,
      json: {
        baseVersionId: formVersionId,
        itemId: q1ItemId,
        spec: {
          templateId: "CUSTOM",
          subject: "physics",
          coordinateSystem: "canvas",
          primitives: [{ kind: "segment", from: [24, 30], to: [24, 30] }],
        },
      },
    });
    must(
      degenerateRender.status === 422 && degenerateRender.json?.error === "unprocessable",
      `VC26 /figure/render 退化 segment 应返回 422 unprocessable，实际 ${String(degenerateRender.status)}：${firstLine(degenerateRender.text)}`,
    );

    // 4. 跨会话图形配方读写删、跨表单拦截与学生端零泄漏
    const uploadA = await request("POST", `/api/forms/${formId}/assets`, {
      cookie,
      json: { filename: "vc26-custom-q1.png", data: pngBase64 },
    });
    must(
      uploadA.status === 201 && typeof uploadA.json?.assetId === "string",
      `VC26 上传 assetA 失败（${String(uploadA.status)}）：${firstLine(uploadA.text)}`,
    );
    const assetA = uploadA.json.assetId;

    const uploadB = await request("POST", `/api/forms/${formBId}/assets`, {
      cookie,
      json: { filename: "vc26-form-b.png", data: pngBase64 },
    });
    must(
      uploadB.status === 201 && typeof uploadB.json?.assetId === "string",
      `VC26 上传 Form B assetB 失败（${String(uploadB.status)}）：${firstLine(uploadB.text)}`,
    );
    const assetB = uploadB.json.assetId;

    const savedRecipe = await request("PUT", `/api/forms/${formId}/figure/recipes/${q1ItemId}`, {
      cookie,
      json: {
        assetId: assetA,
        spec: customSpec,
        alt: rendered.json.alt,
        legend: rendered.json.legend,
        annotations: renderAnnotations,
      },
    });
    must(
      savedRecipe.status === 200 && savedRecipe.json?.ok === true,
      `VC26 保存图形配方失败（${String(savedRecipe.status)}）：${firstLine(savedRecipe.text)}`,
    );

    const listedRecipes = await request("GET", `/api/forms/${formId}/figure/recipes`, { cookie });
    must(
      listedRecipes.status === 200 &&
        Array.isArray(listedRecipes.json?.recipes) &&
        listedRecipes.json.recipes.length === 1,
      `VC26 读取配方列表应含 1 条配方，实际 ${String(listedRecipes.status)}：${firstLine(listedRecipes.text)}`,
    );
    const loaded = listedRecipes.json.recipes[0];
    must(
      loaded?.itemId === q1ItemId &&
        loaded?.assetId === assetA &&
        loaded?.templateId === "CUSTOM" &&
        Array.isArray(loaded?.annotations) &&
        loaded.annotations.some((ann) => ann.text === "平面镜反射面"),
      `VC26 读回配方字段不完整：${JSON.stringify(loaded)}`,
    );

    const missingAssetRecipe = await request("PUT", `/api/forms/${formId}/figure/recipes/${q1ItemId}`, {
      cookie,
      json: {
        assetId: "asset_missing_vc26",
        spec: customSpec,
        alt: rendered.json.alt,
        legend: rendered.json.legend,
        annotations: renderAnnotations,
      },
    });
    must(
      missingAssetRecipe.status === 400,
      `VC26 不存在 assetId 保存配方应返回 400，实际 ${String(missingAssetRecipe.status)}：${firstLine(missingAssetRecipe.text)}`,
    );

    const crossFormRecipe = await request("PUT", `/api/forms/${formId}/figure/recipes/${q1ItemId}`, {
      cookie,
      json: {
        assetId: assetB,
        spec: customSpec,
        alt: rendered.json.alt,
        legend: rendered.json.legend,
        annotations: renderAnnotations,
      },
    });
    must(
      crossFormRecipe.status === 400,
      `VC26 跨表单 assetId 保存配方应返回 400，实际 ${String(crossFormRecipe.status)}：${firstLine(crossFormRecipe.text)}`,
    );

    const anonRecipes = await request("GET", `/api/forms/${formId}/figure/recipes`);
    must(
      anonRecipes.status === 401,
      `VC26 匿名访问配方列表应返回 401，实际 ${String(anonRecipes.status)}`,
    );

    const bindAdopted = await request("PATCH", `/api/forms/${formId}`, {
      cookie,
      json: {
        baseVersionId: formVersionId,
        ops: [{ op: "setImage", itemId: q1ItemId, image: { assetId: assetA, alt: rendered.json.alt } }],
      },
    });
    must(
      bindAdopted.status === 200 && typeof bindAdopted.json?.version?.id === "string",
      `VC26 PATCH setImage 绑定 assetA 失败（${String(bindAdopted.status)}）：${firstLine(bindAdopted.text)}`,
    );
    const adoptedVersionId = bindAdopted.json.version.id;

    const published = await request("POST", `/api/forms/${formId}/publish`, {
      cookie,
      json: { versionId: adoptedVersionId },
    });
    must(
      published.status === 200 && typeof published.json?.slug === "string",
      `VC26 发布表单失败（${String(published.status)}）：${firstLine(published.text)}`,
    );
    const slug = published.json.slug;

    const studentView = await request("GET", `/f/${slug}`);
    must(
      studentView.status === 200,
      `VC26 匿名读取 /f/${slug} 失败（${String(studentView.status)}）：${firstLine(studentView.text)}`,
    );
    checkNoLeak("VC26 GET /f/:slug", studentView.text);
    for (const forbiddenKey of ["spec", "annotations", "recipe", "recipes"]) {
      must(
        !studentView.text.includes(`"${forbiddenKey}"`),
        `VC26 学生端 /f/${slug} 绝不可包含教师侧键 "${forbiddenKey}"`,
      );
    }
    must(
      !studentView.text.includes("平面镜反射面"),
      "VC26 学生端 /f/:slug 绝不可泄漏仅存在于教师配方中的图内标注文本",
    );
    must(
      studentView.json?.form?.items?.[0]?.image?.assetId === assetA,
      `VC26 学生端 q1.image.assetId 应为 ${assetA}，实际 ${String(studentView.json?.form?.items?.[0]?.image?.assetId)}`,
    );

    const deletedRecipe = await request("DELETE", `/api/forms/${formId}/figure/recipes/${q1ItemId}`, {
      cookie,
    });
    must(
      deletedRecipe.status === 200 && deletedRecipe.json?.ok === true,
      `VC26 删除图形配方失败（${String(deletedRecipe.status)}）：${firstLine(deletedRecipe.text)}`,
    );

    const afterDelete = await request("GET", `/api/forms/${formId}/figure/recipes`, { cookie });
    must(
      afterDelete.status === 200 &&
        Array.isArray(afterDelete.json?.recipes) &&
        afterDelete.json.recipes.length === 0,
      `VC26 删除配方后 GET /recipes 应为空，实际 ${firstLine(afterDelete.text)}`,
    );

    const anonAssetAfterDelete = await request("GET", `/api/assets/${assetA}`);
    must(
      anonAssetAfterDelete.status === 200 &&
        anonAssetAfterDelete.headers.get("content-type") === "image/png",
      `VC26 删除配方后匿名读取已发布资产应仍返回 200 image/png，实际 ${String(anonAssetAfterDelete.status)} ${String(anonAssetAfterDelete.headers.get("content-type"))}`,
    );
  } finally {
    await stopServer(server?.child);
    rmSync(workDir, { recursive: true, force: true });
  }
}

/**
 * VC27：无 Key `figure.v3` 实录回放命中、未命中显式报错与学生端只读隔离（P52）。
 *
 * 独立启动临时 `LLM_MODE=replay`、`LLM_REPLAY_SPEED=instant`、`LLM_API_KEY=""` 服务，验证：
 * 1. 种子数据 + 登录演示教师，读取演示卷（标题含「二次函数随堂测」）第 1 题 `q1-vertex`；
 * 2. 按前端 `FigurePanel` 同口径（`stemOverride` + `optionsOverride`，不传 `subject`/`intent`）
 *    调用 `POST /api/forms/:id/figure`：200、`status === "ready"`、`source === "replay"`、
 *    `spec.templateId === "M01"`、SVG 合法且零脚本/外链；
 * 3. 同载荷二次调用，`svg` 逐字节完全一致；
 * 4. 未录制的自由题干调用 `POST /api/forms/:id/figure`：返回非 200 显式错误，绝不静默返回 mock/假图；
 * 5. 上传模拟 PNG + 保存配方 + `PATCH setImage` + `POST publish` 后，匿名 `GET /f/:slug` 可读新版本与图片，
 *    且不含 `answer` / `explanation` 或教师侧配方泄漏；匿名读 `/figure/recipes` 返回 401。
 */
async function vc27ZeroKeyFigureReplayLoop() {
  const pngBase64 =
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
  const workDir = mkdtempSync(join(tmpdir(), "intentform-verify-vc27-"));
  const dbPath = join(workDir, "verify-vc27.db");
  let server = null;

  try {
    const port = await findFreePort();
    const baseUrl = `http://127.0.0.1:${String(port)}`;
    const replayEnv = {
      PORT: String(port),
      DATABASE_PATH: dbPath,
      SESSION_SECRET: `verify-vc27-${randomUUID()}`,
      SESSION_TTL_HOURS: "1",
      COOKIE_SECURE: "false",
      APP_ORIGIN: baseUrl,
      LLM_MODE: "replay",
      LLM_REPLAY_SPEED: "instant",
      LLM_CHAT_MODEL: "deepseek-chat",
      LLM_API_KEY: "",
      ARGON2_MEMORY_KIB: "8192",
    };

    const seeded = await runToCompletion(SEED_ENTRY, replayEnv);
    must(
      seeded.code === 0,
      `VC27 写入演示库失败（exit ${String(seeded.code)}）：${firstLine(seeded.stderr || seeded.stdout)}`,
    );

    server = await spawnServer(replayEnv, port);
    const request = makeClient(baseUrl);

    const login = await request("POST", "/api/auth/login", {
      json: { email: DEMO_EMAIL, password: DEMO_PASSWORD },
    });
    must(login.status === 200, `VC27 登录失败（${String(login.status)}）：${firstLine(login.text)}`);
    const cookie = (login.headers.get("set-cookie") ?? "").split(";")[0];
    must(cookie.startsWith("intentform_session="), `VC27 登录没有下发会话 cookie：${cookie}`);

    // 1. 定位种子演示卷「二次函数随堂测」与第 1 题 q1-vertex
    const listed = await request("GET", "/api/forms", { cookie });
    must(listed.status === 200, `VC27 读取表单列表失败（${String(listed.status)}）：${firstLine(listed.text)}`);
    const quizForm = (listed.json?.forms ?? []).find(
      (form) => typeof form.title === "string" && form.title.includes("二次函数随堂测"),
    );
    must(quizForm !== undefined, `VC27 种子库缺少标题含「二次函数随堂测」的测验：${firstLine(listed.text)}`);

    const detail = await request("GET", `/api/forms/${quizForm.id}`, { cookie });
    must(detail.status === 200, `VC27 读取演示卷详情失败（${String(detail.status)}）：${firstLine(detail.text)}`);
    const baseVersionId = detail.json?.form?.draftVersionId;
    must(typeof baseVersionId === "string" && baseVersionId.length > 0, "VC27 演示卷缺少 draftVersionId");

    const q1Item = (detail.json?.schema?.items ?? []).find((item) => item.id === "q1-vertex");
    must(
      q1Item !== undefined && typeof q1Item.title === "string" && Array.isArray(q1Item.options),
      `VC27 演示卷缺少 q1-vertex 题目：${firstLine(detail.text)}`,
    );

    const figurePayload = {
      baseVersionId,
      itemId: "q1-vertex",
      stemOverride: q1Item.title,
      optionsOverride: q1Item.options.map((option) => option.text),
    };

    // 2. 首次回放命中 figure.v3（无 Key）
    const firstFig = await request("POST", `/api/forms/${quizForm.id}/figure`, {
      cookie,
      json: figurePayload,
    });
    must(
      firstFig.status === 200,
      `VC27 q1-vertex 配图回放失败（${String(firstFig.status)}）：${firstLine(firstFig.text)}`,
    );
    must(
      firstFig.json?.ok === true && firstFig.json?.status === "ready",
      `VC27 q1-vertex 应返回 ready，实际 ${firstLine(firstFig.text)}`,
    );
    must(
      firstFig.json?.source === "replay" && firstFig.json?.promptVersion === "figure.v3",
      `VC27 应如实返回历史回放版本，实际 ${String(firstFig.json?.source)} / ${String(firstFig.json?.promptVersion)}`,
    );
    must(
      firstFig.json?.spec?.templateId === "M01" && firstFig.json?.templateId === "M01",
      `VC27 q1-vertex spec.templateId 应为 M01，实际 ${JSON.stringify({ templateId: firstFig.json?.templateId, specTemplateId: firstFig.json?.spec?.templateId })}`,
    );
    assertSafeFigureSvg(firstFig.json?.svg, "VC27 replay q1-vertex");
    must(
      firstFig.json.spec.showVertex === false &&
        firstFig.json.spec.showAxisOfSymmetry === false &&
        firstFig.json.legend.length === 0 &&
        (firstFig.json.annotations?.length ?? 0) === 0,
      "VC27 求顶点题的旧实录须隐藏待求答案及标注",
    );

    // 3. 同载荷二次调用，断言 SVG 逐字节完全一致
    const secondFig = await request("POST", `/api/forms/${quizForm.id}/figure`, {
      cookie,
      json: figurePayload,
    });
    must(
      secondFig.status === 200 &&
        secondFig.json?.status === "ready" &&
        secondFig.json?.source === "replay" &&
        secondFig.json?.spec?.templateId === "M01",
      `VC27 q1-vertex 二次回放失败（${String(secondFig.status)}）：${firstLine(secondFig.text)}`,
    );
    must(
      secondFig.json?.svg === firstFig.json?.svg,
      "VC27 同载荷两次回放输出的 svg 必须逐字节完全一致",
    );

    // 4. 未录制自由题干在 LLM_MODE=replay 下必须显式报错，绝不静默返回 mock/假图
    const missFig = await request("POST", `/api/forms/${quizForm.id}/figure`, {
      cookie,
      json: {
        baseVersionId,
        itemId: "q1-vertex",
        stemOverride: "未录制自由题干：请绘制任意未知自定义实验对比示意图（VC27-UNRECORDED）",
        optionsOverride: ["选项甲", "选项乙"],
      },
    });
    must(
      missFig.status >= 400 && missFig.status !== 200,
      `VC27 未录制题干在 replay 下应返回非 200 错误，实际 ${String(missFig.status)}：${firstLine(missFig.text)}`,
    );
    must(
      missFig.json?.ok === false &&
        typeof missFig.json?.error === "string" &&
        missFig.json.error.length > 0 &&
        typeof missFig.json?.message === "string" &&
        missFig.json.message.trim().length > 0,
      `VC27 未录制题干应返回明确错误结构，实际 ${firstLine(missFig.text)}`,
    );
    must(
      !missFig.text.includes("<svg") &&
        missFig.json?.source !== "mock" &&
        missFig.json?.status !== "ready",
      `VC27 未录制题干绝不可静默返回 mock 或假图：${firstLine(missFig.text)}`,
    );

    // 5. 上传模拟 PNG + 持久化配方 + PATCH setImage + POST publish → 学生端只读隔离校验
    const uploaded = await request("POST", `/api/forms/${quizForm.id}/assets`, {
      cookie,
      json: { filename: "vc27-replay-m01.png", data: pngBase64 },
    });
    must(
      uploaded.status === 201 && typeof uploaded.json?.assetId === "string",
      `VC27 上传模拟 PNG 失败（${String(uploaded.status)}）：${firstLine(uploaded.text)}`,
    );
    const assetId = uploaded.json.assetId;

    const teacherOnlyAnnotation = "仅教师可见VC27配方标注";
    const savedRecipe = await request("PUT", `/api/forms/${quizForm.id}/figure/recipes/q1-vertex`, {
      cookie,
      json: {
        assetId,
        spec: firstFig.json.spec,
        alt: firstFig.json.alt,
        legend: firstFig.json.legend,
        annotations: [{ x: 0.5, y: 0.16, text: teacherOnlyAnnotation, anchor: "middle", boxed: true }],
      },
    });
    must(
      savedRecipe.status === 200 && savedRecipe.json?.ok === true,
      `VC27 保存配图配方失败（${String(savedRecipe.status)}）：${firstLine(savedRecipe.text)}`,
    );

    const patched = await request("PATCH", `/api/forms/${quizForm.id}`, {
      cookie,
      json: {
        baseVersionId,
        ops: [
          {
            op: "setImage",
            itemId: "q1-vertex",
            image: { assetId, alt: firstFig.json.alt },
          },
        ],
      },
    });
    must(
      patched.status === 200 && typeof patched.json?.version?.id === "string",
      `VC27 PATCH setImage 失败（${String(patched.status)}）：${firstLine(patched.text)}`,
    );
    const adoptedVersionId = patched.json.version.id;

    const published = await request("POST", `/api/forms/${quizForm.id}/publish`, {
      cookie,
      json: { versionId: adoptedVersionId },
    });
    must(
      published.status === 200 && typeof published.json?.slug === "string",
      `VC27 发布新版本失败（${String(published.status)}）：${firstLine(published.text)}`,
    );
    const slug = published.json.slug;

    const studentView = await request("GET", `/f/${slug}`);
    must(
      studentView.status === 200,
      `VC27 匿名读取 /f/${slug} 失败（${String(studentView.status)}）：${firstLine(studentView.text)}`,
    );
    must(
      studentView.json?.versionId === adoptedVersionId,
      `VC27 学生端版本应为 ${adoptedVersionId}，实际 ${String(studentView.json?.versionId)}`,
    );
    const studentQ1 = (studentView.json?.form?.items ?? []).find((item) => item.id === "q1-vertex");
    must(
      studentQ1?.image?.assetId === assetId,
      `VC27 学生端 q1-vertex image.assetId 应为 ${assetId}，实际 ${String(studentQ1?.image?.assetId)}`,
    );
    checkNoLeak("VC27 GET /f/:slug", studentView.text);
    for (const forbiddenKey of ["spec", "annotations", "recipe", "recipes"]) {
      must(
        !studentView.text.includes(`"${forbiddenKey}"`),
        `VC27 学生端 /f/${slug} 绝不可泄漏教师侧配方键 "${forbiddenKey}"`,
      );
    }
    must(
      !studentView.text.includes(teacherOnlyAnnotation),
      "VC27 学生端 /f/:slug 绝不可泄漏教师配方标注文本",
    );

    const anonAsset = await request("GET", `/api/assets/${assetId}`);
    must(
      anonAsset.status === 200 && anonAsset.headers.get("content-type") === "image/png",
      `VC27 匿名读取已发布配图应返回 200 image/png，实际 ${String(anonAsset.status)} ${String(anonAsset.headers.get("content-type"))}`,
    );

    const anonRecipes = await request("GET", `/api/forms/${quizForm.id}/figure/recipes`);
    must(
      anonRecipes.status === 401,
      `VC27 匿名读取教师配方接口应返回 401，实际 ${String(anonRecipes.status)}`,
    );
  } finally {
    await stopServer(server?.child);
    rmSync(workDir, { recursive: true, force: true });
  }
}

/**
 * VC28：逐题蓝图落实到题与旧回放版本兼容（出题质量改善 · 第一阶段）。
 *
 * 1. 非法逐题规格（总分对不上、缺题号、分节题型冲突）在生成前被明确拦下（400 invalid_blueprint）；
 * 2. 合法逐题规格流入生成，流尾「蓝图对照」按题号与字段 id 定位逐题偏差；
 * 3. 不带 items 的旧蓝图继续正常生成且不产生逐题偏差噪点；
 * 4. 零 Key `LLM_MODE=replay` 下只读兼容命中 `plan.v3` / `generate.v7` 旧录像并诚实提示，
 *    未命中自由输入仍显式报错 `llm_config`（不静默回退 mock）。
 */
async function vc28ItemBlueprintClosedLoop() {
  const baseBlueprint = {
    title: "mock 逐题规格闭环",
    kind: "quiz",
    sections: [{ title: "模拟表单", count: 5 }],
    totalCount: 5,
    typeMix: { single: 2, fill: 1, number: 1, short: 1 },
    totalScore: 25,
    knowledgePoints: [{ id: "kp_basic", name: "基础计算" }],
    difficultyMix: { basic: 2, standard: 2, comprehensive: 1, advanced: 0 },
  };
  const validItems = [
    {
      number: 1,
      section: 1,
      score: 5,
      type: "single",
      knowledgePoint: "kp_basic",
      difficulty: "basic",
      action: "直接计算两数之和",
      material: "抛物线示意图",
    },
    {
      number: 2,
      section: 1,
      score: 5,
      type: "single",
      knowledgePoint: "kp_basic",
      difficulty: "basic",
      action: "判断乘法算式正误",
    },
    {
      number: 3,
      section: 1,
      score: 5,
      type: "fill",
      knowledgePoint: "kp_basic",
      difficulty: "standard",
      action: "根据等式反推未知数",
    },
    {
      number: 4,
      section: 1,
      score: 5,
      type: "number",
      knowledgePoint: "kp_basic",
      difficulty: "standard",
      action: "求解算术平方根数值",
    },
    {
      number: 5,
      section: 1,
      score: 5,
      type: "short",
      knowledgePoint: "kp_basic",
      difficulty: "comprehensive",
      action: "写一条改进建议并分点说明依据",
      rubric: "建议 2 分，理由 3 分",
    },
  ];

  // 自起独立 mock 服务（避免共享服务每分钟生成限流计数串台）
  const mockWorkDir = mkdtempSync(join(tmpdir(), "intentform-verify-vc28-mock-"));
  const mockDbPath = join(mockWorkDir, "verify-vc28-mock.db");
  let mockServer = null;
  try {
    const port = await findFreePort();
    const baseUrl = `http://127.0.0.1:${String(port)}`;
    mockServer = await spawnServer(
      {
        PORT: String(port),
        DATABASE_PATH: mockDbPath,
        SESSION_SECRET: `verify-vc28-mock-${randomUUID()}`,
        SESSION_TTL_HOURS: "1",
        COOKIE_SECURE: "false",
        APP_ORIGIN: baseUrl,
        LLM_MODE: "mock",
        LLM_API_KEY: "",
        RATE_GENERATE_PER_MIN: "200",
        ARGON2_MEMORY_KIB: "8192",
      },
      port,
    );
    const request = makeClient(baseUrl);

    // (1) 非法逐题规格被 400 invalid_blueprint 拦下
    const badScore = await request("POST", "/api/generate", {
      json: {
        requirement: "出一份初二数学测验，5 道题",
        blueprint: {
          ...baseBlueprint,
          items: validItems.map((item) => (item.number === 1 ? { ...item, score: 6 } : item)),
        },
      },
    });
    must(
      badScore.status === 400 && badScore.json?.error === "invalid_blueprint",
      `VC28(1a) 总分不一致规格应返回 400 invalid_blueprint，实际 ${String(badScore.status)}：${firstLine(badScore.text)}`,
    );
    must(
      String(badScore.json?.message ?? "").includes("26"),
      `VC28(1a) 错误消息应指出合计 26，实际 ${String(badScore.json?.message)}`,
    );

    const missingNumber = await request("POST", "/api/generate", {
      json: {
        requirement: "出一份初二数学测验，5 道题",
        blueprint: {
          ...baseBlueprint,
          items: validItems.filter((item) => item.number !== 3),
        },
      },
    });
    must(
      missingNumber.status === 400 &&
        missingNumber.json?.error === "invalid_blueprint" &&
        String(missingNumber.json?.message ?? "").includes("第 3 题"),
      `VC28(1b) 缺题号规格应点名第 3 题，实际 ${String(missingNumber.status)}：${firstLine(missingNumber.text)}`,
    );

    const wrongSectionType = await request("POST", "/api/generate", {
      json: {
        requirement: "出一份初二数学测验，5 道题",
        blueprint: {
          ...baseBlueprint,
          sections: [
            { title: "一、基础题", count: 4 },
            { title: "二、解答题", count: 1 },
          ],
          typeMix: { single: 2, fill: 2, number: 1 },
          items: validItems.map((item) =>
            item.number === 5 ? { ...item, section: 2, type: "fill" } : item,
          ),
        },
      },
    });
    must(
      wrongSectionType.status === 400 &&
        wrongSectionType.json?.error === "invalid_blueprint" &&
        String(wrongSectionType.json?.message ?? "").includes("第 5 题"),
      `VC28(1c) 分节题型冲突应点名第 5 题，实际 ${String(wrongSectionType.status)}：${firstLine(wrongSectionType.text)}`,
    );

    // (2) 合法逐题规格流入生成并定位逐题偏差到题号 + 字段 id
    const withSpecs = await request("POST", "/api/generate", {
      json: {
        requirement: "出一份初二数学测验，5 道题",
        blueprint: { ...baseBlueprint, items: validItems },
      },
    });
    must(
      withSpecs.status === 200,
      `VC28(2) 带逐题规格生成失败（${String(withSpecs.status)}）：${firstLine(withSpecs.text)}`,
    );
    const specEvents = parseSse(withSpecs.text);
    must(
      specEvents.some((event) => event.type === "phase" && event.phase === "plan"),
      "VC28(2) 带逐题规格生成缺少 plan 阶段",
    );
    must(
      specEvents.some((event) => event.type === "thinking" && String(event.delta).includes("蓝图已确认")),
      "VC28(2) 缺少蓝图已确认摘要",
    );
    const specCompare = specEvents.find(
      (event) => event.type === "thinking" && String(event.delta).startsWith("蓝图对照："),
    );
    must(
      specCompare !== undefined &&
        String(specCompare.delta).includes("逐题：") &&
        String(specCompare.delta).includes("第 5 题（q_short）"),
      `VC28(2) 蓝图对照应定位第 5 题（q_short）逐题偏差，实际：${String(specCompare?.delta)}`,
    );
    must(
      specEvents.at(-1)?.type === "done",
      `VC28(2) 生成未正常结束于 done：${JSON.stringify(specEvents.at(-1))}`,
    );

    // (3) 不带逐题规格的旧蓝图照常生成且无「逐题：」噪点
    const legacyBlueprintRes = await request("POST", "/api/generate", {
      json: {
        requirement: "出一份初二数学测验，5 道题",
        blueprint: baseBlueprint,
      },
    });
    must(
      legacyBlueprintRes.status === 200,
      `VC28(3) 旧蓝图生成失败（${String(legacyBlueprintRes.status)}）：${firstLine(legacyBlueprintRes.text)}`,
    );
    const legacyEvents = parseSse(legacyBlueprintRes.text);
    const legacyCompare = legacyEvents.find(
      (event) => event.type === "thinking" && String(event.delta).startsWith("蓝图对照："),
    );
    must(
      legacyCompare !== undefined && !String(legacyCompare.delta).includes("逐题："),
      `VC28(3) 旧蓝图不应出现逐题偏差噪点：${String(legacyCompare?.delta)}`,
    );
    must(legacyEvents.at(-1)?.type === "done", "VC28(3) 旧蓝图生成未正常结束于 done");
  } finally {
    await stopServer(mockServer?.child);
    rmSync(mockWorkDir, { recursive: true, force: true });
  }

  // (4) 零 Key LLM_MODE=replay 下只读兼容 plan.v3 / generate.v7 旧录像，未命中仍显式报错 llm_config
  const workDir = mkdtempSync(join(tmpdir(), "intentform-verify-vc28-replay-"));
  const dbPath = join(workDir, "verify-vc28-replay.db");
  let replayServer = null;
  try {
    const port = await findFreePort();
    const baseUrl = `http://127.0.0.1:${String(port)}`;
    replayServer = await spawnServer(
      {
        PORT: String(port),
        DATABASE_PATH: dbPath,
        SESSION_SECRET: `verify-vc28-replay-${randomUUID()}`,
        SESSION_TTL_HOURS: "1",
        COOKIE_SECURE: "false",
        APP_ORIGIN: baseUrl,
        LLM_MODE: "replay",
        LLM_REPLAY_SPEED: "instant",
        LLM_CHAT_MODEL: "deepseek-chat",
        LLM_API_KEY: "",
        RATE_GENERATE_PER_MIN: "200",
        ARGON2_MEMORY_KIB: "8192",
      },
      port,
    );
    const replayClient = makeClient(baseUrl);
    const presetReq =
      "出一份初二数学《二次函数》的入门测验，8 道题：4 道单选、2 道填空、2 道简答，覆盖开口方向、顶点坐标、对称轴三个知识点，难度偏基础，每题 5 分。";

    const legacyPlan = await replayClient("POST", "/api/plan", { json: { requirement: presetReq } });
    must(
      legacyPlan.status === 200 &&
        legacyPlan.json?.blueprint?.totalCount === 8 &&
        legacyPlan.json?.blueprint?.items === undefined &&
        typeof legacyPlan.json?.legacyReplayNotice === "string" &&
        legacyPlan.json.legacyReplayNotice.includes("plan.v3") &&
        legacyPlan.json.legacyReplayNotice.includes("plan.v4"),
      `VC28(4a) replay 兼容命中 plan.v3 失败或缺少 legacyReplayNotice：${String(legacyPlan.status)} ${firstLine(legacyPlan.text)}`,
    );

    const legacyGen = await replayClient("POST", "/api/generate", { json: { requirement: presetReq } });
    must(
      legacyGen.status === 200 && legacyGen.headers.get("x-intentform-llm-mode") === "replay",
      `VC28(4b) replay 兼容命中 generate.v7 失败：${String(legacyGen.status)}`,
    );
    const replayEvents = parseSse(legacyGen.text);
    const notice = replayEvents.find(
      (event) =>
        event.type === "thinking" &&
        String(event.delta).startsWith("回放说明：") &&
        String(event.delta).includes("generate.v7") &&
        String(event.delta).includes("generate.v13"),
    );
    must(notice !== undefined, "VC28(4b) 旧录像命中时应在时间线如实给出回放说明");
    must(
      replayEvents.some((event) => event.type === "field") && replayEvents.at(-1)?.type === "done",
      "VC28(4b) 旧录像回放未产出完整字段并结束于 done",
    );

    // (4b2) 原样沿用 plan.v3 蓝图时可只读兼容 generate.v7，并在时间线注明「未绑定蓝图指纹」
    const uneditedPlanGen = await replayClient("POST", "/api/generate", {
      json: { requirement: presetReq, blueprint: legacyPlan.json.blueprint },
    });
    must(
      uneditedPlanGen.status === 200 && uneditedPlanGen.headers.get("x-intentform-llm-mode") === "replay",
      `VC28(4b2) 携带未改动 plan.v3 蓝图回放失败：${String(uneditedPlanGen.status)}`,
    );
    const uneditedEvents = parseSse(uneditedPlanGen.text);
    const unblueprintedNotice = uneditedEvents.find(
      (event) =>
        event.type === "thinking" &&
        String(event.delta).startsWith("回放说明：") &&
        String(event.delta).includes("generate.v7") &&
        String(event.delta).includes("generate.v13") &&
        String(event.delta).includes("未绑定蓝图指纹"),
    );
    must(
      unblueprintedNotice !== undefined &&
        uneditedEvents.some((event) => event.type === "field") &&
        uneditedEvents.at(-1)?.type === "done",
      `VC28(4b2) 原样 plan.v3 蓝图回放应注明未绑定蓝图指纹并结束于 done：${JSON.stringify(uneditedEvents.at(-1))}`,
    );

    const missed = await replayClient("POST", "/api/generate", {
      json: { requirement: "未录制自由需求：VC28-UNRECORDED-LEGACY-MISS" },
    });
    const missedEvents = parseSse(missed.text);
    const lastMissed = missedEvents.at(-1);
    must(
      lastMissed?.type === "error" &&
        lastMissed.code === "llm_config" &&
        !missedEvents.some((event) => event.type === "field"),
      `VC28(4c) 未录制需求必须显式报错 llm_config（禁回退 mock）：${JSON.stringify(lastMissed)}`,
    );

    // (4d) 教师修改蓝图后（即便是已合法结构，无 items）绝不误用旧 generate.v7 录像
    const originalFirstSection = legacyPlan.json.blueprint.sections[0];
    const modifiedBlueprint = {
      ...legacyPlan.json.blueprint,
      sections: [
        { ...originalFirstSection, title: `${originalFirstSection.title}（已改）` },
        ...legacyPlan.json.blueprint.sections.slice(1),
      ],
    };
    const modifiedMiss = await replayClient("POST", "/api/generate", {
      json: { requirement: presetReq, blueprint: modifiedBlueprint },
    });
    const modifiedEvents = parseSse(modifiedMiss.text);
    const lastModified = modifiedEvents.at(-1);
    must(
      lastModified?.type === "error" &&
        lastModified.code === "llm_config" &&
        !modifiedEvents.some((event) => event.type === "field"),
      `VC28(4d) 修改蓝图后不得误回放旧 generate.v7 录像：${JSON.stringify(lastModified)}`,
    );
  } finally {
    await stopServer(replayServer?.child);
    rmSync(workDir, { recursive: true, force: true });
  }
}

/** 每次独立创建课堂，确保前面用例的答卷和提交次数不会影响本组，不改服务端限额。 */
function inClassroom(check) {
  return async () => {
    const workDir = mkdtempSync(join(tmpdir(), "intentform-classroom-"));
    let service;
    try {
      const port = await findFreePort();
      const env = {
        PORT: String(port), APP_ORIGIN: `http://127.0.0.1:${port}`,
        DATABASE_PATH: join(workDir, "classroom.db"), SESSION_SECRET: `verify-${randomUUID()}`,
        SESSION_TTL_HOURS: "1", COOKIE_SECURE: "false", ARGON2_MEMORY_KIB: "8192",
        LLM_MODE: "mock", LLM_API_KEY: "",
      };
      must((await runToCompletion(SEED_ENTRY, env)).code === 0, "初始化本地课堂失败");
      service = await spawnServer(env, port);
      const request = makeClient(env.APP_ORIGIN);
      const login = await request("POST", "/api/auth/login", { json: { email: DEMO_EMAIL, password: DEMO_PASSWORD } });
      must(login.status === 200, "教师登录失败");
      const cookie = (login.headers.get("set-cookie") ?? "").split(";")[0];
      must(cookie.startsWith("intentform_session="), "登录未成功");
      await check(request, { cookie });
    } finally {
      await stopServer(service?.child);
      rmSync(workDir, { recursive: true, force: true });
    }
  };
}

// 仅使用本地演示服务，题干和作答均为手写测试数据。
async function createClassExercise(request, { cookie }) {
  const title = "计算与说明";
  const spec = {
    number: 1, section: 1, type: "fill", score: 6, knowledgePoint: "kp_num",
    difficulty: "standard", action: "化简两个数的比", rubric: "独立审题记录勿公开",
  };
  const schema = {
    meta: {
      title, version: 1, kind: "quiz", totalScore: 12, objectives: [{ id: "kp_num", name: "比与分数" }],
      reviewPlan: [{ itemId: "fraction", spec }],
    },
    items: [
      { id: "intro", type: "section", title: "第一部分" },
      {
        id: "fraction", type: "fill", title: "写出 3 除以 6 的值和 4 比 6 的最简整数比。",
        required: true, score: 6, answer: ["1/2", "2:3"], fillModes: ["rational", "simplestRatio"],
        explanation: "教师用约分说明", knowledgePoint: "kp_num", bloom: "apply",
      },
      {
        id: "compare", type: "single", title: "哪一个数更大？", required: true, score: 2, answer: "second",
        options: [{ id: "first", text: "三分之一" }, { id: "second", text: "二分之一" }],
      },
      { id: "reason", type: "short", title: "说明比较方法。", required: false, maxLength: 100, score: 4 },
    ],
  };
  const created = await request("POST", "/api/forms", { cookie, json: { title, kind: "quiz", schema } });
  must(created.status === 201, `无法创建逐空判分卷（${created.status}）`);
  const path = `/api/forms/${created.json.form.id}`;
  const versionId = created.json.version.id;
  const publish = await request("POST", `${path}/publish`, { cookie, json: { versionId } });
  must(publish.status === 200, "逐空判分卷发布失败");
  const slug = publish.json.slug;
  const submit = async (fraction, version = versionId) => {
    const view = await request("GET", `/f/${slug}`);
    must(view.status === 200 && view.json.versionId === version, "学生看到的试卷版本有误");
    checkNoLeak("逐空判分学生页面", view.text);
    must(!/教师用约分说明|独立审题记录勿公开|simplestRatio|1\/2|2:3/u.test(view.text), "学生页面带有判分提示或教师记录");
    must(view.json.form.items[1].blankCount === 2, "没有为学生给出两个作答框");
    const response = await request("POST", "/api/submissions", {
      json: {
        slug, formVersionId: version, submitToken: view.json.submitToken,
        answers: { fraction, compare: "second", reason: "先通分，再比较分子。" },
      },
    });
    must(response.status === 201, `提交逐空判分卷失败（${response.status}）`);
    checkNoLeak("逐空判分交卷", response.text);
    must(!Object.hasOwn(response.json, "review"), "未授权时不返回解析");
    return response.json;
  };
  return { path, versionId, spec, submit };
}

async function vc29BlankGrading(request, ctx) {
  const { cookie } = ctx;
  const { path, submit, spec } = await createClassExercise(request, ctx);
  const detail = await request("GET", path, { cookie });
  must(detail.json.schema.meta.reviewPlan[0]?.spec.rubric === spec.rubric, "教师审题依据未保存");
  must(detail.json.schema.items[1].fillModes.join() === "rational,simplestRatio", "逐空判分方式丢失");
  const correct = await submit(["0.5", "2∶3"]);
  const wrong = await submit(["1/2", "4:6"]);
  must(correct.score === 8 && correct.maxScore === 12 && correct.pendingScore === 4, "等值分数或最简比判分不对");
  must(wrong.score === 2 && wrong.pendingScore === 4, "没有约分的比不能得分");
  const board = await request("GET", `${path}/submissions`, { cookie });
  const stat = board.json.itemStats.find(row => row.itemId === "fraction");
  must(stat?.rate === 0.5 && stat.total === 2 && stat.answered === 2, "逐空题作答统计与实际得分不一致");
}

async function vc30HistoricalGrades(request, ctx) {
  const { cookie } = ctx;
  const { path, versionId, submit } = await createClassExercise(request, ctx);
  const before = await submit(["1/2", "2:3"]);
  const edited = await request("PATCH", path, { cookie, json: { baseVersionId: versionId, ops: [
    { op: "setStem", itemId: "fraction", title: "写出 9 除以 6 的值和 4 比 6 的最简整数比。" },
    { op: "setAnswer", itemId: "fraction", answer: { type: "fill", answer: ["3/2", "2:3"], fillModes: ["rational", "simplestRatio"] } },
    { op: "setScore", itemId: "reason", score: 2 },
  ] } });
  must(edited.status === 200 && edited.json.schema.meta.reviewPlan?.length === 1, "改题后审题依据丢失");
  const next = edited.json.version.id;
  const published = await request("POST", `${path}/publish`, { cookie, json: { versionId: next } });
  must(published.status === 200 && next !== versionId, "新版本未发布");
  const after = await submit(["1/2", "2:3"], next);
  must(after.score === 2 && after.maxScore === 10 && after.pendingScore === 2, "新版仍按旧答案或旧分值判分");
  const graded = await request("POST", `${path}/submissions/${before.submissionId}/grades`, {
    cookie, json: { itemId: "reason", score: 4 },
  });
  must(graded.status === 200 && graded.json.submission.score === 12, "重发后无法按旧版满分批改旧卷");
  const old = await request("GET", `${path}/submissions?versionId=${versionId}`, { cookie });
  const current = await request("GET", `${path}/submissions`, { cookie });
  must(old.json.rows.length === 1 && old.json.rows[0].score === 12 && old.json.rows[0].pendingScore === 0, "旧卷统计被新卷修改");
  must(current.json.rows.length === 1 && current.json.rows[0].submissionId === after.submissionId &&
    current.json.rows[0].pendingScore === 2, "当前卷混入旧答卷");
}

async function vc31TeacherExport(request, ctx) {
  const { cookie } = ctx;
  const { path, submit } = await createClassExercise(request, ctx);
  const result = await submit(["1/2", "2:3"]);
  const csv = await request("GET", `${path}/submissions.csv?format=teacher`, { cookie });
  must(csv.status === 200 && csv.text.includes("提交时间（北京时间）,已得分,满分,待批改分值,第 1 题 · 写出") &&
    csv.text.includes("第 3 题 · 说明比较方法。") && !csv.text.includes("第一部分"), "教师表头或连续题号不正确");
  must(csv.text.includes(",8,12,4,1/2 ／ 2:3,B. 二分之一,先通分，再比较分子。"), "教师表格未保留实际输入、选项文字和待批分数");
  must(!csv.text.includes(result.submissionId) && !csv.text.includes("second"), "教师表格展示了内部编号");
  const legacy = await request("GET", `${path}/submissions.csv`, { cookie });
  must(legacy.status === 200 && legacy.text.includes(result.submissionId) && legacy.text.includes("second"),
    "原有导出格式不兼容");
}

async function vc32Regenerate(request, { cookie }) {
  const blueprint = {
    title: "函数课堂练习", kind: "quiz", sections: [{ title: "选择", count: 1 }, { title: "解答", count: 1 }],
    totalCount: 2, typeMix: { single: 1, short: 1 }, totalScore: 12,
    knowledgePoints: [{ id: "kp_func", name: "函数" }],
    items: [
      { number: 1, section: 1, score: 4, type: "single", knowledgePoint: "kp_func", difficulty: "basic", action: "代入求值" },
      { number: 2, section: 2, score: 8, type: "short", knowledgePoint: "kp_func", difficulty: "advanced", action: "讨论函数最小值" },
    ],
  };
  const old = {
    id: "func1", type: "single", title: "求 f(1)", answer: "a", score: 4, required: true,
    knowledgePoint: "kp_func", bloom: "apply", options: [{ id: "a", text: "1" }, { id: "b", text: "3" }],
  };
  const base = {
    kind: "quiz", requirement: "函数课堂练习", blueprint,
    existingItems: [{ id: "sec_1", type: "section", title: "选择" }, old],
  };
  const ask = input => request("POST", "/api/items/regenerate", { cookie, json: { ...base, ...input } });
  const single = await ask({ mode: "single", targetItemId: old.id });
  must(single.status === 200 && single.json.source === "mock" && single.json.items.length === 1, "单题换题失败");
  const replacement = single.json.items[0].item;
  must(replacement.id === old.id && replacement.title !== old.title && replacement.type === old.type &&
    replacement.score === 4 && replacement.knowledgePoint === "kp_func" &&
    replacement.options.some(option => option.id === replacement.answer), "换题时编号、题型、分值、考点或答案有误");
  const missing = await ask({ mode: "missing", missingNumbers: [2] });
  const added = missing.json.items?.[0];
  must(missing.status === 200 && missing.json.items.length === 1 && added.number === 2 && added.section === 2 &&
    added.item.type === "short" && added.item.score === 8 && added.item.knowledgePoint === "kp_func" &&
    added.item.id !== old.id, "补题不符合原计划");
  must(!/mock|重生成|补齐|占位题/iu.test(added.item.title + replacement.title), "生成结果含有内部标签");
  must((await ask({ mode: "missing", missingNumbers: [3] })).status === 400, "越界题号应拒绝");
}

async function vc34IndependentReview(request, {cookie}) {
  const item = {id:"algebra",type:"fill",title:"抛物线 y=x²+bx+c 经过点 (1,0)，两根距离为 4，则 b+c=____。",answer:["-1"]};
  const target = {difficulty:"advanced",action:"讨论两根位置"};
  const json = {kind:"quiz",mode:"local",tasks:[{number:1,item,target}]};
  const path = "/api/items/review";
  must((await request("POST",path,{json})).status===401,"未登录用户不应看到审题结果");
  const out = await request("POST",path,{json,cookie});
  const row = out.json?.rows?.[0];
  must(out.status===200 && out.json.calls===0 && row?.target==="advanced" && row.level==="basic" &&
    row.solution.includes("-1") && row.findings.some(f=>f.kind==="bypass"),"代点捷径和难度偏差未呈现");
  const invalid = await request("POST",path,{cookie,json:{...json,submissions:[]}});
  must(invalid.status===400,"审题接口不应接收答卷");
}

async function vc33Redraw(request, ctx) {
  const { path, versionId } = await createClassExercise(request, ctx);
  const shared = {
    baseVersionId: versionId, itemId: "fraction", stemOverride: "已知二次函数 y=x²-4x+3，求顶点坐标和对称轴。",
  };
  const spec = {
    templateId: "M01", a: 1, b: -4, c: 3, xMin: -2, xMax: 6,
    showVertex: true, showAxisOfSymmetry: true, showCoordinates: true, showRoots: true, showYIntercept: true,
    highlightPoints: [{ label: "待求顶点", x: 2, y: -1 }],
  };
  const alt = "顶点坐标为 (2, -1)，对称轴为 x=2";
  const render = (suffix, body) => request("POST", `${path}/figure${suffix}`, {
    cookie: ctx.cookie, json: { ...shared, ...body },
  });
  for (const response of [
    await render("", { specOverride: spec, altOverride: alt }),
    await render("/render", { spec, alt, legend: [{ symbol: "V", text: alt }], annotations: [{ text: "待求顶点", x: 0.5, y: 0.5 }] }),
  ]) {
    must(response.status === 200 && response.json.status === "ready", `重画失败（${response.status}）`);
    const image = response.json;
    assertSafeFigureSvg(image.svg, "VC33");
    must(image.spec.showCoordinates === false && !image.spec.showVertex && !image.spec.showAxisOfSymmetry &&
      !image.spec.showRoots && !image.spec.showYIntercept && image.spec.highlightPoints.length === 0, "重画时透露了待求量");
    must(!image.legend.length && !image.annotations.length && !/待求顶点|顶点坐标为|x\s*=\s*2|\(2,\s*-1\)/u.test(image.alt + image.svg),
      "配图、标注或图片说明直接给出答案");
  }
}

// ── 主流程 ────────────────────────────────────────────────────────────────
const CHECKS = [
  ["VC1 发布快照：改草稿不影响已发布版本的收集页", vc1Snapshot],
  ["VC2 判分与版本冲突：得分正确 / 旧版提交 409", vc2GradingAndConflict],
  ["VC3 学生端零泄漏：响应体不含答案类键", vc3NoLeak],
  ["VC4 生成→发布→提交→看板：SSE 组装、得分对账、CSV 表头", vc4GeneratedLoop],
  ["VC5 人工批改：简答录分、待批归零、看板与 CSV 同口径", vc5ManualGrade],
  ["VC6 受限修改与撤销：PATCH 追加版本、旧 baseVersionId 409、undo 回退", vc6PatchAndUndo],
  ["VC7 每题正确率：分母是提交份数、未作答按未答对计、零提交 rate 为 null", vc7ItemStats],
  ["VC8 意图澄清：缺槽位追问 1–3 条、完整需求不问、补答在事件流里可定位", vc8Clarify],
  ["VC9 两阶段蓝图：规划自洽、补答同源、plan 阶段只在有蓝图时出现", vc9Blueprint],
  ["VC10 覆盖矩阵：实际 Schema 的知识点 × 布鲁姆计数与空单元格", vc10CoverageMatrix],
  ["VC11 收集页闭环：survey 填写、回收看板与 CSV", vc11SurveyCollection],
  ["VC12 答案解析开关：默认关闭、开启后随提交返回、公开视图不变", vc12AnswerReview],
  ["VC13 单题修改：建议作用域、答案改动进判分、越界 422 不写库", vc13SingleItemEdit],
  ["VC14 通用 Patch 与重做：RFC 6902 翻译、越界不写库、撤销可重做", vc14JsonPatchAndRedo],
  ["VC15 覆盖矩阵补题：按知识点×层级回一题、不写库、越界 422", vc15SupplementItem],
  ["VC16 AI 辅助评分：默认关闭、只回建议、不写人工分", vc16AiGrade],
  ["VC17 模型运行设置：登录后可改、立即生效、Key 只回 hasApiKey", vc17LlmSettings],
  ["VC18 删除表单：列表/详情/学生短链/提交统计同时下线，重复删除 404", vc18DeleteForm],
  ["VC19 规范化回放一致性：同需求两次 replay SSE 规范化输出逐字节与 SHA-256 一致", vc19CanonicalReplay],
  ["VC20 答案独立核对：verify 阶段、E_ANSWER_DISPUTED 争议载荷、非阻断 done 与学生端零泄漏", vc20AnswerVerify],
  ["VC21 错题巩固闭环：干扰项识别、巩固蓝图配额与隐私隔离、前后测掌握率正增益", vc21RemedialLoop],
  ["VC22 课堂交付闭环：提交令牌防重放、轻量名单与重交取最后一次、CSV 脱敏与收卷控制", vc22ClassroomControls],
  ["VC23 实录录像零 Key 复现：verify.v1 核对、patch.v2 改题与 N-14 修复环回放", vc23RecordedReplayClosedLoop],
  ["VC24 G1 资产安全边界与 4 类 AI 配图闭环：草稿/跨表隔离、四模板出图重绘、发布可见性", vc24FigureAndAssetClosedLoop],
  ["VC25 G2 全 24 类数理化模板端到端生成与学科负向拦截", vc25All24CategoriesFigureLoop],
  ["VC26 G3 长尾原语 CUSTOM、独立重渲染、跨会话配方隔离与图内中文闭环", vc26LongTailRenderRecipeAndCjkLoop],
  ["VC27 无 Key figure.v3 回放命中、未命中显式报错与学生端零泄漏", vc27ZeroKeyFigureReplayLoop],
  ["VC28 逐题蓝图与旧回放兼容：非法规格 400、逐题偏差定位到题、plan.v3/generate.v7 只读兼容", vc28ItemBlueprintClosedLoop],
  ["VC29 逐空填分数与最简比、教师审题依据隔离和正确率", inClassroom(vc29BlankGrading)],
  ["VC30 更新答案和分值后按答卷原版本批改与统计", inClassroom(vc30HistoricalGrades)],
  ["VC31 中文教师表头、真实作答、待批分和原格式兼容", inClassroom(vc31TeacherExport)],
  ["VC32 保持题号、分值、考点的单题换题与指定位置补题", inClassroom(vc32Regenerate)],
  ["VC33 配图与重绘均隐藏所求特征、图例和答案标注", inClassroom(vc33Redraw)],
  ["VC34 教师独立审题发现捷径、核对难度并隔离答卷", inClassroom(vc34IndependentReview)],
];

async function main() {
  const workDir = mkdtempSync(join(tmpdir(), "intentform-verify-"));
  const dbPath = join(workDir, "verify.db");
  const port = await findFreePort();
  const baseUrl = `http://127.0.0.1:${String(port)}`;
  const env = {
    PORT: String(port),
    DATABASE_PATH: dbPath,
    SESSION_SECRET,
    SESSION_TTL_HOURS: "1",
    COOKIE_SECURE: "false",
    APP_ORIGIN: baseUrl,
    LLM_MODE: "mock",
    // 显式清空：脚本继承 `process.env`，本机若恰好导出了 LLM_API_KEY，
    // 启动期的 mock 运行时会带着它，VC17 的「启动无 Key」就不再是确定事实。
    LLM_API_KEY: "",
    ARGON2_MEMORY_KIB: "8192",
  };

  let server = null;
  const results = [];
  const state = { dbPath };
  try {
    const seeded = await runToCompletion(SEED_ENTRY, env);
    if (seeded.code !== 0) {
      process.stderr.write(`[verify] 种子数据写入失败（exit ${String(seeded.code)}）\n`);
      process.stderr.write(seeded.stderr || seeded.stdout);
      process.exitCode = 1;
      return;
    }

    server = await spawnServer(env, port);
    const request = makeClient(baseUrl);
    for (const [label, check] of CHECKS) {
      try {
        await check(request, state);
        results.push([label, true, "通过"]);
        process.stdout.write(`[verify] ${label} … 通过\n`);
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        results.push([label, false, reason]);
        process.stdout.write(`[verify] ${label} … 失败：${reason}\n`);
      }
    }
  } finally {
    await stopServer(server?.child);
    rmSync(workDir, { recursive: true, force: true });
  }

  if (results.length === 0) return;
  const failed = results.filter(([, ok]) => !ok);
  if (failed.length > 0) {
    process.stderr.write(`[verify] ${String(failed.length)}/${String(results.length)} 条用例失败\n`);
    process.exit(1);
  }
  process.stdout.write(`[verify] 全部通过（${String(results.length)}/${String(results.length)}）\n`);
}

await main().catch((error) => {
  process.stderr.write(`[verify] 崩溃：${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`);
  process.exit(1);
});
