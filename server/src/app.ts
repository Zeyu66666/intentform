/**
 * 路由表（唯一的分派点）。
 *
 * 为什么是「手写表 + 同步 reject 而不是中间件栈」：这个服务的路由不到十条，
 * 中间件带来的间接层会让「哪个请求会写响应」变得难查；而跨站写保护、CORS 预检、
 * 错误兜底这三件横切的事各只有一处，一眼能读完。
 *
 * 分派协议：`handle` 返回 `true` 表示已匹配并接管响应；返回 `false` 表示不认这个
 * 路径，由 `main.ts` 统一回 404。这样 `/healthz`、`/api/generate` 的既有行为
 * 一个字都不用改。
 */

import type { IncomingMessage, ServerResponse } from "node:http";
import { ROSTER_MAX_ENTRIES } from "@intentform/schema";
import { handleLogin, handleLogout, handleMe } from "./auth.ts";
import { handleSuggestPatch } from "./suggest-route.ts";
import { handleSupplementItem } from "./supplement-route.ts";
import { handleSubmissions, handleSubmissionsCsv } from "./analytics-route.ts";
import { handleClarify } from "./clarify-route.ts";
import { handlePlan } from "./plan-route.ts";
import { handleExtractReference } from "./reference-route.ts";
import { handleGetAsset, handleUploadAsset } from "./asset-route.ts";
import {
  handleDeleteFigureRecipe,
  handleGenerateFigure,
  handleListFigureRecipes,
  handlePreviewFigure,
  handleRenderFigure,
  handleSaveFigureRecipe,
} from "./figure-route.ts";
import { handleRewriteExplanation } from "./explain-route.ts";
import { handleRegenerateItems } from "./regenerate-route.ts";
import { handleIndependentReview } from "./independent-review-route.ts";
import { checkCsrf, corsHeadersFor } from "./csrf.ts";
import type { Db } from "./db/index.ts";
import { isMutatingMethod, type ServerEnv } from "./env.ts";
import { handleFillView } from "./fill-route.ts";
import { handleGetFormRoster, handleUpdateFormRoster } from "./roster-route.ts";
import { handleGetFormSettings, handleUpdateFormSettings } from "./settings-route.ts";
import { handleGradeSubmission } from "./grade-route.ts";
import { handleAiGrade } from "./ai-grade-route.ts";
import { handleRemedialBlueprint } from "./remedial-route.ts";
import {
  handleGetLlmSettings,
  handleListLlmModels,
  handleUpdateLlmSettings,
} from "./llm-settings-route.ts";
import {
  handleCreateForm,
  handleDeleteForm,
  handleGetForm,
  handleListForms,
  handlePatchForm,
  handlePublishForm,
  handleRedoDraft,
  handleUndoDraft,
} from "./forms-route.ts";
import {
  clientIp,
  matchPath,
  sendApiError,
  type RouteContext,
  type RouteDef,
} from "./http.ts";
import { createRateLimiter, rateLimitKey, type RateLimiter } from "./rate-limit.ts";
import type { LlmLogger, LlmRuntimeConfig } from "@intentform/llm";
import { handleSubmit } from "./submissions-route.ts";

