/**
 * OpenAI 兼容 `/chat/completions` 客户端（零依赖，只用手工 SSE 解析）。
 *
 * 为什么不用 SDK：SDK 的流式事件抽象会吞掉「上游到底发了什么」的证据，而这个项目
 * 的关键需求恰好是「把 delta 原文按字节流转发、落盘、可重放」。自己解析三层结构
 * （HTTP 字节流 → NDJSON 行 → SSE 帧）才可能在任意切点上做对。
 *
 * 本文件只做「上游 → 事件」的翻译，不碰语义（NDJSON 校验在 generate.ts）。
 */

import type { LlmReasoningEffort } from "@intentform/schema";

import { DEFAULT_IDLE_TIMEOUT_MS, type LlmRuntimeConfig } from "./config.ts";
import { LlmError, redactSecrets, truncate } from "./errors.ts";
import { asRecord, readArray, readString, tryParseJson } from "./json.ts";
import { LineSplitter } from "./line-splitter.ts";
import { parseUpstreamUsage } from "./usage.ts";

export interface ChatMessage {
  readonly role: "system" | "user" | "assistant";
  readonly content: string;
}

export interface TokenUsage {
  readonly promptTokens: number;
  readonly completionTokens: number;
  /** 推理 token 数；已包含在 completionTokens 中，不重复加到总量。 */
  readonly reasoningTokens?: number;
  /** 命中缓存的 prompt token 数；已包含在 promptTokens 中，不重复加到总量。 */
  readonly cachedTokens?: number;
}

/** 上游事件：`thinking` 与 `field` 的分流就发生在这一层，不是靠猜 payload。 */
export type UpstreamEvent =
  | { readonly kind: "reasoning"; readonly delta: string }
  | { readonly kind: "content"; readonly delta: string }
  | { readonly kind: "usage"; readonly usage: TokenUsage };

export interface FetchInit {
  readonly method: string;
  readonly headers: Record<string, string>;
  readonly body: string;
  readonly signal: AbortSignal;
}

export type FetchLike = (url: string, init: FetchInit) => Promise<Response>;

export interface ProviderConfig {
  readonly baseUrl: string;
  readonly apiKey: string;
  readonly model: string;
  /** 整条流的最长总存活时间（含首包）。 */
  readonly timeoutMs: number;
  /** 相邻两次收到上游数据块之间的最大静默时长；缺省取 `Math.min(DEFAULT_IDLE_TIMEOUT_MS, timeoutMs)`。 */
  readonly idleTimeoutMs?: number;
  readonly maxTokens: number;
  /** 推理强度；`default` 或省略时请求体不带 `reasoning_effort`。 */
  readonly reasoningEffort?: LlmReasoningEffort;
  readonly disableThinking?: boolean;
  /** DeepSeek 支持 `seed`；其它兼容实现可能不认，null 表示不发送。 */
  readonly seed: number | null;
  readonly fetchImpl?: FetchLike;
}

export function providerConfigOf(
  config: LlmRuntimeConfig,
  fetchImpl: FetchLike | undefined,
): ProviderConfig {
  if (config.apiKey === null) {
    throw new LlmError("llm_config", `${config.mode} 模式需要 LLM_API_KEY`, {
      detail: "apiKey is null",
    });
  }
  return {
    baseUrl: config.baseUrl,
    apiKey: config.apiKey,
    model: config.model,
    timeoutMs: config.timeoutMs,
    idleTimeoutMs: config.idleTimeoutMs,
    maxTokens: config.maxTokens,
    reasoningEffort: config.reasoningEffort,
    seed: config.seed,
    ...(fetchImpl === undefined ? {} : { fetchImpl }),
  };
}

export interface StreamChatOptions {
  readonly signal?: AbortSignal;
}

const defaultFetch: FetchLike = (url, init) => fetch(url, { ...init, redirect: "error" });

/** `baseUrl` 允许带或不带结尾斜杠，也允许已经写到 `/v1`。 */
export function chatCompletionsUrl(baseUrl: string): string {
  const trimmed = baseUrl.replace(/\/+$/, "");
  return `${trimmed}/chat/completions`;
}

/** OpenAI 兼容模型列表端点：`${baseUrl}/models`。 */
export function modelsListUrl(baseUrl: string): string {
  const trimmed = baseUrl.replace(/\/+$/, "");
  return `${trimmed}/models`;
}

export interface ModelsFetchInit {
  readonly method: "GET";
  readonly headers: Record<string, string>;
  readonly signal: AbortSignal;
}

