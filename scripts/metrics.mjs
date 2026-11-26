#!/usr/bin/env node
/**
 * 单一事实源指标采集、文档同步与一致性校验（N-05）。
 *
 * 用法：
 *   node scripts/metrics.mjs          # 实跑 pnpm test + pnpm verify + git 统计并写入 docs/evidence/metrics.json
 *   node scripts/metrics.mjs --sync   # 同上，并同步更新 README.md 与 docs/deliverables/README.md 的受控区
 *   node scripts/metrics.mjs --check  # 只读快检（<1s）：校验 metrics.json 合法且与两份 README 一致
 */

import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

const ROOT = resolve(import.meta.dirname, "..");
const METRICS_PATH = join(ROOT, "docs", "evidence", "metrics.json");
const ROOT_README_PATH = join(ROOT, "README.md");
const DELIVERABLES_README_PATH = join(ROOT, "docs", "deliverables", "README.md");

const MARKER_START = "<!-- metrics:start -->";
const MARKER_END = "<!-- metrics:end -->";
const ANSI_ESCAPE_RE = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, "g");

function parseArgs(argv) {
  let sync = false;
  let check = false;
  for (const arg of argv) {
    if (arg === "--sync") {
      sync = true;
    } else if (arg === "--check") {
      check = true;
    } else {
      throw new Error(`未知参数：${arg}（仅支持 --sync 或 --check）`);
    }
  }
  if (sync && check) {
    throw new Error("--sync 与 --check 不能同时使用");
  }
  return { sync, check };
}

function stripAnsi(text) {
  return text.replace(ANSI_ESCAPE_RE, "");
}

