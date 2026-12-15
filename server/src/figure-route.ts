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
  previewFigureRequestSchema,
  protectFigureAnswer,
  plotMismatch,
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

import { requireTeacher } from "./auth.ts";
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

function defaultLegendFor(_spec: Readonly<FigureSpec>): readonly FigureLegendItem[] {
  return [];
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
  const options = { ...input, ...protectFigureAnswer(input.stem, input.spec) };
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

  const mismatch = plotMismatch(options.stem, options.spec);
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
    warnings: mismatch ? [mismatch.message + '，' + mismatch.repair, ...rendered.warnings] : rendered.warnings,
    cached: rendered.cached,
    source: options.source,
    promptVersion: options.promptVersion,
  };
  sendJson(ctx.res, 200, response);
}

async function sendFigurePlanResponse(
  ctx: RouteContext,
  executor: FigureExecutor,
  teacherId: string,
  plan: FigurePlanResult,
  promptInput: FigurePromptInput,
  overrides: {
    readonly alt?: string | undefined;
    readonly legend?: readonly FigureLegendItem[] | undefined;
    readonly annotations?: readonly FigureAnnotation[] | undefined;
  } = {},
): Promise<void> {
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
      // 高中试卷极简风（#6）：AI 生成路径默认输出 legend: [] 且不自动附带 annotations；
      // 仅在教师显式传入 legendOverride / annotationsOverride 时保留可控透传。
      await renderDeterministicSpec(ctx, executor, teacherId, {
        spec: plan.spec,
        stem: promptInput.stem,
        alt: overrides.alt ?? plan.alt,
        legend: overrides.legend ?? [],
        annotations: overrides.annotations,
        source: plan.source,
        promptVersion: plan.promptVersion,
      });
      return;
    }
    default:
      return assertNever(plan);
  }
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

    await sendFigurePlanResponse(ctx, executor, form.teacher_id, plan, promptInput, {
      alt: altOverride,
      legend: legendOverride,
      annotations: annotationsOverride,
    });
  };
}

/**
 * 免落库配图预览路由处理器（`POST /api/figure/preview`）：
 * 仅校验教师登录态与 `previewFigureRequestSchema`，零答案/解析入参，复用同一渲染队列与 SVG 净室门禁。
 */
export function createFigurePreviewHandler(deps: FigureRouteDeps = {}): RouteHandler {
  const executor = deps.executor ?? defaultFigureExecutor;
  const planFn = deps.generatePlan ?? generateFigurePlan;

  return async function handlePreviewFigureImpl(ctx: RouteContext): Promise<void> {
    const teacher = requireTeacher(ctx);
    if (teacher === undefined) return;

    const body = await readJsonBody(ctx, FIGURE_BODY_MAX_BYTES, TOO_LARGE_MESSAGE);
    if (!body.ok) return;

    const parsed = previewFigureRequestSchema.safeParse(body.value);
    if (!parsed.success) {
      sendApiError(ctx.res, "bad_request", describeZodError(parsed.error));
      return;
    }

    if (ctx.llm === undefined) {
      sendApiError(ctx.res, "internal", "服务端未配置模型，无法生成配图");
      return;
    }

    const cleanOptions = parsed.data.options?.filter((text) => text.length > 0);
    const promptInput: FigurePromptInput = {
      stem: parsed.data.stem,
      ...(cleanOptions !== undefined && cleanOptions.length > 0 ? { options: cleanOptions } : {}),
      ...(parsed.data.intent !== undefined && parsed.data.intent.length > 0
        ? { intent: parsed.data.intent }
        : {}),
    };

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

    await sendFigurePlanResponse(ctx, executor, teacher.id, plan, promptInput);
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
      stem: parsed.data.stemOverride ?? item.title,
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
export const handlePreviewFigure: RouteHandler = createFigurePreviewHandler();
export const handleRenderFigure: RouteHandler = createFigureRenderHandler();
