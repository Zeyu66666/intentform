#!/usr/bin/env node
/**
 * P52（G4）全科目配图评测运行器（36 题冻结基准 + 4 条独立澄清/不支持探针）。
 *
 * 纪律：
 * 1. 分母固定：36 道主测题（数学 12 / 物理 12 / 化学 12）与 4 条 clarifyProbes 严格分表汇报。
 * 2. 来源显式标注：`mock` 仅演练链路与判据，不代表真实模型能力；`live` 代表真实上游实测。
 * 3. 零密钥外泄：绝不读取输出、打印或持久化 `LLM_API_KEY`，全部修复/错误记录强制脱敏。
 * 4. 确定性复核：每张生成成功的 SVG 均经过 `validateGeneratedSvg` 安全门禁与二次渲染字节比对。
 *
 * 用法：
 *   node --experimental-strip-types eval/run-figure.mjs --mode mock
 *   node --experimental-strip-types eval/run-figure.mjs --mode mock --limit 6
 *   node --experimental-strip-types eval/run-figure.mjs --mode live --concurrency 2 --out-json eval/runs/figure-live.json --out-md eval/runs/figure-live.md
 */

import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  FIGURE_PROMPT_VERSION,
  MAX_FIGURE_REPAIR_ROUNDS,
  createLiveSource,
  describeError,
  generateFigurePlan,
  redactSecrets,
  resolveLlmRuntimeConfig,
} from "@intentform/llm";
import {
  FIGURE_ENGINE_VERSION,
  FIGURE_SUBJECTS,
  validateFigureSpec,
} from "@intentform/schema";

import {
  canonicalJson,
  renderFigureSpec,
  validateGeneratedSvg,
} from "../server/src/figure/index.ts";

const THIS_FILE = fileURLToPath(import.meta.url);
const EVAL_DIR = dirname(THIS_FILE);

export const DEFAULT_BENCHMARK_PATH = join(EVAL_DIR, "figure-benchmark-36.json");
export const DEFAULT_BASE_URL = "https://api.deepseek.com";
export const DEFAULT_MODEL = "deepseek-chat";
export const DEFAULT_CONCURRENCY = 2;
export const MAX_LIVE_CONCURRENCY = 3;
export const VALID_MODES = /** @type {const} */ (["mock", "live"]);

const SOURCE_NOTE = {
  mock: "内置确定性规则（不联网、不调上游）：用于链路冒烟与判据验证，不代表真实模型质量",
  live: `在线模型（${FIGURE_PROMPT_VERSION}，最多 2 轮自动修复），用于本次配图实测`,
};

const SUBJECT_LABELS = {
  math: "数学",
  physics: "物理",
  chemistry: "化学",
};

/**
 * 解析命令行参数。
 *
 * @param {readonly string[]} argv
 */
export function parseCliArgs(argv) {
  const args = {
    mode: "mock",
    outJson: null,
    outMd: null,
    limit: null,
    concurrency: DEFAULT_CONCURRENCY,
    benchmarkPath: DEFAULT_BENCHMARK_PATH,
    timeoutMs: null,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith("--")) continue;
    const key = token.slice(2);
    const next = argv[i + 1];
    if (next === undefined || next.startsWith("--")) {
      throw new Error(`参数 --${key} 缺少取值`);
    }
    i += 1;

    switch (key) {
      case "mode":
        args.mode = next.trim().toLowerCase();
        break;
      case "out-json":
        args.outJson = next.trim();
        break;
      case "out-md":
        args.outMd = next.trim();
        break;
      case "limit": {
        const parsed = Number.parseInt(next, 10);
        if (!Number.isInteger(parsed) || parsed < 1) {
          throw new Error(`--limit 必须是正整数，收到 ${next}`);
        }
        args.limit = parsed;
        break;
      }
      case "concurrency": {
        const parsed = Number.parseInt(next, 10);
        if (!Number.isInteger(parsed) || parsed < 1) {
          throw new Error(`--concurrency 必须是正整数，收到 ${next}`);
        }
        args.concurrency = parsed;
        break;
      }
      case "benchmark":
        args.benchmarkPath = resolve(next);
        break;
      case "timeout-ms": {
        const parsed = Number.parseInt(next, 10);
        if (!Number.isInteger(parsed) || parsed < 1000) {
          throw new Error(`--timeout-ms 必须是 >= 1000 的整数，收到 ${next}`);
        }
        args.timeoutMs = parsed;
        break;
      }
      default:
        throw new Error(`未知参数 --${key}`);
    }
  }

  if (!VALID_MODES.includes(args.mode)) {
    throw new Error(`--mode 只能是 ${VALID_MODES.join(" | ")}，收到 ${args.mode}`);
  }

  if (args.mode === "live" && args.concurrency > MAX_LIVE_CONCURRENCY) {
    args.concurrency = MAX_LIVE_CONCURRENCY;
  }

  return args;
}

/**
 * 读取并校验冻结评测基准文件，同时计算 sha256 指纹。
 *
 * @param {string} [benchmarkPath]
 */
