import type { SseEventBody } from "@intentform/schema";
import type { DeltaSource } from "./sources.ts";
import type { TokenUsage } from "./provider.ts";
import { summarizeUsage } from "./usage.ts";
import type { AcceptedField } from "./generate-lines.ts";

/** 上游没给 usage 时的粗略估算：中文约 2 字符/token。只用于看板，不参与计费。 */
function estimateUsage(requirement: string, fields: readonly AcceptedField[]): TokenUsage {
  const completion = Math.ceil(JSON.stringify(fields.map((field) => field.node)).length / 2);
  return { promptTokens: Math.ceil(requirement.length / 2) + 240, completionTokens: completion };
}

type UsageReporter = (usage: TokenUsage | undefined) => void;

export interface GenerationUsage {
  readonly paid: boolean;
  readonly callLimit: number | undefined;
  readonly reserve: () => UsageReporter;
  readonly verificationReporter: () => UsageReporter;
  readonly outOfBudget: () => boolean;
  readonly hasCalls: () => boolean;
  readonly event: (requirement: string, fields: readonly AcceptedField[], totalMs: number) => SseEventBody;
}

export function createGenerationUsage(label: DeltaSource["label"], limit: number | undefined): GenerationUsage {
  const paid = label === "live" || label === "record";
  const callLimit = paid ? limit : undefined;
  const usageCalls: (TokenUsage | undefined)[] = [];

  function reporter(index: number): UsageReporter {
    return (usage) => { usageCalls[index] = usage; };
  }

  function event(requirement: string, fields: readonly AcceptedField[], totalMs: number): SseEventBody {
    const usageSummary = summarizeUsage(usageCalls);
    const estimated = usageSummary.reportedCalls === 0;
    const fallbackUsage = estimated ? estimateUsage(requirement, fields) : undefined;
    return {
      type: "usage",
      promptTokens: fallbackUsage?.promptTokens ?? usageSummary.promptTokens,
      completionTokens: fallbackUsage?.completionTokens ?? usageSummary.completionTokens,
      ...(usageSummary.reasoningTokens === undefined
        ? {}
        : { reasoningTokens: usageSummary.reasoningTokens }),
      ...(usageSummary.cachedTokens === undefined ? {} : { cachedTokens: usageSummary.cachedTokens }),
      calls: usageSummary.calls,
      reportedCalls: usageSummary.reportedCalls,
      estimated,
      ms: totalMs,
    };
  }

  return {
    paid,
    callLimit,
    // 先占位，再请求。即使响应缺少用量或批次乱序返回，也按发起顺序计数。
    reserve: () => reporter(usageCalls.push(undefined) - 1),
    // 独立核对在生成结束后进行，仅实际回报用量时记入，沿用既有口径。
    verificationReporter: () => reporter(usageCalls.length),
    outOfBudget: () => callLimit !== undefined && usageCalls.length >= callLimit,
    hasCalls: () => usageCalls.length > 0,
    event,
  };
}
