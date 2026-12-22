import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import type {
  CreateFormRequest,
  CreateFormResponse,
  FormBlueprint,
  FormDetailResponse,
  FormItem,
  PatchFormRequest,
} from "@intentform/schema";

import type { ApiResult } from "../api/http";
import type { TeacherApi } from "../api/teacher";
import { figureContentSignatureOf, type PreviewFigureEntry } from "../figure/auto-preview";
import type { ReadyFigureCandidate } from "../figure/figure-state";
import { buildPublishDraft } from "./build-draft";
import {
  SaveDraftPanel,
  persistPreviewFigures,
  saveDraftWithFigures,
  syncLateReadyPreviewFigures,
  syncLateUpdatedExplanations,
  type SaveDraftApi,
  type SaveDraftPhase,
  type UploadedFigureAsset,
} from "./SaveDraftPanel";

/** 保存面板在 SSR 下不调接口；桩只为满足类型，真调用会立刻炸出来。 */
const API: Pick<TeacherApi, "createForm"> = {
  createForm: async () => {
    throw new Error("保存面板的静态渲染不应发请求");
  },
};

const CREATED: CreateFormResponse = {
  ok: true,
  form: {
    id: "form-1",
    title: "高三数学卷",
    kind: "quiz",
    status: "draft",
    draftVersionId: "version-1",
    updatedAt: "2026-11-05T08:00:00.000Z",
  },
  version: {
    id: "version-1",
    n: 1,
    source: "generate",
    promptVersion: "gen_1",
    createdAt: "2026-11-05T08:00:00.000Z",
  },
};

describe("SaveDraftPanel", () => {
  it("未保存时只有「保存为草稿」，不再出现「保存并发布」", () => {
    const markup = renderToStaticMarkup(
      createElement(SaveDraftPanel, {
        fields: [],
        requirementText: "出一份高三数学卷",
        kind: "quiz",
        objectives: [],
        api: API,
        saved: null,
        onSaved: () => undefined,
      }),
    );
    expect(markup).toContain("保存为草稿");
    expect(markup).not.toContain("保存并发布");
    expect(markup).toContain('data-testid="save-draft"');
  });

  it("保存后给出草稿版本与编辑器入口，不在这里发布", () => {
    const markup = renderToStaticMarkup(
      createElement(SaveDraftPanel, {
        fields: [],
        requirementText: "出一份高三数学卷",
        kind: "quiz",
        objectives: [],
        api: API,
        saved: CREATED,
        onSaved: () => undefined,
      }),
    );
    expect(markup).toContain("已保存第 1 版草稿");
    expect(markup).toContain("/forms/form-1/edit");
    expect(markup).toContain("去编辑并发布");
    expect(markup).not.toContain("/publish");
  });

  it("带蓝图保存预览优先显示 blueprint.title，而不是首个「一、单项选择题」分节名", () => {
    const blueprint: FormBlueprint = {
      title: "高三数学综合测评卷",
      kind: "quiz",
      sections: [{ title: "一、单项选择题", count: 1 }],
      totalCount: 1,
      typeMix: { single: 1 },
      totalScore: 5,
      knowledgePoints: [{ id: "kp_func", name: "函数性质" }],
    };
    const fields: readonly FormItem[] = [
      { type: "section", id: "sec_1", title: "一、单项选择题" },
      {
        type: "single",
        id: "q_1",
        title: "已知函数 $f(x)=x^2$",
        required: true,
        score: 5,
        knowledgePoint: "kp_func",
        options: [
          { id: "a", text: "偶函数" },
          { id: "b", text: "奇函数" },
        ],
        answer: "a",
      },
    ];
    const markup = renderToStaticMarkup(
      createElement(SaveDraftPanel, {
        fields,
        requirementText: "出一份高三数学综合测评卷",
        kind: "quiz",
        objectives: blueprint.knowledgePoints,
        blueprint,
        api: API,
        saved: null,
        onSaved: () => undefined,
      }),
    );
    expect(markup).toContain('data-testid="draft-title"');
    expect(markup).toContain('value="高三数学综合测评卷"');
    expect(markup).not.toContain('value="一、单项选择题"');
  });
});