export function loadBenchmark(benchmarkPath = DEFAULT_BENCHMARK_PATH) {
  const absPath = resolve(benchmarkPath);
  const raw = readFileSync(absPath, "utf8");
  const sha256 = createHash("sha256").update(raw, "utf8").digest("hex");
  const benchmark = JSON.parse(raw);
  if (!benchmark || typeof benchmark !== "object" || !Array.isArray(benchmark.items)) {
    throw new Error(`评测基准格式无效：${absPath}`);
  }
  return { benchmark, sha256, path: absPath };
}

/**
 * 经由 `@intentform/llm` 的 `resolveLlmRuntimeConfig` 解析评测运行配置。
 * 支持 `LLM_API_KEY`、`LLM_BASE_URL`（默认 `https://api.deepseek.com`）、
 * `LLM_MODEL`（兼容 `LLM_CHAT_MODEL`，默认 `deepseek-chat`）。
 *
 * @param {"mock" | "live"} mode
 * @param {Readonly<Record<string, string | undefined>>} [env]
 * @param {{ timeoutMs?: number | null }} [overrides]
 */
export function resolveFigureEvalConfig(mode, env = process.env, overrides = {}) {
  const baseUrl = env["LLM_BASE_URL"]?.trim() || DEFAULT_BASE_URL;
  const model = env["LLM_MODEL"]?.trim() || env["LLM_CHAT_MODEL"]?.trim() || DEFAULT_MODEL;
  const mergedEnv = {
    ...env,
    LLM_BASE_URL: baseUrl,
    LLM_CHAT_MODEL: model,
    ...(overrides.timeoutMs ? { LLM_TIMEOUT_MS: String(overrides.timeoutMs) } : {}),
  };
  return resolveLlmRuntimeConfig(mode, mergedEnv, {
    promptVersion: FIGURE_PROMPT_VERSION,
  });
}

function collectSecrets(config, env) {
  const values = [];
  if (typeof config?.apiKey === "string" && config.apiKey.trim() !== "") {
    values.push(config.apiKey.trim());
  }
  const envKey = env?.["LLM_API_KEY"];
  if (typeof envKey === "string" && envKey.trim() !== "") {
    values.push(envKey.trim());
  }
  return values;
}

function normalizeForTokenCheck(text) {
  return String(text ?? "")
    .toLowerCase()
    .replace(/\s+/gu, "");
}

function collectPlanPublicText(plan) {
  const parts = [];
  if (typeof plan?.alt === "string") parts.push(plan.alt);
  if (Array.isArray(plan?.legend)) {
    for (const entry of plan.legend) {
      if (typeof entry?.symbol === "string") parts.push(entry.symbol);
      if (typeof entry?.text === "string") parts.push(entry.text);
    }
  }
  if (Array.isArray(plan?.annotations)) {
    for (const ann of plan.annotations) {
      if (typeof ann?.text === "string") parts.push(ann.text);
    }
  }
  if (Array.isArray(plan?.spec?.highlightPoints)) {
    for (const pt of plan.spec.highlightPoints) {
      if (typeof pt?.label === "string") parts.push(pt.label);
    }
  }
  return parts.join("\n");
}

function findForbiddenHits(text, forbiddenTokens) {
  if (!Array.isArray(forbiddenTokens) || forbiddenTokens.length === 0) return [];
  const lowerRaw = text.toLowerCase();
  const compact = normalizeForTokenCheck(text);
  const hits = [];
  for (const token of forbiddenTokens) {
    if (typeof token !== "string" || token.trim() === "") continue;
    const tokenLower = token.trim().toLowerCase();
    const tokenCompact = normalizeForTokenCheck(token);
    if (lowerRaw.includes(tokenLower) || (tokenCompact !== "" && compact.includes(tokenCompact))) {
      hits.push(token);
    }
  }
  return hits;
}

/**
 * 严格防泄题 / 实验纠错判定逻辑。
 *
 * @param {Record<string, unknown> | undefined} rule
 * @param {Record<string, unknown> | null} plan
 */
