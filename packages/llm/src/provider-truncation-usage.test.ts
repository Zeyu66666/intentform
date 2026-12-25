import { describe, expect, it } from "vitest";

import { LlmError } from "./errors.ts";
import { parseUpstreamFrame, streamChatCompletion } from "./provider.ts";
import type { FetchLike, ProviderConfig, UpstreamEvent } from "./provider.ts";

const API_KEY = "test-key-not-a-real-secret"; // secret-scan:allow 单测假 Key
const encoder = new TextEncoder();

type Ending = "close" | "stall" | Error;

function stubFetch(chunks: readonly (string | Uint8Array)[], ending: Ending = "close"): FetchLike {
  return async () => {
    let index = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        const chunk = chunks[index];
        if (chunk !== undefined) {
          index += 1;
          controller.enqueue(typeof chunk === "string" ? encoder.encode(chunk) : chunk);
          return;
        }
        if (ending === "stall") return new Promise<void>(() => {});
        if (ending instanceof Error) controller.error(ending);
        else controller.close();
      },
    });
    return new Response(stream, { status: 200, headers: { "content-type": "text/event-stream" } });
  };
}

function configFor(fetchImpl: FetchLike, timeoutMs = 1_000): ProviderConfig {
  return { baseUrl: "http://stub.invalid/v1", apiKey: API_KEY, model: "stub-model", timeoutMs, maxTokens: 64, seed: null, fetchImpl };
}

async function run(
  fetchImpl: FetchLike,
  options: { readonly timeoutMs?: number; readonly signal?: AbortSignal } = {},
): Promise<{ readonly events: UpstreamEvent[]; readonly error: unknown }> {
  const events: UpstreamEvent[] = [];
  try {
    for await (const event of streamChatCompletion(
      configFor(fetchImpl, options.timeoutMs ?? 1_000),
      [{ role: "user", content: "hi" }],
      options.signal === undefined ? {} : { signal: options.signal },
    )) {
      events.push(event);
    }
    return { events, error: undefined };
  } catch (error) {
    return { events, error };
  }
}

function frame(payload: unknown): string {
  return `data: ${JSON.stringify(payload)}\n\n`;
}

function expectTruncation(error: unknown): void {
  expect(error).toBeInstanceOf(LlmError);
  const llmError = error as LlmError;
  expect(llmError.code).toBe("llm_invalid_output");
  expect(llmError.detail).toContain("finish_reason=length");
}

const truncationFrame = frame({
  choices: [{ delta: { reasoning_content: "截断推理", content: "截断内容" }, finish_reason: "length" }],
});
const preamble = frame({ choices: [{ delta: { reasoning_content: "前推理", content: "前文" } }] });
const trailingContent = frame({ choices: [{ delta: { reasoning_content: "后推理", content: "后文" } }] });

