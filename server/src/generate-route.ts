/**
 * `POST /api/generate` 的 HTTP 边界。
 *
 * 这一层只做四件事，别的一律推给 `@intentform/llm`：
 *   1. 读请求体（有上限）+ 校验 `{ requirement: string }`；
 *   2. 决定「能不能开始一个 SSE 响应」——一旦 `writeHead(200)` 发出去，
 *      422/500 之类的状态码就再也发不了了，所以请求校验必须在写头之前完成；
 *   3. 把 `SseEventBody` 流接到 `SseEventWriter`（挂 seq / 心跳 / 终态唯一）；
 *   4. 客户端断开时 abort 上游，别让 fetch 空转到超时。
 *
 * 纪律：
 * - 错误响应**永远**是 `{ ok: false, error: <机器可读码> }`，不含上游报文；
 * - `error.message` 只来自 `toErrorEventBody()`，它已经过滤掉 Key / 内网 URL；
 * - 探索性日志走注入的 logger，且带 secrets 打码。
 */

import { createPaperHistory } from "./paper-history.ts";
import { requireTeacher } from "./auth.ts";
import { checkCsrf } from "./csrf.ts";
import { sendApiError, type RouteContext } from "./http.ts";
import type { IncomingMessage, ServerResponse } from "node:http";

import {
  SseEventWriter,
  generateForm,
  promptMajor,
  requiresUpstreamCredentials,
  resolveLlmRuntimeConfig,
  silentLogger,
  writeGeneration,
} from "@intentform/llm";
import type { LlmLogger, LlmMode, LlmRuntimeConfig } from "@intentform/llm";
import {
  CLARIFICATIONS_MAX,
  CLARIFY_ANSWER_MAX_CHARS,
  CLARIFY_SLOTS,
  LIMITS,
  inferFormKind,
  clarificationSchema,
  parseBlueprint,
  type FormBlueprint,
  composeRequirement,
  describeClarifications,
  formKindSchema,
  type Clarification,
  type FormKind,
} from "@intentform/schema";

/** 请求体上限：4000 字需求 + 40 题满配中文逐题蓝图序列化（实测 ~83–140 KiB），256 KiB 足以容纳合法请求且拦住恶意大包。 */
export const MAX_REQUEST_BYTES = 256 * 1024;

export const GENERATE_PATH = "/api/generate";

export interface GenerateRouteOptions {
  /** 付费模式必须接入真实教师库和同源检查，未提供时拒绝生成。 */
  readonly paidAccess?: Pick<RouteContext, "db" | "env">;
  readonly env?: NodeJS.ProcessEnv;
  readonly llmMode?: LlmMode;
  readonly config?: LlmRuntimeConfig;
  /** 每次请求现取配置：网页切换模式后，下一条生成立即生效。 */
  readonly getConfig?: () => LlmRuntimeConfig;
  readonly logger?: LlmLogger;
  /** 心跳间隔（毫秒）；测试传 0 关闭。默认沿用契约的 15s。 */
  readonly heartbeatMs?: number;
}

export type BodyReadResult =
  | { readonly ok: true; readonly text: string }
  | { readonly ok: false; readonly status: number; readonly error: string; readonly message: string };

/** 带上限地读完请求体。超限立刻停止累积并标记 413。 */
export async function readRequestBody(
  req: IncomingMessage,
  maxBytes: number = MAX_REQUEST_BYTES,
): Promise<BodyReadResult> {
  const declared = req.headers["content-length"];
  const declaredBytes = typeof declared === "string" ? Number.parseInt(declared, 10) : Number.NaN;
  if (Number.isFinite(declaredBytes) && declaredBytes > maxBytes) {
    return {
      ok: false,
      status: 413,
      error: "payload_too_large",
      message: `请求体超过 ${String(maxBytes)} 字节上限`,
    };
  }

  const chunks: Buffer[] = [];
  let total = 0;
  try {
    for await (const chunk of req) {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as string | Uint8Array);
      total += buf.byteLength;
      if (total > maxBytes) {
        return {
          ok: false,
          status: 413,
          error: "payload_too_large",
          message: `请求体超过 ${String(maxBytes)} 字节上限`,
        };
      }
      chunks.push(buf);
    }
  } catch {
    return { ok: false, status: 400, error: "body_read_failed", message: "请求体读取失败" };
  }
  return { ok: true, text: Buffer.concat(chunks).toString("utf8") };
}

