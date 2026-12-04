/**
 * 学科配图路由组（P49 + P51）：
 * - `POST /api/forms/:id/figure` —— AI 学科配图生成与 `specOverride` 重绘
 * - `POST /api/forms/:id/figure/render` —— 独立确定性重渲染（跳过模型，支持 `CUSTOM` 与图内标注）
 * - `GET /api/forms/:id/figure/recipes` —— 读取本表单跨会话持久化图形配方（坏行隔离跳过）
 * - `PUT /api/forms/:id/figure/recipes/:itemId` —— 校验资产归属与学科语义后持久化图形配方
 * - `DELETE /api/forms/:id/figure/recipes/:itemId` —— 删除图形配方（不触碰资产与表单图片）
 *
 * 安全与一致性边界：
 * 1. 全部路由强制已登录且为表单 owner（`requireOwnedForm`：未登录 401、他人表单 403、不存在 404）；
 * 2. 生成与重渲染强制乐观锁：`baseVersionId === form.draft_version_id`，否则回 409；
 * 3. 防泄漏构造：送给模型的 `FigurePromptInput` 仅含题干（或 `stemOverride`）、
 *    选择题选项文字（或 `optionsOverride`）与教师意图 `intent`，绝不透传 `answer` /
 *    `explanation` 或任何学生提交数据；
 * 4. 所有渲染结果必经并发队列（超限 429）、LRU 缓存与 `validateGeneratedSvg` 安全门禁；
 * 5. 配方持久化仅写 `form_figure_recipes`，绝不修改追加式 `form_versions` 或学生端公开视图。
 */

import {
  assertNever,
  FIGURE_ENGINE_VERSION,
  figureGenerateRequestSchema,
  figureRecipeUpsertRequestSchema,
  figureRenderRequestSchema,
  figureTemplateMetaOf,
  formSchema,
  protectQuadraticVertex,
  validateFigureSpec,
  VERSION_CONFLICT_MESSAGE,
  type FigureAnnotation,
  type FigureGenerateResponse,
  type FigureLegendItem,
  type FigureSpec,
  type FormItem,
  type FormSchema,
  type ListFigureRecipesResponse,
  type SaveFigureRecipeResponse,
} from "@intentform/schema";
import {
  generateFigurePlan,
  type FigurePlanResult,
  type FigurePromptInput,
  type GenerateFigurePlanOptions,
} from "@intentform/llm";

import { findFormOwnedAssetIds } from "./db/assets.ts";
import {
  deleteFigureRecipe,
  listFigureRecipesByForm,
  upsertFigureRecipe,
} from "./db/figure-recipes.ts";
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
const ITEM_ID_MAX_LENGTH = 64;

export interface FigureRouteDeps {
  readonly executor?: FigureExecutor;
  readonly generatePlan?: (options: GenerateFigurePlanOptions) => Promise<FigurePlanResult>;
}

const defaultFigureExecutor: FigureExecutor = createDefaultFigureExecutor();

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
  if (spec.templateId === "CUSTOM" && spec.title !== undefined && spec.title.length > 0) {
    return `${spec.title}示意图`;
  }
  return `${figureTemplateMetaOf(spec).name}示意图`;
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
        {
          symbol: spec.graphType === "x-t" ? "x" : "v",
          text: spec.graphType === "x-t" ? "位移" : "速度",
        },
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
          text:
            spec.operation === "separatory_funnel" ? "分液漏斗液液分层" : "蒸发皿浓缩结晶",
        },
      ];
    case "C06":
      return [{ symbol: spec.formulaLabel ?? spec.molecule, text: "有机分子结构式" }];
    case "C07":
      return spec.species.map((sp) => ({
        symbol: sp.charge === undefined ? sp.symbol : `${sp.symbol}${sp.charge}`,
        text: `${sp.symbol} 粒子（${String(sp.count)} 个）`,
      }));
    case "CUSTOM": {
      const items: FigureLegendItem[] = [];
      const seen = new Set<string>();
      for (const prim of spec.primitives) {
        if (items.length >= 6) break;
        if ("label" in prim && prim.label !== undefined && !seen.has(prim.label)) {
          seen.add(prim.label);
          items.push({ symbol: prim.label, text: prim.label });
        }
      }
      if (items.length > 0) return items;
      return [{ symbol: spec.title ?? "图示", text: figureTemplateMetaOf(spec).name }];
    }
    default:
      return assertNever(spec);
  }
}

