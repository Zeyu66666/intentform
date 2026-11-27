/**
 * `POST /api/forms/:id/figure` —— AI 学科配图生成与确定性重绘（P49）。
 *
 * 安全与一致性边界：
 * 1. 必须已登录且为表单 owner（`requireOwnedForm`：未登录 401、他人表单 403、不存在 404）；
 * 2. 乐观锁：`baseVersionId === form.draft_version_id`，否则回 409；
 * 3. 防泄漏构造：送给模型的 `FigurePromptInput` 仅含题干（或 `stemOverride`）、
 *    选择题选项文字（或 `optionsOverride`）与教师意图 `intent`，绝不透传 `answer` /
 *    `explanation` 或任何学生提交数据；
 * 4. 所有渲染结果必经并发队列（超限 429）、LRU 缓存与 `validateGeneratedSvg` 安全门禁；
 * 5. 不写库：教师预览满意后由前端光栅化为 PNG 再走既有的资产上传 + `PATCH setImage` 落库。
 */

import {
  assertNever,
  FIGURE_TEMPLATE_META,
  figureGenerateRequestSchema,
  formSchema,
  validateFigureSpec,
  VERSION_CONFLICT_MESSAGE,
  type FigureGenerateResponse,
  type FigureLegendItem,
  type FigureSpec,
  type FormItem,
  type FormSchema,
} from "@intentform/schema";
import {
  generateFigurePlan,
  type FigurePlanResult,
  type FigurePromptInput,
  type GenerateFigurePlanOptions,
} from "@intentform/llm";

import { findVersion } from "./db/forms.ts";
import {
  createDefaultFigureExecutor,
  isFigureBusyError,
  validateGeneratedSvg,
  type FigureExecutor,
} from "./figure/index.ts";
import { requireOwnedForm } from "./forms-route.ts";
import {
  describeZodError,
  readJsonBody,
  sendApiError,
  sendJson,
  type RouteContext,
  type RouteHandler,
} from "./http.ts";

const FIGURE_BODY_MAX_BYTES = 32 * 1024;
const TOO_LARGE_MESSAGE = "配图请求体过大";

export interface FigureRouteDeps {
  readonly executor?: FigureExecutor;
  readonly generatePlan?: (options: GenerateFigurePlanOptions) => Promise<FigurePlanResult>;
}

function readDraftSchema(
  ctx: RouteContext,
  formId: string,
  versionId: string,
): FormSchema | undefined {
  const version = findVersion(ctx.db, formId, versionId);
  if (version === undefined) {
    sendApiError(ctx.res, "not_found", "基准版本不存在");
    return undefined;
  }
  let raw: unknown;
  try {
    raw = JSON.parse(version.schema_json);
  } catch {
    sendApiError(ctx.res, "internal", "版本快照损坏");
    return undefined;
  }
  const parsed = formSchema.safeParse(raw);
  if (!parsed.success) {
    sendApiError(ctx.res, "internal", "版本快照损坏");
    return undefined;
  }
  return parsed.data as FormSchema;
}

/** 仅提取题干与选择题选项文本，结构上杜绝 `answer` / `explanation` 流入模型。 */
function buildSafePromptInput(
  item: FormItem,
  overrides: {
    readonly stemOverride?: string | undefined;
    readonly optionsOverride?: readonly string[] | undefined;
    readonly intent?: string | undefined;
  },
): FigurePromptInput {
  const stem =
    overrides.stemOverride !== undefined && overrides.stemOverride.length > 0
      ? overrides.stemOverride
      : item.title;

  let options: readonly string[] | undefined;
  if (overrides.optionsOverride !== undefined) {
    const cleaned = overrides.optionsOverride.filter((text) => text.length > 0);
    if (cleaned.length > 0) options = cleaned;
  } else if (item.type === "single" || item.type === "multi") {
    options = item.options.map((opt) => opt.text);
  }

  const intent =
    overrides.intent !== undefined && overrides.intent.length > 0 ? overrides.intent : undefined;

  return {
    stem,
    ...(options === undefined ? {} : { options }),
    ...(intent === undefined ? {} : { intent }),
  };
}

function defaultAltFor(spec: Readonly<FigureSpec>): string {
  return `${FIGURE_TEMPLATE_META[spec.templateId].name}示意图`;
}

