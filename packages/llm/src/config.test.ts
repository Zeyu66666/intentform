import { describe, expect, it } from "vitest";

import { DEFAULT_COST_MODE, resolveLlmRuntimeConfig } from "./config.ts";

function resolveError(env: Readonly<Record<string, string | undefined>>): unknown {
  try {
    resolveLlmRuntimeConfig("mock", env, {});
  } catch (error) {
    return error;
  }
  return undefined;
}

describe("resolveLlmRuntimeConfig · 出题成本档位与请求上限（P113）", () => {
  it("costMode 默认 standard；未设 generationCallLimit 时不限制且不写入该键", () => {
    expect(DEFAULT_COST_MODE).toBe("standard");
    const config = resolveLlmRuntimeConfig("mock", {}, {});
    expect(config.costMode).toBe("standard");
    expect(config.reasoningEffort).toBe("medium");
    expect(config.generationCallLimit).toBeUndefined();
    expect("generationCallLimit" in config).toBe(false);

    expect(resolveLlmRuntimeConfig("mock", { LLM_COST_MODE: "  " }, {}).costMode).toBe("standard");
    expect(resolveLlmRuntimeConfig("mock", { LLM_GENERATION_CALL_LIMIT: "  " }, {}).generationCallLimit).toBeUndefined();
  });

  it("只接受 quick / standard / full，且不覆盖已配置的 reasoningEffort", () => {
    for (const costMode of ["quick", "standard", "full"] as const) {
      const config = resolveLlmRuntimeConfig(
        "mock",
        { LLM_COST_MODE: ` ${costMode.toUpperCase()} `, LLM_REASONING_EFFORT: "high" },
        {},
      );
      expect(config.costMode).toBe(costMode);
      expect(config.reasoningEffort).toBe("high");
    }
  });

  it("generationCallLimit 接受 1..100 的正整数边界并规范化为数字", () => {
    for (const [raw, expected] of [["1", 1], ["100", 100], [" 37 ", 37]] as const) {
      const config = resolveLlmRuntimeConfig("mock", { LLM_GENERATION_CALL_LIMIT: raw }, {});
      expect(config.generationCallLimit).toBe(expected);
    }
  });

  it("非法成本档位或请求上限抛 llm_config，不静默回落", () => {
    for (const raw of ["turbo", "fast", "low", "none"]) {
      expect(resolveError({ LLM_COST_MODE: raw })).toMatchObject({ code: "llm_config" });
    }
    for (const raw of ["0", "101", "-1", "1.5", "abc"]) {
      expect(resolveError({ LLM_GENERATION_CALL_LIMIT: raw })).toMatchObject({ code: "llm_config" });
    }
  });
});