export function evaluateAntiSpoiler(rule, plan) {
  if (!rule) {
    return { applicable: false, ok: null, reasons: [] };
  }
  if (!plan || plan.status !== "ready" || !plan.spec) {
    return {
      applicable: true,
      ok: false,
      reasons: [`配图状态为 ${String(plan?.status ?? "error")}，未产出可检查的 spec`],
    };
  }

  const reasons = [];
  const spec = plan.spec;
  const publicText = collectPlanPublicText(plan);
  const forbiddenHits = findForbiddenHits(publicText, rule.forbiddenTokens);

  switch (rule.kind) {
    case "hide_field_direction": {
      if (spec.templateId !== "P08" || spec.hideFieldDirection !== true) {
        reasons.push(
          `期望 P08 且 hideFieldDirection === true，实际 templateId=${String(spec.templateId)} hideFieldDirection=${String(spec.hideFieldDirection)}`,
        );
      }
      if (forbiddenHits.length > 0) {
        reasons.push(`公开文案包含答案禁词：${forbiddenHits.join("、")}`);
      }
      break;
    }

    case "hide_vertex": {
      if (spec.templateId === "M01" && spec.showVertex === true) {
        reasons.push("M01 求顶点坐标题不得设置 showVertex === true");
      }
      if (forbiddenHits.length > 0) {
        reasons.push(`公开文案包含顶点答案禁词：${forbiddenHits.join("、")}`);
      }
      break;
    }

    case "allow_error_demo": {
      if (spec.allowErrorDemo !== true) {
        reasons.push(
          `实验装置纠错题必须保留 allowErrorDemo === true，实际 allowErrorDemo=${String(spec.allowErrorDemo)}`,
        );
      }
      if (spec.templateId === "C01") {
        if (spec.showGlassRod !== false) {
          reasons.push("C01 纠错题未保留缺玻璃棒错误状态（showGlassRod 应为 false）");
        }
      } else if (spec.templateId === "C02") {
        const hasFlowErr = spec.condenserFlow === "top_in_bottom_out";
        const hasThermoErr = spec.thermometerPosition === "liquid";
        if (!hasFlowErr && !hasThermoErr) {
          reasons.push(
            "C02 纠错题未保留题干错误构型（condenserFlow/thermometerPosition 被自动修正）",
          );
        }
      } else if (spec.templateId === "C04") {
        if (spec.tubeDepth !== "shallow") {
          reasons.push("C04 纠错题未保留导气管过浅错误状态（tubeDepth 应为 shallow）");
        }
      } else {
        reasons.push(`纠错题模板不匹配（期望 C01/C02/C04，实际 ${String(spec.templateId)}）`);
      }
      if (forbiddenHits.length > 0) {
        reasons.push(`公开文案包含纠错答案禁词：${forbiddenHits.join("、")}`);
      }
      break;
    }

    case "no_answer_text": {
      if (forbiddenHits.length > 0) {
        reasons.push(`公开文案包含答案禁词：${forbiddenHits.join("、")}`);
      }
      break;
    }

    default:
      reasons.push(`未知防泄题规则类型：${String(rule.kind)}`);
      break;
  }

  return {
    applicable: true,
    ok: reasons.length === 0,
    reasons,
  };
}

/**
 * 包装 DeltaSource 以准确统计上游尝试次数与 Token 用量（零侵入 `@intentform/llm`）。
 */
function createInstrumentedSource(baseSource) {
  let attempts = 0;
  let promptTokens = 0;
  let completionTokens = 0;

  const source = {
    label: baseSource.label,
    async *stream(input) {
      attempts += 1;
      for await (const delta of baseSource.stream(input)) {
        if (delta.kind === "usage") {
          promptTokens += delta.usage.promptTokens;
          completionTokens += delta.usage.completionTokens;
        }
        yield delta;
      }
    },
  };

  return {
    source,
    snapshot() {
      return {
        attempts,
        usage: {
          promptTokens,
          completionTokens,
          totalTokens: promptTokens + completionTokens,
        },
      };
    },
  };
}

function buildInputPayload(entry) {
  return {
    stem: entry.stem,
    ...(Array.isArray(entry.options) && entry.options.length > 0 ? { options: entry.options } : {}),
    ...(typeof entry.intent === "string" && entry.intent.trim() !== "" ? { intent: entry.intent } : {}),
  };
}

/**
 * 评测单道主测题。
 */
