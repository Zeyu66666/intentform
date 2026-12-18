/**
 * Token 用量解析与汇总。
 *
 * - 上游 `usage` 允许附带推理/缓存明细；这些明细已包含在 completion/prompt 总量中，
 *   只单独记账，绝不重复加到总量。
 * - 每次请求（含并行批次与重试）各占一条记录；缺报传 `undefined`，不会冒充 0。
 * - 推理/缓存明细只有在全部已回报的请求都给出该项时才返回合计，避免把残缺合计当完整值。
 */

import { asRecord, readNumber, type JsonRecord } from "./json.ts";
import type { TokenUsage } from "./provider.ts";

export interface UsageSummary {
  readonly promptTokens: number;
  readonly completionTokens: number;
  /** 计入统计的请求次数（每次上游调用/重试算一次）。 */
  readonly calls: number;
  /** 其中给出了有效 usage 的请求次数。 */
  readonly reportedCalls: number;
  /** 仅当所有已回报请求都带 reasoningTokens 时存在。 */
  readonly reasoningTokens?: number;
  /** 仅当所有已回报请求都带 cachedTokens 时存在。 */
  readonly cachedTokens?: number;
}

function readTokenCount(record: JsonRecord, key: string): number | undefined {
  const value = readNumber(record, key);
  if (value === undefined || value < 0) return undefined;
  return Math.trunc(value);
}

/** 解析 OpenAI 兼容上游的 `usage` 对象；缺少合法 prompt/completion 总量时视为无有效 usage。 */
export function parseUpstreamUsage(value: unknown): TokenUsage | undefined {
  const usage = asRecord(value);
  if (usage === undefined) return undefined;
  const promptTokens = readTokenCount(usage, "prompt_tokens");
  const completionTokens = readTokenCount(usage, "completion_tokens");
  if (promptTokens === undefined || completionTokens === undefined) return undefined;

  const promptDetails = asRecord(usage["prompt_tokens_details"]);
  const completionDetails = asRecord(usage["completion_tokens_details"]);
  const reasoningTokens =
    (completionDetails === undefined
      ? undefined
      : readTokenCount(completionDetails, "reasoning_tokens")) ??
    readTokenCount(usage, "reasoning_tokens");
  // OpenAI 走 prompt_tokens_details.cached_tokens；DeepSeek 命中走 prompt_cache_hit_tokens。
  // 两者是同一概念的不同写法，只取其一，绝不相加。
  const cachedTokens =
    (promptDetails === undefined ? undefined : readTokenCount(promptDetails, "cached_tokens")) ??
    readTokenCount(usage, "prompt_cache_hit_tokens");

  return {
    promptTokens,
    completionTokens,
    ...(reasoningTokens === undefined ? {} : { reasoningTokens }),
    ...(cachedTokens === undefined ? {} : { cachedTokens }),
  };
}

/** 校验并规范化一个 camelCase 的 TokenUsage；非法缺项或负数总量视为无效上报。 */
export function normalizeTokenUsage(value: unknown): TokenUsage | undefined {
  const usage = asRecord(value);
  if (usage === undefined) return undefined;
  const promptTokens = readTokenCount(usage, "promptTokens");
  const completionTokens = readTokenCount(usage, "completionTokens");
  if (promptTokens === undefined || completionTokens === undefined) return undefined;

  const reasoningTokens = readTokenCount(usage, "reasoningTokens");
  const cachedTokens = readTokenCount(usage, "cachedTokens");
  return {
    promptTokens,
    completionTokens,
    ...(reasoningTokens === undefined ? {} : { reasoningTokens }),
    ...(cachedTokens === undefined ? {} : { cachedTokens }),
  };
}

/** 汇总每次请求的 usage（缺报为 undefined）；明细缺失时不返回残缺的明细合计。 */
export function summarizeUsage(usages: readonly (TokenUsage | undefined)[]): UsageSummary {
  let promptTokens = 0;
  let completionTokens = 0;
  let reportedCalls = 0;
  let reasoningTokens = 0;
  let cachedTokens = 0;
  let allReportedHaveReasoning = true;
  let allReportedHaveCached = true;

  for (const candidate of usages) {
    const usage = normalizeTokenUsage(candidate);
    if (usage === undefined) continue;
    reportedCalls += 1;
    promptTokens += usage.promptTokens;
    completionTokens += usage.completionTokens;
    if (usage.reasoningTokens === undefined) {
      allReportedHaveReasoning = false;
    } else {
      reasoningTokens += usage.reasoningTokens;
    }
    if (usage.cachedTokens === undefined) {
      allReportedHaveCached = false;
    } else {
      cachedTokens += usage.cachedTokens;
    }
  }

  const includeReasoning = reportedCalls > 0 && allReportedHaveReasoning;
  const includeCached = reportedCalls > 0 && allReportedHaveCached;
  return {
    promptTokens,
    completionTokens,
    calls: usages.length,
    reportedCalls,
    ...(includeReasoning ? { reasoningTokens } : {}),
    ...(includeCached ? { cachedTokens } : {}),
  };
}