export type ModelsFetchLike = (url: string, init: ModelsFetchInit) => Promise<Response>;

export interface ListUpstreamModelsOptions {
  readonly baseUrl: string;
  readonly apiKey?: string | null;
  readonly timeoutMs?: number;
  readonly signal?: AbortSignal;
  readonly fetchImpl?: ModelsFetchLike;
}

const DEFAULT_MODELS_TIMEOUT_MS = 8_000;
const MAX_MODELS_RESPONSE_BYTES = 512 * 1024;
const MAX_MODEL_ID_CHARS = 120;
const MAX_MODELS_COUNT = 200;

const defaultModelsFetch: ModelsFetchLike = (url, init) =>
  fetch(url, { ...init, redirect: "error" });

async function readCappedText(response: Response, maxBytes: number): Promise<string> {
  const body = response.body;
  if (body === null) return "";
  const reader = body.getReader();
  const decoder = new TextDecoder("utf-8");
  let bytesRead = 0;
  let text = "";
  try {
    for (;;) {
      const step = await reader.read();
      if (step.done) break;
      if (step.value === undefined) continue;
      bytesRead += step.value.byteLength;
      if (bytesRead > maxBytes) {
        throw new LlmError("llm_invalid_output", "模型列表响应过大，请手动输入模型名", {
          detail: `models response exceeded ${String(maxBytes)} bytes`,
        });
      }
      text += decoder.decode(step.value, { stream: true });
    }
    text += decoder.decode();
    return text;
  } finally {
    try {
      await reader.cancel();
    } catch {
      // 响应流已结束时忽略取消错误。
    }
  }
}

/** 从 OpenAI 兼容 `/models` 响应体提取去重排序后的模型 id 列表（兼容 `{ data: [{ id }] }` 与 `{ models: [{ id | name }] }`）。 */
export function parseUpstreamModelsPayload(payload: unknown): readonly string[] {
  const record = asRecord(payload);
  if (record === undefined) {
    throw new LlmError("llm_invalid_output", "上游 /models 响应不是 JSON 对象，请手动输入模型名", {
      detail: "models payload is not an object",
    });
  }
  const entries = readArray(record, "data") ?? readArray(record, "models");
  if (entries === undefined) {
    throw new LlmError("llm_invalid_output", "上游 /models 响应缺少 data 数组，请手动输入模型名", {
      detail: "models payload missing data/models array",
    });
  }
  const seen = new Set<string>();
  const models: string[] = [];
  for (const entry of entries) {
    if (models.length >= MAX_MODELS_COUNT) break;
    let candidate: string | undefined;
    if (typeof entry === "string") {
      candidate = entry;
    } else {
      const item = asRecord(entry);
      candidate = item === undefined ? undefined : (readString(item, "id") ?? readString(item, "name"));
    }
    if (candidate === undefined) continue;
    const trimmed = candidate.trim();
    if (trimmed === "" || trimmed.length > MAX_MODEL_ID_CHARS || seen.has(trimmed)) continue;
    seen.add(trimmed);
    models.push(trimmed);
  }
  return models.sort((left, right) => left.localeCompare(right));
}

/**
 * 拉取上游 OpenAI 兼容 `/models` 列表。
 * 严格限制重定向（`redirect: "error"`）、8 秒超时与 512 KiB 响应体上限；所有日志与错误文案不泄漏 Key。
 */