/** 校验通过的生成请求：原文、真正发给模型的串、时间线上那句澄清说明（R-05）。 */
export interface GenerateRequest {
  /** 教师输入的原文（去首尾空白后）。回放键认的是它拼上补充后的那一串。 */
  readonly requirement: string;
  /** 拼过「教师补充的约束」的串；没有补充时与 `requirement` **逐字节相同**。 */
  readonly composedRequirement: string;
  /** `澄清 N 项：…`；没有补充时是空串，生成器据此不发那条 `thinking`。 */
  readonly clarifyNote: string;
  /** 教师确认过的蓝图（R-06）；没有就是 `undefined`，生成器不发 plan 阶段。 */
  readonly blueprint?: FormBlueprint;
  /** 教师在生成页选择的表单类型；省略时由需求文本推断。 */
  readonly kind?: FormKind;
  /** P45 答案独立核对开关；缺省时不附带该字段以保持历史请求形态不变。 */
  readonly verifyAnswers?: boolean;
}

export type RequirementParseResult =
  | { readonly ok: true; readonly request: GenerateRequest }
  | { readonly ok: false; readonly status: number; readonly error: string; readonly message: string };

/**
 * 校验 `clarifications`（R-05）。缺省 = 空数组；形状不对一律 400。
 *
 * 这里不信前端：回答最终会拼进模型输入，长度与槽位都必须按契约卡死，
 * 否则「一个 200 字上限」会在这一层被绕过。
 */
function parseClarifications(value: unknown): readonly Clarification[] | null {
  if (value === undefined) return [];
  const result = clarificationSchema.array().max(CLARIFICATIONS_MAX).safeParse(value);
  return result.success ? result.data : null;
}

