/**
 * `POST /api/plan`（省赛 R-06）：生成前的**第一步**——让模型先规划结构。
 *
 * 为什么放在 API 应用里（而不是像 `/api/generate` 那样在 `main.ts` 手挂）：
 * 它不流式、要写库之外的一切保护都要（CSRF、限流、统一错误形状）。放进路由表
 * 就能白拿这三样，不必再手写一遍。
 *
 * 它**不写库**：蓝图只是教师确认的对象，确认后由 `/api/generate` 带回来。
 */

import {
  LIMITS,
  composeRequirement,
  planRequestSchema,
  summarizeBlueprint,
  type PlanResponse,
} from "@intentform/schema";
import { planFormWithMeta, requiresUpstreamCredentials } from "@intentform/llm";

import { requireTeacher } from "./auth.ts";
import { describeZodError, readJsonBody, sendApiError, sendJson, type RouteContext } from "./http.ts";
import { runWebSearch } from "./search.ts";

export const PLAN_PATH = "/api/plan";

const MAX_BODY_BYTES = 64 * 1024;

export async function handlePlan(ctx: RouteContext): Promise<void> {
  if (ctx.llm === undefined) {
    sendApiError(ctx.res, "internal", "尚未设置生成方式，暂时无法生成出题计划");
    return;
  }
  const body = await readJsonBody(ctx, MAX_BODY_BYTES, "请求体过大");
  if (!body.ok) return;
  // 读体期间可能切换运行模式。搜索和规划必须沿用同一个已授权配置。
  const config = ctx.llm.config;
  if (requiresUpstreamCredentials(config.mode) && !requireTeacher(ctx)) return;

  const rawRequirement =
    typeof body.value === "object" && body.value !== null
      ? (body.value as Record<string, unknown>)["requirement"]
      : undefined;
  if (typeof rawRequirement === "string" && rawRequirement.trim().length > LIMITS.requirementMaxChars) {
    sendApiError(
      ctx.res,
      "unprocessable",
      `需求最多 ${String(LIMITS.requirementMaxChars)} 字，当前 ${String(rawRequirement.trim().length)} 字`,
    );
    return;
  }

  const parsed = planRequestSchema.safeParse(body.value);
  if (!parsed.success) {
    sendApiError(ctx.res, "bad_request", describeZodError(parsed.error));
    return;
  }
  const { requirement, kind, clarifications, reference, webSearch } = parsed.data;
  // 补答先拼进需求：规划与生成看到的是同一段需求，否则两步的口径会岔开。
  const composed = composeRequirement(requirement, clarifications ?? []);
  if (composed.length > LIMITS.requirementMaxChars) {
    sendApiError(ctx.res, "unprocessable", `需求（含补充约束）最多 ${String(LIMITS.requirementMaxChars)} 字`);
    return;
  }

  if (ctx.res.destroyed) return;
  const controller = new AbortController();
  const onClose = (): void => {
    if (!ctx.res.writableEnded) controller.abort();
  };
  ctx.res.on("close", onClose);
  let searchHeader = "off";
  try {
    // 联网参考：四道闸全过才外呼。离线模式（mock/replay/record）零调用，
    // 回执恒为 off——这不是优化，是「评审机器上不产生任何外部请求」的保证。
    const credentials = ctx.llm.search?.() ?? { baseUrl: "", apiKey: "" };
    const search = await runWebSearch(
      {
        mode: config.mode,
        webSearch: webSearch === true,
        credentials,
        requirement: composed,
      },
      { logger: ctx.llm.logger, signal: controller.signal },
    );
    if (controller.signal.aborted) return;
    searchHeader = search.status === "off" ? "off" : "on";
    const planned = await planFormWithMeta(
      { config, logger: ctx.llm.logger },
      {
        requirement: composed,
        signal: controller.signal,
        ...(kind === undefined ? {} : { kind }),
        ...(reference === undefined ? {} : { reference }),
        ...(search.results.length === 0 ? {} : { searchResults: search.results }),
      },
    );
    if (controller.signal.aborted || ctx.res.writableEnded || ctx.res.destroyed) return;
    const { blueprint } = planned;
    const response: PlanResponse = {
      ok: true,
      kind: blueprint.kind,
      blueprint,
      summary: summarizeBlueprint(blueprint),
      requirement: composed,
      searchStatus: search.status,
      searchCount: search.results.length,
      ...(planned.itemSpecNotice ? { itemSpecNotice: planned.itemSpecNotice } : {}),
      ...(planned.legacyReplayNotice === undefined
        ? {}
        : { legacyReplayNotice: planned.legacyReplayNotice }),
    };
    sendJson(ctx.res, 200, response, { "x-intentform-search": searchHeader });
  } catch (error) {
    if (controller.signal.aborted || ctx.res.writableEnded || ctx.res.destroyed) return;
    const message = error instanceof Error ? error.message : "未能生成出题计划，请重试";
    sendApiError(ctx.res, "internal", message, { "x-intentform-search": searchHeader });
  } finally {
    ctx.res.off("close", onClose);
  }
}