describe("persistPreviewFigures（#5 保存草稿自动上传落盘）", () => {
  const FIELDS: readonly FormItem[] = [
    {
      id: "q_1",
      type: "short",
      title: "抛物线图像题 1",
      required: true,
      score: 5,
      maxLength: 200,
    },
    {
      id: "q_2",
      type: "short",
      title: "抛物线图像题 2",
      required: true,
      score: 5,
      maxLength: 200,
    },
  ];

  const READY: PreviewFigureEntry = {
    status: "ready",
    candidate: {
      ok: true,
      status: "ready",
      templateId: "M01",
      spec: {
        templateId: "M01",
        a: 1,
        b: 0,
        c: 0,
        xMin: -4,
        xMax: 4,
        showAxisOfSymmetry: false,
        showVertex: false,
        showRoots: false,
        showYIntercept: false,
      },
      svg: '<svg xmlns="http://www.w3.org/2000/svg" width="560" height="340"></svg>',
      width: 560,
      height: 340,
      alt: "抛物线图像",
      legend: [],
      warnings: [],
      cached: false,
      source: "mock",
      promptVersion: "figure.v3",
    },
  };

  it.each(["rasterize", "upload", "patch"])("在 %s 后取消不再发下一步请求或报告关联成功", async stop => {
    let alive = true;
    const calls: string[] = [];
    const finish = (name: string) => {
      calls.push(name);
      if (stop === name) alive = false;
    };
    const result = await persistPreviewFigures({
      created: CREATED, fields: FIELDS, previewFigures: { q_1: READY },
      isAlive: () => alive,
      rasterize: async () => {
        finish("rasterize");
        return new File([], "plot.png");
      },
      api: {
        ...API,
        uploadAsset: async () => {
          finish("upload");
          return { ok: true, data: { ok: true, assetId: "asset_one", mime: "image/png", byteLength: 1 } };
        },
        patchForm: async () => {
          finish("patch");
          return { ok: false, failure: { status: 409, code: "version_conflict", message: "冲突" } };
        },
        saveFigureRecipe: async () => {
          finish("recipe");
          throw new Error("不得保存配方");
        },
      },
    });
    const order = ["rasterize", "upload", "patch"];
    expect(calls).toEqual(order.slice(0, order.indexOf(stop) + 1));
    expect(result).toEqual({
      saved: CREATED, notice: null, syncedCandidates: {}, uploadedCount: 0,
      failedCount: 0, patchedOk: false, versionConflict: false,
    });
  });

  it.each(["missing", "failed", "cancelled"])("晚到补图刷新草稿 %s 时不得使用旧版补写", async mode => {
    let alive = true;
    let attempts = 0;
    const result = await syncLateReadyPreviewFigures({
      saved: CREATED, fields: FIELDS, previewFigures: { q_1: READY, q_2: READY },
      syncedCandidates: { q_1: READY.candidate }, refreshBeforeSync: true, isAlive: () => alive,
      api: {
        ...API,
        ...(mode === "missing" ? {} : {
          getForm: async (): Promise<ApiResult<FormDetailResponse>> => {
            if (mode === "cancelled") alive = false;
            return { ok: false, failure: { status: 500, code: "internal", message: "读取失败" } };
          },
        }),
        uploadAsset: async () => { attempts++; throw new Error("禁止上传"); },
        patchForm: async () => { attempts++; throw new Error("禁止保存"); },
      },
    });
    expect(attempts).toBe(0);
    expect(result.saved).toBe(CREATED);
    expect(result.attempted).toBe(alive);
    expect(result.versionConflict).toBe(alive);
    expect(result.failedItemIds).toEqual(alive ? ["q_2"] : []);
  });

  it("晚到解析仅补写已完成且有变化的题，取消后不把本次结果标记为已保存", async () => {
    const updates: PatchFormRequest[] = [];
    let alive = true;
    const result = await syncLateUpdatedExplanations({
      saved: CREATED,
      fields: FIELDS.map(field => ({ ...field, explanation: "新解析" })),
      pendingItemIds: ["q_1", "q_2"], syncedExplanations: { q_1: "原解析", q_2: "原解析" },
      explanationSync: { q_1: { status: "loading" } },
      isAlive: () => alive,
      api: {
        ...API,
        patchForm: async (_, request) => {
          updates.push(request);
          alive = false;
          return { ok: false, failure: { status: 409, code: "version_conflict", message: "冲突" } };
        },
      },
    });
    expect(updates).toEqual([{
      baseVersionId: CREATED.version.id,
      ops: [{ op: "setExplanation", itemId: "q_2", explanation: "新解析" }],
    }]);
    expect(result).toMatchObject({
      attempted: false, failed: false, versionConflict: false, failedItemIds: [], resolvedItemIds: [],
    });
  });

  it("保存前重查旧预览图，签名一致也不自动上传与二次项系数矛盾的图", async () => {
    const item: FormItem = {id:"q_1",type:"short",title:"画出 y=-x² 的图像",required:true,score:5,maxLength:200};
    let requests = 0;
    const result = await persistPreviewFigures({
      created:CREATED,fields:[item],
      previewFigures:{q_1:{...READY,contentSignature:figureContentSignatureOf(item)}},
      api:{
        createForm: async () => ({ok:true,data:CREATED}),
        uploadAsset: async () => { requests++; throw new Error("不应上传"); },
        patchForm: async () => { requests++; throw new Error("不应修改草稿"); },
      },
      rasterize: async () => { requests++; throw new Error("不应转换图片"); },
    });
    expect(requests).toBe(0);
    expect(result.uploadedCount).toBe(0);
    expect(result.saved).toBe(CREATED);
  });

  it("依次上传保留的预览图并合并一条 patchForm(setImage ops) + saveFigureRecipe；单题失败不阻断草稿保存", async () => {
    const patchCalls: PatchFormRequest[] = [];
    const recipeCalls: string[] = [];
    let uploadIndex = 0;

    const api: SaveDraftApi = {
      createForm: async () => ({ ok: true, data: CREATED }),
      uploadAsset: async () => {
        uploadIndex += 1;
        if (uploadIndex === 2) {
          return { ok: false, failure: { status: 500, code: "internal", message: "上传失败" } };
        }
        return {
          ok: true,
          data: {
            ok: true,
            assetId: "asset_fig_1",
            mime: "image/png",
            byteLength: 128,
          },
        };
      },
      patchForm: async (_formId, request) => {
        patchCalls.push(request);
        return {
          ok: true,
          data: {
            ok: true,
            form: { ...CREATED.form, draftVersionId: "version-2" },
            version: { ...CREATED.version, id: "version-2", n: 2, source: "patch" },
            schema: {
              meta: { version: 1, kind: "quiz", title: "高三数学卷", objectives: [] },
              items: [...FIELDS],
            },
            changes: [],
            issues: [],
          },
        };
      },
      saveFigureRecipe: async (_formId, itemId, req) => {
        recipeCalls.push(`${itemId}:${req.assetId}`);
        return {
          ok: true,
          data: {
            ok: true,
            recipe: {
              itemId,
              assetId: req.assetId,
              templateId: "M01",
              templateVersion: "svg-engine.v2",
              spec: req.spec,
              alt: req.alt,
              legend: req.legend,
              annotations: req.annotations ?? [],
              updatedAt: "2026-12-07T00:00:00.000Z",
            },
          },
        };
      },
    };

    const result = await persistPreviewFigures({
      created: CREATED,
      fields: FIELDS,
      previewFigures: { q_1: READY, q_2: READY },
      api,
      rasterize: async () => new File([new Uint8Array([1, 2, 3])], "figure.png", { type: "image/png" }),
    });

    expect(patchCalls).toHaveLength(1);
    const firstPatch = patchCalls[0];
    expect(firstPatch && "ops" in firstPatch ? firstPatch.ops : []).toEqual([
      { op: "setImage", itemId: "q_1", image: { assetId: "asset_fig_1", alt: "抛物线图像" } },
    ]);
    expect(recipeCalls).toEqual(["q_1:asset_fig_1"]);
    expect(result.saved.version.n).toBe(2);
    expect(result.notice).toContain("1 张配图");
    expect(result.notice).toContain("1 张上传失败");
  });

  it("配图仍在 loading 时点保存且 createForm 期间变为 ready：等待收口后仍完整上传并 patchForm(setImage)", async () => {
    let latestFigures: Readonly<Record<string, PreviewFigureEntry>> = {
      q_1: { status: "loading" },
      q_2: { status: "loading" },
    };
    const phases: SaveDraftPhase[] = [];
    const uploadedFormIds: string[] = [];
    const patchCalls: PatchFormRequest[] = [];
    const recipeCalls: string[] = [];

    let resolveCreate: ((value: ApiResult<CreateFormResponse>) => void) | undefined;
    let resolvePendingFigures: (() => void) | undefined;
    const pendingFiguresBatch = new Promise<void>((resolve) => {
      resolvePendingFigures = resolve;
    });

    const api: SaveDraftApi = {
      createForm: () =>
        new Promise<ApiResult<CreateFormResponse>>((resolve) => {
          resolveCreate = resolve;
        }),
      uploadAsset: async (formId) => {
        uploadedFormIds.push(formId);
        return {
          ok: true,
          data: {
            ok: true,
            assetId: `asset_${String(uploadedFormIds.length)}`,
            mime: "image/png",
            byteLength: 128,
          },
        };
      },
      patchForm: async (_formId, request) => {
        patchCalls.push(request);
        return {
          ok: true,
          data: {
            ok: true,
            form: { ...CREATED.form, draftVersionId: "version-2" },
            version: { ...CREATED.version, id: "version-2", n: 2, source: "patch" },
            schema: {
              meta: { version: 1, kind: "quiz", title: "高三数学卷", objectives: [] },
              items: [...FIELDS],
            },
            changes: [],
            issues: [],
          },
        };
      },
      saveFigureRecipe: async (_formId, itemId, req) => {
        recipeCalls.push(`${itemId}:${req.assetId}`);
        return {
          ok: true,
          data: {
            ok: true,
            recipe: {
              itemId,
              assetId: req.assetId,
              templateId: "M01",
              templateVersion: "svg-engine.v2",
              spec: req.spec,
              alt: req.alt,
              legend: req.legend,
              annotations: req.annotations ?? [],
              updatedAt: "2026-12-07T00:00:00.000Z",
            },
          },
        };
      },
    };

    const request: CreateFormRequest = {
      title: "高三数学卷",
      kind: "quiz",
      source: "generate",
      schema: {
        meta: { version: 1, kind: "quiz", title: "高三数学卷", objectives: [] },
        items: [
          {
            id: "q_1",
            type: "short",
            title: "抛物线图像题 1",
            required: true,
            score: 5,
            maxLength: 200,
          },
          {
            id: "q_2",
            type: "short",
            title: "抛物线图像题 2",
            required: true,
            score: 5,
            maxLength: 200,
          },
        ],
      },
    };

    const savePromise = saveDraftWithFigures({
      request,
      fields: FIELDS,
      api,
      getLatestPreviewFigures: () => latestFigures,
      waitForPendingPreviewFigures: async () => {
        await pendingFiguresBatch;
        return { figures: latestFigures, pendingItemIds: [] };
      },
      rasterize: async () => new File([new Uint8Array([1, 2, 3])], "figure.png", { type: "image/png" }),
      onPhase: (phase) => {
        phases.push(phase);
      },
    });

    // 1) createForm 尚未返回时，q_1 已就绪，q_2 仍在加载中
    latestFigures = { q_1: READY, q_2: { status: "loading" } };
    resolveCreate?.({ ok: true, data: CREATED });
    await Promise.resolve();

    // 2) createForm 返回后，q_2 变为 ready（若中途被移除也不会误传）
    latestFigures = { q_1: READY, q_2: READY };
    resolvePendingFigures?.();

    const outcome = await savePromise;
    expect(outcome.ok).toBe(true);
    if (outcome.ok !== true) return;

    expect(phases).toContain("waiting_figures");
    expect(phases).toContain("uploading_figures");
    expect(uploadedFormIds).toEqual(["form-1", "form-1"]);
    expect(patchCalls).toHaveLength(1);
    const firstPatch = patchCalls[0];
    expect(firstPatch && "ops" in firstPatch ? firstPatch.ops : []).toEqual([
      { op: "setImage", itemId: "q_1", image: { assetId: "asset_1", alt: "抛物线图像" } },
      { op: "setImage", itemId: "q_2", image: { assetId: "asset_2", alt: "抛物线图像" } },
    ]);
    expect(recipeCalls).toEqual(["q_1:asset_1", "q_2:asset_2"]);
    expect(outcome.saved.version.n).toBe(2);
    expect(outcome.notice).toContain("2 张配图");
  });

  it("Round 3：采纳答案后解析重写仍在途时点击保存，等待重写收口后再调 createForm 且落库新解析而非旧解析", async () => {
    const initialItem: Extract<FormItem, { readonly type: "single" }> = {
      id: "q_ans_1",
      type: "single",
      title: "1 + 1 = ?",
      required: true,
      options: [
        { id: "a", text: "1" },
        { id: "b", text: "2" },
      ],
      answer: "b",
      explanation: "旧解析：误选 a",
      score: 5,
    };
    const initialFields: readonly FormItem[] = [initialItem];
    let latestFields: readonly FormItem[] = initialFields;
    const capturedRequests: CreateFormRequest[] = [];
    const phases: SaveDraftPhase[] = [];

    let resolveRewrite: (() => void) | undefined;
    const pendingRewrite = new Promise<void>((resolve) => {
      resolveRewrite = resolve;
    });

    const api: SaveDraftApi = {
      createForm: async (req) => {
        capturedRequests.push(req);
        return { ok: true, data: CREATED };
      },
    };

    const savePromise = saveDraftWithFigures({
      fields: initialFields,
      buildDraft: (f) => buildPublishDraft(f, "数学小测", "quiz", []),
      api,
      getLatestPreviewFigures: () => ({}),
      waitForPendingExplanationRewrites: async () => {
        await pendingRewrite;
        return latestFields;
      },
      onPhase: (phase) => {
        phases.push(phase);
      },
    });

    // 重写未返回前，createForm 不应提前带着旧解析发出去
    await Promise.resolve();
    expect(capturedRequests).toHaveLength(0);
    expect(phases).toContain("syncing_explanations");

    // 重写返回新解析，随后保存继续
    latestFields = [
      {
        ...initialItem,
        explanation: "新解析：1+1=2，故选 b。",
      },
    ];
    resolveRewrite?.();

    const outcome = await savePromise;
    expect(outcome.ok).toBe(true);
    expect(capturedRequests).toHaveLength(1);
    const savedItem = capturedRequests[0]?.schema.items[0];
    expect(savedItem?.type === "single" ? savedItem.explanation : undefined).toBe(
      "新解析：1+1=2，故选 b。",
    );
  });

  it("Round 3：自动配图超过等待超时才变 ready → 超时给明确未同步提示，就绪后自动补写（上传 + setImage + 更新版本）零漏图", async () => {
    let latestFigures: Readonly<Record<string, PreviewFigureEntry>> = {
      q_1: { status: "loading" },
    };
    const uploadedFormIds: string[] = [];
    const patchCalls: PatchFormRequest[] = [];
    const recipeCalls: string[] = [];

    const api: SaveDraftApi = {
      createForm: async () => ({ ok: true, data: CREATED }),
      uploadAsset: async (formId) => {
        uploadedFormIds.push(formId);
        return {
          ok: true,
          data: {
            ok: true,
            assetId: "asset_late_1",
            mime: "image/png",
            byteLength: 128,
          },
        };
      },
      patchForm: async (_formId, req) => {
        patchCalls.push(req);
        return {
          ok: true,
          data: {
            ok: true,
            form: { ...CREATED.form, draftVersionId: "version-2" },
            version: { ...CREATED.version, id: "version-2", n: 2, source: "patch" },
            schema: {
              meta: { version: 1, kind: "quiz", title: "高三数学卷", objectives: [] },
              items: [...FIELDS],
            },
            changes: [],
            issues: [],
          },
        };
      },
      saveFigureRecipe: async (_formId, itemId, req) => {
        recipeCalls.push(`${itemId}:${req.assetId}`);
        return {
          ok: true,
          data: {
            ok: true,
            recipe: {
              itemId,
              assetId: req.assetId,
              templateId: "M01",
              templateVersion: "svg-engine.v2",
              spec: req.spec,
              alt: req.alt,
              legend: req.legend,
              annotations: req.annotations ?? [],
              updatedAt: "2026-12-07T00:00:00.000Z",
            },
          },
        };
      },
    };

    // 1) 模拟 15s 等待超时：q_1 仍在 loading
    const initialSave = await saveDraftWithFigures({
      fields: FIELDS,
      buildDraft: (f) => buildPublishDraft(f, "高三数学卷", "quiz", []),
      api,
      getLatestPreviewFigures: () => latestFigures,
      waitForPendingPreviewFigures: async () => ({
        figures: latestFigures,
        pendingItemIds: ["q_1"],
      }),
      rasterize: async () => new File([new Uint8Array([1, 2, 3])], "figure.png", { type: "image/png" }),
    });

    expect(initialSave.ok).toBe(true);
    if (initialSave.ok !== true) return;
    expect(initialSave.saved.version.n).toBe(1);
    expect(initialSave.pendingItemIds).toEqual(["q_1"]);
    // 绝不静默漏存：明确提示仍有配图在生成中并将在就绪后自动同步
    expect(initialSave.notice).toContain("1 张配图正在生成");
    expect(initialSave.notice).toContain("自动保存到草稿");
    expect(patchCalls).toHaveLength(0);

    // 2) 超时后 q_1 终于变为 ready，自动补写使用最新 saved.version.id 落盘
    latestFigures = { q_1: READY };
    const lateSync = await syncLateReadyPreviewFigures({
      saved: initialSave.saved,
      fields: FIELDS,
      previewFigures: latestFigures,
      syncedCandidates: initialSave.syncedCandidates,
      api,
      rasterize: async () => new File([new Uint8Array([1, 2, 3])], "figure.png", { type: "image/png" }),
    });

    expect(lateSync.attempted).toBe(true);
    expect(lateSync.failed).toBe(false);
    expect(uploadedFormIds).toEqual(["form-1"]);
    expect(patchCalls).toHaveLength(1);
    const patch = patchCalls[0];
    expect(patch?.baseVersionId).toBe("version-1");
    expect(patch && "ops" in patch ? patch.ops : []).toEqual([
      { op: "setImage", itemId: "q_1", image: { assetId: "asset_late_1", alt: "抛物线图像" } },
    ]);
    expect(recipeCalls).toEqual(["q_1:asset_late_1"]);
    expect(lateSync.saved.version.n).toBe(2);
    expect(lateSync.notice).toContain("已保存 1 张配图");

    // 3) 同一候选再次触发不会重复上传
    const secondPass = await syncLateReadyPreviewFigures({
      saved: lateSync.saved,
      fields: FIELDS,
      previewFigures: latestFigures,
      syncedCandidates: lateSync.syncedCandidates,
      api,
      rasterize: async () => new File([new Uint8Array([1, 2, 3])], "figure.png", { type: "image/png" }),
    });
    expect(secondPass.attempted).toBe(false);
    expect(patchCalls).toHaveLength(1);
  });

  it("Round 4：解析重写超过 10s 等待超时 → 保存给明确提示并在重写完成后自动补写 setExplanation 推进版本（Major #3）", async () => {
    const initialItem: Extract<FormItem, { readonly type: "single" }> = {
      id: "q_slow_exp",
      type: "single",
      title: "1 + 1 = ?",
      required: true,
      options: [
        { id: "a", text: "1" },
        { id: "b", text: "2" },
      ],
      answer: "b",
      explanation: "旧解析：误选 a",
      score: 5,
    };
    const patchCalls: PatchFormRequest[] = [];
    const api: SaveDraftApi = {
      createForm: async () => ({ ok: true, data: CREATED }),
      patchForm: async (_formId, req) => {
        patchCalls.push(req);
        return {
          ok: true,
          data: {
            ok: true,
            form: { ...CREATED.form, draftVersionId: "version-2" },
            version: { ...CREATED.version, id: "version-2", n: 2, source: "patch" },
            schema: {
              meta: { version: 1, kind: "quiz", title: "高三数学卷", objectives: [] },
              items: [{ ...initialItem, explanation: "新解析：1+1=2，故选 b。" }],
            },
            changes: [],
            issues: [],
          },
        };
      },
    };

    // 1) 等待超时：waitForPendingExplanationRewrites 返回旧解析 + pendingItemIds
    const initialSave = await saveDraftWithFigures({
      fields: [initialItem],
      buildDraft: (f) => buildPublishDraft(f, "高三数学卷", "quiz", []),
      api,
      getLatestPreviewFigures: () => ({}),
      waitForPendingExplanationRewrites: async () => ({
        fields: [initialItem],
        pendingItemIds: ["q_slow_exp"],
      }),
    });

    expect(initialSave.ok).toBe(true);
    if (initialSave.ok !== true) return;
    expect(initialSave.pendingExplanationIds).toEqual(["q_slow_exp"]);
    expect(initialSave.syncedExplanations["q_slow_exp"]).toBe("旧解析：误选 a");
    expect(initialSave.notice).toContain("1 道题的解析正在生成");
    expect(initialSave.notice).toContain("自动保存到草稿");

    // 2) 稍后重写完成：自动带 baseVersionId 补写 setExplanation 到同一草稿
    const updatedFields: readonly FormItem[] = [
      { ...initialItem, explanation: "新解析：1+1=2，故选 b。" },
    ];
    const lateExp = await syncLateUpdatedExplanations({
      saved: initialSave.saved,
      fields: updatedFields,
      pendingItemIds: initialSave.pendingExplanationIds,
      syncedExplanations: initialSave.syncedExplanations,
      explanationSync: {},
      api,
    });

    expect(lateExp.attempted).toBe(true);
    expect(lateExp.failed).toBe(false);
    expect(lateExp.resolvedItemIds).toEqual(["q_slow_exp"]);
    expect(lateExp.saved.version.id).toBe("version-2");
    expect(lateExp.saved.version.n).toBe(2);
    expect(lateExp.notice).toContain("已将 1 道题的新解析保存到草稿");
    expect(patchCalls).toHaveLength(1);
    expect(patchCalls[0]?.baseVersionId).toBe("version-1");
    expect(patchCalls[0] && "ops" in patchCalls[0] ? patchCalls[0].ops : []).toEqual([
      { op: "setExplanation", itemId: "q_slow_exp", explanation: "新解析：1+1=2，故选 b。" },
    ]);

    // 3) 若晚到解析补写遇到 409 version_conflict，刷新版本并核对答案/题干一致后基于 v2 补写成功；若远端答案已变则跳过覆盖
    const conflictBaseVersions: string[] = [];
    const detailV2Same: FormDetailResponse = {
      ok: true,
      form: { ...CREATED.form, draftVersionId: "version-2" },
      version: { ...CREATED.version, id: "version-2", n: 2, source: "patch" },
      schema: {
        meta: { version: 1, kind: "quiz", title: "高三数学卷", objectives: [] },
        items: [initialItem],
      },
      redoAvailable: false,
    };
    const conflictApi: SaveDraftApi = {
      createForm: async () => ({ ok: true, data: CREATED }),
      getForm: async () => ({ ok: true, data: detailV2Same }),
      patchForm: async (_formId, req) => {
        conflictBaseVersions.push(req.baseVersionId);
        if (req.baseVersionId === "version-1") {
          return {
            ok: false,
            failure: { status: 409, code: "version_conflict", message: "版本冲突" },
          };
        }
        return {
          ok: true,
          data: {
            ok: true,
            form: { ...CREATED.form, draftVersionId: "version-3" },
            version: { ...CREATED.version, id: "version-3", n: 3, source: "patch" },
            schema: detailV2Same.schema,
            changes: [],
            issues: [],
          },
        };
      },
    };
    const expConflict = await syncLateUpdatedExplanations({
      saved: initialSave.saved,
      fields: updatedFields,
      pendingItemIds: ["q_slow_exp"],
      syncedExplanations: initialSave.syncedExplanations,
      explanationSync: {},
      api: conflictApi,
    });
    expect(expConflict.failed).toBe(true);
    expect(expConflict.versionConflict).toBe(true);
    expect(expConflict.notice).toContain("更新草稿并补充内容");

    const expRecovered = await syncLateUpdatedExplanations({
      saved: expConflict.saved,
      fields: updatedFields,
      pendingItemIds: ["q_slow_exp"],
      syncedExplanations: expConflict.syncedExplanations,
      explanationSync: {},
      refreshBeforeSync: true,
      api: conflictApi,
    });
    expect(expRecovered.failed).toBe(false);
    expect(expRecovered.versionConflict).toBe(false);
    expect(expRecovered.saved.version.id).toBe("version-3");
    expect(conflictBaseVersions).toEqual(["version-1", "version-2"]);
  });

  it("Round 4：同题 ID 下旧题干 y=x² 的配图遇新题干 y=-x² 时，保存与晚到补写均拒绝上传和 setImage（Major #4）", async () => {
    const oldItem: FormItem = {
      id: "q_1",
      type: "short",
      title: "画抛物线 y=x²",
      required: true,
      score: 5,
      maxLength: 200,
    };
    const newItem: FormItem = {
      ...oldItem,
      title: "画抛物线 y=-x²",
    };
    const staleReady: PreviewFigureEntry = {
      ...READY,
      contentSignature: figureContentSignatureOf(oldItem),
    };

    let uploadCalls = 0;
    let patchCalls = 0;
    const api: SaveDraftApi = {
      createForm: async () => ({ ok: true, data: CREATED }),
      uploadAsset: async () => {
        uploadCalls += 1;
        return {
          ok: true,
          data: { ok: true, assetId: "asset_stale", mime: "image/png", byteLength: 64 },
        };
      },
      patchForm: async () => {
        patchCalls += 1;
        throw new Error("旧题干配图不应触发 patchForm");
      },
    };

    const persisted = await persistPreviewFigures({
      created: CREATED,
      fields: [newItem],
      previewFigures: { q_1: staleReady },
      api,
      rasterize: async () => new File([new Uint8Array([1])], "figure.png", { type: "image/png" }),
    });
    expect(persisted.uploadedCount).toBe(0);
    expect(persisted.syncedCandidates).toEqual({});

    const lateSynced = await syncLateReadyPreviewFigures({
      saved: CREATED,
      fields: [newItem],
      previewFigures: { q_1: staleReady },
      syncedCandidates: {},
      api,
      rasterize: async () => new File([new Uint8Array([1])], "figure.png", { type: "image/png" }),
    });
    expect(lateSynced.attempted).toBe(false);
    expect(uploadCalls).toBe(0);
    expect(patchCalls).toBe(0);
  });

  it("Round 4：配图 patchForm 遇到 409 version_conflict 时提示刷新版本，重试刷新 v2、校验题目并复用已上传资产不重复上传（Major #5）", async () => {
    const itemV1: FormItem = FIELDS[0]!;
    const readyWithSig: PreviewFigureEntry = {
      ...READY,
      contentSignature: figureContentSignatureOf(itemV1),
    };
    const uploadedAssets = new Map<ReadyFigureCandidate, UploadedFigureAsset>();
    let uploadCalls = 0;
    let getFormCalls = 0;
    const patchBaseVersions: string[] = [];

    const detailV2: FormDetailResponse = {
      ok: true,
      form: { ...CREATED.form, draftVersionId: "version-2" },
      version: { ...CREATED.version, id: "version-2", n: 2, source: "patch" },
      schema: {
        meta: { version: 1, kind: "quiz", title: "高三数学卷", objectives: [] },
        items: [itemV1],
      },
      redoAvailable: false,
    };

    const api: SaveDraftApi = {
      createForm: async () => ({ ok: true, data: CREATED }),
      getForm: async () => {
        getFormCalls += 1;
        return { ok: true, data: detailV2 };
      },
      uploadAsset: async () => {
        uploadCalls += 1;
        return {
          ok: true,
          data: { ok: true, assetId: "asset_reused_1", mime: "image/png", byteLength: 128 },
        };
      },
      patchForm: async (_formId, req) => {
        patchBaseVersions.push(req.baseVersionId);
        if (req.baseVersionId === "version-1") {
          return {
            ok: false,
            failure: { status: 409, code: "version_conflict", message: "草稿已有新版本" },
          };
        }
        return {
          ok: true,
          data: {
            ok: true,
            form: { ...CREATED.form, draftVersionId: "version-3" },
            version: { ...CREATED.version, id: "version-3", n: 3, source: "patch" },
            schema: detailV2.schema,
            changes: [],
            issues: [],
          },
        };
      },
    };

    // 1) 首次补写基于 v1：上传成功并缓存资产，但 patchForm 命中 409 version_conflict
    const firstAttempt = await syncLateReadyPreviewFigures({
      saved: CREATED,
      fields: [itemV1],
      previewFigures: { q_1: readyWithSig },
      syncedCandidates: {},
      uploadedAssets,
      api,
      rasterize: async () => new File([new Uint8Array([1, 2, 3])], "figure.png", { type: "image/png" }),
    });

    expect(firstAttempt.failed).toBe(true);
    expect(firstAttempt.versionConflict).toBe(true);
    expect(firstAttempt.notice).toContain("草稿已在别处修改");
    expect(firstAttempt.notice).toContain("更新草稿并补充内容");
    expect(uploadCalls).toBe(1);
    expect(patchBaseVersions).toEqual(["version-1"]);

    // 2) 用户点击「更新草稿并补充内容」：拉取 v2、核对题目、复用已上传资产（uploadCalls 保持 1）、基于 version-2 成功关联到 v3
    const retryAfterRefresh = await syncLateReadyPreviewFigures({
      saved: firstAttempt.saved,
      fields: [itemV1],
      previewFigures: { q_1: readyWithSig },
      syncedCandidates: firstAttempt.syncedCandidates,
      uploadedAssets,
      refreshBeforeSync: true,
      api,
      rasterize: async () => {
        throw new Error("复用已上传资产时不应重复光栅化");
      },
    });

    expect(getFormCalls).toBe(1);
    expect(uploadCalls).toBe(1);
    expect(patchBaseVersions).toEqual(["version-1", "version-2"]);
    expect(retryAfterRefresh.failed).toBe(false);
    expect(retryAfterRefresh.versionConflict).toBe(false);
    expect(retryAfterRefresh.saved.version.id).toBe("version-3");
    expect(retryAfterRefresh.saved.version.n).toBe(3);

    // 3) 若服务端 v2 已改写目标题干，刷新版本后核对不匹配则自动跳过旧图，不误挂到改写后的题目
    const remoteChangedApi: SaveDraftApi = {
      ...api,
      getForm: async () => ({
        ok: true,
        data: {
          ...detailV2,
          schema: {
            ...detailV2.schema,
            items: [{ ...itemV1, title: "服务端 v2 已被改成另一道题" }],
          },
        },
      }),
      patchForm: async () => {
        throw new Error("目标题干已在 v2 变更，不应再发 setImage");
      },
    };
    const skippedOnRemoteChange = await syncLateReadyPreviewFigures({
      saved: CREATED,
      fields: [itemV1],
      previewFigures: { q_1: readyWithSig },
      syncedCandidates: {},
      uploadedAssets,
      refreshBeforeSync: true,
      api: remoteChangedApi,
    });
    expect(skippedOnRemoteChange.failed).toBe(false);
    expect(skippedOnRemoteChange.saved.version.id).toBe("version-2");
    expect(skippedOnRemoteChange.notice).toContain("未添加原配图");
  });

  it("Round 5：待补写解析绑定建稿快照——建稿期间改选 C 并手写解析立即作废补写，且 409 刷新发现远端已改解析时保留远端不覆盖（Major #3/#4）", async () => {
    const itemSavedB: Extract<FormItem, { readonly type: "single" }> = {
      id: "q_r5_exp",
      type: "single",
      title: "1 + 1 = ?",
      required: true,
      options: [
        { id: "a", text: "1" },
        { id: "b", text: "2" },
        { id: "c", text: "3" },
      ],
      answer: "b",
      explanation: "旧解析：原答 a",
      score: 5,
    };

    const initialSave = await saveDraftWithFigures({
      fields: [itemSavedB],
      buildDraft: (f) => buildPublishDraft(f, "高三数学卷", "quiz", []),
      api: {
        createForm: async () => ({ ok: true, data: CREATED }),
      },
      getLatestPreviewFigures: () => ({}),
      waitForPendingExplanationRewrites: async () => ({
        fields: [itemSavedB],
        pendingItemIds: ["q_r5_exp"],
      }),
    });
    expect(initialSave.ok).toBe(true);
    if (initialSave.ok !== true) return;

    // 1) Major #3：在创建响应返回前，教师将答案从 B 改为 C 并手写 C 的解析 → 必须作废待补写项，绝不把 C 的解析写进答案为 B 的草稿
    const editedToC: readonly FormItem[] = [
      { ...itemSavedB, answer: "c", explanation: "教师手写：关于 C 的解析" },
    ];
    let patchCalledForC = 0;
    const invalidated = await syncLateUpdatedExplanations({
      saved: initialSave.saved,
      fields: editedToC,
      pendingItemIds: initialSave.pendingExplanationIds,
      syncedExplanations: initialSave.syncedExplanations,
      syncedItemSnapshots: initialSave.syncedItemSnapshots,
      explanationSync: {},
      api: {
        createForm: async () => ({ ok: true, data: CREATED }),
        patchForm: async () => {
          patchCalledForC += 1;
          throw new Error("答案已由 B 改为 C，绝不能对已保存的 B 发送 setExplanation");
        },
      },
    });
    expect(patchCalledForC).toBe(0);
    expect(invalidated.attempted).toBe(false);
    expect(invalidated.resolvedItemIds).toEqual(["q_r5_exp"]);
    expect(invalidated.notice).toContain("未添加原解析");

    // 2) Major #4：409 刷新版本时，远端 v2 题干与答案 B 均未变，但另一窗口教师已手写修改了持久化解析 → 必须保留远端解析，绝不发 AI setExplanation 覆盖
    const aiRewrittenB: readonly FormItem[] = [
      { ...itemSavedB, explanation: "AI 重写后的 B 解析" },
    ];
    const remoteEditedV2: FormDetailResponse = {
      ok: true,
      form: { ...CREATED.form, draftVersionId: "version-2" },
      version: { ...CREATED.version, id: "version-2", n: 2, source: "patch" },
      schema: {
        meta: { version: 1, kind: "quiz", title: "高三数学卷", objectives: [] },
        items: [{ ...itemSavedB, explanation: "另一窗口教师手写解析" }],
      },
      redoAvailable: false,
    };
    let patchCalledOnRemoteEdited = 0;
    const preserved = await syncLateUpdatedExplanations({
      saved: initialSave.saved,
      fields: aiRewrittenB,
      pendingItemIds: ["q_r5_exp"],
      syncedExplanations: initialSave.syncedExplanations,
      // 刻意同时验证即使调用方不传 syncedItemSnapshots、仅传 syncedExplanations，也同样比对远端解析与原快照
      explanationSync: {},
      refreshBeforeSync: true,
      api: {
        createForm: async () => ({ ok: true, data: CREATED }),
        getForm: async () => ({ ok: true, data: remoteEditedV2 }),
        patchForm: async () => {
          patchCalledOnRemoteEdited += 1;
          throw new Error("远端解析已被教师修改，绝不能用 AI 解析覆盖 v2");
        },
      },
    });
    expect(patchCalledOnRemoteEdited).toBe(0);
    expect(preserved.attempted).toBe(true);
    expect(preserved.failed).toBe(false);
    expect(preserved.saved.version.id).toBe("version-2");
    expect(preserved.resolvedItemIds).toEqual(["q_r5_exp"]);
    expect(preserved.notice).toContain("保留最新草稿里的解析");
  });

  it("P1-1：改主考点后 persistPreviewFigures 与 409 刷新重试均拒绝上传/关联旧图；仅改分值则继续正常落盘", async () => {
    const blueprint: FormBlueprint = {
      title: "二次函数测验",
      kind: "quiz",
      sections: [{ title: "一、选择题", count: 1 }],
      totalCount: 1,
      typeMix: { single: 1 },
      totalScore: 5,
      knowledgePoints: [
        { id: "kp_quad", name: "二次函数" },
        { id: "kp_em", name: "电磁感应" },
      ],
      items: [
        {
          number: 1,
          section: 1,
          score: 5,
          type: "single",
          knowledgePoint: "kp_quad",
          difficulty: "basic",
          action: "读出抛物线顶点坐标",
          material: "二次函数抛物线图像",
        },
      ],
    };
    const secNode: FormItem = { id: "sec_1", type: "section", title: "一、选择题" };
    const origItem: Extract<FormItem, { readonly type: "single" }> = {
      id: "q_kp_persist",
      type: "single",
      title: "根据补充材料读出顶点纵坐标",
      required: true,
      options: [
        { id: "a", text: "-1" },
        { id: "b", text: "1" },
      ],
      answer: "a",
      score: 5,
      knowledgePoint: "kp_quad",
    };
    const candidate: ReadyFigureCandidate = {
      ok: true,
      status: "ready",
      templateId: "M01",
      spec: {
        templateId: "M01",
        a: 1,
        b: -2,
        c: 0,
        xMin: -4,
        xMax: 4,
        showAxisOfSymmetry: false,
        showVertex: false,
        showRoots: false,
        showYIntercept: false,
      },
      svg: '<svg xmlns="http://www.w3.org/2000/svg" width="560" height="340"></svg>',
      width: 560,
      height: 340,
      alt: "二次函数图像",
      legend: [],
      warnings: [],
      cached: false,
      source: "mock",
      promptVersion: "figure.v3",
    };
    const origSig = figureContentSignatureOf(origItem, blueprint.items![0]!);
    const previewFigures: Readonly<Record<string, PreviewFigureEntry>> = {
      q_kp_persist: { status: "ready", candidate, contentSignature: origSig },
    };

    // 1) 本地仅修改主考点 kp_quad -> kp_em：persistPreviewFigures 不得光栅化、上传或 setImage
    let rasterCalls = 0;
    let uploadCalls = 0;
    let patchCalls = 0;
    const blockedLocal = await persistPreviewFigures({
      created: CREATED,
      fields: [secNode, { ...origItem, knowledgePoint: "kp_em" }],
      previewFigures,
      blueprint,
      rasterize: async () => {
        rasterCalls += 1;
        return new File(["png"], "fig.png", { type: "image/png" });
      },
      api: {
        createForm: async () => ({ ok: true, data: CREATED }),
        uploadAsset: async () => {
          uploadCalls += 1;
          return { ok: true, data: { ok: true, assetId: "asset-1", mime: "image/png", byteLength: 12 } };
        },
        patchForm: async () => {
          patchCalls += 1;
          return {
            ok: true,
            data: {
              ok: true,
              form: CREATED.form,
              version: CREATED.version,
              schema: { meta: { version: 1, kind: "quiz", title: "二次函数测验", objectives: [] }, items: [] },
              changes: [],
              issues: [],
            },
          };
        },
      },
    });
    expect(blockedLocal.uploadedCount).toBe(0);
    expect(rasterCalls).toBe(0);
    expect(uploadCalls).toBe(0);
    expect(patchCalls).toBe(0);

    // 2) 409 版本冲突刷新：远端 v2 修改了该题主考点（题干与选项未变）→ 必须跳过上传与 setImage
    const remoteKpEdited: FormDetailResponse = {
      ok: true,
      form: { ...CREATED.form, draftVersionId: "version-2" },
      version: { ...CREATED.version, id: "version-2", n: 2, source: "patch" },
      schema: {
        meta: { version: 1, kind: "quiz", title: "二次函数测验", objectives: [] },
        items: [secNode, { ...origItem, knowledgePoint: "kp_em" }],
      },
      redoAvailable: false,
    };
    const blockedRemote = await syncLateReadyPreviewFigures({
      saved: CREATED,
      fields: [secNode, origItem],
      previewFigures,
      blueprint,
      syncedCandidates: {},
      refreshBeforeSync: true,
      rasterize: async () => {
        rasterCalls += 1;
        return new File(["png"], "fig.png", { type: "image/png" });
      },
      api: {
        createForm: async () => ({ ok: true, data: CREATED }),
        getForm: async () => ({ ok: true, data: remoteKpEdited }),
        uploadAsset: async () => {
          uploadCalls += 1;
          return { ok: true, data: { ok: true, assetId: "asset-1", mime: "image/png", byteLength: 12 } };
        },
        patchForm: async () => {
          patchCalls += 1;
          return {
            ok: true,
            data: {
              ok: true,
              form: CREATED.form,
              version: CREATED.version,
              schema: { meta: { version: 1, kind: "quiz", title: "二次函数测验", objectives: [] }, items: [] },
              changes: [],
              issues: [],
            },
          };
        },
      },
    });
    expect(blockedRemote.attempted).toBe(true);
    expect(blockedRemote.failed).toBe(false);
    expect(blockedRemote.syncedCandidates).toEqual({});
    expect(rasterCalls).toBe(0);
    expect(uploadCalls).toBe(0);
    expect(patchCalls).toBe(0);

    // 3) 仅修改分值（5 -> 8）：绑定与签名均保持一致，允许正常光栅化、上传并 setImage 落盘
    const persistedScoreOnly = await persistPreviewFigures({
      created: CREATED,
      fields: [secNode, { ...origItem, score: 8 }],
      previewFigures,
      blueprint,
      rasterize: async () => {
        rasterCalls += 1;
        return new File(["png"], "fig.png", { type: "image/png" });
      },
      api: {
        createForm: async () => ({ ok: true, data: CREATED }),
        uploadAsset: async () => {
          uploadCalls += 1;
          return { ok: true, data: { ok: true, assetId: "asset-score-ok", mime: "image/png", byteLength: 12 } };
        },
        patchForm: async () => {
          patchCalls += 1;
          return {
            ok: true,
            data: {
              ok: true,
              form: CREATED.form,
              version: { ...CREATED.version, id: "version-3", n: 3 },
              schema: {
                meta: { version: 1, kind: "quiz", title: "二次函数测验", objectives: [] },
                items: [secNode, { ...origItem, score: 8 }],
              },
              changes: [],
              issues: [],
            },
          };
        },
      },
    });
    expect(persistedScoreOnly.uploadedCount).toBe(1);
    expect(persistedScoreOnly.patchedOk).toBe(true);
    expect(rasterCalls).toBe(1);
    expect(uploadCalls).toBe(1);
    expect(patchCalls).toBe(1);
  });
});
