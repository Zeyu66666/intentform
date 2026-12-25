/**
 * 运行时配置解析：把环境变量折成一个字段语义明确的 `LlmRuntimeConfig`（请求上限未设即不限）。
 *
 * 三条纪律（都是被 §5「不许静默回落」逼出来的）：
 * 1. 非法值一律抛 `llm_config`，不猜、不回落默认值。`LLM_REPLAY_SPEED=1.5x`
 *    静默当成 `instant` 的话，录视频时节奏全错，而人不会怀疑是配置的锅。
 * 2. `live`/`record` 缺 Key 在**启动期**就抛，不拖到第一次生成——失败快速，
 *    而且 `readConfig()` 的调用方（`startServer`）不会启动一个注定失败的进程。
 * 3. `replay`/`mock` 不需要 Key，所以 `apiKey` 是 `string | null` 而不是可选：
 *    让「没有 Key」是一个明确的值，调用方不必区分「字段缺失」和「空串」。
 *
 * 这里只读显式列出的键，不遍历环境变量（隐式配置是复现性的敌人）。
 */

import { fileURLToPath } from "node:url";

import {
  LLM_COST_MODES,
  LLM_GENERATION_CALL_LIMIT_MAX,
  LLM_GENERATION_CALL_LIMIT_MIN,
  LLM_REASONING_EFFORTS,
  type LlmCostMode,
  type LlmReasoningEffort,
} from "@intentform/schema";

import { LlmError } from "./errors.ts";
import type { LlmMode, LlmModeEnv } from "./index.ts";

/** 默认回放目录：`packages/llm/src/` 往上三层是仓库根。 */
export const DEFAULT_FIXTURE_DIR = fileURLToPath(new URL("../../../fixtures/replays/", import.meta.url));

export const DEFAULT_LLM_BASE_URL = "https://api.deepseek.com/v1";

export const DEFAULT_CHAT_MODEL = "deepseek-chat";

/**
 * 整条流的最长总存活上限。默认 6 分钟，避免开启推理强度的长卷在接近尾声时被总时长硬掐断；
 * 真正卡死的上游由 `DEFAULT_IDLE_TIMEOUT_MS`（相邻两块最大静默时长）提前熔断。
 */
export const DEFAULT_TIMEOUT_MS = 360_000;

/**
 * 流式空闲超时：相邻两次收到上游数据块（含 reasoning / content / 心跳）之间的最大等待时间。
 * 每次收到新字节即重置，既能兜住首段思考耗时，又能在上游真正断流/卡死时 2 分钟内及时中止。
 */
export const DEFAULT_IDLE_TIMEOUT_MS = 120_000;

/**
 * 单次输出上限。4096 对「19 题、150 分、每题带解析」的高三卷不够：2026-11-04 有一份
 * 这样的卷子在 4096 处被截断，只留下 14 题 / 73 分。8192 仍不够：2026-11-05 用同一
 * 需求带蓝图实测，在 8192 处仍截断（写到了第 20 题）。上游实际接受更高的上限
 * （`deepseek-chat` 由 16384 起可正常受理），取 16K 作默认；确实更长的卷子应拆卷或
 * 显式调高 `LLM_MAX_TOKENS`，而不是无限加默认值。
 */
export const DEFAULT_MAX_TOKENS = 16_384;

/** 默认推理强度：`medium` 兼顾数理推导验算质量与响应时延；遇到不支持该字段的上游会在 provider 层自动回退省略。 */
export const DEFAULT_REASONING_EFFORT: LlmReasoningEffort = "medium";

/** 默认出题成本档位：`standard`；仍需策略层按题型与首轮请求决定实际推理强度。 */
export const DEFAULT_COST_MODE: LlmCostMode = "standard";

/**
 * prompt 版本号（`prompts/generate.v1.md` 里的文件名部分）。它进回放键，
 * 所以改 prompt 必须递增版本号，否则旧 fixture 会被当成「同一次请求」而命中。
 *
 * v2（省赛 R-01）：简答可带 `score`——"8 题 40 分含 2 简答"这类需求以前被 prompt
 * 明确禁止（「section/short/scale 不带 score」），模型只能漏分值或改题型。
 * v5：简答必须带 `bloom` / `knowledgePoint` / `explanation`（参考答案与评分要点），
 * 蓝图题量与分值改成「必须恰好相等，写不下就压缩篇幅」，不再允许「少出题」。
 * v6：分节必须逐节兑现（包括「解答题里不许放填空题」），quotas 必须命中；
 * 2026-11-05 的真实卷子里一道解析几何填空题落进了「四、解答题」。
 * v7：knowledgePoint 必须写 id，不能写中文名称——没有蓝图时模型会写「开口方向」，
 * 逐行校验直接判 E_KP_UNKNOWN/E_SCHEMA_SHAPE，修复环要重写整行。
 * v8（出题质量改善·第一阶段）：蓝图可以带逐题规格（`items`），生成时按题号兑现题型/分值/
 * 考点/关键动作，并在时间线上按题号报告没兑现的偏差。提示词结构本身不变，逐题说明只在
 * 蓝图带 `items` 时追加到用户消息里；没有规格的请求与 v7 逐字节相同。
 * 升版是强制的：同一份需求在旧版下生成的输出与新版不同，两者不能共用一个回放键。
 */