export async function listUpstreamModels(
  options: ListUpstreamModelsOptions,
): Promise<readonly string[]> {
  const fetchImpl: ModelsFetchLike = options.fetchImpl ?? defaultModelsFetch;
  const timeoutMs = options.timeoutMs ?? DEFAULT_MODELS_TIMEOUT_MS;
  const external = options.signal;
  if (external?.aborted === true) {
    throw new LlmError("llm_cancelled", "拉取模型列表已取消", { detail: "signal already aborted" });
  }

  const controller = new AbortController();
  const state: AbortState = { timedOut: false, cancelled: false };
  const onExternalAbort = (): void => {
    state.cancelled = true;
    controller.abort();
  };
  external?.addEventListener("abort", onExternalAbort, { once: true });
  const timer = setTimeout(() => {
    state.timedOut = "total";
    controller.abort();
  }, timeoutMs);

  const cleanup = (): void => {
    clearTimeout(timer);
    external?.removeEventListener("abort", onExternalAbort);
  };

  const trimmedKey = options.apiKey?.trim() ?? "";
  const headers: Record<string, string> = {
    accept: "application/json",
    ...(trimmedKey === "" ? {} : { authorization: `Bearer ${trimmedKey}` }),
  };

  let response: Response;
  try {
    response = await fetchImpl(modelsListUrl(options.baseUrl), {
      method: "GET",
      headers,
      signal: controller.signal,
    });
  } catch (error) {
    cleanup();
    if (state.timedOut !== false) {
      throw new LlmError("llm_timeout", "拉取模型列表超时，请稍后重试或手动输入模型名", {
        detail: `models timeout after ${String(timeoutMs)}ms`,
        cause: error,
      });
    }
    if (state.cancelled) {
      throw new LlmError("llm_cancelled", "拉取模型列表已取消", { detail: "aborted by caller", cause: error });
    }
    const rawMsg = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
    throw new LlmError("llm_upstream", "无法连接模型端点，请检查网络或端点地址", {
      detail: redactSecrets(truncate(rawMsg, 400), trimmedKey === "" ? [] : [trimmedKey]),
      cause: error,
    });
  }

  if (!response.ok) {
    const snippet = await readSnippet(response);
    cleanup();
    const detail = `status=${String(response.status)} body=${redactSecrets(snippet, trimmedKey === "" ? [] : [trimmedKey])}`;
    if (response.status === 401 || response.status === 403) {
      throw new LlmError("llm_config", "上游认证失败，请填写有效的 API Key 后重试", { detail });
    }
    if (response.status === 404) {
      throw new LlmError("llm_upstream", "该端点未提供 /models 模型列表接口，请手动输入模型名", { detail });
    }
    throw new LlmError("llm_upstream", `拉取模型列表失败（HTTP ${String(response.status)}）`, { detail });
  }

  let rawText: string;
  try {
    rawText = await readCappedText(response, MAX_MODELS_RESPONSE_BYTES);
  } catch (error) {
    cleanup();
    if (error instanceof LlmError) throw error;
    throw new LlmError("llm_upstream", "读取模型列表响应中断，请重试", {
      detail: redactSecrets(truncate(String(error), 400), trimmedKey === "" ? [] : [trimmedKey]),
      cause: error,
    });
  } finally {
    cleanup();
  }

  const parsed = tryParseJson(rawText);
  if (!parsed.ok) {
    throw new LlmError("llm_invalid_output", "上游 /models 返回的不是合法 JSON，请手动输入模型名", {
      detail: `invalid models JSON: ${truncate(rawText, 200)}`,
    });
  }
  return parseUpstreamModelsPayload(parsed.value);
}

function disablesThinking(config: Pick<ProviderConfig, "model" | "reasoningEffort" | "disableThinking"> & { readonly baseUrl?: string }): boolean {
  return config.disableThinking === true && config.reasoningEffort === "low" && config.model === "deepseek-flash" &&
    /^https:\/\/api\.deepseek\.com(?:\/v1)?\/?$/iu.test(config.baseUrl ?? "");
}

export function buildChatRequestBody(
  config: Pick<ProviderConfig, "model" | "maxTokens" | "reasoningEffort" | "seed" | "disableThinking"> & { readonly baseUrl?: string },
  messages: readonly ChatMessage[],
): Record<string, unknown> {
  const effort = config.reasoningEffort;
  const disable = disablesThinking(config);
  return {
    model: config.model,
    messages: messages.map((message) => ({ role: message.role, content: message.content })),
    stream: true,
    stream_options: { include_usage: true },
    max_tokens: config.maxTokens,
    ...(disable ? { thinking: { type: "disabled" } }
      : effort !== undefined && effort !== "default" ? { reasoning_effort: effort } : {}),
    ...(config.seed === null ? {} : { seed: config.seed }),
  };
}

function isUnsupportedReasoningEffortResponse(status: number, snippet: string): boolean {
  return status === 400 && /reasoning[_ -]?effort/iu.test(snippet);
}

type ParsedFrame =
  | { readonly kind: "done" }
  | { readonly kind: "empty" }
  | { readonly kind: "events"; readonly events: readonly UpstreamEvent[] };

/**
 * 解析一个 SSE 帧的 `data` 负载。
 *
 * `[DONE]` 之外的一切都必须是 JSON；解析不出来就判上游故障（`llm_upstream`），
 * 而不是当成空帧跳过 —— 静默跳过会让「流被截断」表现为「模型少生成了几题」，极难排查。
 */
