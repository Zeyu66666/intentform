/**
 * 教师端接口：登录 / 登出 / 我是谁 / 表单列表 / 提交记录。
 *
 * 登录只 `POST` 邮箱密码，拿到的身份只用于显示；会话本身由服务端 `Set-Cookie`
 * 种下（httpOnly），前端**不存任何 token**（`AGENTS.md` §5）。
 */

import {
  API_PATHS,
  assertNever,
  type AiGradeRequest,
  type AiGradeResponse,
  type IndependentReviewRequest,
  type IndependentReviewResponse,
  type AssetUploadResponse,
  type CreateFormRequest,
  type CreateFormResponse,
  type DeleteFormResponse,
  type FigureGenerateRequest,
  type FigureGenerateResponse,
  type FigureRecipeUpsertRequest,
  type FigureRenderRequest,
  type FormBlueprint,
  type FormDetailResponse,
  type FormItem,
  type FormKind,
  type FormRosterResponse,
  type FormSettingsRequest,
  type FormSettingsResponse,
  type GradeRequest,
  type GradeResponse,
  type ListFigureRecipesResponse,
  type ListFormsResponse,
  type LlmModelsRequest,
  type LlmModelsResponse,
  type LlmSettingsRequest,
  type LlmSettingsResponse,
  type LoginRequest,
  type LoginResponse,
  type MeResponse,
  type PatchFormRequest,
  type PatchFormResponse,
  type PreviewFigureRequest,
  type PreviewFigureResponse,
  type PublishRequest,
  type PublishResponse,
  type RedoDraftRequest,
  type RedoDraftResponse,
  type RegenerateItemsResponse,
  type RemedialBlueprintRequest,
  type RemedialBlueprintResponse,
  type RewriteExplanationRequest,
  type RewriteExplanationResponse,
  type SaveFigureRecipeResponse,
  type SubmissionsResponse,
  type SuggestPatchRequest,
  type SuggestPatchResponse,
  type SupplementItemRequest,
  type SupplementItemResponse,
  type UndoDraftRequest,
  type UndoDraftResponse,
  type UpdateRosterRequest,
} from "@intentform/schema";

import { createAssetApi } from "./assets";
import type { ApiResult, HttpClient } from "./http";
import type { ReferenceFileLike } from "./reference";

/** 前端只读入参形态：兼容 `FormItem` 只读数组，发往服务端前转为契约线格式。 */
export interface RewriteExplanationInput {
  readonly item: FormItem;
  readonly verifyReason?: string;
}

/** 前端单题重生成与缺题补齐入参形态。 */
export interface RegenerateItemsInput {
  readonly requirement: string;
  readonly kind: FormKind;
  readonly mode: "single" | "missing";
  readonly blueprint?: FormBlueprint;
  readonly existingItems: readonly FormItem[];
  readonly targetItemId?: string;
  readonly missingNumbers?: readonly number[];
  readonly instruction?: string;
}

function toWireRewriteItem(item: FormItem): RewriteExplanationRequest["item"] {
  switch (item.type) {
    case "single":
      return {
        ...item,
        options: item.options.map((opt) => ({ id: opt.id, text: opt.text })),
      };
    case "multi": {
      const { answer, options, ...rest } = item;
      return {
        ...rest,
        options: options.map((opt) => ({ id: opt.id, text: opt.text })),
        ...(answer === undefined ? {} : { answer: [...answer] }),
      };
    }
    case "fill": {
      const { answer, fillModes, ...rest } = item;
      return {
        ...rest,
        ...(fillModes === undefined ? {} : { fillModes: [...fillModes] }),
        ...(answer === undefined ? {} : { answer: [...answer] }),
      };
    }
    case "number":
      return { ...item };
    case "short":
      return { ...item };
    case "scale": {
      const { labels, ...rest } = item;
      const wireLabels: [string, string] | undefined =
        labels !== undefined && labels[0] !== undefined && labels[1] !== undefined
          ? [labels[0], labels[1]]
          : undefined;
      return {
        ...rest,
        ...(wireLabels === undefined ? {} : { labels: wireLabels }),
      };
    }
    case "section":
      return { ...item };
    default:
      return assertNever(item);
  }
}