function runPnpm(args) {
  const isWin = process.platform === "win32";
  const command = isWin ? "cmd.exe" : "pnpm";
  const finalArgs = isWin ? ["/d", "/s", "/c", "pnpm", ...args] : args;
  const result = spawnSync(command, finalArgs, {
    cwd: ROOT,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  if (result.error !== undefined) {
    throw new Error(`执行 pnpm ${args.join(" ")} 失败：${result.error.message}`);
  }
  const combined = `${result.stdout ?? ""}\n${result.stderr ?? ""}`;
  if (result.status !== 0) {
    throw new Error(
      `pnpm ${args.join(" ")} 退出码 ${String(result.status)}：\n${stripAnsi(combined).trim().slice(-2000)}`,
    );
  }
  return stripAnsi(combined);
}

function runGit(args) {
  return execFileSync("git", args, {
    cwd: ROOT,
    encoding: "utf8",
    maxBuffer: 8 * 1024 * 1024,
  }).trim();
}

function parseVitestSummary(output) {
  const filesMatch = output.match(/Test Files\s+(\d+)\s+passed/);
  const testsMatch = output.match(/\bTests\s+(\d+)\s+passed/);
  if (filesMatch === null || testsMatch === null) {
    throw new Error("无法从 pnpm test 输出解析 Test Files / Tests 通过数量");
  }
  return {
    testFiles: Number.parseInt(filesMatch[1], 10),
    tests: Number.parseInt(testsMatch[1], 10),
  };
}

function parseVerifySummary(output) {
  const totalMatch = output.match(/\[verify\]\s+全部通过（(\d+)\/(\d+)）/);
  if (totalMatch === null) {
    throw new Error("无法从 pnpm verify 输出解析 `[verify] 全部通过（N/N）`");
  }
  const passed = Number.parseInt(totalMatch[1], 10);
  const total = Number.parseInt(totalMatch[2], 10);
  if (passed !== total || total <= 0) {
    throw new Error(`pnpm verify 通过数异常：${String(passed)}/${String(total)}`);
  }
  const vcNumbers = [];
  for (const match of output.matchAll(/\[verify\]\s+VC(\d+)\b/g)) {
    vcNumbers.push(Number.parseInt(match[1], 10));
  }
  const minVc = vcNumbers.length > 0 ? Math.min(...vcNumbers) : 1;
  const maxVc = vcNumbers.length > 0 ? Math.max(...vcNumbers) : total;
  return {
    vcCount: total,
    vcRange: `VC${String(minVc)}–VC${String(maxVc)}`,
  };
}

function collectMetrics() {
  const testOutput = runPnpm(["test"]);
  const { testFiles, tests } = parseVitestSummary(testOutput);

  const verifyOutput = runPnpm(["verify"]);
  const { vcCount, vcRange } = parseVerifySummary(verifyOutput);

  const commitCountRaw = runGit(["rev-list", "--count", "HEAD"]);
  const commit = runGit(["rev-parse", "--short", "HEAD"]);
  const commitCount = Number.parseInt(commitCountRaw, 10);
  if (!Number.isInteger(commitCount) || commitCount <= 0) {
    throw new Error(`git rev-list --count HEAD 返回非法数值：${commitCountRaw}`);
  }
  if (!/^[0-9a-f]{4,40}$/i.test(commit)) {
    throw new Error(`git rev-parse --short HEAD 返回非法 commit：${commit}`);
  }

  return {
    generatedAt: new Date().toISOString().slice(0, 10),
    commit,
    commitCount,
    testFiles,
    tests,
    vcCount,
    vcRange,
  };
}

function validateMetrics(raw) {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("metrics.json 根节点必须是 JSON 对象");
  }
  const required = ["generatedAt", "commit", "commitCount", "testFiles", "tests", "vcCount", "vcRange"];
  for (const key of required) {
    if (!Object.hasOwn(raw, key)) {
      throw new Error(`metrics.json 缺少必填字段：${key}`);
    }
  }
  if (typeof raw.generatedAt !== "string" || !/^\d{4}-\d{2}-\d{2}/.test(raw.generatedAt)) {
    throw new Error(`metrics.json generatedAt 格式非法：${String(raw.generatedAt)}`);
  }
  if (typeof raw.commit !== "string" || !/^[0-9a-f]{4,40}$/i.test(raw.commit)) {
    throw new Error(`metrics.json commit 格式非法：${String(raw.commit)}`);
  }
  for (const numKey of ["commitCount", "testFiles", "tests", "vcCount"]) {
    const val = raw[numKey];
    if (typeof val !== "number" || !Number.isInteger(val) || val <= 0) {
      throw new Error(`metrics.json ${numKey} 必须是正整数，实际：${String(val)}`);
    }
  }
  if (typeof raw.vcRange !== "string" || !/^VC\d+–VC\d+$/.test(raw.vcRange)) {
    throw new Error(`metrics.json vcRange 格式非法（期望 VC1–VC19 形态）：${String(raw.vcRange)}`);
  }
  return raw;
}

function detectEol(text) {
  return text.includes("\r\n") ? "\r\n" : "\n";
}

function replaceMarkerBlock(text, innerContent, fileLabel) {
  const startIdx = text.indexOf(MARKER_START);
  const endIdx = text.indexOf(MARKER_END);
  if (startIdx === -1 || endIdx === -1 || endIdx < startIdx) {
    throw new Error(`${fileLabel} 缺少受控标记 ${MARKER_START} … ${MARKER_END}`);
  }
  const before = text.slice(0, startIdx + MARKER_START.length);
  const after = text.slice(endIdx);
  return `${before}\n${innerContent}\n${after}`;
}

function renderRootReadmeMarker(metrics) {
  return `> 指标单一事实源：[\`docs/evidence/metrics.json\`](docs/evidence/metrics.json)（更新于 ${metrics.generatedAt} · ${String(metrics.testFiles)} 个测试文件 / ${String(metrics.tests)} 条用例 · HTTP 闭环 ${metrics.vcRange}，由 \`node scripts/metrics.mjs --sync\` 同步）。`;
}

function renderDeliverablesReadmeMarker(metrics) {
  return `- 最新指标事实源（\`docs/evidence/metrics.json\`，更新于 ${metrics.generatedAt}）：${String(metrics.testFiles)} 个测试文件 / ${String(metrics.tests)} 条用例，HTTP 闭环 ${metrics.vcRange}（${String(metrics.vcCount)}/${String(metrics.vcCount)}），由 \`node scripts/metrics.mjs --sync\` 自动同步；\`build_intro_v2.py\` 生成 \`作品介绍-意卷IntentForm.docx\` 时直接读取该文件。`;
}

function transformRootReadme(rawText, metrics) {
  const eol = detectEol(rawText);
  let normalized = rawText.replace(/\r\n/g, "\n");
  normalized = replaceMarkerBlock(normalized, renderRootReadmeMarker(metrics), "README.md");
  normalized = normalized.replace(
    /(# = node scripts\/verify\.mjs，)VC\d+–VC\d+/,
    `$1${metrics.vcRange}`,
  );
  normalized = normalized.replace(
    /(\| `pnpm test` \| )\d+ 个测试文件 \/ \d+ 条用例/,
    `$1${String(metrics.testFiles)} 个测试文件 / ${String(metrics.tests)} 条用例`,
  );
  normalized = normalized.replace(
    /(\| `node scripts\/verify\.mjs` \| HTTP 语义闭环 )VC\d+–VC\d+/,
    `$1${metrics.vcRange}`,
  );
  normalized = normalized.replace(
    /(\[verify\] 全部通过（)\d+\/\d+(）)/,
    `$1${String(metrics.vcCount)}/${String(metrics.vcCount)}$2`,
  );
  return eol === "\r\n" ? normalized.replace(/\n/g, "\r\n") : normalized;
}

function transformDeliverablesReadme(rawText, metrics) {
  const eol = detectEol(rawText);
  let normalized = rawText.replace(/\r\n/g, "\n");
  normalized = replaceMarkerBlock(
    normalized,
    renderDeliverablesReadmeMarker(metrics),
    "docs/deliverables/README.md",
  );
  return eol === "\r\n" ? normalized.replace(/\n/g, "\r\n") : normalized;
}

function writeMetricsFile(metrics) {
  mkdirSync(dirname(METRICS_PATH), { recursive: true });
  writeFileSync(METRICS_PATH, `${JSON.stringify(metrics, null, 2)}\n`, "utf8");
}

function syncDocs(metrics) {
  const rootRaw = readFileSync(ROOT_README_PATH, "utf8");
  const rootNext = transformRootReadme(rootRaw, metrics);
  if (rootNext !== rootRaw) {
    writeFileSync(ROOT_README_PATH, rootNext, "utf8");
  }

  const delivRaw = readFileSync(DELIVERABLES_README_PATH, "utf8");
  const delivNext = transformDeliverablesReadme(delivRaw, metrics);
  if (delivNext !== delivRaw) {
    writeFileSync(DELIVERABLES_README_PATH, delivNext, "utf8");
  }
}

function checkAll() {
  if (!existsSync(METRICS_PATH)) {
    throw new Error(`缺少 ${METRICS_PATH}，请先运行 node scripts/metrics.mjs --sync`);
  }
  let parsed;
  try {
    parsed = JSON.parse(readFileSync(METRICS_PATH, "utf8"));
  } catch (error) {
    throw new Error(`metrics.json 解析失败：${error instanceof Error ? error.message : String(error)}`);
  }
  const metrics = validateMetrics(parsed);

  const mismatches = [];

  const rootRaw = readFileSync(ROOT_README_PATH, "utf8");
  const rootExpected = transformRootReadme(rootRaw, metrics);
  if (rootRaw !== rootExpected) {
    mismatches.push("README.md 与 docs/evidence/metrics.json 不一致");
  }

  const delivRaw = readFileSync(DELIVERABLES_README_PATH, "utf8");
  const delivExpected = transformDeliverablesReadme(delivRaw, metrics);
  if (delivRaw !== delivExpected) {
    mismatches.push("docs/deliverables/README.md 与 docs/evidence/metrics.json 不一致");
  }

  if (mismatches.length > 0) {
    throw new Error(`${mismatches.join("；")}（运行 node scripts/metrics.mjs --sync 同步）`);
  }

  process.stdout.write(
    `[metrics] OK (${metrics.generatedAt} · commit ${metrics.commit} #${String(metrics.commitCount)} · ${String(metrics.testFiles)} files / ${String(metrics.tests)} tests · ${metrics.vcRange})\n`,
  );
}

function main() {
  const { sync, check } = parseArgs(process.argv.slice(2));
  if (check) {
    checkAll();
    return;
  }

  const metrics = validateMetrics(collectMetrics());
  writeMetricsFile(metrics);
  if (sync) {
    syncDocs(metrics);
  }
  process.stdout.write(
    `[metrics] ${sync ? "SYNCED" : "WRITTEN"} docs/evidence/metrics.json (${metrics.generatedAt} · commit ${metrics.commit} #${String(metrics.commitCount)} · ${String(metrics.testFiles)} files / ${String(metrics.tests)} tests · ${metrics.vcRange})\n`,
  );
}

try {
  main();
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`[metrics] FAIL: ${message}\n`);
  process.exit(1);
}