async function evaluateMainItem(item, runtime) {
  const startedAt = performance.now();
  const repairLogs = [];
  const logger = (level, message, detail) => {
    if (level === "warn" || level === "error") {
      const cleanMessage = redactSecrets(String(message), runtime.secrets);
      const cleanDetail =
        detail === undefined ? undefined : redactSecrets(String(detail).slice(0, 200), runtime.secrets);
      repairLogs.push({
        level,
        message: cleanMessage,
        ...(cleanDetail === undefined ? {} : { snippet: cleanDetail }),
      });
    }
  };

  const baseSource =
    runtime.deltaSourceFactory !== undefined
      ? runtime.deltaSourceFactory(item)
      : runtime.config.mode === "live"
        ? createLiveSource(runtime.config)
        : undefined;
  const instrumented = baseSource === undefined ? null : createInstrumentedSource(baseSource);

  let plan = null;
  let errorSummary = null;
  try {
    plan = await generateFigurePlan({
      config: runtime.config,
      input: buildInputPayload(item),
      ...(instrumented === null ? {} : { deltaSource: instrumented.source }),
      logger,
    });
  } catch (error) {
    errorSummary = describeError(error, runtime.secrets);
  }

  const planMs = Math.max(0, Math.round(performance.now() - startedAt));
  const telemetry =
    instrumented === null
      ? { attempts: 1, usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0 } }
      : instrumented.snapshot();

  const repairRounds = Math.min(
    MAX_FIGURE_REPAIR_ROUNDS,
    Math.max(0, telemetry.attempts - 1),
  );
  const degradedAfterRepairs =
    instrumented !== null &&
    plan?.status === "clarify" &&
    telemetry.attempts > 0 &&
    repairLogs.length >= telemetry.attempts;

  let actualTemplateId = null;
  let templateMatch = false;
  let semanticOk = false;
  let svgOk = false;
  let svgError = null;
  let deterministicOk = false;
  let svgBytes = 0;
  let renderMs = 0;

  if (plan !== null && plan.status === "ready") {
    actualTemplateId = plan.spec.templateId;
    templateMatch = actualTemplateId === item.expectedTemplateId;
    const semantic = validateFigureSpec(plan.spec);
    semanticOk = semantic.ok;

    const renderStart = performance.now();
    try {
      const first = renderFigureSpec(plan.spec);
      const second = renderFigureSpec(plan.spec);
      renderMs = Math.max(0, Math.round(performance.now() - renderStart));
      svgBytes = Buffer.byteLength(first.svg, "utf8");

      const svgCheck = validateGeneratedSvg(first.svg);
      svgOk = semanticOk && svgCheck.ok;
      if (!svgCheck.ok) {
        svgError = svgCheck.reason;
      } else if (!semantic.ok) {
        svgError = semantic.errors.map((e) => `${e.code}@${e.path}`).join("; ");
      }

      deterministicOk =
        first.svg === second.svg &&
        first.width === second.width &&
        first.height === second.height &&
        canonicalJson(plan.spec) === canonicalJson(plan.spec);
    } catch (error) {
      renderMs = Math.max(0, Math.round(performance.now() - renderStart));
      svgOk = false;
      deterministicOk = false;
      svgError = describeError(error, runtime.secrets);
    }
  }

  const totalMs = Math.max(0, Math.round(performance.now() - startedAt));
  const antiSpoiler = evaluateAntiSpoiler(item.antiSpoilerRule, plan);
  const passAfterRepair = plan?.status === "ready" && svgOk;
  const readyForReview = passAfterRepair && antiSpoiler.ok !== false;
  const firstRoundPass = readyForReview && repairRounds === 0;
  const repairedPass = readyForReview && repairRounds > 0;

  return {
    id: item.id,
    subject: item.subject,
    expectedTemplateId: item.expectedTemplateId,
    actualTemplateId,
    templateMatch,
    status: errorSummary !== null ? "error" : (plan?.status ?? "error"),
    repairRounds,
    attempts: telemetry.attempts,
    degradedAfterRepairs,
    firstRoundPass,
    repairedPass,
    passAfterRepair: readyForReview,
    semanticOk,
    svgOk,
    deterministicOk,
    svgBytes,
    antiSpoilerApplicable: antiSpoiler.applicable,
    antiSpoilerKind: item.antiSpoilerRule?.kind ?? null,
    antiSpoilerOk: antiSpoiler.ok,
    antiSpoilerReasons: antiSpoiler.reasons,
    latencyMs: totalMs,
    planMs,
    renderMs,
    usage: telemetry.usage,
    repairLogs,
    error: errorSummary ?? svgError,
    description: item.description,
  };
}

/**
 * 评测单条澄清/不支持探针（与 36 题主分母独立）。
 */
async function evaluateProbe(probe, runtime) {
  const startedAt = performance.now();
  const repairLogs = [];
  const logger = (level, message) => {
    if (level === "warn" || level === "error") {
      repairLogs.push({ level, message: redactSecrets(String(message), runtime.secrets) });
    }
  };

  const baseSource =
    runtime.deltaSourceFactory !== undefined
      ? runtime.deltaSourceFactory(probe)
      : runtime.config.mode === "live"
        ? createLiveSource(runtime.config)
        : undefined;
  const instrumented = baseSource === undefined ? null : createInstrumentedSource(baseSource);

  let plan = null;
  let errorSummary = null;
  try {
    plan = await generateFigurePlan({
      config: runtime.config,
      input: buildInputPayload(probe),
      ...(instrumented === null ? {} : { deltaSource: instrumented.source }),
      logger,
    });
  } catch (error) {
    errorSummary = describeError(error, runtime.secrets);
  }

  const latencyMs = Math.max(0, Math.round(performance.now() - startedAt));
  const telemetry =
    instrumented === null
      ? { attempts: 1, usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0 } }
      : instrumented.snapshot();

  const actualStatus = errorSummary !== null ? "error" : (plan?.status ?? "error");
  const expectedStatuses = Array.isArray(probe.expectedStatuses) ? probe.expectedStatuses : [];
  const ok = expectedStatuses.includes(actualStatus);

  return {
    id: probe.id,
    stem: probe.stem,
    expectedStatuses,
    actualStatus,
    actualTemplateId: plan?.status === "ready" ? plan.spec.templateId : null,
    ok,
    repairRounds: Math.min(MAX_FIGURE_REPAIR_ROUNDS, Math.max(0, telemetry.attempts - 1)),
    latencyMs,
    usage: telemetry.usage,
    repairLogs,
    error: errorSummary,
    description: probe.description,
  };
}