type ReadyFigurePlan = Extract<FigurePlanResult, { readonly status: "ready" }> & {
  readonly annotations?: readonly FigureAnnotation[] | undefined;
};

function annotationsOfPlan(plan: ReadyFigurePlan): readonly FigureAnnotation[] | undefined {
  return plan.annotations;
}

async function renderDeterministicSpec(
  ctx: RouteContext,
  executor: FigureExecutor,
  teacherId: string,
  input: {
    readonly spec: FigureSpec;
    readonly stem: string;
    readonly alt?: string | undefined;
    readonly legend?: readonly FigureLegendItem[] | undefined;
    readonly annotations?: readonly FigureAnnotation[] | undefined;
    readonly source: "deterministic" | "live" | "record" | "replay" | "mock";
    readonly promptVersion: string;
  },
): Promise<void> {
  const options = { ...input, ...protectQuadraticVertex(input.stem, input.spec) };
  const checked = validateFigureSpec(options.spec);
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
    rendered = await executor.render(teacherId, options.spec);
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

  const resolvedAlt =
    options.alt !== undefined && options.alt.length > 0
      ? options.alt
      : defaultAltFor(options.spec);

  const response: FigureGenerateResponse = {
    ok: true,
    status: "ready",
    templateId: options.spec.templateId,
    spec: options.spec,
    svg: rendered.svg,
    width: rendered.width,
    height: rendered.height,
    alt: resolvedAlt,
    legend: options.legend ?? defaultLegendFor(options.spec),
    ...(options.annotations === undefined ? {} : { annotations: options.annotations }),
    engineVersion: FIGURE_ENGINE_VERSION,
    warnings: rendered.warnings,
    cached: rendered.cached,
    source: options.source,
    promptVersion: options.promptVersion,
  };
  sendJson(ctx.res, 200, response);
}

export function createFigureHandler(deps: FigureRouteDeps = {}): RouteHandler {
  const executor = deps.executor ?? defaultFigureExecutor;
  const planFn = deps.generatePlan ?? generateFigurePlan;

  return async function handleGenerateFigureImpl(ctx: RouteContext): Promise<void> {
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
    const annotationsOverride = parsed.data.annotationsOverride;

    // 路径 1：前端参数微调重绘（跳过模型，直接校验 + 确定性渲染）
    if (parsed.data.specOverride !== undefined) {
      await renderDeterministicSpec(ctx, executor, form.teacher_id, {
        spec: parsed.data.specOverride,
        stem: buildSafePromptInput(item, { stemOverride: parsed.data.stemOverride }).stem,
        alt: altOverride,
        legend: legendOverride,
        annotations: annotationsOverride,
        source: "deterministic",
        promptVersion: "manual",
      });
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
        const effectiveAnnotations = annotationsOverride ?? annotationsOfPlan(plan);
        await renderDeterministicSpec(ctx, executor, form.teacher_id, {
          spec: plan.spec,
          stem: promptInput.stem,
          alt: altOverride ?? plan.alt,
          legend: legendOverride ?? plan.legend,
          annotations: effectiveAnnotations,
          source: plan.source,
          promptVersion: plan.promptVersion,
        });
        return;
      }
      default:
        return assertNever(plan);
    }
  };
}

export function createFigureRenderHandler(
  deps: Pick<FigureRouteDeps, "executor"> = {},
): RouteHandler {
  const executor = deps.executor ?? defaultFigureExecutor;

  return async function handleRenderFigureImpl(ctx: RouteContext): Promise<void> {
    const formId = ctx.params["id"];
    if (formId === undefined) {
      sendApiError(ctx.res, "not_found", "表单不存在");
      return;
    }
    const form = requireOwnedForm(ctx, formId);
    if (form === undefined) return;

    const body = await readJsonBody(ctx, FIGURE_BODY_MAX_BYTES, TOO_LARGE_MESSAGE);
    if (!body.ok) return;

    const parsed = figureRenderRequestSchema.safeParse(body.value);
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

    await renderDeterministicSpec(ctx, executor, form.teacher_id, {
      spec: parsed.data.spec,
      stem: item.title,
      alt: parsed.data.alt,
      legend: parsed.data.legend,
      annotations: parsed.data.annotations,
      source: "deterministic",
      promptVersion: "manual",
    });
  };
}