/** 解析 `{ requirement: string }`。空串、纯空白、超长都在这里挡住。 */
export function parseGenerateBody(text: string): RequirementParseResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text) as unknown;
  } catch {
    return { ok: false, status: 400, error: "invalid_json", message: "请求体不是合法 JSON" };
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    return { ok: false, status: 400, error: "invalid_requirement", message: "请求体必须是对象" };
  }
  const raw = (parsed as Record<string, unknown>)["requirement"];
  if (typeof raw !== "string") {
    return {
      ok: false,
      status: 400,
      error: "invalid_requirement",
      message: "requirement 必须是字符串",
    };
  }
  const requirement = raw.trim();
  if (requirement === "") {
    return { ok: false, status: 400, error: "invalid_requirement", message: "需求不能为空" };
  }
  const rawKind = (parsed as Record<string, unknown>)["kind"];
  const kindResult =
    rawKind === undefined ? { success: true as const, data: undefined } : formKindSchema.safeParse(rawKind);
  if (!kindResult.success) {
    return { ok: false, status: 400, error: "invalid_kind", message: "kind 必须是 quiz 或 survey" };
  }
  if (requirement.length > LIMITS.requirementMaxChars) {
    return {
      ok: false,
      status: 422,
      error: "requirement_too_long",
      message: `需求最多 ${String(LIMITS.requirementMaxChars)} 字，当前 ${String(requirement.length)} 字`,
    };
  }
  const clarifications = parseClarifications((parsed as Record<string, unknown>)["clarifications"]);
  if (clarifications === null) {
    return {
      ok: false,
      status: 400,
      error: "invalid_clarifications",
      message: `clarifications 形状不对：槽位必须是 ${CLARIFY_SLOTS.join("/")}，每条回答 1–${String(CLARIFY_ANSWER_MAX_CHARS)} 字`,
    };
  }
  const composedRequirement = composeRequirement(requirement, clarifications);
  // 补充也算需求：拼完超长就拒，而不是让模型收到一段超出约定的输入。
  if (composedRequirement.length > LIMITS.requirementMaxChars) {
    return {
      ok: false,
      status: 422,
      error: "requirement_too_long",
      message: `需求（含补充约束）最多 ${String(LIMITS.requirementMaxChars)} 字，当前 ${String(composedRequirement.length)} 字`,
    };
  }
  // 蓝图（R-06）：形状不合契约就 400，**不许静默丢掉**——丢掉等于两阶段退化成单阶段。
  const rawBlueprint = (parsed as Record<string, unknown>)["blueprint"];
  let blueprint: FormBlueprint | undefined;
  if (rawBlueprint !== undefined && rawBlueprint !== null) {
    const parsedBlueprint = parseBlueprint(rawBlueprint);
    if (!parsedBlueprint.ok) {
      return {
        ok: false,
        status: 400,
        error: "invalid_blueprint",
        message: `蓝图不合法：${parsedBlueprint.message}`,
      };
    }
    blueprint = parsedBlueprint.blueprint;
  }
  if (blueprint !== undefined && kindResult.data !== undefined && kindResult.data !== blueprint.kind) {
    return {
      ok: false,
      status: 400,
      error: "blueprint_kind_mismatch",
      message: `请求品类（${kindResult.data}）与蓝图品类（${blueprint.kind}）不一致，请重新规划或切换回对应品类`,
    };
  }
  const rawVerifyAnswers = (parsed as Record<string, unknown>)["verifyAnswers"];
  if (rawVerifyAnswers !== undefined && typeof rawVerifyAnswers !== "boolean") {
    return {
      ok: false,
      status: 400,
      error: "invalid_verify_answers",
      message: "verifyAnswers 必须是布尔值",
    };
  }

  const effectiveKind = kindResult.data ?? blueprint?.kind;

  return {
    ok: true,
    request: {
      requirement,
      composedRequirement,
      clarifyNote: describeClarifications(clarifications),
      ...(blueprint === undefined ? {} : { blueprint }),
      ...(effectiveKind === undefined ? {} : { kind: effectiveKind }),
      ...(rawVerifyAnswers === undefined ? {} : { verifyAnswers: rawVerifyAnswers }),
    },
  };
}

function sendJson(
  res: ServerResponse,
  status: number,
  payload: Record<string, unknown>,
): void {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(body),
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
  });
  res.end(body);
}

function sendRejection(res: ServerResponse, result: { status: number; error: string; message: string }): void {
  sendJson(res, result.status, { ok: false, error: result.error, message: result.message });
}

export interface GenerateHandler {
  /** 处理 `/api/generate`；返回前流一定已经写出终态事件或错误响应。 */
  readonly handle: (req: IncomingMessage, res: ServerResponse) => Promise<void>;
  readonly config: LlmRuntimeConfig;
}