// v9 统一整卷、分批和单题的审题要求，并支持显式逐空判分。
// v10 区分物理量、等价写法和格式限制，验算分步评分与学科条件。
// v11 根据题干指定的单位和格式逐空收紧评分，保留各版的回放行为。
// v12 对关键条件、短解和评分进行反查，旧版只读回放。
// v13 按最短有效解法核验真实难度，分离基础客观题与长解答。
// v14 将解题路线留给学生，限制解析篇幅。
// v15 合并连续客观题，限制首轮与重试的输出预算。
// v16 仅为预算生效的分批请求精简无关规则，并允许无损清理超长简答题排版。
// v17 只向正在命制的压轴简答派发相应的构造和反查要求。
// v18 收紧学科匹配，分清试销需求、利润口径和总表功率。
// v19 局部保护压轴证明，并保留功率实验指定的两种阻力模型。
// v20 同卷按题号分派不同的论证任务，补题沿用原规格。
// v21 逐题分配客观题考法，跨卷提示只发给涉及该内容的批次。
// v22 按实际命题动作错开普通题，保留压轴的指定材料和控制条件。
export const DEFAULT_PROMPT_VERSION = "generate.v22";

/**
 * 回放读取的**兼容版本链**：当前提示词版本 → 允许只读回放的旧版本。
 *
 * 只有 `replay` 模式会用它，`record` 永远按当前版本写盘——旧版本不新增、不改写、
 * 不伪造 fixture。命中旧版本时流首的 `MetaDelta` 会如实报告，
 * 生成链路与规划接口据此如实说明「本次按旧录像回放，不含新提示词的能力」。
 */
export const LEGACY_PROMPT_VERSIONS: Readonly<Record<string, readonly string[]>> = {
  "generate.v22": ["generate.v21", "generate.v20", "generate.v19", "generate.v18", "generate.v17", "generate.v16", "generate.v15", "generate.v14", "generate.v13", "generate.v12", "generate.v11", "generate.v10", "generate.v9", "generate.v8", "generate.v7"],
  "generate.v21": ["generate.v20", "generate.v19", "generate.v18", "generate.v17", "generate.v16", "generate.v15", "generate.v14", "generate.v13", "generate.v12", "generate.v11", "generate.v10", "generate.v9", "generate.v8", "generate.v7"],
  "generate.v20": ["generate.v19", "generate.v18", "generate.v17", "generate.v16", "generate.v15", "generate.v14", "generate.v13", "generate.v12", "generate.v11", "generate.v10", "generate.v9", "generate.v8", "generate.v7"],
  "generate.v19": ["generate.v18", "generate.v17", "generate.v16", "generate.v15", "generate.v14", "generate.v13", "generate.v12", "generate.v11", "generate.v10", "generate.v9", "generate.v8", "generate.v7"],
  "generate.v18": ["generate.v17", "generate.v16", "generate.v15", "generate.v14", "generate.v13", "generate.v12", "generate.v11", "generate.v10", "generate.v9", "generate.v8", "generate.v7"],
  "generate.v17": ["generate.v16", "generate.v15", "generate.v14", "generate.v13", "generate.v12", "generate.v11", "generate.v10", "generate.v9", "generate.v8", "generate.v7"],
  "generate.v16": ["generate.v15", "generate.v14", "generate.v13", "generate.v12", "generate.v11", "generate.v10", "generate.v9", "generate.v8", "generate.v7"],
  "generate.v15": ["generate.v14", "generate.v13", "generate.v12", "generate.v11", "generate.v10", "generate.v9", "generate.v8", "generate.v7"],
  "generate.v14": ["generate.v13", "generate.v12", "generate.v11", "generate.v10", "generate.v9", "generate.v8", "generate.v7"],
  "generate.v13": ["generate.v12", "generate.v11", "generate.v10", "generate.v9", "generate.v8", "generate.v7"],
  "generate.v12": ["generate.v11", "generate.v10", "generate.v9", "generate.v8", "generate.v7"],
  "generate.v11": ["generate.v10", "generate.v9", "generate.v8", "generate.v7"],
  "generate.v10": ["generate.v9", "generate.v8", "generate.v7"],
  "generate.v9": ["generate.v8", "generate.v7"],
  "generate.v8": ["generate.v7"],
  "plan.v7": ["plan.v6", "plan.v5", "plan.v4", "plan.v3"],
  "plan.v6": ["plan.v5", "plan.v4", "plan.v3"],
  "plan.v5": ["plan.v4", "plan.v3"],
  "plan.v4": ["plan.v3"],
  "figure.v4": ["figure.v3"],
  "explain.v2": ["explain.v1"],
};