function defaultLegendFor(spec: Readonly<FigureSpec>): readonly FigureLegendItem[] {
  switch (spec.templateId) {
    case "M01":
    case "M02":
    case "M03":
    case "M04":
      return [
        { symbol: "x, y", text: "平面直角坐标系坐标轴" },
        { symbol: "O", text: "坐标原点" },
      ];
    case "M05":
      return [
        { symbol: "F", text: "圆锥曲线焦点" },
        { symbol: "V / A", text: "圆锥曲线顶点" },
      ];
    case "M06":
      return [{ symbol: "A, B, C", text: "三角形顶点" }];
    case "M07":
      return [
        { symbol: spec.centerLabel ?? "O", text: "圆心" },
        { symbol: "r", text: `圆半径（${String(spec.radius)}）` },
      ];
    case "M08":
      return [{ symbol: "实线/虚线", text: "可见棱与隐藏棱" }];
    case "P01":
    case "P02":
      return [
        { symbol: spec.sourceLabel ?? "E", text: "电源" },
        { symbol: "K", text: "电路开关" },
      ];
    case "P03":
      return spec.forces.map((force) => ({
        symbol: force.label,
        text: `作用力 ${force.label}`,
      }));
    case "P04":
      return [
        { symbol: spec.fulcrumLabel ?? "O", text: "支点/滑轮轴" },
        { symbol: spec.leftForceLabel ?? "F1", text: "作用力" },
      ];
    case "P05":
      return [
        { symbol: "O", text: "透镜光心" },
        { symbol: "F, F'", text: "透镜焦点" },
      ];
    case "P06":
      return [
        { symbol: "NN'", text: "法线" },
        { symbol: "i / r", text: "入射角与反射/折射角" },
      ];
    case "P07":
      return [
        { symbol: "t", text: `时间轴（${spec.timeUnit ?? "s"}）` },
        { symbol: spec.graphType === "x-t" ? "x" : "v", text: spec.graphType === "x-t" ? "位移" : "速度" },
      ];
    case "P08":
      return [{ symbol: "B", text: "磁场与磁感线示意" }];
    case "P09":
      return [{ symbol: "液面", text: spec.liquidLabel ?? "液体" }];
    case "C01":
      return [{ symbol: "过滤", text: "漏斗、滤纸、玻璃棒与烧杯" }];
    case "C02":
      return [{ symbol: "蒸馏", text: "蒸馏烧瓶、温度计、冷凝管与接收器" }];
    case "C03":
      return [{ symbol: "滴定", text: spec.buretteType === "acid" ? "酸式滴定管" : "碱式滴定管" }];
    case "C04":
      return [{ symbol: "集气", text: spec.gasLabel ?? "气体收集装置" }];
    case "C05":
      return [
        {
          symbol: spec.operation === "separatory_funnel" ? "分液" : "蒸发",
          text: spec.operation === "separatory_funnel" ? "分液漏斗液液分层" : "蒸发皿浓缩结晶",
        },
      ];
    case "C06":
      return [{ symbol: spec.formulaLabel ?? spec.molecule, text: "有机分子结构式" }];
    case "C07":
      return spec.species.map((sp) => ({
        symbol: sp.charge === undefined ? sp.symbol : `${sp.symbol}${sp.charge}`,
        text: `${sp.symbol} 粒子（${String(sp.count)} 个）`,
      }));
    default:
      return assertNever(spec);
  }
}