export function createGenerateHandler(options: GenerateRouteOptions = {}): GenerateHandler {
  const access = options.paidAccess;
  const history = access && createPaperHistory(access.env.sessionSecret);
  const logger = options.logger ?? silentLogger;
  const env = options.env ?? process.env;
  const initialConfig =
    options.config ??
    resolveLlmRuntimeConfig(options.llmMode ?? "replay", env, {});

  const handle = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    if (req.method !== "POST") {
      res.setHeader("allow", "POST");
      sendJson(res, 405, { ok: false, error: "method_not_allowed", message: "只接受 POST" });
      return;
    }

    const contentType = req.headers["content-type"] ?? "";
    if (!contentType.toLowerCase().includes("application/json")) {
      sendJson(res, 415, {
        ok: false,
        error: "unsupported_media_type",
        message: "content-type 必须是 application/json",
      });
      return;
    }

    const body = await readRequestBody(req);
    if (!body.ok) {
      sendRejection(res, body);
      return;
    }

    const parsed = parseGenerateBody(body.text);
    if (!parsed.ok) {
      sendRejection(res, parsed);
      return;
    }

    if (res.writableEnded || res.destroyed) return;
    const config = options.getConfig?.() ?? initialConfig;
    // 在读完正文后按本次真正使用的配置鉴权，拒绝时不写 SSE，也不改变轮换记录。
    if (requiresUpstreamCredentials(config.mode)) {
      if (!access) {
        sendApiError(res, "unauthorized", "请先登录");
        return;
      }
      const csrf = checkCsrf(req, access.env);
      if (!csrf.ok) {
        sendApiError(res, "forbidden", csrf.message);
        return;
      }
      if (!requireTeacher({ ...access, req, res })) return;
    }
    const { blueprint, composedRequirement, kind } = parsed.request;
    const variation = config.mode === "live" && promptMajor(config.promptVersion) >= 14 &&
      (kind ?? blueprint?.kind ?? inferFormKind(composedRequirement)) === "quiz"
      ? history?.(req.headers.cookie, composedRequirement, blueprint) : undefined;

    // 客户端断开（curl Ctrl-C / 浏览器关闭标签）→ 取消上游，别空转到超时。
    const controller = new AbortController();
    const onClose = (): void => {
      if (!res.writableEnded) controller.abort();
    };
    res.on("close", onClose);

    res.writeHead(200, {
      "content-type": "text/event-stream; charset=utf-8",
      // 上游模式走 HTTP 头而不是塞进 SSE 事件：《计划 v3.0》§2.6 要求「live / replay /
      // mock 始终可辨」，但 7 类事件的载荷是冻结契约，加字段就违约。放在响应头里，
      // 前端只需要一次 `response.headers.get()`，事件流本身一字不改。
      "x-intentform-llm-mode": config.mode,
      "cache-control": "no-cache, no-transform",
      connection: "keep-alive",
      // 让 nginx / 各种反代不要缓冲：SSE 被缓冲等于「一次性吐完」，节奏全丢。
      "x-accel-buffering": "no",
      "x-content-type-options": "nosniff",
    });
    if (typeof res.flushHeaders === "function") res.flushHeaders();

    const writer = new SseEventWriter({
      write: (text) => {
        if (!res.writableEnded && !res.destroyed) res.write(text);
      },
      ...(options.heartbeatMs === undefined ? {} : { heartbeatMs: options.heartbeatMs }),
      onTerminal: (event) => {
        logger(
          event.type === "error" ? "warn" : "info",
          event.type === "error"
            ? `generate failed code=${event.code}`
            : `generate done fields=${String(event.stats.fields)} errors=${String(event.stats.errors)} repairs=${String(event.stats.repairs)} ms=${String(event.stats.ms)}`,
          event.type === "error" ? event.message : undefined,
        );
      },
    });

    // 心跳 / 终态唯一性 / 「生成器没发终态」兜底都在 writeGeneration 里，
    // 这里只负责把响应收尾。
    try {
      await writeGeneration(
        writer,
        generateForm(
          { config, logger },
          {
            requirement: parsed.request.composedRequirement,
            ...(variation ? { variation } : {}),
            clarifyNote: parsed.request.clarifyNote,
            ...(parsed.request.blueprint === undefined
              ? {}
              : { blueprint: parsed.request.blueprint }),
            ...(parsed.request.kind === undefined ? {} : { kind: parsed.request.kind }),
            ...(parsed.request.verifyAnswers === undefined
              ? {}
              : { verifyAnswers: parsed.request.verifyAnswers }),
            signal: controller.signal,
          },
        ),
      );
    } finally {
      res.off("close", onClose);
      if (!res.writableEnded && !res.destroyed) res.end();
    }
  };

  return { handle, config: initialConfig };
}