export function parseUpstreamFrame(payload: string): ParsedFrame {
  const trimmed = payload.trim();
  if (trimmed === "") return { kind: "empty" };
  if (trimmed === "[DONE]") return { kind: "done" };

  const parsed = tryParseJson(trimmed);
  if (!parsed.ok) {
    throw new LlmError("llm_upstream", "上游返回了无法解析的数据帧，请重试", {
      detail: `invalid JSON frame: ${truncate(trimmed, 400)}`,
    });
  }
  const record = asRecord(parsed.value);
  if (record === undefined) {
    throw new LlmError("llm_upstream", "上游返回了非对象数据帧，请重试", {
      detail: `non-object frame: ${truncate(trimmed, 400)}`,
    });
  }

  const upstreamError = asRecord(record["error"]);
  if (upstreamError !== undefined) {
    const upstreamMessage = readString(upstreamError, "message") ?? "unknown";
    throw new LlmError("llm_upstream", "上游模型返回错误，请稍后重试", {
      detail: `upstream error: ${truncate(upstreamMessage, 400)}`,
    });
  }

  const events: UpstreamEvent[] = [];
  const choices = readArray(record, "choices");
  const firstChoice = choices === undefined ? undefined : asRecord(choices[0]);

  // `finish_reason: "length"` 表示上游在 max_tokens 处截断了输出。以前这里不读它，
  // 半份卷子会被当成「模型只出了 14 题」静默落库：2026-11-04 有一份要求 150 分的
  // 高三卷因此只存下 14 题 / 73 分，最后一道题的公式还断在 `\begin{cases}` 中间。
  // 截断是失败，不是少生成一点——明确报错，让教师重试或调高 `LLM_MAX_TOKENS`。
  const finishReason = firstChoice === undefined ? undefined : readString(firstChoice, "finish_reason");
  if (finishReason === "length") {
    throw new LlmError(
      "llm_invalid_output",
      "模型输出达到长度上限，内容被截断；请重试，或调高 LLM_MAX_TOKENS 后再生成",
      { detail: "upstream finish_reason=length (max_tokens reached)" },
    );
  }

  const delta = firstChoice === undefined ? undefined : asRecord(firstChoice["delta"]);
  if (delta !== undefined) {
    const reasoning = readString(delta, "reasoning_content") ?? readString(delta, "reasoning");
    if (reasoning !== undefined && reasoning !== "") {
      events.push({ kind: "reasoning", delta: reasoning });
    }
    const content = readString(delta, "content");
    if (content !== undefined && content !== "") {
      events.push({ kind: "content", delta: content });
    }
  }

  const usage = parseUpstreamUsage(record["usage"]);
  if (usage !== undefined) {
    events.push({ kind: "usage", usage });
  }

  return events.length === 0 ? { kind: "empty" } : { kind: "events", events };
}

function isLengthTruncation(error: unknown): error is LlmError {
  return (
    error instanceof LlmError &&
    error.code === "llm_invalid_output" &&
    error.detail?.includes("finish_reason=length") === true
  );
}

function parseFrameUsage(payload: string): TokenUsage | undefined {
  const parsed = tryParseJson(payload.trim());
  if (!parsed.ok) return undefined;
  const record = asRecord(parsed.value);
  return record === undefined ? undefined : parseUpstreamUsage(record["usage"]);
}

/** 把上游 SSE 行组装成帧：`data:` 可以多行，空行分发，注释行（心跳）忽略。 */
class SseFrameCollector {
  #data: string[] = [];
  readonly #onFrame: (payload: string) => void;

  constructor(onFrame: (payload: string) => void) {
    this.#onFrame = onFrame;
  }

  push(line: string): void {
    if (line === "") {
      this.dispatch();
      return;
    }
    if (line.startsWith(":")) return;
    const colon = line.indexOf(":");
    const field = colon === -1 ? line : line.slice(0, colon);
    let value = colon === -1 ? "" : line.slice(colon + 1);
    if (value.startsWith(" ")) value = value.slice(1);
    if (field === "data") this.#data.push(value);
  }

