/**
 * 默认只读。live 必须显式选择一个固定槽位；先独占登记，再规划/生成，失败也计数。
 * 一份卷含规划（若无共用蓝图）、分批、必要的产品内修复与独立核对，不能等同一次 HTTP 请求。
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { compareWithBlueprint, parseBlueprint, resolveBlueprintItemBindings, reviewQuizItems } from "@intentform/schema";
import { generateForm, planFormWithMeta, resolveLlmRuntimeConfig } from "@intentform/llm";

const step = process.argv[2] ?? "report";
const fixed = fileURLToPath(new URL("../.tmp/quality-pairs-20261215/", import.meta.url));
const dir = step === "report" && process.argv[3] ? resolve(process.argv[3]) : fixed;
const digest = value => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const read = (name) => JSON.parse(readFileSync(join(dir, name + ".json"), "utf8"));
const write = (name, data) => writeFileSync(join(dir, name + ".json"), JSON.stringify(data, null, 2) + "\n", { flag: "wx" });
const exists = (name) => existsSync(join(dir, name + ".json"));
const format = "原创单元测验，共8题40分，按顺序分4节：第1节3道单选每题4分，第2节1道多选4分，第3节2道填空每题4分，第4节2道简答每题8分。基础2、提升3、综合2、压轴1。给出逐题规格，题型、题号、分值和难度都要落实。题干、选项和解析用中文。";
const subjects = {
  math: "九年级数学二次函数。" + format + "考查图像与性质、交点个数、区间最值和实际建模。单选包含一道给具体二次函数并配图的题、一道辨析错误解法的题；填空含一道有两个空的题；末题必须独立判断区间边界或参数分类，不使用导数。",
  physics: "高一物理直线运动。" + format + "考查位置与位移、速度与加速度、运动图像和实验推理。单选至少一道配分段速度时间图并写清折点，填空含一道要计算两个量的题；简答含实验记录，末题要求独立论证或者选择模型。各题明确物理量的单位与正方向。",
  algebra: "高一数学，分段函数与函数零点。" + format + "含分段一次函数值域、图像开闭端点辨析、区间零点与阶梯计费。单选含一道具体分段一次函数配图题，给定每段解析式与定义域，禁止画出待求坐标。末题在实际限制下独立确定分类条件。不能用导数。",
  circuit: "九年级物理直流电路。" + format + "覆盖串并联、欧姆定律、电功率和伏安法实验。单选中含一道可配图的串并联电路，明确支路和开关状态，电表理想。填空涉及电流、电压和真实单位。末题设计方案并论证测量范围，禁止给出解题路径。",
  stats: "八年级数学，数据分析与概率。" + format + "涉及中位数、加权平均数、方差、等可能事件和不放回抽样。实验数据全部列在题中，不依赖外部表格。一道填空明确允许分数与小数，一道考最简整数比。末题用两组完整数据论证方案稳健性，独立选择判断依据。",
  geometry: "九年级数学，直角三角形与圆。" + format + "考查相似、勾股定理、切线判定、动点与线段范围，单选含一道圆与切线配图题，逐条写清图形关系，填空含精确根式，末题须论证所有可能的点，不能指定辅助线。",
};

const slots = [
  ["math", "v10"], ["physics", "v10"],
  ["algebra", "v9"], ["algebra", "v10"],
  ["circuit", "v10"], ["circuit", "v9"],
  ["stats", "v9"], ["stats", "v10"],
  ["geometry", "v10"], ["math", "v10-retest"],
];

function config(promptVersion) {
  return resolveLlmRuntimeConfig("live", { ...process.env, LLM_CHAT_MODEL: process.env.LLM_CHAT_MODEL ?? "deepseek-flash" }, { promptVersion });
}

async function plan(name, requirement) {
  const key = name + "-plan";
  if (exists(key)) return;
  const start = Date.now();
  const runtime = config("generate.v10");
  const result = await planFormWithMeta({ config: runtime }, { kind: "quiz", requirement });
  write(key, { model: runtime.model, source: "live", requirement, ms: Date.now() - start, ...result });
  console.log(name, result.promptVersion, result.blueprint.totalCount, result.blueprint.totalScore, result.blueprint.items?.length ?? 0);
}

async function generate(name, version) {
  const key = name + "-" + version;
  if (exists(key)) throw new Error("already_finished");
  const planned = read(name + "-plan");
  const parsed = parseBlueprint(planned.blueprint);
  if (!parsed.ok) throw new Error("invalid_plan");
  const { blueprint } = parsed;
  if (blueprint.totalCount !== 8 || blueprint.totalScore !== 40 || blueprint.items?.length !== 8) {
    throw new Error("check_plan_shape");
  }
  const runtime = config("generate." + version.split("-")[0]);
  if (runtime.model !== planned.model) throw new Error("model_changed");
  const { requirement } = planned;
  const start = Date.now();
  const blueprintHash = digest(planned.blueprint);
  const fields = new Map();
  const errors = [];
  const summaries = [];
  let usage;
  let terminal;
  for await (const e of generateForm({ config: runtime }, { requirement, kind: "quiz", blueprint, verifyAnswers: true })) {
    if (e.type === "field") fields.set(e.index, e.node);
    if (e.type === "field_error") errors.push({ index: e.index, id: e.id, codes: e.codes, ...(e.codes.includes("E_ANSWER_DISPUTED") ? { dispute: e.raw } : {}) });
    if (e.type === "thinking" && e.kind === "summary") summaries.push(e.delta);
    if (e.type === "usage") usage = e;
    if (e.type === "error" || e.type === "done") terminal = e;
  }
  const items = [...fields.entries()].sort(([a], [b]) => a - b).map(([, node]) => node);
  const totalScore = items.reduce((sum, item) => sum + (item.score ?? 0), 0);
  const deviation = compareWithBlueprint(blueprint, { items, totalScore, objectives: blueprint.knowledgePoints });
  const result = { model: runtime.model, version, blueprintHash, ms: Date.now() - start, items, totalScore, terminal, summaries, errors, usage, deviation };
  write(key, result);
  console.log(key, terminal?.type, items.length, totalScore, summaries.at(-1));
  if (terminal?.type !== "done") throw new Error("paper_incomplete");
}

function report() {
  for (const name of Object.keys(subjects)) {
    const bp = exists(name + "-plan") ? read(name + "-plan").blueprint : null;
    for (const v of ["v8","v9","v10","v10-retest"]) {
      const key = name + "-" + v;
      if (!exists(key)) {
        if (exists(key + "-started")) console.log(key, "已登记，未产出");
        continue;
      }
      const paper = read(key);
      if (!bp || (paper.blueprintHash && paper.blueprintHash !== digest(bp))) {
        throw new Error("plan_missing_or_changed");
      }
      const bindings = resolveBlueprintItemBindings(paper.items, bp);
      const review = reviewQuizItems(paper.items, { bindings });
      const flags = [...review].flatMap(([id, entries]) => entries.map(e => id + "/" + e.kind));
      console.log(key, paper.model, paper.terminal?.type, paper.ms, paper.totalScore, paper.deviation.isExact,
        paper.summaries.at(-1), flags.join(" "), "sha256=" + digest(paper).slice(0, 12));
    }
  }
  const count = slots.filter(([name, v]) => exists(name + "-" + v + "-started")).length;
  console.log("追加额度已登记", count, "/", slots.length);
}

async function run(slot) {
  const pair = slots[slot-1];
  if (!Number.isInteger(slot) || !pair || process.argv.length !== 4) throw new Error("invalid_slot");
  const [name, version] = pair;
  mkdirSync(dir, { recursive: true });
  const key = name + "-" + version;
  if (exists(key) || exists(key + "-started")) throw new Error("already_attempted");
  const runtime = config("generate." + version.split("-")[0]);
  if (!runtime.apiKey) throw new Error("missing_runtime_configuration");
  write(key + "-started", { slot, start: Date.now(), model: runtime.model, version });
  // 复用两份已完成的在线蓝图；其他题组由首卷负责规划，未成功时不重新规划。
  if (!exists(name + "-plan")) {
    if (slot <= 2 || slots.findIndex(entry => entry[0] === name) !== slot-1) throw new Error("missing_shared_plan");
    await plan(name, subjects[name]);
  }
  if (read(name + "-plan").requirement !== subjects[name]) throw new Error("requirement_changed");
  await generate(name, version);
}

if (step === "report") report();
else if (step === "live") {
  try { await run(Number(process.argv[3])); }
  catch (e) {
    const known = ["invalid_slot","missing_runtime_configuration","already_attempted","missing_shared_plan",
      "requirement_changed","check_plan_shape","invalid_plan","model_changed","paper_incomplete"];
    console.error("出卷未完成", known.includes(e.message) ? e.message : "请求或写入失败，请检查本地记录");
    process.exitCode = 1;
  }
} else throw new Error("unknown_step");