export interface TeacherApi {
  readonly login: (request: LoginRequest) => Promise<ApiResult<LoginResponse>>;
  readonly logout: () => Promise<ApiResult<{ readonly ok: true }>>;
  readonly me: () => Promise<ApiResult<MeResponse>>;
  /** 全局模型设置（A-24）：读到的是当前运行值，Key 只以 hasApiKey 形式回显。 */
  readonly getLlmSettings: () => Promise<ApiResult<LlmSettingsResponse>>;
  readonly updateLlmSettings: (request: LlmSettingsRequest) => Promise<ApiResult<LlmSettingsResponse>>;
  readonly listLlmModels: (request?: LlmModelsRequest) => Promise<ApiResult<LlmModelsResponse>>;
  readonly listForms: () => Promise<ApiResult<ListFormsResponse>>;
  readonly submissions: (formId: string, versionId?: string) => Promise<ApiResult<SubmissionsResponse>>;
  /**
   * 落库一条草稿（生成页的「保存为草稿」）。
   * 请求体由 `buildPublishDraft()` 产出，这里只负责发出去。
   */
  readonly createForm: (request: CreateFormRequest) => Promise<ApiResult<CreateFormResponse>>;
  /** 发布某个版本（第二步）：成功后拿到学生短链的 slug。 */
  readonly publishForm: (formId: string, request: PublishRequest) => Promise<ApiResult<PublishResponse>>;
  /**
   * 逻辑删除一份表单。成功后列表、详情与学生短链都不再返回它；
   * 服务端保留版本与历史提交，因此这里没有「恢复」接口配合，删除就是删除。
   */
  readonly deleteForm: (formId: string) => Promise<ApiResult<DeleteFormResponse>>;
  /**
   * 给一条提交里的一道简答打分（省赛 R-02）。
   *
   * `score` 是这道题的**最终得分**（覆盖写），不是增量。返回该条提交的最新状态，
   * 调用方据此更新那一行，不必自己算总分——总分口径只有服务端一份。
   */
  readonly grade: (
    formId: string,
    submissionId: string,
    request: GradeRequest,
  ) => Promise<ApiResult<GradeResponse>>;
  /**
   * AI 辅助评分（A-23）：只回建议分与理由，**不落库**。
   * 表单未开启 `aiGradingEnabled` 时服务端 403。
   */
  readonly aiGrade: (
    formId: string,
    submissionId: string,
    request: AiGradeRequest,
  ) => Promise<ApiResult<AiGradeResponse>>;
  /** 上传题目配图；成功后拿到 assetId，再随 `setImage` 落进版本。 */
  readonly uploadAsset: (
    formId: string,
    file: ReferenceFileLike,
    signal?: AbortSignal,
  ) => Promise<ApiResult<AssetUploadResponse>>;
  /** AI 学科配图生成（P49）：按题干与意图生成模板参数与确定性 SVG。 */
  readonly generateFigure: (
    formId: string,
    request: FigureGenerateRequest,
    signal?: AbortSignal,
  ) => Promise<ApiResult<FigureGenerateResponse>>;
  /** 独立确定性配图重渲染（P51）：按合法 spec 与标注直接重渲染 SVG，不调用模型。 */
  readonly renderFigure: (
    formId: string,
    request: FigureRenderRequest,
    signal?: AbortSignal,
  ) => Promise<ApiResult<FigureGenerateResponse>>;
  /** 读取表单下已持久化的全部配图配方（P51）。 */
  readonly listFigureRecipes: (formId: string) => Promise<ApiResult<ListFigureRecipesResponse>>;
  /** 写入单题配图配方（P51）。 */
  readonly saveFigureRecipe: (
    formId: string,
    itemId: string,
    request: FigureRecipeUpsertRequest,
  ) => Promise<ApiResult<SaveFigureRecipeResponse>>;
  /** 删除单题配图配方（P51）；不删除已上传资产与表单题图。 */
  readonly deleteFigureRecipe: (
    formId: string,
    itemId: string,
  ) => Promise<ApiResult<{ readonly ok: true }>>;
  /** 表单详情：编辑页拿它的 `version.id` 当乐观锁的 `baseVersionId`。 */
  readonly getForm: (formId: string, versionId?: string) => Promise<ApiResult<FormDetailResponse>>;
  /**
   * 表单展示设置（A-18）：目前只有「提交后向学生展示答案解析」，默认关闭。
   * 它不进版本快照，所以改它不产生新版本，也不用重新发布。
   */
  readonly getSettings: (formId: string) => Promise<ApiResult<FormSettingsResponse>>;
  readonly updateSettings: (
    formId: string,
    request: FormSettingsRequest,
  ) => Promise<ApiResult<FormSettingsResponse>>;
  /** 读取表单轻量名单（P47 N-10）。 */
  readonly getRoster: (formId: string) => Promise<ApiResult<FormRosterResponse>>;
  /** 更新或清空表单轻量名单（P47 N-10）。 */
  readonly updateRoster: (
    formId: string,
    request: UpdateRosterRequest,
  ) => Promise<ApiResult<FormRosterResponse>>;
  /**
   * 提交一批 op 生成新草稿版本（省赛 R-03）。
   *
   * `baseVersionId` 是乐观锁：它不等于服务端当前草稿指针时返回 409
   * `version_conflict`。这里**不做**自动重取重试——覆盖别人的改动是数据事故，
   * 冲突要由人看到并决定（界面给的是「刷新」按钮）。
   */
  readonly patchForm: (formId: string, request: PatchFormRequest) => Promise<ApiResult<PatchFormResponse>>;
  /**
   * 撤销：把草稿指针退回上一版本（版本行本身不删）。
   *
   * `undone === false` 不是错误——它表示已经在第一个版本，调用方据此换一句提示，
   * 不要当成失败弹红。
   */
  readonly undoDraft: (formId: string, request: UndoDraftRequest) => Promise<ApiResult<UndoDraftResponse>>;
  /** 重做一步：把撤销时压栈的版本拨回草稿；栈空时 `redone === false`，不是错误。 */
  readonly redoDraft: (formId: string, request: RedoDraftRequest) => Promise<ApiResult<RedoDraftResponse>>;
  /**
   * 一句话改成操作集（建议半步）。
   *
   * 这条调用**不写库**：它只回 ops/changes/issues，界面先把差异摆出来，人点「采用」
   * 之后才走 `patchForm`。所以它可以用 GET 之外的安全语义——但仍然是 POST，
   * 因为指令可能很长，放 query 里会被代理截断。
   */
  readonly suggestPatch: (
    formId: string,
    request: SuggestPatchRequest,
  ) => Promise<ApiResult<SuggestPatchResponse>>;
  /** 覆盖矩阵补题：只回一道候选题，不写库；教师确认后由编辑器发 addItem。 */
  readonly supplementItem: (
    formId: string,
    request: SupplementItemRequest,
  ) => Promise<ApiResult<SupplementItemResponse>>;
  /** 基于班级薄弱点聚合统计规划巩固卷蓝图（P46）；不读取学生作答原文。 */
  readonly remedialBlueprint: (
    formId: string,
    body: RemedialBlueprintRequest,
  ) => Promise<ApiResult<RemedialBlueprintResponse>>;
  /** 答案修正后按最新题干/选项/答案重写教师侧解析（#3）。 */
  readonly rewriteExplanation: (
    request: RewriteExplanationInput,
  ) => Promise<ApiResult<RewriteExplanationResponse>>;
  /** 单题原地重生成或按蓝图补齐缺失题目（A2）。 */
  readonly regenerateItems: (
    request: RegenerateItemsInput,
    options?: { readonly signal?: AbortSignal },
  ) => Promise<ApiResult<RegenerateItemsResponse>>;
  readonly independentReview: (
    request: IndependentReviewRequest, signal: AbortSignal,
  ) => Promise<ApiResult<IndependentReviewResponse>>;
  /** 生成页免落库学科配图预览（#5）：严禁传入答案或解析。 */
  readonly previewFigure: (
    request: PreviewFigureRequest,
    signal?: AbortSignal,
  ) => Promise<ApiResult<PreviewFigureResponse>>;
}

