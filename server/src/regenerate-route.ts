/**
 * `POST /api/items/regenerate` —— 单题原地重生成与缺失蓝图题补齐（A2）。
 *
 * 安全与一致性边界：
 * 1. 须已登录教师（`requireTeacher`：未登录 401）；不写库、不改版本快照；
 * 2. 请求体上限 256 KiB（与 `/api/generate` 蓝图体积同档），经 `regenerateItemsRequestSchema` 严格校验；
 * 3. `replay` 缺回放或配置非法返回 `400 bad_request`，绝不静默伪造 mock 题。
 */

import {
  regenerateItemsRequestSchema,
  type RegenerateItemsResponse,
} from "@intentform/schema";
import {
  LlmError,
  regenerateItems,
  type RegenerateItemsDeps,
  type RegenerateItemsInput,
  type RegenerateItemsResult,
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

const BODY_MAX_BYTES = 256 * 1024;

export interface RegenerateRouteDeps {
  readonly regenerate?: (
    deps: RegenerateItemsDeps,
    input: RegenerateItemsInput,
  ) => Promise<RegenerateItemsResult>;
}

export function createRegenerateItemsHandler(deps: RegenerateRouteDeps = {}): RouteHandler {
  const runRegenerate = deps.regenerate ?? regenerateItems;

  return async function handleRegenerateItemsImpl(ctx: RouteContext): Promise<void> {
    const teacher = requireTeacher(ctx);
    if (teacher === undefined) return;

    if (ctx.llm === undefined) {
      sendApiError(ctx.res, "internal", "服务端未配置模型，无法重生成或补齐题目");
      return;
    }

    const body = await readJsonBody(ctx, BODY_MAX_BYTES, "题目重生成请求体过大");
    if (!body.ok) return;

    const parsed = regenerateItemsRequestSchema.safeParse(body.value);
    if (!parsed.success) {
      sendApiError(ctx.res, "bad_request", describeZodError(parsed.error));
      return;
    }

    const data = parsed.data;
    const controller = new AbortController();
    const onClose = (): void => {
      if (!ctx.res.writableEnded) controller.abort();
    };
    ctx.res.on("close", onClose);

    try {
      const result = await runRegenerate(
        { config: ctx.llm.config, logger: ctx.llm.logger },
        {
          requirement: data.requirement,
          kind: data.kind,
          mode: data.mode,
          existingItems: data.existingItems,
          signal: controller.signal,
          ...(data.blueprint === undefined ? {} : { blueprint: data.blueprint }),
          ...(data.targetItemId === undefined ? {} : { targetItemId: data.targetItemId }),
          ...(data.missingNumbers === undefined ? {} : { missingNumbers: data.missingNumbers }),
          ...(data.instruction === undefined ? {} : { instruction: data.instruction }),
        },
      );
      if (controller.signal.aborted || ctx.res.writableEnded || ctx.res.destroyed) return;
      const response: RegenerateItemsResponse = {
        ok: true,
        mode: result.mode,
        items: result.items,
        source: result.source,
        promptVersion: result.promptVersion,
      };
      sendJson(ctx.res, 200, response);
    } catch (error) {
      if (controller.signal.aborted && (ctx.res.writableEnded || ctx.res.destroyed)) {
        return;
      }
      if (error instanceof LlmError) {
        const isConfigError = error.code === "llm_config";
        sendApiError(ctx.res, isConfigError ? "bad_request" : "internal", error.message);
        return;
      }
      ctx.llm.logger(
        "warn",
        "regenerate route failed with unexpected error",
        error instanceof Error ? error.message : String(error),
      );
      sendApiError(ctx.res, "internal", "题目重生成失败，请稍后重试");
    } finally {
      ctx.res.off("close", onClose);
    }
  };
}

export const handleRegenerateItems: RouteHandler = createRegenerateItemsHandler();