describe("finish_reason=length 截断用量", () => {
  it("parseUpstreamFrame 仍直接拒绝截断帧", () => {
    let caught: unknown;
    try {
      parseUpstreamFrame(JSON.stringify({
        choices: [{ delta: { content: "半截" }, finish_reason: "length" }],
        usage: { prompt_tokens: 9, completion_tokens: 4 },
      }));
    } catch (error) {
      caught = error;
    }
    expectTruncation(caught);
    expect((caught as LlmError).message).toContain("被截断");
  });

  it("同帧有效 usage 先透传，截断帧及后续内容/推理都不透传", async () => {
    const { events, error } = await run(stubFetch([
      preamble,
      frame({
        choices: [{ delta: { reasoning_content: "截断推理", content: "截断内容" }, finish_reason: "length" }],
        usage: {
          prompt_tokens: 20,
          completion_tokens: 8,
          prompt_tokens_details: { cached_tokens: 6 },
          completion_tokens_details: { reasoning_tokens: 3 },
        },
      }),
      trailingContent,
      "data: [DONE]\n\n",
    ]));
    expect(events).toEqual([
      { kind: "reasoning", delta: "前推理" },
      { kind: "content", delta: "前文" },
      { kind: "usage", usage: { promptTokens: 20, completionTokens: 8, reasoningTokens: 3, cachedTokens: 6 } },
    ]);
    expectTruncation(error);
  });

  for (const done of [true, false]) {
    it(`截断帧后的独立 usage 在任意分块下透传（${done ? "有" : "无"} DONE）`, async () => {
      const text = [
        preamble,
        truncationFrame,
        trailingContent,
        frame({ choices: [], usage: { prompt_tokens: 30, completion_tokens: 12 } }),
        ...(done ? ["data: [DONE]\n\n"] : []),
      ].join("");
      const bytes = encoder.encode(text);
      const chunks: Uint8Array[] = [];
      for (let offset = 0; offset < bytes.length; offset += 7) chunks.push(bytes.slice(offset, offset + 7));
      const { events, error } = await run(stubFetch(chunks));
      expect(events).toEqual([
        { kind: "reasoning", delta: "前推理" },
        { kind: "content", delta: "前文" },
        { kind: "usage", usage: { promptTokens: 30, completionTokens: 12 } },
      ]);
      expectTruncation(error);
    });
  }

  it("跳过截断帧及后续无效 usage，透传后续多个有效 usage", async () => {
    const { events, error } = await run(stubFetch([
      frame({
        choices: [{ delta: { content: "丢弃" }, finish_reason: "length" }],
        usage: { prompt_tokens: 7 },
      }),
      frame({
        choices: [{ delta: { content: "仍丢弃" } }],
        usage: { prompt_tokens: 11, completion_tokens: 4 },
      }),
      frame({ choices: [], usage: { prompt_tokens: -1, completion_tokens: 9 } }),
      frame({
        choices: [],
        usage: { prompt_tokens: 13, completion_tokens: 5, completion_tokens_details: { reasoning_tokens: 2 } },
      }),
      "data: [DONE]\n\n",
    ]));
    expect(events).toEqual([
      { kind: "usage", usage: { promptTokens: 11, completionTokens: 4 } },
      { kind: "usage", usage: { promptTokens: 13, completionTokens: 5, reasoningTokens: 2 } },
    ]);
    expectTruncation(error);
  });

  it("截断后无后续帧且流不结束：按超时退出", async () => {
    const { events, error } = await run(stubFetch([preamble, truncationFrame], "stall"), {
      timeoutMs: 80,
    });
    expect(events).toEqual([
      { kind: "reasoning", delta: "前推理" },
      { kind: "content", delta: "前文" },
    ]);
    expect(error).toBeInstanceOf(LlmError);
    expect((error as LlmError).code).toBe("llm_timeout");
  });

  it("截断后等待后续帧时响应外部取消", async () => {
    const controller = new AbortController();
    const events: UpstreamEvent[] = [];
    let caught: unknown;
    try {
      for await (const event of streamChatCompletion(
        configFor(stubFetch([preamble + truncationFrame], "stall"), 2_000),
        [{ role: "user", content: "hi" }],
        { signal: controller.signal },
      )) {
        events.push(event);
        if (events.length === 2) controller.abort();
      }
    } catch (error) {
      caught = error;
    }
    expect(events).toEqual([
      { kind: "reasoning", delta: "前推理" },
      { kind: "content", delta: "前文" },
    ]);
    expect(caught).toBeInstanceOf(LlmError);
    expect((caught as LlmError).code).toBe("llm_cancelled");
  });

  it("截断后的坏帧或读取异常不替换原截断异常", async () => {
    const badFrame = await run(stubFetch([truncationFrame, "data: {broken}\n\n", "data: [DONE]\n\n"]));
    expectTruncation(badFrame.error);

    const brokenStream = await run(stubFetch([truncationFrame], new Error("read failed")));
    expectTruncation(brokenStream.error);
  });
});
