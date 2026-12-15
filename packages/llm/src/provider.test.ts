import { createServer } from "node:http";
import type { IncomingMessage, Server, ServerResponse } from "node:http";

import { afterEach, describe, expect, it } from "vitest";

import { LlmError } from "./errors.ts";
import { listUpstreamModels, modelsListUrl, streamChatCompletion } from "./provider.ts";
import type { ProviderConfig, UpstreamEvent } from "./provider.ts";

const API_KEY = "test-key-not-a-real-secret"; // secret-scan:allow 单测里的假 Key，不指向任何真实上游

interface Stub {
  readonly baseUrl: string;
  readonly requests: { readonly authorization: string | undefined; readonly body: string }[];
  close(): Promise<void>;
}

const servers: Server[] = [];

afterEach(async () => {
  await Promise.all(
    servers.splice(0).map(
      (server) =>
        new Promise<void>((resolve) => {
          server.close(() => {
            resolve();
          });
          server.closeAllConnections();
        }),
    ),
  );
});

/** 起一个本地上游 stub，`handler` 自己决定怎么吐字节。 */
async function startStub(handler: (res: ServerResponse, req: IncomingMessage) => void): Promise<Stub> {
  const requests: Stub["requests"] = [];
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      (requests as { authorization: string | undefined; body: string }[]).push({
        authorization: req.headers.authorization,
        body: Buffer.concat(chunks).toString("utf8"),
      });
      handler(res, req);
    });
  });
  servers.push(server);
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      resolve();
    });
  });
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("stub 没拿到端口");
  return {
    baseUrl: `http://127.0.0.1:${String(address.port)}/v1`,
    requests,
    close: async () =>
      new Promise<void>((resolve) => {
        server.close(() => {
          resolve();
        });
        server.closeAllConnections();
      }),
  };
}

function configFor(stub: Stub, overrides: Partial<ProviderConfig> = {}): ProviderConfig {
  return {
    baseUrl: stub.baseUrl,
    apiKey: API_KEY,
    model: "stub-model",
    timeoutMs: 5_000,
    maxTokens: 256,
    reasoningEffort: "medium",
    seed: 7,
    ...overrides,
  };
}

function sseFrame(payload: unknown): string {
  return `data: ${JSON.stringify(payload)}\n\n`;
}

function contentDelta(text: string): string {
  return sseFrame({ choices: [{ delta: { content: text } }] });
}

/** 把一整段文本按给定字节宽度切片，切点会落在汉字中间——正是要验的场景。 */
function sliceBytes(text: string, size: number): Buffer[] {
  const buffer = Buffer.from(text, "utf8");
  const slices: Buffer[] = [];
  for (let offset = 0; offset < buffer.length; offset += size) {
    slices.push(buffer.subarray(offset, Math.min(offset + size, buffer.length)));
  }
  return slices;
}

async function collect(config: ProviderConfig): Promise<UpstreamEvent[]> {
  const events: UpstreamEvent[] = [];
  for await (const event of streamChatCompletion(config, [{ role: "user", content: "hi" }])) {
    events.push(event);
  }
  return events;
}