/** 返回回放读取时按优先级尝试的提示词版本列表（当前版本优先，随后兼容旧版本）。 */
export function replayPromptVersions(promptVersion: string): readonly string[] {
  return [promptVersion, ...(LEGACY_PROMPT_VERSIONS[promptVersion] ?? [])];
}

export const REPLAY_SPEEDS = ["1x", "2x", "instant"] as const;

export type ReplaySpeed = (typeof REPLAY_SPEEDS)[number];

export const DEFAULT_REPLAY_SPEED: ReplaySpeed = "instant";

export function isReplaySpeed(value: unknown): value is ReplaySpeed {
  return typeof value === "string" && (REPLAY_SPEEDS as readonly string[]).includes(value);
}

export interface LlmRuntimeConfig {
  readonly mode: LlmMode;
  readonly replaySpeed: ReplaySpeed;
  /** 上游根地址（不含 `/chat/completions`）。mock/replay 下仅用于展示与日志。 */
  readonly baseUrl: string;
  /** `live`/`record` 必填；`replay`/`mock` 为 `null`。 */
  readonly apiKey: string | null;
  readonly model: string;
  readonly timeoutMs: number;
  /** 流式相邻两块最大静默时长（毫秒），收到新字节即重置。 */
  readonly idleTimeoutMs: number;
  readonly maxTokens: number;
  /** 推理强度；`default` 表示请求上游时省略 `reasoning_effort`。 */
  readonly reasoningEffort: LlmReasoningEffort;
  /** 出题成本档位；可选以兼容旧配置对象，缺省按 standard 处理。 */
  readonly costMode?: LlmCostMode;
  /** 单次生成的出题请求上限（含自动补题和结构修复，不含规划、审题）；未设 = 不限。 */
  readonly generationCallLimit?: number;
  readonly seed: number | null;
  readonly promptVersion: string;
  readonly fixtureDir: string;
  /** `meta.upstream` 的取值：`openai-compatible:<host>` 或 `local-stub:<host:port>`。 */
  readonly upstreamLabel: string;
}

export interface ResolveConfigOptions {
  readonly fixtureDir?: string;
  readonly promptVersion?: string;
}

function readString(env: LlmModeEnv, key: string): string | undefined {
  const raw = env[key];
  if (raw === undefined) return undefined;
  const trimmed = raw.trim();
  return trimmed === "" ? undefined : trimmed;
}

function readInteger(
  env: LlmModeEnv,
  key: string,
  fallback: number,
  min: number,
  max: number,
): number {
  const raw = readString(env, key);
  if (raw === undefined) return fallback;
  if (!/^-?\d+$/.test(raw)) {
    throw new LlmError("llm_config", `${key} 必须是整数`, { detail: `received ${JSON.stringify(raw)}` });
  }
  const value = Number.parseInt(raw, 10);
  if (value < min || value > max) {
    throw new LlmError("llm_config", `${key} 超出允许范围（${min}–${max}）`, {
      detail: `received ${String(value)}`,
    });
  }
  return value;
}

function readReasoningEffort(env: LlmModeEnv): LlmReasoningEffort {
  const raw = readString(env, "LLM_REASONING_EFFORT");
  if (raw === undefined) return DEFAULT_REASONING_EFFORT;
  const normalized = raw.toLowerCase();
  if (normalized === "none" || normalized === "off") return "default";
  if ((LLM_REASONING_EFFORTS as readonly string[]).includes(normalized)) {
    return normalized as LlmReasoningEffort;
  }
  throw new LlmError(
    "llm_config",
    `LLM_REASONING_EFFORT 只能是 ${LLM_REASONING_EFFORTS.join(" / ")}`,
    { detail: `received ${JSON.stringify(raw)}` },
  );
}

function readCostMode(env: LlmModeEnv): LlmCostMode {
  const raw = readString(env, "LLM_COST_MODE");
  if (raw === undefined) return DEFAULT_COST_MODE;
  const normalized = raw.toLowerCase();
  if ((LLM_COST_MODES as readonly string[]).includes(normalized)) {
    return normalized as LlmCostMode;
  }
  throw new LlmError(
    "llm_config",
    `LLM_COST_MODE 只能是 ${LLM_COST_MODES.join(" / ")}`,
    { detail: `received ${JSON.stringify(raw)}` },
  );
}