  dispatch(): void {
    if (this.#data.length === 0) return;
    const payload = this.#data.join("\n");
    this.#data = [];
    this.#onFrame(payload);
  }
}

interface AbortState {
  timedOut: false | "idle" | "total";
  cancelled: boolean;
}

/**
 * 流式请求上游。产出 `UpstreamEvent`，异常一律是 `LlmError`
 * （SWR 搬到别的库会丢掉 `code`，所以这里不 try/catch 成泛化 Error）。
 */
export async function* streamChatCompletion(
  config: ProviderConfig,
  messages: readonly ChatMessage[],
  options: StreamChatOptions = {},
): AsyncGenerator<UpstreamEvent, void, undefined> {
  const fetchImpl: FetchLike = config.fetchImpl ?? defaultFetch;
  const external = options.signal;
  if (external?.aborted === true) {
    throw new LlmError("llm_cancelled", "生成已被取消", { detail: "signal already aborted" });
  }

  const controller = new AbortController();
  const state: AbortState = { timedOut: false, cancelled: false };
  const markTimeout = (reason: "idle" | "total"): void => {
    if (state.timedOut !== false || state.cancelled) return;
    state.timedOut = reason;
    controller.abort();
  };
  const onExternalAbort = (): void => {
    if (state.timedOut !== false || state.cancelled) return;
    state.cancelled = true;
    controller.abort();
  };
  external?.addEventListener("abort", onExternalAbort, { once: true });

  const effectiveIdleTimeoutMs = Math.min(
    config.idleTimeoutMs ?? DEFAULT_IDLE_TIMEOUT_MS,
    config.timeoutMs,
  );
  const useIdleTimer = effectiveIdleTimeoutMs < config.timeoutMs;
  let idleTimer: ReturnType<typeof setTimeout> | undefined;
  const armIdleTimer = (): void => {
    if (!useIdleTimer || state.timedOut !== false || state.cancelled) return;
    if (idleTimer !== undefined) clearTimeout(idleTimer);
    idleTimer = setTimeout(() => {
      markTimeout("idle");
    }, effectiveIdleTimeoutMs);
  };
  const totalTimer = setTimeout(() => {
    markTimeout("total");
  }, config.timeoutMs);
  armIdleTimer();

  const cleanup = (): void => {
    clearTimeout(totalTimer);
    if (idleTimer !== undefined) {
      clearTimeout(idleTimer);
      idleTimer = undefined;
    }
    external?.removeEventListener("abort", onExternalAbort);
  };

  const throwIfAborted = (): void => {
    if (state.timedOut !== false || state.cancelled) {
      throw toUpstreamError(
        new Error("stream aborted"),
        state,
        config.timeoutMs,
        effectiveIdleTimeoutMs,
        config.apiKey,
      );
    }
  };

  const sendChatRequest = (requestConfig: ProviderConfig): Promise<Response> =>
    fetchImpl(chatCompletionsUrl(requestConfig.baseUrl), {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "text/event-stream",
        authorization: `Bearer ${requestConfig.apiKey}`,
      },
      body: JSON.stringify(buildChatRequestBody(requestConfig, messages)),
      signal: controller.signal,
    });