export function createFigureHandler(deps: FigureRouteDeps = {}): RouteHandler {
  const executor = deps.executor ?? createDefaultFigureExecutor();
  const planFn = deps.generatePlan ?? generateFigurePlan;

  return async function handleGenerateFigure(ctx: RouteContext): Promise<void> {
    const formId = ctx.params["id"];
    if (formId === undefined) {
      sendApiError(ctx.res, "not_found", "表单不存在");
      return;
    }
    const form = requireOwnedForm(ctx, formId);
    if (form === undefined) return;

    const body = await readJsonBody(ctx, FIGURE_BODY_MAX_BYTES, TOO_LARGE_MESSAGE);
    if (!body.ok) return;

    const parsed = figureGenerateRequestSchema.safeParse(body.value);
    if (!parsed.success) {
      sendApiError(ctx.res, "bad_request", describeZodError(parsed.error));
      return;
    }

    if (parsed.data.baseVersionId !== form.draft_version_id) {
      sendApiError(ctx.res, "version_conflict", VERSION_CONFLICT_MESSAGE);
      return;
    }

    const schema = readDraftSchema(ctx, form.id, parsed.data.baseVersionId);
    if (schema === undefined) return;

    const item = schema.items.find((entry) => entry.id === parsed.data.itemId);
    if (item === undefined) {
      sendApiError(ctx.res, "not_found", "题目不存在");
      return;
    }

    const altOverride =
      parsed.data.altOverride !== undefined && parsed.data.altOverride.length > 0
        ? parsed.data.altOverride
        : undefined;
    const legendOverride = parsed.data.legendOverride;

    // 路径 1：前端参数微调重绘（跳过模型，直接校验 + 确定性渲染）
    if (parsed.data.specOverride !== undefined) {
      const spec = parsed.data.specOverride;
      const checked = validateFigureSpec(spec);
      if (!checked.ok) {
        sendApiError(
          ctx.res,
          "unprocessable",
          checked.errors[0]?.message ?? "配图参数未通过学科自洽校验",
        );
        return;
      }

      let rendered;
      try {
        rendered = await executor.render(form.teacher_id, spec);
      } catch (error) {
        if (isFigureBusyError(error)) {
          sendApiError(ctx.res, "rate_limited", error.message, { "retry-after": "2" });
          return;
        }
        throw error;
      }

      const safe = validateGeneratedSvg(rendered.svg);
      if (!safe.ok) {
        sendApiError(ctx.res, "internal", "生成的 SVG 未通过安全校验");
        return;
      }

      const response: FigureGenerateResponse = {
        ok: true,
        status: "ready",
        templateId: spec.templateId,
        spec,
        svg: rendered.svg,
        width: rendered.width,
        height: rendered.height,
        alt: altOverride ?? defaultAltFor(spec),
        legend: legendOverride ?? defaultLegendFor(spec),
        warnings: rendered.warnings,
        cached: rendered.cached,
        source: "deterministic",
        promptVersion: "manual",
      };
      sendJson(ctx.res, 200, response);
      return;
    }

    // 路径 2：调 `@intentform/llm` 生成结构化配图方案
    if (ctx.llm === undefined) {
      sendApiError(ctx.res, "internal", "服务端未配置模型，无法生成配图");
      return;
    }

    const promptInput = buildSafePromptInput(item, {
      stemOverride: parsed.data.stemOverride,
      optionsOverride: parsed.data.optionsOverride,
      intent: parsed.data.intent,
    });

    let plan: FigurePlanResult;
    try {
      plan = await planFn({
        config: ctx.llm.config,
        logger: ctx.llm.logger,
        input: promptInput,
      });
    } catch (error) {
      const code = (error as { readonly code?: unknown }).code;
      const message = error instanceof Error ? error.message : "生成配图失败";
      sendApiError(ctx.res, code === "llm_config" ? "bad_request" : "internal", message);
      return;
    }

    switch (plan.status) {
      case "clarify": {
        const response: FigureGenerateResponse = {
          ok: true,
          status: "clarify",
          question: plan.question,
          hints: plan.hints,
          source: plan.source,
          promptVersion: plan.promptVersion,
        };
        sendJson(ctx.res, 200, response);
        return;
      }
      case "unsupported": {
        const response: FigureGenerateResponse = {
          ok: true,
          status: "unsupported",
          reason: plan.reason,
          suggestion: plan.suggestion,
          source: plan.source,
          promptVersion: plan.promptVersion,
        };
        sendJson(ctx.res, 200, response);
        return;
      }
      case "ready": {
        const checked = validateFigureSpec(plan.spec);
        if (!checked.ok) {
          sendApiError(
            ctx.res,
            "unprocessable",
            checked.errors[0]?.message ?? "配图参数未通过学科自洽校验",
          );
          return;
        }

        let rendered;
        try {
          rendered = await executor.render(form.teacher_id, plan.spec);
        } catch (error) {
          if (isFigureBusyError(error)) {
            sendApiError(ctx.res, "rate_limited", error.message, { "retry-after": "2" });
            return;
          }
          throw error;
        }

        const safe = validateGeneratedSvg(rendered.svg);
        if (!safe.ok) {
          sendApiError(ctx.res, "internal", "生成的 SVG 未通过安全校验");
          return;
        }

        const response: FigureGenerateResponse = {
          ok: true,
          status: "ready",
          templateId: plan.spec.templateId,
          spec: plan.spec,
          svg: rendered.svg,
          width: rendered.width,
          height: rendered.height,
          alt: altOverride ?? plan.alt,
          legend: legendOverride ?? plan.legend,
          warnings: rendered.warnings,
          cached: rendered.cached,
          source: plan.source,
          promptVersion: plan.promptVersion,
        };
        sendJson(ctx.res, 200, response);
        return;
      }
      default:
        return assertNever(plan);
    }
  };
}

export const handleGenerateFigure: RouteHandler = createFigureHandler();