function readGenerationCallLimit(env: LlmModeEnv): number | undefined {
  if (readString(env, "LLM_GENERATION_CALL_LIMIT") === undefined) return undefined;
  return readInteger(
    env,
    "LLM_GENERATION_CALL_LIMIT",
    LLM_GENERATION_CALL_LIMIT_MIN,
    LLM_GENERATION_CALL_LIMIT_MIN,
    LLM_GENERATION_CALL_LIMIT_MAX,
  );
}

/** 校验并去掉结尾多余的 `/`，避免拼出 `//chat/completions`。 */
function readBaseUrl(env: LlmModeEnv): string {
  const raw = readString(env, "LLM_BASE_URL") ?? DEFAULT_LLM_BASE_URL;
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new LlmError("llm_config", "LLM_BASE_URL 不是合法 URL", { detail: `received ${JSON.stringify(raw)}` });
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new LlmError("llm_config", "LLM_BASE_URL 只支持 http/https", { detail: `protocol ${parsed.protocol}` });
  }
  return raw.replace(/\/+$/, "");
}

/**
 * `meta.upstream` 的取值。本地 stub 必须如实写成 `local-stub:<host:port>`——
 * 评审看到它就知道这不是真实模型输出；编造这一行比没有这一行更糟。
 */
export function describeUpstream(baseUrl: string): string {
  let parsed: URL;
  try {
    parsed = new URL(baseUrl);
  } catch {
    return "openai-compatible:unknown";
  }
  const host = parsed.host;
  const isLocal =
    parsed.hostname === "127.0.0.1" ||
    parsed.hostname === "localhost" ||
    parsed.hostname === "::1" ||
    parsed.hostname === "[::1]";
  return `${isLocal ? "local-stub" : "openai-compatible"}:${host}`;
}

/** 解析 `LLM_REPLAY_SPEED`。空串 → 默认 `instant`；非法值抛错，不降级。 */
export function resolveReplaySpeed(env: LlmModeEnv): ReplaySpeed {
  const raw = readString(env, "LLM_REPLAY_SPEED");
  if (raw === undefined) return DEFAULT_REPLAY_SPEED;
  const normalized = raw.toLowerCase();
  if (!isReplaySpeed(normalized)) {
    throw new LlmError("llm_config", "LLM_REPLAY_SPEED 只能是 1x / 2x / instant", {
      detail: `received ${JSON.stringify(raw)}`,
    });
  }
  return normalized;
}

/**
 * 主入口。`mode` 由调用方先用 `resolveLlmMode()` 解析好再传进来：
 * 这样本模块不需要在运行时依赖 `index.ts`（避免 barrel 循环 import），
 * 也让「模式非法」与「模式配套参数非法」的错误来自两个明确的边界。
 */
export function resolveLlmRuntimeConfig(
  mode: LlmMode,
  env: LlmModeEnv,
  options: ResolveConfigOptions = {},
): LlmRuntimeConfig {
  const baseUrl = readBaseUrl(env);
  const model = readString(env, "LLM_CHAT_MODEL") ?? DEFAULT_CHAT_MODEL;
  const apiKey = readString(env, "LLM_API_KEY") ?? null;
  const seedRaw = readString(env, "LLM_SEED");
  const seed =
    seedRaw === undefined ? null : readInteger(env, "LLM_SEED", 0, 0, 2_147_483_647);

  if ((mode === "live" || mode === "record") && apiKey === null) {
    throw new LlmError("llm_config", "live/record 模式需要 LLM_API_KEY", {
      detail: "LLM_API_KEY is empty; replay/mock 不需要 Key",
    });
  }

  const fixtureDir = options.fixtureDir ?? DEFAULT_FIXTURE_DIR;
  if (fixtureDir.trim() === "") {
    throw new LlmError("llm_config", "回放 fixture 目录不能为空");
  }

  const costMode = readCostMode(env);
  const generationCallLimit = readGenerationCallLimit(env);

  return {
    mode,
    replaySpeed: resolveReplaySpeed(env),
    baseUrl,
    apiKey,
    model,
    timeoutMs: readInteger(env, "LLM_TIMEOUT_MS", DEFAULT_TIMEOUT_MS, 1, 600_000),
    idleTimeoutMs: readInteger(env, "LLM_IDLE_TIMEOUT_MS", DEFAULT_IDLE_TIMEOUT_MS, 1, 600_000),
    maxTokens: readInteger(env, "LLM_MAX_TOKENS", DEFAULT_MAX_TOKENS, 1, 65_536),
    reasoningEffort: readReasoningEffort(env),
    costMode,
    ...(generationCallLimit === undefined ? {} : { generationCallLimit }),
    seed,
    promptVersion: options.promptVersion ?? DEFAULT_PROMPT_VERSION,
    fixtureDir,
    upstreamLabel: describeUpstream(baseUrl),
  };
}