  try {
    let response: Response;
    try {
      response = await sendChatRequest(config);
      armIdleTimer();
    } catch (error) {
      throw toUpstreamError(error, state, config.timeoutMs, effectiveIdleTimeoutMs, config.apiKey);
    }

    if (!response.ok) {
      const snippet = await readSnippet(response);
      throwIfAborted();
      // 兼容不支持 `reasoning_effort` 的传统上游：仅在 HTTP 400 明确提及该参数时自动省略并重试一次。
      if (
        !disablesThinking(config) &&
        config.reasoningEffort !== undefined &&
        config.reasoningEffort !== "default" &&
        isUnsupportedReasoningEffortResponse(response.status, snippet)
      ) {
        try {
          armIdleTimer();
          response = await sendChatRequest({ ...config, reasoningEffort: "default" });
          armIdleTimer();
        } catch (error) {
          throw toUpstreamError(error, state, config.timeoutMs, effectiveIdleTimeoutMs, config.apiKey);
        }
        if (!response.ok) {
          const retrySnippet = await readSnippet(response);
          throwIfAborted();
          throw new LlmError("llm_upstream", `上游模型返回 HTTP ${String(response.status)}，请稍后重试`, {
            detail: `status=${String(response.status)} body=${redactSecrets(retrySnippet, [config.apiKey])}`,
          });
        }
      } else {
        throw new LlmError("llm_upstream", `上游模型返回 HTTP ${String(response.status)}，请稍后重试`, {
          detail: `status=${String(response.status)} body=${redactSecrets(snippet, [config.apiKey])}`,
        });
      }
    }

    const body = response.body;
    if (body === null) {
      throw new LlmError("llm_upstream", "上游响应没有响应体", { detail: "empty body" });
    }

    const reader = body.getReader();
    const cancelRead = () => { void reader.cancel().catch(() => undefined); };
    controller.signal.addEventListener("abort", cancelRead, { once: true });
    let drainTimer: ReturnType<typeof setTimeout> | undefined;
    const splitter = new LineSplitter({ keepEmptyLines: true });
    const pending: UpstreamEvent[] = [];
    let stopReading = false;
    let pendingFrameError: LlmError | undefined;
    let truncationError: LlmError | undefined;
    const collector = new SseFrameCollector((payload: string) => {
      if (pendingFrameError !== undefined) return;
      if (truncationError !== undefined) {
        if (stopReading) return;
        const trimmed = payload.trim();
        if (trimmed === "") return;
        if (trimmed === "[DONE]") {
          stopReading = true;
          return;
        }
        const parsed = tryParseJson(trimmed);
        const record = parsed.ok ? asRecord(parsed.value) : undefined;
        if (record === undefined || asRecord(record["error"]) !== undefined) {
          stopReading = true;
          return;
        }
        const usage = parseUpstreamUsage(record["usage"]);
        if (usage !== undefined) pending.push({ kind: "usage", usage });
        return;
      }
      try {
        const frame = parseUpstreamFrame(payload);
        if (frame.kind === "done") {
          stopReading = true;
          return;
        }
        if (frame.kind === "events") {
          for (const event of frame.events) pending.push(event);
        }
      } catch (error) {
        if (isLengthTruncation(error)) {
          truncationError = error;
          // 最多再等一秒接收结算帧，避免心跳占满整次出题的超时预算。
          drainTimer = setTimeout(cancelRead, 1000);
          const usage = parseFrameUsage(payload);
          if (usage !== undefined) pending.push({ kind: "usage", usage });
          return;
        }
        if (error instanceof LlmError) {
          pendingFrameError = error;
          return;
        }
        throw error;
      }
    });

    try {
      for (;;) {
        if (controller.signal.aborted) throw new Error("stream aborted");
        const step = await reader.read();
        if (controller.signal.aborted) throw new Error("stream aborted");
        if (step.done) {
          for (const line of splitter.flush()) collector.push(line);
          collector.dispatch();
        } else if (step.value !== undefined) {
          if (step.value.byteLength > 0) armIdleTimer();
          for (const line of splitter.push(step.value)) collector.push(line);
        }
        for (const event of pending) yield event;
        pending.length = 0;
        if (pendingFrameError !== undefined) throw pendingFrameError;
        if (truncationError !== undefined && (stopReading || step.done)) throw truncationError;
        if (step.done || stopReading) break;
      }
    } catch (error) {
      if (truncationError !== undefined && state.timedOut === false && !state.cancelled) {
        throw truncationError;
      }
      throw toUpstreamError(error, state, config.timeoutMs, effectiveIdleTimeoutMs, config.apiKey);
    } finally {
      clearTimeout(drainTimer);
      controller.signal.removeEventListener("abort", cancelRead);
      cancelRead();
    }
  } finally {
    cleanup();
  }
}

async function readSnippet(response: Response): Promise<string> {
  try {
    return redactSecrets(truncate(await response.text(), 800), []);
  } catch {
    return "";
  }
}

function toUpstreamError(
  error: unknown,
  state: AbortState,
  timeoutMs: number,
  idleTimeoutMs: number,
  apiKey: string,
): LlmError {
  if (error instanceof LlmError) return error;
  if (state.timedOut === "idle") {
    return new LlmError(
      "llm_timeout",
      `上游模型连续 ${String(idleTimeoutMs)} 毫秒未返回新内容，已中止流式请求，请重试`,
      { detail: `idle timeout after ${String(idleTimeoutMs)}ms`, cause: error },
    );
  }
  if (state.timedOut === "total") {
    return new LlmError(
      "llm_timeout",
      `上游模型在 ${String(timeoutMs)} 毫秒内没有返回完整结果，请重试`,
      { detail: `total timeout after ${String(timeoutMs)}ms`, cause: error },
    );
  }
  if (state.cancelled) {
    return new LlmError("llm_cancelled", "生成已被取消", { detail: "aborted by caller", cause: error });
  }
  const message = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  return new LlmError("llm_upstream", "与上游模型的连接中断，请重试", {
    detail: redactSecrets(truncate(message, 800), [apiKey]),
    cause: error,
  });
}
