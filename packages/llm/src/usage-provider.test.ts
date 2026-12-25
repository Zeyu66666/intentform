import { describe, expect, it } from "vitest";

import { parseUpstreamFrame, streamChatCompletion } from "./provider.ts";
import type { FetchLike, UpstreamEvent } from "./provider.ts";

const API_KEY = "test-key-not-a-real-secret"; // secret-scan:allow 单测假 Key

describe("provider usage 解析", () => {
  it("OpenAI details：保留 reasoningTokens/cachedTokens，不重复加到 prompt/completion 总量", () => {
    const frame = parseUpstreamFrame(
      JSON.stringify({
        choices: [],
        usage: {
          prompt_tokens: 1000,
          completion_tokens: 200,
          total_tokens: 1200,
          prompt_tokens_details: { cached_tokens: 640 },
          completion_tokens_details: { reasoning_tokens: 120 },
        },
      }),
    );
    expect(frame).toEqual({
      kind: "events",
      events: [
        {
          kind: "usage",
          usage: {
            promptTokens: 1000,
            completionTokens: 200,
            reasoningTokens: 120,
            cachedTokens: 640,
          },
        },
      ],
    });
  });

  it("DeepSeek 命中：prompt_cache_hit_tokens 映射为 cachedTokens", () => {
    const frame = parseUpstreamFrame(
      JSON.stringify({
        choices: [],
        usage: {
          prompt_tokens: 800,
          completion_tokens: 100,
          prompt_cache_hit_tokens: 520,
          prompt_cache_miss_tokens: 280,
        },
      }),
    );
    expect(frame).toEqual({
      kind: "events",
      events: [{ kind: "usage", usage: { promptTokens: 800, completionTokens: 100, cachedTokens: 520 } }],
    });
    if (frame.kind === "events") {
      const usage = frame.events[0];
      expect(usage?.kind === "usage" && "reasoningTokens" in usage.usage).toBe(false);
    }
  });

  it("无效/不完整 usage 不产生 0/0 事件；有效内容帧不受影响", () => {
    for (const usage of [
      null,
      {},
      { prompt_tokens: 12 },
      { completion_tokens: 34 },
      { prompt_tokens: -1, completion_tokens: 10 },
    ]) {
      expect(parseUpstreamFrame(JSON.stringify({ choices: [], usage }))).toEqual({ kind: "empty" });
    }

    const contentWithBadUsage = parseUpstreamFrame(
      JSON.stringify({ choices: [{ delta: { content: "ok" } }], usage: {} }),
    );
    expect(contentWithBadUsage).toEqual({
      kind: "events",
      events: [{ kind: "content", delta: "ok" }],
    });

    const partialDetails = parseUpstreamFrame(
      JSON.stringify({
        choices: [],
        usage: {
          prompt_tokens: 12,
          completion_tokens: 34,
          completion_tokens_details: { reasoning_tokens: -5 },
        },
      }),
    );
    expect(partialDetails).toEqual({
      kind: "events",
      events: [{ kind: "usage", usage: { promptTokens: 12, completionTokens: 34 } }],
    });
  });

  it("streamChatCompletion 逐个产出有效 usage 帧并跳过其后无效 usage", async () => {
    const payload = [
      `data: ${JSON.stringify({ choices: [{ delta: { content: "a" } }] })}\n\n`,
      `data: ${JSON.stringify({
        choices: [],
        usage: { prompt_tokens: 10, completion_tokens: 5, prompt_tokens_details: { cached_tokens: 2 } },
      })}\n\n`,
      `data: ${JSON.stringify({
        choices: [],
        usage: {
          prompt_tokens: 11,
          completion_tokens: 6,
          completion_tokens_details: { reasoning_tokens: 3 },
        },
      })}\n\n`,
      `data: ${JSON.stringify({ choices: [], usage: { prompt_tokens: 12 } })}\n\n`,
      "data: [DONE]\n\n",
    ].join("");
    const fetchImpl: FetchLike = async () =>
      new Response(payload, { status: 200, headers: { "content-type": "text/event-stream" } });

    const events: UpstreamEvent[] = [];
    for await (const event of streamChatCompletion(
      {
        baseUrl: "http://stub.invalid/v1",
        apiKey: API_KEY,
        model: "stub-model",
        timeoutMs: 2_000,
        maxTokens: 64,
        seed: null,
        fetchImpl,
      },
      [{ role: "user", content: "hi" }],
    )) {
      events.push(event);
    }

    expect(events.filter((event) => event.kind === "usage")).toEqual([
      { kind: "usage", usage: { promptTokens: 10, completionTokens: 5, cachedTokens: 2 } },
      { kind: "usage", usage: { promptTokens: 11, completionTokens: 6, reasoningTokens: 3 } },
    ]);
  });
});