export const ROUTES: readonly RouteDef[] = [
  { method: "POST", pattern: "/api/auth/login", handler: handleLogin },
  { method: "POST", pattern: "/api/auth/logout", handler: handleLogout },
  { method: "GET", pattern: "/api/auth/me", handler: handleMe },

  // 省赛 R-05：意图澄清。匿名可用（生成页本来就匿名），不写库、不调模型；
  // 与生成共用同一条每分钟配额，被人刷时先被 429 挡住。
  {
    method: "POST",
    pattern: "/api/clarify",
    handler: handleClarify,
    rateLimit: { name: "clarify", limitPerWindow: (env) => env.rateGeneratePerMin },
  },
  // 省赛 R-06：两阶段蓝图的第一步。要调模型，所以与生成共用每分钟配额。
  {
    method: "POST",
    pattern: "/api/plan",
    handler: handlePlan,
    rateLimit: { name: "plan", limitPerWindow: (env) => env.rateGeneratePerMin },
  },
  // 参考试卷上传：不调模型，但解析 PDF/DOCX 是本地 CPU 活；与生成共用配额，
  // 避免它成为绕过限流的解压入口。
  {
    method: "POST",
    pattern: "/api/reference/extract",
    handler: handleExtractReference,
    rateLimit: { name: "reference", limitPerWindow: (env) => env.rateGeneratePerMin },
  },
  // #3：答案修正后按最新标准答案重写单题解析（须登录教师、不写库、受限流保护）。
  {
    method: "POST",
    pattern: "/api/items/rewrite-explanation",
    handler: handleRewriteExplanation,
    rateLimit: { name: "rewrite-explanation", limitPerWindow: (env) => env.rateSuggestPerMin },
  },
  // A2：单题原地重生成与蓝图缺题补齐（须登录教师、不写库、受限流保护）。
  {
    method: "POST",
    pattern: "/api/items/regenerate",
    handler: handleRegenerateItems,
    rateLimit: { name: "regenerate-items", limitPerWindow: (env) => env.rateGeneratePerMin },
  },
  {
    method: "POST", pattern: "/api/items/review", handler: handleIndependentReview,
    rateLimit: { name: "review-items", limitPerWindow: (env) => env.rateGeneratePerMin },
  },
  // #5：生成后自动免落库学科配图预览（须登录教师、零答案泄漏、受队列与限流保护）。
  {
    method: "POST",
    pattern: "/api/figure/preview",
    handler: handlePreviewFigure,
    rateLimit: { name: "figure-preview", limitPerWindow: (env) => env.rateSuggestPerMin },
  },

  { method: "GET", pattern: "/api/settings/llm", handler: handleGetLlmSettings },
  { method: "POST", pattern: "/api/settings/llm", handler: handleUpdateLlmSettings },
  {
    method: "POST",
    pattern: "/api/settings/llm/models",
    handler: handleListLlmModels,
    rateLimit: { name: "llm-models", limitPerWindow: (env) => env.rateSuggestPerMin },
  },
  { method: "POST", pattern: "/api/forms", handler: handleCreateForm },
  { method: "GET", pattern: "/api/forms", handler: handleListForms },
  { method: "GET", pattern: "/api/forms/:id", handler: handleGetForm },
  // 题目配图：上传要 owner；读取对已发布表单公开、草稿仅 owner。
  {
    method: "POST",
    pattern: "/api/forms/:id/assets",
    handler: handleUploadAsset,
    rateLimit: { name: "asset-upload", limitPerWindow: (env) => env.rateSuggestPerMin },
  },
  // P49：AI 学科配图生成与确定性重绘（不写库，受配额与渲染队列双重保护）。
  {
    method: "POST",
    pattern: "/api/forms/:id/figure",
    handler: handleGenerateFigure,
    rateLimit: { name: "figure", limitPerWindow: (env) => env.rateSuggestPerMin },
  },
  // P51：独立确定性重渲染（不调模型，受渲染队列与 LRU 缓存保护）与跨会话配方持久化。
  {
    method: "POST",
    pattern: "/api/forms/:id/figure/render",
    handler: handleRenderFigure,
  },
  {
    method: "GET",
    pattern: "/api/forms/:id/figure/recipes",
    handler: handleListFigureRecipes,
  },
  {
    method: "PUT",
    pattern: "/api/forms/:id/figure/recipes/:itemId",
    handler: handleSaveFigureRecipe,
  },
  {
    method: "DELETE",
    pattern: "/api/forms/:id/figure/recipes/:itemId",
    handler: handleDeleteFigureRecipe,
  },
  { method: "GET", pattern: "/api/assets/:id", handler: handleGetAsset },
  // 逻辑删除：写 tombstone，不删版本/提交（历史判分依据必须留着）。
  { method: "DELETE", pattern: "/api/forms/:id", handler: handleDeleteForm },
  // 省赛附加 A-18：表单级展示设置（提交后是否展示答案解析）。不进版本快照。
  { method: "GET", pattern: "/api/forms/:id/settings", handler: handleGetFormSettings },
  { method: "POST", pattern: "/api/forms/:id/settings", handler: handleUpdateFormSettings },
  // P47 N-10：表单级轻量名单管理。不进版本快照。
  { method: "GET", pattern: "/api/forms/:id/roster", handler: handleGetFormRoster },
  { method: "POST", pattern: "/api/forms/:id/roster", handler: handleUpdateFormRoster },
  { method: "POST", pattern: "/api/forms/:id/publish", handler: handlePublishForm },
  // 省赛 R-03：受限修改与撤销/重做。`PATCH` 接受两种载荷：十一个受限 op，
  // 或 RFC 6902 JSON Patch（落库前翻译回受限 op）；撤销/重做都只拨草稿指针，
  // 不用 `DELETE /versions/:id`——版本行本来就不删。
  { method: "PATCH", pattern: "/api/forms/:id", handler: handlePatchForm },
  { method: "POST", pattern: "/api/forms/:id/undo", handler: handleUndoDraft },
  { method: "POST", pattern: "/api/forms/:id/redo", handler: handleRedoDraft },
  // 省赛 R-03：一句话改成操作集。放在 `/undo` 之后、提交类接口之前——它不写库，
  // 但会调上游，所以和生成一样要限流。
  {
    method: "POST",
    pattern: "/api/forms/:id/suggest",
    handler: handleSuggestPatch,
    rateLimit: { name: "suggest", limitPerWindow: (env) => env.rateSuggestPerMin },
  },
  // 覆盖矩阵补题：只回一道候选题，不写库；与 suggest 同源花钱，配额同源。
  {
    method: "POST",
    pattern: "/api/forms/:id/supplement",
    handler: handleSupplementItem,
    rateLimit: { name: "supplement", limitPerWindow: (env) => env.rateSuggestPerMin },
  },
  // P46：基于班级薄弱点聚合统计规划巩固卷蓝图；不读取学生作答原文、不写库。
  {
    method: "POST",
    pattern: "/api/forms/:id/remedial-blueprint",
    handler: handleRemedialBlueprint,
  },
  { method: "GET", pattern: "/api/forms/:id/submissions", handler: handleSubmissions },
  { method: "GET", pattern: "/api/forms/:id/submissions.csv", handler: handleSubmissionsCsv },
  // A-23：AI 辅助评分只回建议，不写 manual_grades；表单开关关闭时 403。
  {
    method: "POST",
    pattern: "/api/forms/:id/submissions/:submissionId/ai-grade",
    handler: handleAiGrade,
    rateLimit: { name: "ai-grade", limitPerWindow: (env) => env.rateSuggestPerMin },
  },
  // 省赛 R-02：人工批改。`POST` 而不是 `PUT`：路径里没有"哪个分"，分值在体里，
  // 用 POST + (提交, 题目) 覆盖写表达"录入一次"，比 PUT 一个虚拟资源更直白。
  { method: "POST", pattern: "/api/forms/:id/submissions/:submissionId/grades", handler: handleGradeSubmission },

  // 读体前只挡来源洪峰，留出两个满额班同时交卷及各一次续期的空间。
  // 读体后按已验证的名单成员或同卷匿名来源执行实际提交配额。
  {
    method: "POST",
    pattern: "/api/submissions",
    handler: handleSubmit,
    rateLimit: {
      name: "submit-burst",
      limitPerWindow: (env) => Math.max(4 * ROSTER_MAX_ENTRIES, env.rateSubmitPerMin),
    },
  },

  { method: "GET", pattern: "/f/:slug", handler: handleFillView },
];