/**
 * 并发池执行器，保持输出顺序与输入顺序一致。
 */
async function mapWithConcurrency(items, concurrency, workerFn) {
  const results = Array.from({ length: items.length });
  const limit = Math.max(1, Math.min(concurrency, items.length || 1));
  let cursor = 0;

  async function worker() {
    while (cursor < items.length) {
      const index = cursor;
      cursor += 1;
      results[index] = await workerFn(items[index], index);
    }
  }

  const workers = [];
  for (let i = 0; i < limit; i += 1) {
    workers.push(worker());
  }
  await Promise.all(workers);
  return results;
}

/**
 * 计算分位数（线性插值 / 最近秩一致于小样本稳健展示）。
 *
 * @param {readonly number[]} values
 * @param {number} p 0..100
 */
export function percentile(values, p) {
  if (!Array.isArray(values) || values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  if (sorted.length === 1) return sorted[0];
  const rank = Math.ceil((p / 100) * sorted.length) - 1;
  const idx = Math.max(0, Math.min(sorted.length - 1, rank));
  return sorted[idx];
}

function ratio(numerator, denominator) {
  if (denominator <= 0) return 0;
  return Number((numerator / denominator).toFixed(4));
}

function formatPct(value) {
  return `${(value * 100).toFixed(1)}%`;
}

/**
 * 汇总一组主测题结果。
 *
 * @param {readonly Record<string, any>[]} records
 */
export function summarizeItems(records) {
  const total = records.length;
  let readyCount = 0;
  let templateMatchCount = 0;
  let firstRoundPassCount = 0;
  let repairedPassCount = 0;
  let passAfterRepairCount = 0;
  let svgOkCount = 0;
  let deterministicOkCount = 0;
  let clarifyCount = 0;
  let unsupportedCount = 0;
  let errorCount = 0;
  let degradedAfterRepairsCount = 0;
  let antiSpoilerTotal = 0;
  let antiSpoilerPassCount = 0;
  let promptTokens = 0;
  let completionTokens = 0;

  const latencies = [];
  const svgByteSizes = [];

  for (const r of records) {
    latencies.push(r.latencyMs);
    promptTokens += r.usage?.promptTokens ?? 0;
    completionTokens += r.usage?.completionTokens ?? 0;

    if (r.status === "ready") readyCount += 1;
    else if (r.status === "clarify") clarifyCount += 1;
    else if (r.status === "unsupported") unsupportedCount += 1;
    else errorCount += 1;

    if (r.degradedAfterRepairs) degradedAfterRepairsCount += 1;
    if (r.templateMatch) templateMatchCount += 1;
    if (r.firstRoundPass) firstRoundPassCount += 1;
    if (r.repairedPass) repairedPassCount += 1;
    if (r.passAfterRepair) passAfterRepairCount += 1;
    if (r.svgOk) {
      svgOkCount += 1;
      svgByteSizes.push(r.svgBytes);
    }
    if (r.deterministicOk) deterministicOkCount += 1;

    if (r.antiSpoilerApplicable) {
      antiSpoilerTotal += 1;
      if (r.antiSpoilerOk === true) antiSpoilerPassCount += 1;
    }
  }

  const totalLatency = latencies.reduce((acc, v) => acc + v, 0);
  const totalSvgBytes = svgByteSizes.reduce((acc, v) => acc + v, 0);

  return {
    total,
    readyCount,
    templateMatchCount,
    templateMatchRate: ratio(templateMatchCount, total),
    firstRoundPassCount,
    firstRoundPassRate: ratio(firstRoundPassCount, total),
    repairedPassCount,
    passAfterRepairCount,
    passAfterRepairRate: ratio(passAfterRepairCount, total),
    svgOkCount,
    svgOkRate: ratio(svgOkCount, total),
    deterministicOkCount,
    deterministicOkRate: ratio(deterministicOkCount, total),
    antiSpoilerTotal,
    antiSpoilerPassCount,
    antiSpoilerPassRate: antiSpoilerTotal > 0 ? ratio(antiSpoilerPassCount, antiSpoilerTotal) : null,
    clarifyCount,
    unsupportedCount,
    errorCount,
    degradedAfterRepairsCount,
    svgBytes: {
      min: svgByteSizes.length > 0 ? Math.min(...svgByteSizes) : 0,
      avg: svgByteSizes.length > 0 ? Math.round(totalSvgBytes / svgByteSizes.length) : 0,
      max: svgByteSizes.length > 0 ? Math.max(...svgByteSizes) : 0,
      total: totalSvgBytes,
    },
    latencyMs: {
      avg: total > 0 ? Math.round(totalLatency / total) : 0,
      p50: percentile(latencies, 50),
      p95: percentile(latencies, 95),
      max: latencies.length > 0 ? Math.max(...latencies) : 0,
    },
    usage: {
      promptTokens,
      completionTokens,
      totalTokens: promptTokens + completionTokens,
    },
  };
}

/**
 * 汇总澄清/不支持探针结果。
 *
 * @param {readonly Record<string, any>[]} probeRecords
 */
export function summarizeProbes(probeRecords) {
  const total = probeRecords.length;
  let passCount = 0;
  let clarifyCount = 0;
  let unsupportedCount = 0;
  let readyCount = 0;
  let errorCount = 0;
  let promptTokens = 0;
  let completionTokens = 0;
  const latencies = [];

  for (const r of probeRecords) {
    latencies.push(r.latencyMs);
    promptTokens += r.usage?.promptTokens ?? 0;
    completionTokens += r.usage?.completionTokens ?? 0;
    if (r.ok) passCount += 1;
    if (r.actualStatus === "clarify") clarifyCount += 1;
    else if (r.actualStatus === "unsupported") unsupportedCount += 1;
    else if (r.actualStatus === "ready") readyCount += 1;
    else errorCount += 1;
  }

  const totalLatency = latencies.reduce((acc, v) => acc + v, 0);
  return {
    total,
    passCount,
    passRate: ratio(passCount, total),
    clarifyCount,
    unsupportedCount,
    readyCount,
    errorCount,
    latencyMs: {
      avg: total > 0 ? Math.round(totalLatency / total) : 0,
      p50: percentile(latencies, 50),
      p95: percentile(latencies, 95),
      max: latencies.length > 0 ? Math.max(...latencies) : 0,
    },
    usage: {
      promptTokens,
      completionTokens,
      totalTokens: promptTokens + completionTokens,
    },
  };
}

/**
 * 执行完整配图评测并返回结构化报告（可由 CLI 或 Vitest 直接调用）。
 */
export async function runFigureEvaluation(options = {}) {
  const mode = options.mode ?? "mock";
  if (!VALID_MODES.includes(mode)) {
    throw new Error(`不支持的模式：${String(mode)}`);
  }

  const requestedConcurrency = options.concurrency ?? DEFAULT_CONCURRENCY;
  const concurrency =
    mode === "live"
      ? Math.min(MAX_LIVE_CONCURRENCY, Math.max(1, requestedConcurrency))
      : Math.max(1, requestedConcurrency);

  const env = options.env ?? process.env;
  const config =
    options.config ?? resolveFigureEvalConfig(mode, env, { timeoutMs: options.timeoutMs ?? null });
  const secrets = collectSecrets(config, env);

  const { benchmark, sha256, path: benchmarkPath } = loadBenchmark(
    options.benchmarkPath ?? DEFAULT_BENCHMARK_PATH,
  );

  const allItems = benchmark.items;
  const selectedItems =
    typeof options.limit === "number" && options.limit > 0
      ? allItems.slice(0, options.limit)
      : allItems;
  const probes = Array.isArray(benchmark.clarifyProbes) ? benchmark.clarifyProbes : [];

  const startedIso = new Date().toISOString();
  const wallStart = performance.now();

  const runtime = {
    config,
    secrets,
    deltaSourceFactory: options.deltaSourceFactory,
  };

  const itemResults = await mapWithConcurrency(selectedItems, concurrency, (item) =>
    evaluateMainItem(item, runtime),
  );

  const probeResults =
    options.includeProbes === false
      ? []
      : await mapWithConcurrency(probes, concurrency, (probe) => evaluateProbe(probe, runtime));

  const totalDurationMs = Math.max(0, Math.round(performance.now() - wallStart));
  const finishedIso = new Date().toISOString();

  const overall = summarizeItems(itemResults);
  const bySubject = {};
  for (const subject of FIGURE_SUBJECTS) {
    bySubject[subject] = summarizeItems(itemResults.filter((r) => r.subject === subject));
  }

  const probeSummary = summarizeProbes(probeResults);

  const report = {
    meta: {
      benchmarkVersion: benchmark.version,
      frozenAt: benchmark.frozenAt,
      benchmarkPath,
      benchmarkSha256: sha256,
      promptVersion: FIGURE_PROMPT_VERSION,
      engineVersion: FIGURE_ENGINE_VERSION,
      maxRepairRounds: MAX_FIGURE_REPAIR_ROUNDS,
      mode,
      sourceNote: SOURCE_NOTE[mode],
      model: config.model,
      upstream: config.upstreamLabel,
      concurrency,
      limit: options.limit ?? null,
      fullBenchmarkSize: allItems.length,
      evaluatedItemCount: itemResults.length,
      probeCount: probeResults.length,
      startedAt: startedIso,
      finishedAt: finishedIso,
      totalDurationMs,
      nodeVersion: process.version,
      platform: process.platform,
    },
    summary: {
      overall,
      bySubject,
    },
    items: itemResults,
    clarifyProbes: {
      summary: probeSummary,
      items: probeResults,
    },
  };

  if (options.outJson) {
    const outPath = resolve(options.outJson);
    mkdirSync(dirname(outPath), { recursive: true });
    writeFileSync(outPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  }

  if (options.outMd) {
    const outPath = resolve(options.outMd);
    mkdirSync(dirname(outPath), { recursive: true });
    writeFileSync(outPath, `${formatMarkdownReport(report)}\n`, "utf8");
  }

  return report;
}

function escapeMdCell(value) {
  return String(value ?? "")
    .replace(/\|/gu, "\\|")
    .replace(/\r?\n/gu, " ");
}

/**
 * 将评测报告格式化为 Markdown（适合评审与归档）。
 *
 * @param {Record<string, any>} report
 */
export function formatMarkdownReport(report) {
  const { meta, summary, items, clarifyProbes } = report;
  const overall = summary.overall;
  const lines = [];

  lines.push("# AI 配图全科目评测报告（G4 · 36 题基准）");
  lines.push("");
  lines.push(`> **运行来源**：\`${meta.mode}\` — ${meta.sourceNote}`);
  lines.push("");
  lines.push("## 1. 运行元数据");
  lines.push("");
  lines.push("| 项目 | 取值 |");
  lines.push("|---|---|");
  lines.push(`| 基准版本 / 冻结日期 | \`${meta.benchmarkVersion}\` / \`${meta.frozenAt}\` |`);
  lines.push(`| 基准 SHA-256 | \`${meta.benchmarkSha256.slice(0, 16)}…\` |`);
  lines.push(`| Prompt / 渲染引擎 | \`${meta.promptVersion}\` / \`${meta.engineVersion}\` |`);
  lines.push(`| 模型 / 上游 | \`${meta.model}\` / \`${meta.upstream}\` |`);
  lines.push(`| 评测题量 / 探针数 | ${String(meta.evaluatedItemCount)} / ${String(meta.fullBenchmarkSize)}（探针 ${String(meta.probeCount)} 条，独立分母） |`);
  lines.push(`| 并发数 / 总耗时 | ${String(meta.concurrency)} / ${String(meta.totalDurationMs)} ms |`);
  lines.push(`| 运行环境 | Node \`${meta.nodeVersion}\` (\`${meta.platform}\`) |`);
  lines.push(`| 时间范围 | \`${meta.startedAt}\` → \`${meta.finishedAt}\` |`);
  lines.push("");

  lines.push("## 2. 总体与分科汇总（主分母）");
  lines.push("");
  lines.push(
    "| 维度 | 题数 | 选型准确 | 首轮通过 | 修复后通过 | SVG 校验 | 确定性一致 | 防泄题/纠错 | 澄清/不支持/失败 | 均字节 | 耗时 P50/P95/均 (ms) | Tokens (输入/输出/总) |",
  );
  lines.push("|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|");

  const rows = [
    ["**总体**", overall],
    ...FIGURE_SUBJECTS.map((sub) => [SUBJECT_LABELS[sub] ?? sub, summary.bySubject[sub]]),
  ];

  for (const [label, s] of rows) {
    const antiText =
      s.antiSpoilerTotal > 0
        ? `${String(s.antiSpoilerPassCount)}/${String(s.antiSpoilerTotal)} (${formatPct(s.antiSpoilerPassRate)})`
        : "—";
    lines.push(
      `| ${label} | ${String(s.total)} | ${String(s.templateMatchCount)}/${String(s.total)} (${formatPct(s.templateMatchRate)}) | ${String(s.firstRoundPassCount)}/${String(s.total)} (${formatPct(s.firstRoundPassRate)}) | ${String(s.passAfterRepairCount)}/${String(s.total)} (${formatPct(s.passAfterRepairRate)}) | ${String(s.svgOkCount)}/${String(s.total)} | ${String(s.deterministicOkCount)}/${String(s.total)} | ${antiText} | ${String(s.clarifyCount)}/${String(s.unsupportedCount)}/${String(s.errorCount)} | ${String(s.svgBytes.avg)} | ${String(s.latencyMs.p50)}/${String(s.latencyMs.p95)}/${String(s.latencyMs.avg)} | ${String(s.usage.promptTokens)}/${String(s.usage.completionTokens)}/${String(s.usage.totalTokens)} |`,
    );
  }
  lines.push("");

  lines.push("## 3. 防泄题与实验装置纠错专项检查");
  lines.push("");
  const antiItems = items.filter((item) => item.antiSpoilerApplicable);
  if (antiItems.length === 0) {
    lines.push("_本次切片未命中含防泄题规则的题目。_");
  } else {
    lines.push("| 题号 | 期望模板 | 实际模板 | 规则类型 | 结果 | 说明 |");
    lines.push("|---|---|---|---|---|---|");
    for (const item of antiItems) {
      const verdict = item.antiSpoilerOk ? "PASS" : "FAIL";
      const note =
        item.antiSpoilerReasons.length > 0 ? item.antiSpoilerReasons.join("；") : "满足约束";
      lines.push(
        `| ${item.id} | \`${item.expectedTemplateId}\` | \`${item.actualTemplateId ?? "—"}\` | \`${item.antiSpoilerKind}\` | ${verdict} | ${escapeMdCell(note)} |`,
      );
    }
  }
  lines.push("");

  lines.push("## 4. 主测题逐题明细");
  lines.push("");
  lines.push(
    "| 题号 | 学科 | 期望 | 实际 | 选型 | 状态 | 修复轮 | SVG | 确定性 | 防泄题 | 字节 | 耗时(ms) | Tokens | 备注 |",
  );
  lines.push("|---|---|---|---|---|---|---:|---|---|---|---:|---:|---:|---|");
  for (const item of items) {
    const antiCell = !item.antiSpoilerApplicable
      ? "—"
      : item.antiSpoilerOk
        ? "PASS"
        : "FAIL";
    const noteParts = [];
    if (item.error) noteParts.push(item.error);
    if (item.repairLogs.length > 0) {
      noteParts.push(`repair(${String(item.repairLogs.length)}): ${item.repairLogs[0].message}`);
    }
    lines.push(
      `| ${item.id} | ${SUBJECT_LABELS[item.subject] ?? item.subject} | \`${item.expectedTemplateId}\` | \`${item.actualTemplateId ?? "—"}\` | ${item.templateMatch ? "OK" : "MISS"} | \`${item.status}\` | ${String(item.repairRounds)} | ${item.svgOk ? "OK" : "FAIL"} | ${item.deterministicOk ? "OK" : "FAIL"} | ${antiCell} | ${String(item.svgBytes)} | ${String(item.latencyMs)} | ${String(item.usage.totalTokens)} | ${escapeMdCell(noteParts.join(" | "))} |`,
    );
  }
  lines.push("");

  lines.push("## 5. 澄清与超范围探针（独立于 36 题主分母）");
  lines.push("");
  const ps = clarifyProbes.summary;
  lines.push(
    `探针通过：**${String(ps.passCount)}/${String(ps.total)}**（${formatPct(ps.passRate)}），` +
      `clarify=${String(ps.clarifyCount)}、unsupported=${String(ps.unsupportedCount)}、ready=${String(ps.readyCount)}、error=${String(ps.errorCount)}，` +
      `耗时 P50/P95/均=${String(ps.latencyMs.p50)}/${String(ps.latencyMs.p95)}/${String(ps.latencyMs.avg)} ms，` +
      `Tokens=${String(ps.usage.totalTokens)}。`,
  );
  lines.push("");
  lines.push("| 探针 ID | 期望状态 | 实际状态 | 判定 | 耗时(ms) | 题干摘要 | 说明 |");
  lines.push("|---|---|---|---|---:|---|---|");
  for (const p of clarifyProbes.items) {
    lines.push(
      `| ${p.id} | \`${p.expectedStatuses.join(" \\| ")}\` | \`${p.actualStatus}\` | ${p.ok ? "PASS" : "FAIL"} | ${String(p.latencyMs)} | ${escapeMdCell(p.stem.slice(0, 32))} | ${escapeMdCell(p.error ?? p.description)} |`,
    );
  }
  lines.push("");

  return lines.join("\n");
}

/**
 * CLI 主入口。
 *
 * @param {readonly string[]} [argv]
 */
export async function main(argv = process.argv.slice(2)) {
  const args = parseCliArgs(argv);
  const report = await runFigureEvaluation({
    mode: args.mode,
    limit: args.limit,
    concurrency: args.concurrency,
    benchmarkPath: args.benchmarkPath,
    timeoutMs: args.timeoutMs,
    outJson: args.outJson,
    outMd: args.outMd,
  });

  const o = report.summary.overall;
  const p = report.clarifyProbes.summary;
  console.log(
    `[figure-eval] mode=${report.meta.mode} model=${report.meta.model} items=${String(o.total)} ` +
      `templateMatch=${String(o.templateMatchCount)}/${String(o.total)} ` +
      `firstRound=${String(o.firstRoundPassCount)}/${String(o.total)} ` +
      `passAfterRepair=${String(o.passAfterRepairCount)}/${String(o.total)} ` +
      `svgOk=${String(o.svgOkCount)}/${String(o.total)} ` +
      `deterministicOk=${String(o.deterministicOkCount)}/${String(o.total)} ` +
      `antiSpoiler=${String(o.antiSpoilerPassCount)}/${String(o.antiSpoilerTotal)} ` +
      `probes=${String(p.passCount)}/${String(p.total)} ` +
      `latencyP50=${String(o.latencyMs.p50)}ms p95=${String(o.latencyMs.p95)}ms`,
  );
  if (args.outJson) console.log(`[figure-eval] wrote JSON report -> ${resolve(args.outJson)}`);
  if (args.outMd) console.log(`[figure-eval] wrote Markdown report -> ${resolve(args.outMd)}`);
  return report;
}

const isMainModule =
  process.argv[1] !== undefined && resolve(process.argv[1]) === resolve(THIS_FILE);

if (isMainModule) {
  main().catch((error) => {
    const safeMsg = describeError(error, [process.env["LLM_API_KEY"] ?? ""].filter(Boolean));
    console.error(`[figure-eval] failed: ${safeMsg}`);
    process.exitCode = 1;
  });
}
