/**
 * 2026-12-15 样卷离线复核。默认只读已提交的脱敏表。
 * --compare 额外与本地原件逐项比较。绝不加载模型配置或执行生成。
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ledger = new URL("../docs/evidence/eval/quality-20261215.json", import.meta.url);
const local = new URL("../.tmp/quality-pairs-20261215/", import.meta.url);
const first = ["math-v8", "physics-v8", "math-v9", "physics-v9"];
const extra = [
  "math-v10", "physics-v10", "algebra-v9", "algebra-v10", "circuit-v10",
  "circuit-v9", "stats-v9", "stats-v10", "geometry-v10", "math-v10-retest",
];
const names = [...first, ...extra];
const digest = value => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const read = path => JSON.parse(readFileSync(path, "utf8"));

function fromOriginals(dir) {
  const get = name => read(resolve(dir, name + ".json"));
  const records = readdirSync(dir).filter(name => name.endsWith("-started.json"));
  assert.equal(records.length, names.length, "登记次数不同");
  const plans = {};
  const papers = names.map((id, i) => {
    const subject = id.split("-")[0];
    const start = get(id + "-started");
    const plan = get(subject + "-plan");
    const paper = get(id);
    assert.equal(paper.model, "deepseek-flash");
    assert.equal(paper.model, plan.model);
    assert.equal(plan.source, "live");
    assert.equal(plan.promptVersion, "plan.v4");
    assert.equal(subject + "-" + paper.version, id);
    plans[subject] = digest(plan.blueprint);
    if (i >= first.length) {
      assert.equal(start.slot, i - first.length + 1);
      assert.equal(paper.blueprintHash, plans[subject], "出题计划已变更");
    }
    const questions = paper.items.filter(item => item.type !== "section");
    const points = questions.reduce((sum, q) => sum + (q.score ?? 0), 0);
    assert.equal(points, paper.totalScore);
    const status = paper.terminal.type;
    const match = /^答案核对完成：共 (\d+) 题，一致 (\d+)、存疑 (\d+)、不确定 (\d+)$/u.exec(paper.summaries.at(-1));
    const checked = match?.slice(1).map(Number) ?? null;
    return { id, status, questions: questions.length, points, checked, sha256: digest(paper) };
  });
  return { model: "deepseek-flash", planVersion: "plan.v4", plans, papers };
}

function summarize(papers, label) {
  let full = 0;
  const counts = [0, 0, 0, 0];
  for (const paper of papers) {
    assert.match(paper.sha256, /^[a-f0-9]{64}$/u);
    if (paper.status === "error") {
      assert.equal(paper.checked, null);
      assert.ok(paper.questions < 8 || paper.points !== 40);
      continue;
    }
    assert.equal(paper.status, "done");
    assert.equal(paper.questions, 8);
    assert.equal(paper.points, 40);
    assert.equal(paper.checked.length, 4);
    const [total, same, different, unsure] = paper.checked;
    assert.equal(total, 6);
    assert.equal(total, same + different + unsure);
    paper.checked.forEach((n, index) => {
      assert.ok(Number.isSafeInteger(n) && n >= 0);
      counts[index] += n;
    });
    full++;
  }
  console.log(label, "完整", full, "/", papers.length, "客观题核对 [总数, 一致, 存疑, 不确定]", counts);
}

const [action, path, unexpected] = process.argv.slice(2);
assert.ok(!unexpected && (!action || action === "--compare"), "仅支持 --compare [原件目录]");
const data = read(ledger);
assert.deepEqual(data.papers.map(p => p.id), names);
assert.equal(new Set(data.papers.map(p => p.sha256)).size, names.length);
assert.equal(data.model, "deepseek-flash");
assert.equal(data.planVersion, "plan.v4");
for (const id of names) assert.match(data.plans[id.split("-")[0]], /^[a-f0-9]{64}$/u);
if (action) {
  const actual = fromOriginals(path ?? fileURLToPath(local));
  assert.deepEqual(data, actual);
  console.log("本机六份计划、十四份出卷记录与脱敏表相符。");
}
summarize(data.papers.slice(0, first.length), "初次");
summarize(data.papers.slice(first.length), "追加");
summarize(data.papers, "合计");