export async function handleListFigureRecipes(ctx: RouteContext): Promise<void> {
  const formId = ctx.params["id"];
  if (formId === undefined) {
    sendApiError(ctx.res, "not_found", "表单不存在");
    return;
  }
  const form = requireOwnedForm(ctx, formId);
  if (form === undefined) return;

  const recipes = listFigureRecipesByForm(ctx.db, form.id, form.teacher_id);
  const response: ListFigureRecipesResponse = {
    ok: true,
    recipes,
  };
  sendJson(ctx.res, 200, response);
}

export async function handleSaveFigureRecipe(ctx: RouteContext): Promise<void> {
  const formId = ctx.params["id"];
  const itemId = ctx.params["itemId"];
  if (formId === undefined) {
    sendApiError(ctx.res, "not_found", "表单不存在");
    return;
  }
  const form = requireOwnedForm(ctx, formId);
  if (form === undefined) return;

  if (itemId === undefined || itemId.trim().length === 0 || itemId.length > ITEM_ID_MAX_LENGTH) {
    sendApiError(ctx.res, "bad_request", "题目 id 不合法");
    return;
  }

  const body = await readJsonBody(ctx, FIGURE_BODY_MAX_BYTES, TOO_LARGE_MESSAGE);
  if (!body.ok) return;

  const parsed = figureRecipeUpsertRequestSchema.safeParse(body.value);
  if (!parsed.success) {
    sendApiError(ctx.res, "bad_request", describeZodError(parsed.error));
    return;
  }

  const ownedAssetIds = findFormOwnedAssetIds(ctx.db, form.id, [parsed.data.assetId]);
  if (!ownedAssetIds.has(parsed.data.assetId)) {
    sendApiError(ctx.res, "bad_request", "配图资产不存在或不属于当前表单");
    return;
  }

  const checked = validateFigureSpec(parsed.data.spec);
  if (!checked.ok) {
    sendApiError(
      ctx.res,
      "unprocessable",
      checked.errors[0]?.message ?? "配图参数未通过学科自洽校验",
    );
    return;
  }

  const templateVersion = parsed.data.templateVersion ?? FIGURE_ENGINE_VERSION;
  const annotations = parsed.data.annotations ?? [];
  const updatedAt = new Date().toISOString();

  upsertFigureRecipe(ctx.db, {
    form_id: form.id,
    item_id: itemId,
    teacher_id: form.teacher_id,
    asset_id: parsed.data.assetId,
    template_id: parsed.data.spec.templateId,
    template_version: templateVersion,
    spec_json: JSON.stringify(parsed.data.spec),
    alt: parsed.data.alt,
    legend_json: JSON.stringify(parsed.data.legend),
    annotations_json: JSON.stringify(annotations),
    updated_at: updatedAt,
  });

  const response: SaveFigureRecipeResponse = {
    ok: true,
    recipe: {
      itemId,
      assetId: parsed.data.assetId,
      templateId: parsed.data.spec.templateId,
      templateVersion,
      spec: parsed.data.spec,
      alt: parsed.data.alt,
      legend: parsed.data.legend,
      annotations,
      updatedAt,
    },
  };
  sendJson(ctx.res, 200, response);
}

export async function handleDeleteFigureRecipe(ctx: RouteContext): Promise<void> {
  const formId = ctx.params["id"];
  const itemId = ctx.params["itemId"];
  if (formId === undefined) {
    sendApiError(ctx.res, "not_found", "表单不存在");
    return;
  }
  const form = requireOwnedForm(ctx, formId);
  if (form === undefined) return;

  if (itemId === undefined || itemId.trim().length === 0 || itemId.length > ITEM_ID_MAX_LENGTH) {
    sendApiError(ctx.res, "bad_request", "题目 id 不合法");
    return;
  }

  deleteFigureRecipe(ctx.db, form.id, form.teacher_id, itemId);
  sendJson(ctx.res, 200, { ok: true });
}

export const handleGenerateFigure: RouteHandler = createFigureHandler();
export const handleRenderFigure: RouteHandler = createFigureRenderHandler();
