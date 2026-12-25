/**
 * 进程内模型运行设置（`server/src/llm-runtime.ts`）。
 *
 * 最要紧的两条：
 * 1. Key 只进不出——`publicSettings()` 只有 `hasApiKey`；
 * 2. 更新是原子的——非法端点/缺 Key 时**旧配置和旧输入都不能被改脏**，
 *    否则教师改回合法值时会带着上一笔坏输入一起失败。
 */

import { describe, expect, it } from "vitest";

import type { LlmCostMode } from "@intentform/schema";
import { resolveLlmRuntimeConfig } from "@intentform/llm";

import { DEFAULT_SEARCH_BASE_URL, createLlmRuntime } from "./llm-runtime.ts";

const TEST_KEY = "runtime-test-key-not-real";

function liveRuntime() {
  return createLlmRuntime(
    resolveLlmRuntimeConfig("live", { LLM_API_KEY: TEST_KEY }, {}),
    {},
  );
}

describe("createLlmRuntime", () => {
  it("切到 mock/replay 不丢 Key，切回 live 不必重输", () => {
    const runtime = liveRuntime();
    expect(runtime.publicSettings().hasApiKey).toBe(true);

    const mock = runtime.update({
      mode: "mock",
      baseUrl: runtime.config.baseUrl,
      model: "model-a",
    });
    expect(mock.mode).toBe("mock");
    // Key 仍留在运行配置里（mock 不读它），切回 live 时不用重输。
    expect(runtime.config.apiKey).toBe(TEST_KEY);
    expect(runtime.publicSettings().hasApiKey).toBe(true);

    const replay = runtime.update({
      mode: "replay",
      baseUrl: runtime.config.baseUrl,
      model: "model-a",
    });
    expect(replay.mode).toBe("replay");

    // 不传 apiKey = 保持原 Key。
    const live = runtime.update({
      mode: "live",
      baseUrl: runtime.config.baseUrl,
      model: "model-a",
    });
    expect(live.mode).toBe("live");
    expect(runtime.config.apiKey).toBe(TEST_KEY);
    expect(runtime.config.baseUrl).toBe("https://api.deepseek.com/v1");
  });

  it("更换端点时停止沿用旧端点的凭据", () => {
    const runtime = liveRuntime();
    expect(() => runtime.update({ mode: "live", baseUrl: "https://api.example.com/v1", model: "m" })).toThrow();
    expect(runtime.config.apiKey).toBe(TEST_KEY);
    const mock = runtime.update({ mode: "mock", baseUrl: "https://api.example.com/v1", model: "m" });
    expect(mock.hasApiKey).toBe(false);
  });

  it("公开设置不含 Key 字段", () => {
    const runtime = liveRuntime();
    const settings = runtime.publicSettings();
    expect(Object.keys(settings).sort()).toEqual([
      "baseUrl",
      "costMode",
      "hasApiKey",
      "hasSearchKey",
      "mode",
      "model",
      "reasoningEffort",
      "searchBaseUrl",
    ]);
    expect(settings.reasoningEffort).toBe("medium");
    expect(settings.costMode).toBe("standard");
    expect(settings.generationCallLimit).toBeUndefined();
    expect(JSON.stringify(settings)).not.toContain(TEST_KEY);
  });

  it("搜索配置来自环境变量，且只通过 searchSettings 取 Key", () => {
    const runtime = createLlmRuntime(resolveLlmRuntimeConfig("mock", {}, {}), {
      SEARCH_BASE_URL: "https://search.example.test/v1/search",
      SEARCH_API_KEY: TEST_KEY,
    });
    expect(runtime.publicSettings().searchBaseUrl).toBe("https://search.example.test/v1/search");
    expect(runtime.publicSettings().hasSearchKey).toBe(true);
    expect(JSON.stringify(runtime.publicSettings())).not.toContain(TEST_KEY);
    expect(runtime.searchSettings()).toEqual({
      baseUrl: "https://search.example.test/v1/search",
      apiKey: TEST_KEY,
    });
  });

  it("更新搜索配置：省略保持、空串清空、非法端点不写入", () => {
    const runtime = liveRuntime();
    const saved = runtime.update({
      mode: "mock",
      baseUrl: "https://api.example.com/v1",
      model: "m",
      searchBaseUrl: "https://search.example.test/api/",
      searchApiKey: TEST_KEY,
    });
    expect(saved.searchBaseUrl).toBe("https://search.example.test/api");
    expect(saved.hasSearchKey).toBe(true);

    // 省略 = 保持原值。
    const kept = runtime.update({ mode: "mock", baseUrl: "https://api.example.com/v1", model: "m" });
    expect(kept.searchBaseUrl).toBe("https://search.example.test/api");
    expect(kept.hasSearchKey).toBe(true);

    // 非法端点：抛错且旧配置不变。
    expect(() =>
      runtime.update({
        mode: "mock",
        baseUrl: "https://api.example.com/v1",
        model: "m",
        searchBaseUrl: "ftp://search.example.test",
      }),
    ).toThrow();
    expect(runtime.publicSettings().searchBaseUrl).toBe("https://search.example.test/api");

    // 空串 = 清空。
    const cleared = runtime.update({
      mode: "mock",
      baseUrl: "https://api.example.com/v1",
      model: "m",
      searchBaseUrl: "",
      searchApiKey: "",
    });
    expect(cleared.searchBaseUrl).toBe("");
    expect(cleared.hasSearchKey).toBe(false);
  });

  it("切到 live 但没 Key 时抛错，旧配置和下一次重试的输入都保持原样", () => {
    const runtime = createLlmRuntime(resolveLlmRuntimeConfig("mock", {}, {}), {});
    expect(() =>
      runtime.update({ mode: "live", baseUrl: "https://api.example.com/v1", model: "model-b" }),
    ).toThrow();

    // 失败后仍是 mock，且端点/模型没有被上一笔坏输入污染。
    expect(runtime.config.mode).toBe("mock");
    expect(runtime.config.baseUrl).toBe("https://api.deepseek.com/v1");
    expect(runtime.config.model).toBe("deepseek-chat");

    // 补上 Key 后，用合法输入一次成功。
    const ok = runtime.update({
      mode: "live",
      baseUrl: "https://api.example.com/v1",
      model: "model-b",
      apiKey: TEST_KEY,
    });
    expect(ok.mode).toBe("live");
    expect(runtime.config.apiKey).toBe(TEST_KEY);
  });

  it("非法 URL 被拒，且不改变当前配置", () => {
    const runtime = liveRuntime();
    const before = runtime.publicSettings();
    expect(() =>
      runtime.update({ mode: "live", baseUrl: "not-a-url", model: "model-b" }),
    ).toThrow();
    expect(runtime.publicSettings()).toEqual(before);
  });

  it("显式传空串会清空 Key；之后再切 live 必须重新提供", () => {
    const runtime = liveRuntime();
    runtime.update({ mode: "mock", baseUrl: "https://api.example.com/v1", model: "m", apiKey: "" });
    expect(runtime.publicSettings().hasApiKey).toBe(false);
    expect(() =>
      runtime.update({ mode: "live", baseUrl: "https://api.example.com/v1", model: "m" }),
    ).toThrow();
  });

  it("未配置 SEARCH_BASE_URL 时默认使用 DeepSeek 搜索端点，显式设空串则清空", () => {
    const runtime = liveRuntime();
    expect(runtime.publicSettings().searchBaseUrl).toBe(DEFAULT_SEARCH_BASE_URL);
    expect(runtime.publicSettings().hasSearchKey).toBe(false);

    const disabled = createLlmRuntime(resolveLlmRuntimeConfig("mock", {}, {}), {
      SEARCH_BASE_URL: "",
    });
    expect(disabled.publicSettings().searchBaseUrl).toBe("");
  });

  it("listModels：离线模式零外呼；live 模式同端点复用已存 Key，换端点绝不泄漏旧 Key", async () => {
    const mockRuntime = createLlmRuntime(resolveLlmRuntimeConfig("mock", {}, {}), {});
    let calls = 0;
    const offline = await mockRuntime.listModels(
      { mode: "mock" },
      {
        fetchImpl: async () => {
          calls += 1;
          return new Response(JSON.stringify({ data: [] }), { status: 200 });
        },
      },
    );
    expect(calls).toBe(0);
    expect(offline.source).toBe("offline");
    expect(offline.models).toContain("deepseek-chat");

    const live = liveRuntime();
    const seenAuth: (string | undefined)[] = [];
    const sameEndpoint = await live.listModels(
      { mode: "live", baseUrl: "https://api.deepseek.com/v1/" },
      {
        fetchImpl: async (_url, init) => {
          seenAuth.push(init.headers["authorization"]);
          return new Response(
            JSON.stringify({ data: [{ id: "deepseek-reasoner" }, { id: "deepseek-chat" }] }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        },
      },
    );
    expect(sameEndpoint).toEqual({
      source: "upstream",
      models: ["deepseek-chat", "deepseek-reasoner"],
    });
    expect(seenAuth[0]).toBe(`Bearer ${TEST_KEY}`);

    // 换新端点且未传新 apiKey：绝不把旧端点的 TEST_KEY 发给第三方主机。
    await live.listModels(
      { mode: "live", baseUrl: "https://other.example.test/v1" },
      {
        fetchImpl: async (_url, init) => {
          seenAuth.push(init.headers["authorization"]);
          return new Response(JSON.stringify({ data: [{ id: "other-model" }] }), {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        },
      },
    );
    expect(seenAuth[1]).toBeUndefined();
  });

  it("更新 reasoningEffort 立即生效，省略时保持原值", () => {
    const runtime = liveRuntime();
    expect(runtime.config.reasoningEffort).toBe("medium");
    const high = runtime.update({
      mode: "mock",
      baseUrl: runtime.config.baseUrl,
      model: runtime.config.model,
      reasoningEffort: "high",
    });
    expect(high.reasoningEffort).toBe("high");
    expect(runtime.config.reasoningEffort).toBe("high");

    const kept = runtime.update({
      mode: "mock",
      baseUrl: runtime.config.baseUrl,
      model: runtime.config.model,
    });
    expect(kept.reasoningEffort).toBe("high");
  });

  it("启动与更新都保留成本档位和请求上限：省略保持、null 取消上限", () => {
    const initial = resolveLlmRuntimeConfig(
      "mock",
      { LLM_COST_MODE: "quick", LLM_GENERATION_CALL_LIMIT: "8", LLM_REASONING_EFFORT: "high" },
      {},
    );
    const runtime = createLlmRuntime(initial, {});
    expect(runtime.publicSettings()).toMatchObject({
      costMode: "quick",
      generationCallLimit: 8,
      reasoningEffort: "high",
    });

    const full = runtime.update({
      mode: "mock",
      baseUrl: runtime.config.baseUrl,
      model: runtime.config.model,
      costMode: "full",
      generationCallLimit: 12,
    });
    expect(full).toMatchObject({ costMode: "full", generationCallLimit: 12 });
    expect(runtime.config).toMatchObject({
      costMode: "full",
      generationCallLimit: 12,
      reasoningEffort: "high",
    });

    const kept = runtime.update({
      mode: "mock",
      baseUrl: runtime.config.baseUrl,
      model: runtime.config.model,
    });
    expect(kept).toMatchObject({ costMode: "full", generationCallLimit: 12 });
    expect(runtime.config.generationCallLimit).toBe(12);

    const cleared = runtime.update({
      mode: "mock",
      baseUrl: runtime.config.baseUrl,
      model: runtime.config.model,
      generationCallLimit: null,
    });
    expect(cleared.costMode).toBe("full");
    expect(cleared.generationCallLimit).toBeUndefined();
    expect("generationCallLimit" in cleared).toBe(false);
    expect(runtime.config.costMode).toBe("full");
    expect(runtime.config.generationCallLimit).toBeUndefined();
    expect("generationCallLimit" in runtime.config).toBe(false);
  });

  it("非法成本档位或请求上限被拒，旧配置与旧输入保持原样", () => {
    const runtime = liveRuntime();
    runtime.update({
      mode: "mock",
      baseUrl: runtime.config.baseUrl,
      model: runtime.config.model,
      costMode: "quick",
      generationCallLimit: 20,
    });
    const before = runtime.publicSettings();
    expect(() =>
      runtime.update({
        mode: "mock",
        baseUrl: runtime.config.baseUrl,
        model: runtime.config.model,
        costMode: "cheap" as LlmCostMode,
      }),
    ).toThrow();
    for (const generationCallLimit of [0, 101, 1.5]) {
      expect(() =>
        runtime.update({
          mode: "mock",
          baseUrl: runtime.config.baseUrl,
          model: runtime.config.model,
          generationCallLimit,
        }),
      ).toThrow();
    }
    expect(runtime.publicSettings()).toEqual(before);
  });

  it("listModels 在生产环境禁止查询非部署配置的模型端点", async () => {
    const prodRuntime = createLlmRuntime(
      resolveLlmRuntimeConfig("live", { LLM_API_KEY: TEST_KEY }, {}),
      { NODE_ENV: "production" },
    );
    await expect(
      prodRuntime.listModels({ mode: "live", baseUrl: "https://evil.example.test/v1" }),
    ).rejects.toThrow("生产环境仅允许查询部署配置的模型端点");
  });
});