export function createTeacherApi(client: HttpClient): TeacherApi {
  const assetApi = createAssetApi(client);
  // 同题连续保存或移除设置时，后一笔必须等前一笔结束。其他题可以同时保存。
  const writes = new Map<string, Promise<unknown>>();
  function orderRecipeWrite<T>(path: string, write: () => Promise<T>): Promise<T> {
    const previous = writes.get(path);
    const pending = previous ? previous.then(write, write) : write();
    writes.set(path, pending);
    return pending.finally(() => {
      if (writes.get(path) === pending) writes.delete(path);
    });
  }
  return {
    login: (request) =>
      client.request<LoginResponse>(API_PATHS.login, { method: "POST", body: request, csrf: true }),
    logout: () =>
      client.request<{ readonly ok: true }>(API_PATHS.logout, { method: "POST", csrf: true }),
    me: () => client.request<MeResponse>(API_PATHS.me),
    getLlmSettings: () => client.request<LlmSettingsResponse>(API_PATHS.llmSettings),
    updateLlmSettings: (request) =>
      client.request<LlmSettingsResponse>(API_PATHS.llmSettings, {
        method: "POST",
        body: request,
        csrf: true,
      }),
    listLlmModels: (request = {}) =>
      client.request<LlmModelsResponse>(API_PATHS.llmModels, {
        method: "POST",
        body: request,
        csrf: true,
      }),
    listForms: () => client.request<ListFormsResponse>(API_PATHS.forms),
    submissions: (formId, versionId) => client.request<SubmissionsResponse>(API_PATHS.submissions(formId, versionId)),
    createForm: (request) =>
      client.request<CreateFormResponse>(API_PATHS.forms, {
        method: "POST",
        body: request,
        // 写操作必须带 CSRF 头，否则服务端 403（`http.ts` 顶部第 1 条规矩）。
        csrf: true,
      }),
    publishForm: (formId, request) =>
      client.request<PublishResponse>(API_PATHS.publish(formId), {
        method: "POST",
        body: request,
        csrf: true,
      }),
    deleteForm: (formId) =>
      client.request<DeleteFormResponse>(API_PATHS.deleteForm(formId), {
        method: "DELETE",
        csrf: true,
      }),
    grade: (formId, submissionId, request) =>
      client.request<GradeResponse>(API_PATHS.gradeSubmission(formId, submissionId), {
        method: "POST",
        body: request,
        csrf: true,
      }),
    uploadAsset: (formId, file, signal) => assetApi.upload(formId, file, signal),
    generateFigure: (formId, request, signal) =>
      client.request<FigureGenerateResponse>(API_PATHS.formFigure(formId), {
        method: "POST",
        body: request,
        csrf: true,
        ...(signal ? { signal } : {}),
      }),
    renderFigure: (formId, request, signal) =>
      client.request<FigureGenerateResponse>(API_PATHS.formFigureRender(formId), {
        method: "POST",
        body: request,
        csrf: true,
        ...(signal ? { signal } : {}),
      }),
    listFigureRecipes: (formId) =>
      client.request<ListFigureRecipesResponse>(API_PATHS.formFigureRecipes(formId)),
    saveFigureRecipe: (formId, itemId, request) => {
      const path = API_PATHS.formFigureRecipe(formId, itemId);
      return orderRecipeWrite(path, () => client.request<SaveFigureRecipeResponse>(path, {
        method: "PUT",
        body: request,
        csrf: true,
      }));
    },
    deleteFigureRecipe: (formId, itemId) => {
      const path = API_PATHS.formFigureRecipe(formId, itemId);
      return orderRecipeWrite(path, () => client.request<{ readonly ok: true }>(path, {
        method: "DELETE",
        csrf: true,
      }));
    },
    getForm: (formId, versionId) => client.request<FormDetailResponse>(API_PATHS.form(formId, versionId)),
    getSettings: (formId) => client.request<FormSettingsResponse>(API_PATHS.formSettings(formId)),
    updateSettings: (formId, request) =>
      client.request<FormSettingsResponse>(API_PATHS.formSettings(formId), {
        method: "POST",
        body: request,
        csrf: true,
      }),
    getRoster: (formId) => client.request<FormRosterResponse>(API_PATHS.formRoster(formId)),
    updateRoster: (formId, request) =>
      client.request<FormRosterResponse>(API_PATHS.formRoster(formId), {
        method: "POST",
        body: request,
        csrf: true,
      }),
    patchForm: (formId, request) =>
      client.request<PatchFormResponse>(API_PATHS.patchForm(formId), {
        // PATCH 而不是 POST：路径与语义都跟服务端注册的那条对齐，
        // 也让「改了什么」在浏览器网络面板里一眼可辨。
        method: "PATCH",
        body: request,
        csrf: true,
      }),
    aiGrade: (formId, submissionId, request) =>
      client.request<AiGradeResponse>(API_PATHS.aiGrade(formId, submissionId), {
        method: "POST",
        body: request,
        csrf: true,
      }),
    undoDraft: (formId, request) =>
      client.request<UndoDraftResponse>(API_PATHS.undoDraft(formId), {
        method: "POST",
        body: request,
        csrf: true,
      }),
    redoDraft: (formId, request) =>
      client.request<RedoDraftResponse>(API_PATHS.redoDraft(formId), {
        method: "POST",
        body: request,
        csrf: true,
      }),
    suggestPatch: (formId, request) =>
      client.request<SuggestPatchResponse>(API_PATHS.suggestPatch(formId), {
        method: "POST",
        body: request,
        csrf: true,
      }),
    supplementItem: (formId, request) =>
      client.request<SupplementItemResponse>(API_PATHS.supplementItem(formId), {
        method: "POST",
        body: request,
        csrf: true,
      }),
    remedialBlueprint: (formId, body) =>
      client.request<RemedialBlueprintResponse>(API_PATHS.remedialBlueprint(formId), {
        method: "POST",
        body,
        csrf: true,
      }),
    rewriteExplanation: (request) => {
      const body: RewriteExplanationRequest = {
        item: toWireRewriteItem(request.item),
        ...(request.verifyReason === undefined ? {} : { verifyReason: request.verifyReason }),
      };
      return client.request<RewriteExplanationResponse>(API_PATHS.rewriteExplanation, {
        method: "POST",
        body,
        csrf: true,
      });
    },
    independentReview: (body, signal) => client.request<IndependentReviewResponse>(API_PATHS.independentReview, {
      method: "POST", body, csrf: true, signal,
    }),
    regenerateItems: (request, options) => {
      const body = {
        requirement: request.requirement,
        kind: request.kind,
        mode: request.mode,
        existingItems: request.existingItems.map(toWireRewriteItem),
        ...(request.blueprint === undefined ? {} : { blueprint: request.blueprint }),
        ...(request.targetItemId === undefined ? {} : { targetItemId: request.targetItemId }),
        ...(request.missingNumbers === undefined
          ? {}
          : { missingNumbers: [...request.missingNumbers] }),
        ...(request.instruction === undefined ? {} : { instruction: request.instruction }),
      };
      return client.request<RegenerateItemsResponse>(API_PATHS.regenerateItems, {
        method: "POST",
        body,
        csrf: true,
        ...(options?.signal === undefined ? {} : { signal: options.signal }),
      });
    },
    previewFigure: (request, signal) =>
      client.request<PreviewFigureResponse>(API_PATHS.previewFigure, {
        method: "POST",
        ...(signal ? { signal } : {}),
        body: request,
        csrf: true,
      }),
  };
}