export interface ApiAppDeps {
  readonly db: Db;
  readonly env: ServerEnv;
  /** 模型依赖（`/api/plan` 用）；不传时该路由回 500，其余接口不受影响。 */
  readonly llm?: {
    readonly config: LlmRuntimeConfig;
    readonly logger: LlmLogger;
  };
  /** 与 `main.ts` 共用同一个实例，`/api/generate` 的配额才和这里同源。 */
  readonly limiter?: RateLimiter;
}

export interface ApiApp {
  /** 已接管（含已写 403/404）返回 true。 */
  handle(req: IncomingMessage, res: ServerResponse): boolean;
}

function findRoute(
  method: string,
  pathname: string,
): { readonly def: RouteDef; readonly params: Readonly<Record<string, string>> } | undefined {
  for (const def of ROUTES) {
    if (def.method !== method) continue;
    const params = matchPath(def.pattern, pathname);
    if (params !== null) return { def, params };
  }
  return undefined;
}

export function createApiApp(deps: ApiAppDeps): ApiApp {
  const limiter = deps.limiter ?? createRateLimiter();
  return {
    handle(req, res) {
      const method = (req.method ?? "GET").toUpperCase();
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      const pathname = url.pathname;

      // 跨端口开发时（vite 5173 → 8787）浏览器会先发预检。预检只对 APP_ORIGIN
      // 回显，别的来源拿不到 ACAO，于是带自定义头的跨站请求连第一步都过不去。
      if (method === "OPTIONS" && pathname.startsWith("/api/")) {
        res.statusCode = 204;
        for (const [name, value] of Object.entries(corsHeadersFor(req, deps.env))) {
          res.setHeader(name, value);
        }
        res.setHeader("content-length", "0");
        res.end();
        return true;
      }

      const route = findRoute(method, pathname);
      if (route === undefined) return false;

      for (const [name, value] of Object.entries(corsHeadersFor(req, deps.env))) {
        res.setHeader(name, value);
      }

      // 修改类请求的两道闸：Origin 与自定义头。GET 一律不拦（只读、无副作用）。
      if (isMutatingMethod(method)) {
        const verdict = checkCsrf(req, deps.env);
        if (!verdict.ok) {
          sendApiError(res, "forbidden", verdict.message);
          return true;
        }
      }

      // 限流放在鉴权/读体之前：被刷时最省的那条路是「什么都不做就拒绝」。
      // 超限是普通 JSON（429），不是断流——此时生成端还没开始写 SSE。
      if (route.def.rateLimit !== undefined) {
        const spec = route.def.rateLimit;
        const verdict = limiter.hit(
          rateLimitKey(spec.name, deps.env.sessionSecret, clientIp(req)),
          spec.limitPerWindow(deps.env),
        );
        if (!verdict.ok) {
          sendApiError(
            res,
            "rate_limited",
            `请求过于频繁，请 ${String(verdict.retryAfterSeconds)} 秒后再试`,
            { "retry-after": String(verdict.retryAfterSeconds) },
          );
          return true;
        }
      }

      const ctx: RouteContext = {
        req,
        res,
        url,
        params: route.params,
        db: deps.db,
        limiter,
        env: deps.env,
        ...(deps.llm === undefined ? {} : { llm: deps.llm }),
      };
      void route.def.handler(ctx).catch((error: unknown) => {
        const detail = error instanceof Error ? error.message : String(error);
        process.stderr.write(`[api] ${method} ${pathname} failed: ${detail}\n`);
        if (!res.headersSent) {
          sendApiError(res, "internal", "服务器内部错误");
        } else if (!res.writableEnded) {
          res.end();
        }
      });
      return true;
    },
  };
}
