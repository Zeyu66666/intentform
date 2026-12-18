import { describe, expect, it } from "vitest";

import { normalizeTokenUsage, parseUpstreamUsage, summarizeUsage } from "./usage.ts";

describe("summarizeUsage", () => {
  it("空输入与全缺失：calls 如实计数，reportedCalls=0，不返回明细", () => {
    const empty = summarizeUsage([]);
    expect(empty).toEqual({ promptTokens: 0, completionTokens: 0, calls: 0, reportedCalls: 0 });
    expect("reasoningTokens" in empty).toBe(false);
    expect("cachedTokens" in empty).toBe(false);

    const allMissing = summarizeUsage([undefined, undefined]);
    expect(allMissing).toEqual({ promptTokens: 0, completionTokens: 0, calls: 2, reportedCalls: 0 });
    expect("reasoningTokens" in allMissing).toBe(false);
    expect("cachedTokens" in allMissing).toBe(false);
  });

  it("汇总并行与重试的多次请求：总量只加 prompt/completion，明细单独合计", () => {
    const summary = summarizeUsage([
      { promptTokens: 100, completionTokens: 40, reasoningTokens: 12, cachedTokens: 30 },
      undefined,
      { promptTokens: 200, completionTokens: 80, reasoningTokens: 18, cachedTokens: 50 },
    ]);
    expect(summary).toEqual({
      promptTokens: 300,
      completionTokens: 120,
      calls: 3,
      reportedCalls: 2,
      reasoningTokens: 30,
      cachedTokens: 80,
    });
  });

  it("任一已回报请求缺少某项明细时省略该项合计，不冒充完整值", () => {
    const noReasoning = summarizeUsage([
      { promptTokens: 10, completionTokens: 5, reasoningTokens: 2, cachedTokens: 1 },
      { promptTokens: 20, completionTokens: 8, cachedTokens: 3 },
    ]);
    expect(noReasoning).toEqual({
      promptTokens: 30,
      completionTokens: 13,
      calls: 2,
      reportedCalls: 2,
      cachedTokens: 4,
    });
    expect("reasoningTokens" in noReasoning).toBe(false);

    const mixedDetails = summarizeUsage([
      { promptTokens: 10, completionTokens: 5, reasoningTokens: 2 },
      { promptTokens: 20, completionTokens: 8, cachedTokens: 3 },
    ]);
    expect(mixedDetails).toEqual({
      promptTokens: 30,
      completionTokens: 13,
      calls: 2,
      reportedCalls: 2,
    });
    expect("reasoningTokens" in mixedDetails).toBe(false);
    expect("cachedTokens" in mixedDetails).toBe(false);
  });

  it("显式 0 明细属于已回报，不当成缺失", () => {
    const summary = summarizeUsage([
      { promptTokens: 10, completionTokens: 5, reasoningTokens: 0, cachedTokens: 0 },
    ]);
    expect(summary).toEqual({
      promptTokens: 10,
      completionTokens: 5,
      calls: 1,
      reportedCalls: 1,
      reasoningTokens: 0,
      cachedTokens: 0,
    });
  });

  it("非法 usage 视为缺报，非法明细视为缺失", () => {
    const summary = summarizeUsage([
      { promptTokens: -1, completionTokens: 5 },
      { promptTokens: Number.NaN, completionTokens: 5 },
      { promptTokens: 10, completionTokens: 6, reasoningTokens: -2, cachedTokens: 4 },
    ]);
    expect(summary).toEqual({
      promptTokens: 10,
      completionTokens: 6,
      calls: 3,
      reportedCalls: 1,
      cachedTokens: 4,
    });
    expect("reasoningTokens" in summary).toBe(false);
  });

  it("不修改传入的只读输入", () => {
    const input = Object.freeze([
      Object.freeze({ promptTokens: 5, completionTokens: 6, reasoningTokens: 1, cachedTokens: 2 }),
    ]);
    expect(summarizeUsage(input)).toEqual({
      promptTokens: 5,
      completionTokens: 6,
      calls: 1,
      reportedCalls: 1,
      reasoningTokens: 1,
      cachedTokens: 2,
    });
  });
});

describe("parseUpstreamUsage / normalizeTokenUsage", () => {
  it("识别 OpenAI details 与 DeepSeek 命中，同时出现时缓存只取一份", () => {
    expect(
      parseUpstreamUsage({
        prompt_tokens: 1000,
        completion_tokens: 200,
        prompt_tokens_details: { cached_tokens: 640 },
        completion_tokens_details: { reasoning_tokens: 120 },
      }),
    ).toEqual({
      promptTokens: 1000,
      completionTokens: 200,
      reasoningTokens: 120,
      cachedTokens: 640,
    });

    expect(
      parseUpstreamUsage({
        prompt_tokens: 800,
        completion_tokens: 100,
        prompt_cache_hit_tokens: 520,
        prompt_cache_miss_tokens: 280,
      }),
    ).toEqual({ promptTokens: 800, completionTokens: 100, cachedTokens: 520 });

    expect(
      parseUpstreamUsage({
        prompt_tokens: 800,
        completion_tokens: 100,
        prompt_tokens_details: { cached_tokens: 520 },
        prompt_cache_hit_tokens: 520,
      }),
    ).toEqual({ promptTokens: 800, completionTokens: 100, cachedTokens: 520 });
  });

  it("缺总量、负总量、非对象不是有效 usage；显式 0 总量有效", () => {
    expect(parseUpstreamUsage(undefined)).toBeUndefined();
    expect(parseUpstreamUsage(null)).toBeUndefined();
    expect(parseUpstreamUsage({})).toBeUndefined();
    expect(parseUpstreamUsage({ prompt_tokens: 10 })).toBeUndefined();
    expect(parseUpstreamUsage({ completion_tokens: 10 })).toBeUndefined();
    expect(parseUpstreamUsage({ prompt_tokens: -1, completion_tokens: 10 })).toBeUndefined();
    expect(parseUpstreamUsage({ prompt_tokens: 10, completion_tokens: "20" })).toBeUndefined();
    expect(parseUpstreamUsage({ prompt_tokens: 0, completion_tokens: 0 })).toEqual({
      promptTokens: 0,
      completionTokens: 0,
    });
  });

  it("非法明细不影响合法总量，但不会以 0 冒充明细", () => {
    const parsed = parseUpstreamUsage({
      prompt_tokens: 10,
      completion_tokens: 5,
      prompt_tokens_details: { cached_tokens: -3 },
      completion_tokens_details: { reasoning_tokens: "bad" },
    });
    expect(parsed).toEqual({ promptTokens: 10, completionTokens: 5 });
    expect(parsed !== undefined && "reasoningTokens" in parsed).toBe(false);
    expect(parsed !== undefined && "cachedTokens" in parsed).toBe(false);
  });

  it("normalizeTokenUsage 校验 camelCase 入参并保留显式 0 明细", () => {
    expect(
      normalizeTokenUsage({
        promptTokens: 30,
        completionTokens: 15,
        reasoningTokens: 0,
        cachedTokens: 0,
      }),
    ).toEqual({ promptTokens: 30, completionTokens: 15, reasoningTokens: 0, cachedTokens: 0 });
    expect(
      normalizeTokenUsage({
        promptTokens: 30,
        completionTokens: 15,
        reasoningTokens: -1,
        cachedTokens: Number.POSITIVE_INFINITY,
      }),
    ).toEqual({ promptTokens: 30, completionTokens: 15 });
    expect(normalizeTokenUsage({ promptTokens: 30 })).toBeUndefined();
  });
});