describe("streamChatCompletion", () => {
  it("手工解析 SSE：跨 chunk 切断汉字、\\r\\n 混用、[DONE] 收尾都能正确还原", async () => {
    const text =
      '{"type":"fill","id":"q01","title":"请写出二次函数的顶点式","score":5,"bloom":"remember","knowledgePoint":"kp1","answer":["y=a(x-h)^2+k"]}\n' +
      '{"type":"short","id":"q02","title":"你最喜欢哪一步？","required":true}\n';
    const payload =
      sseFrame({ choices: [{ delta: { reasoning_content: "先想题型" } }] }) +
      contentDelta(text.slice(0, 20)) +
      contentDelta(text.slice(20)) +
      sseFrame({ choices: [{ delta: {} }], usage: { prompt_tokens: 12, completion_tokens: 34 } }) +
      "data: [DONE]\n\n";

    const stub = await startStub((res) => {
      res.writeHead(200, { "content-type": "text/event-stream" });
      // 每 7 字节切一刀：UTF-8 三字节的汉字必然被切开。
      for (const slice of sliceBytes(payload, 7)) res.write(slice);
      res.end();
    });

    const events = await collect(configFor(stub));
    const reasoning = events.filter((event) => event.kind === "reasoning").map((event) => event.delta);
    const content = events
      .filter((event): event is Extract<UpstreamEvent, { kind: "content" }> => event.kind === "content")
      .map((event) => event.delta)
      .join("");
    const usage = events.find((event) => event.kind === "usage");

    expect(reasoning.join("")).toBe("先想题型");
    expect(content).toBe(text);
    expect(content.includes("\uFFFD")).toBe(false);
    expect(usage).toEqual({ kind: "usage", usage: { promptTokens: 12, completionTokens: 34 } });

    // 请求侧：URL 拼在 /v1 之后、Bearer 头在、不传 temperature、按配置传 reasoning_effort。
    const sent = stub.requests[0];
    expect(sent?.authorization).toBe(`Bearer ${API_KEY}`);
    const body = JSON.parse(sent?.body ?? "{}") as Record<string, unknown>;
    expect(body["model"]).toBe("stub-model");
    expect(body["stream"]).toBe(true);
    expect("temperature" in body).toBe(false);
    expect(body["reasoning_effort"]).toBe("medium");
    expect(body["seed"]).toBe(7);
  });

  it("reasoningEffort 为 default 时省略 reasoning_effort；上游 400 明确拒收 reasoning_effort 时自动回退重试一次", async () => {
    const defaultStub = await startStub((res) => {
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.write(contentDelta("ok"));
      res.write("data: [DONE]\n\n");
      res.end();
    });
    await collect(configFor(defaultStub, { reasoningEffort: "default" }));
    const defaultBody = JSON.parse(defaultStub.requests[0]?.body ?? "{}") as Record<string, unknown>;
    expect("reasoning_effort" in defaultBody).toBe(false);
    expect("temperature" in defaultBody).toBe(false);

    let attempt = 0;
    const fallbackStub = await startStub((res) => {
      attempt += 1;
      if (attempt === 1) {
        res.writeHead(400, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: { message: "Unrecognized request argument: reasoning_effort" } }));
        return;
      }
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.write(contentDelta("fallback-ok"));
      res.write("data: [DONE]\n\n");
      res.end();
    });
    const events = await collect(configFor(fallbackStub, { reasoningEffort: "high" }));
    const content = events
      .filter((event): event is Extract<UpstreamEvent, { kind: "content" }> => event.kind === "content")
      .map((event) => event.delta)
      .join("");
    expect(content).toBe("fallback-ok");
    expect(fallbackStub.requests).toHaveLength(2);
    expect(JSON.parse(fallbackStub.requests[0]?.body ?? "{}")["reasoning_effort"]).toBe("high");
    expect("reasoning_effort" in JSON.parse(fallbackStub.requests[1]?.body ?? "{}")).toBe(false);
  });

  it("非 2xx 转 llm_upstream，且出网文案与明细都不含 Key", async () => {
    const stub = await startStub((res) => {
      res.writeHead(401, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: { message: `invalid key ${API_KEY} at http://10.0.0.5/v1` } }));
    });

    const error = await collect(configFor(stub)).then(
      () => undefined,
      (caught: unknown) => caught,
    );
    expect(error).toBeInstanceOf(LlmError);
    const llmError = error as LlmError;
    expect(llmError.code).toBe("llm_upstream");
    expect(llmError.message).toContain("401");
    expect(llmError.message).not.toContain(API_KEY);
    expect(llmError.detail ?? "").not.toContain(API_KEY);
  });

  it("超过 LLM_TIMEOUT_MS 未完成 → llm_timeout（真超时路径，不等 60 秒）", async () => {
    const stub = await startStub((res) => {
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.write(contentDelta('{"type":"section",'));
      // 故意不 end：模拟上游卡死。
    });

    const error = await collect(configFor(stub, { timeoutMs: 120 })).then(
      () => undefined,
      (caught: unknown) => caught,
    );
    expect(error).toBeInstanceOf(LlmError);
    expect((error as LlmError).code).toBe("llm_timeout");
    expect((error as LlmError).retryable).toBe(true);
  });

  it("流式空闲超时按收块重置：持续输出超过 idleTimeoutMs 仍可完成，中途静默超过 idleTimeoutMs 及时中止", async () => {
    const aliveStub = await startStub((res) => {
      res.writeHead(200, { "content-type": "text/event-stream" });
      const parts = ["a", "b", "c", "d", "e"];
      let index = 0;
      const interval = setInterval(() => {
        if (index < parts.length) {
          res.write(contentDelta(parts[index] ?? ""));
          index += 1;
          return;
        }
        clearInterval(interval);
        res.write("data: [DONE]\n\n");
        res.end();
      }, 45);
      res.on("close", () => clearInterval(interval));
    });

    // 总时长 ~270ms > idleTimeoutMs(140ms)，但每 45ms 持续出块，必须顺利跑完。
    const events = await collect(configFor(aliveStub, { idleTimeoutMs: 140, timeoutMs: 1_000 }));
    const content = events
      .filter((event): event is Extract<UpstreamEvent, { kind: "content" }> => event.kind === "content")
      .map((event) => event.delta)
      .join("");
    expect(content).toBe("abcde");

    const stalledStub = await startStub((res) => {
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.write(contentDelta("partial"));
      // 发完首块后彻底静默，不应等到总超时 timeoutMs(1000ms)
    });

    const startedAt = Date.now();
    const error = await collect(configFor(stalledStub, { idleTimeoutMs: 110, timeoutMs: 1_500 })).then(
      () => undefined,
      (caught: unknown) => caught,
    );
    const elapsed = Date.now() - startedAt;
    expect(error).toBeInstanceOf(LlmError);
    expect((error as LlmError).code).toBe("llm_timeout");
    expect((error as LlmError).retryable).toBe(true);
    expect((error as LlmError).detail).toContain("idle timeout");
    expect(elapsed).toBeLessThan(900);
  });

  it("非 2xx 错误响应正文卡死被空闲计时器中止时，准确报 llm_timeout 而非误报 llm_upstream", async () => {
    const stalledErrStub = await startStub((res) => {
      res.writeHead(502, { "content-type": "application/json" });
      res.write('{"error":');
      // 故意不 end，模拟非 2xx 错误体读取中途卡死
    });

    const error = await collect(configFor(stalledErrStub, { idleTimeoutMs: 110, timeoutMs: 1_500 })).then(
      () => undefined,
      (caught: unknown) => caught,
    );
    expect(error).toBeInstanceOf(LlmError);
    expect((error as LlmError).code).toBe("llm_timeout");
    expect((error as LlmError).detail).toContain("idle timeout");
  });

  it("外部 AbortSignal 取消 → llm_cancelled，不可重试", async () => {
    const stub = await startStub((res) => {
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.write(contentDelta('{"type":"section",'));
    });

    const controller = new AbortController();
    const config = configFor(stub);
    const task = (async () => {
      for await (const _event of streamChatCompletion(config, [{ role: "user", content: "hi" }], {
        signal: controller.signal,
      })) {
        controller.abort();
      }
    })();

    const error = await task.then(
      () => undefined,
      (caught: unknown) => caught,
    );
    expect(error).toBeInstanceOf(LlmError);
    expect((error as LlmError).code).toBe("llm_cancelled");
    expect((error as LlmError).retryable).toBe(false);
  });

  it("上游吐坏帧 → llm_upstream，不静默跳过", async () => {
    const stub = await startStub((res) => {
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.write("data: {not json}\n\n");
      res.end();
    });

    const error = await collect(configFor(stub)).then(
      () => undefined,
      (caught: unknown) => caught,
    );
    expect(error).toBeInstanceOf(LlmError);
    expect((error as LlmError).code).toBe("llm_upstream");
  });

  it("finish_reason=length → 明确报截断，不把半份卷子当成功", async () => {
    const stub = await startStub((res) => {
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.write(contentDelta('{"type":"section","id":"sec1","title":"半截'));
      res.write(sseFrame({ choices: [{ delta: {}, finish_reason: "length" }] }));
      res.end();
    });

    const error = await collect(configFor(stub)).then(
      () => undefined,
      (caught: unknown) => caught,
    );
    expect(error).toBeInstanceOf(LlmError);
    expect((error as LlmError).code).toBe("llm_invalid_output");
    expect((error as LlmError).message).toContain("被截断");
  });

  it("finish_reason=stop 正常收尾", async () => {
    const stub = await startStub((res) => {
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.write(contentDelta("ok"));
      res.write(sseFrame({ choices: [{ delta: {}, finish_reason: "stop" }] }));
      res.end();
    });

    const events = await collect(configFor(stub));
    const content = events
      .filter((event): event is Extract<UpstreamEvent, { kind: "content" }> => event.kind === "content")
      .map((event) => event.delta)
      .join("");
    expect(content).toBe("ok");
  });
});

