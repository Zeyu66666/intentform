/**
 * `POST /api/items/rewrite-explanation` —— 答案修正后重写单题教师侧解析（#3）。
 *
 * 安全与一致性边界：
 * 1. 必须已登录教师（`requireTeacher`：未登录 401）；不写库、不改版本快照；
 * 2. 请求体受 16 KiB 上限与 `rewriteExplanationRequestSchema` 校验，客观题必须带合法最新答案；
 * 3. 四模式（`live` / `record` / `replay` / `mock`）由 `rewriteItemExplanation` 统一驱动；
 *    `replay` 未命中或缺少上游密钥时返回 400 `bad_request`（前端可优雅降级为核对理由兜底）。
 */

import {
  assertNever,
  rewriteExplanationRequestSchema,
  type FormItem,
  type RewriteExplanationResponse,
} from "@intentform/schema";
import {
  LlmError,
  rewriteItemExplanation,
  type RewriteExplanationDeps,
  type RewriteExplanationInput,
  type RewriteExplanationResult,
} from "@intentform/llm";

import { requireTeacher } from "./auth.ts";
import {
  describeZodError,
  readJsonBody,
  sendApiError,
  sendJson,
  type RouteContext,
  type RouteHandler,
} from "./http.ts";

const BODY_MAX_BYTES = 16 * 1024;

export interface ExplainRouteDeps {
  readonly rewrite?: (
    deps: RewriteExplanationDeps,
    input: RewriteExplanationInput,
  ) => Promise<RewriteExplanationResult>;
}

function validateRewritableItem(item: FormItem): string | undefined {
  switch (item.type) {
    case "section":
    case "scale":
      return "分节与量表题不需要生成答案解析";
    case "single": {
      if (item.answer === undefined || item.answer.trim() === "") {
        return "单选题缺少最新标准答案，无法重写解析";
      }
      const optionIds = new Set(item.options.map((opt) => opt.id));
      if (!optionIds.has(item.answer)) {
        return "单选题标准答案不在候选项范围内";
      }
      return undefined;
    }
    case "multi": {
      if (item.answer === undefined || item.answer.length === 0) {
        return "多选题缺少最新标准答案，无法重写解析";
      }
      const optionIds = new Set(item.options.map((opt) => opt.id));
      if (item.answer.some((id) => !optionIds.has(id))) {
        return "多选题标准答案包含不存在的选项";
      }
      return undefined;
    }
    case "fill":
      if (item.answer === undefined || item.answer.length === 0) {
        return "填空题缺少最新标准答案，无法重写解析";
      }
      return undefined;
    case "number":
      if (item.answer === undefined) {
        return "数值题缺少最新标准答案，无法重写解析";
      }
      return undefined;
    case "short":
      return undefined;
    default:
      return assertNever(item);
  }
}

export function createRewriteExplanationHandler(deps: ExplainRouteDeps = {}): RouteHandler {
  const rewrite = deps.rewrite ?? rewriteItemExplanation;

  return async function handleRewriteExplanationImpl(ctx: RouteContext): Promise<void> {
    const teacher = requireTeacher(ctx);
    if (teacher === undefined) return;

    if (ctx.llm === undefined) {
      sendApiError(ctx.res, "internal", "服务端未配置模型，无法重写解析");
      return;
    }

    const body = await readJsonBody(ctx, BODY_MAX_BYTES, "重写解析请求体过大");
    if (!body.ok) return;

    const parsed = rewriteExplanationRequestSchema.safeParse(body.value);
    if (!parsed.success) {
      sendApiError(ctx.res, "bad_request", describeZodError(parsed.error));
      return;
    }

    const itemError = validateRewritableItem(parsed.data.item);
    if (itemError !== undefined) {
      sendApiError(ctx.res, "bad_request", itemError);
      return;
    }

    try {
      const result = await rewrite(
        { config: ctx.llm.config, logger: ctx.llm.logger },
        {
          item: parsed.data.item,
          ...(parsed.data.verifyReason === undefined
            ? {}
            : { verifyReason: parsed.data.verifyReason }),
        },
      );
      const response: RewriteExplanationResponse = {
        ok: true,
        explanation: result.explanation,
        source: result.source,
        promptVersion: result.promptVersion,
      };
      sendJson(ctx.res, 200, response);
    } catch (error) {
      const isConfigError = error instanceof LlmError && error.code === "llm_config";
      const message = error instanceof Error ? error.message : "重写解析失败";
      sendApiError(ctx.res, isConfigError ? "bad_request" : "internal", message);
    }
  };
}

export const handleRewriteExplanation: RouteHandler = createRewriteExplanationHandler();