describe("listUpstreamModels", () => {
  it("按 OpenAI 兼容 /models 拉取并去重排序，正确附带 Bearer Key", async () => {
    const stub = await startStub((res, req) => {
      if (req.url !== "/v1/models" || req.method !== "GET") {
        res.writeHead(404);
        res.end();
        return;
      }
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          object: "list",
          data: [
            { id: "deepseek-reasoner" },
            { id: "deepseek-chat" },
            { id: "deepseek-chat" },
            { id: "  " },
          ],
        }),
      );
    });

    expect(modelsListUrl("https://api.deepseek.com/v1/")).toBe("https://api.deepseek.com/v1/models");
    const models = await listUpstreamModels({ baseUrl: stub.baseUrl, apiKey: API_KEY });
    expect(models).toEqual(["deepseek-chat", "deepseek-reasoner"]);
    expect(stub.requests[0]?.authorization).toBe(`Bearer ${API_KEY}`);
  });

  it("401/403 映射为 llm_config 认证提示且不泄漏 Key", async () => {
    const stub = await startStub((res) => {
      res.writeHead(401, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: { message: `bad key ${API_KEY}` } }));
    });
    const error = await listUpstreamModels({ baseUrl: stub.baseUrl, apiKey: API_KEY }).catch(
      (caught: unknown) => caught,
    );
    expect(error).toBeInstanceOf(LlmError);
    expect((error as LlmError).code).toBe("llm_config");
    expect((error as LlmError).message).toContain("认证失败");
    expect((error as LlmError).message).not.toContain(API_KEY);
    expect((error as LlmError).detail).not.toContain(API_KEY);
  });

  it("404 明确提示端点未提供 /models，支持手动输入", async () => {
    const stub = await startStub((res) => {
      res.writeHead(404);
      res.end("not found");
    });
    const error = await listUpstreamModels({ baseUrl: stub.baseUrl, apiKey: API_KEY }).catch(
      (caught: unknown) => caught,
    );
    expect(error).toBeInstanceOf(LlmError);
    expect((error as LlmError).code).toBe("llm_upstream");
    expect((error as LlmError).message).toContain("/models");
  });
});
