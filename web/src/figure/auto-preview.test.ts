import { describe, expect, it } from "vitest";

import type {
  FormBlueprint,
  FormItem,
  PreviewFigureRequest,
  PreviewFigureResponse,
} from "@intentform/schema";

import type { ApiResult } from "../api/http";
import {
  MAX_AUTO_PREVIEW_FIGURES,
  buildPreviewFigureRequest,
  figureContentSignatureOf,
  findItemSpecById,
  runAutoPreviewFigures,
  selectAutoPreviewFigureItems,
  type PreviewFigureEntry,
} from "./auto-preview";

function makeReady(templateId: "M01" | "M08" = "M01"): Extract<PreviewFigureResponse, { readonly status: "ready" }> {
  return {
    ok: true,
    status: "ready",
    templateId,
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
    alt: "抛物线图像",
    legend: [],
    warnings: [],
    cached: false,
    source: "mock",
    promptVersion: "figure.v3",
  };
}

it("自动预览发现图中角度与原题不同时，不把它当作可直接保存的图片", async () => {
  const result = await runAutoPreviewFigures({
    items:[{id:"optic",type:"fill",title:"光从空气进入水中，入射角 40°。",required:true}],
    previewFigure:async () => ({ok:true,data:{
      ...makeReady(), templateId:"P06",
      spec:{templateId:"P06",phenomenon:"refraction",incidentAngleDeg:60,n1:1,n2:1.33},
    }}),
  });
  expect(result.entries.optic).toMatchObject({status:"failed", message:expect.stringContaining("入射角")});
});

describe("auto-preview（生成后自动并行配图）", () => {
  it("题干引用的图片优先于可选图，null 图片仍算缺图，显式拒图优先", () => {
    const items = Array.from({ length: 7 }, (_, index) => ({
      type: "fill" as const, required: true, id: "img" + index,
      title: index === 6 ? "如图所示，求电流" : "二次函数开口方向", image: null,
    }));
    const selected = selectAutoPreviewFigureItems(items);
    expect(selected).toHaveLength(6);
    expect(selected.at(-1)?.id).toBe("img6");
    expect(selectAutoPreviewFigureItems([{ ...items[0]!, title: "二次函数无需配图" }])).toEqual([]);
  });
  it("按 assessItemFigureEligibility 过滤纯代数计算题、遵循蓝图关闭开关并限制最多 6 题", () => {
    const blueprint: FormBlueprint = {
      title: "高三数学",
      kind: "quiz",
      sections: [{ title: "全部", count: 8 }],
      totalCount: 8,
      typeMix: { single: 8 },
      totalScore: 40,
      knowledgePoints: [
        { id: "kp_solid", name: "立体几何" },
        { id: "kp_complex", name: "复数运算" },
      ],
      figurePlan: [
        { knowledgePoint: "kp_solid", enabled: false, reason: "教师手动关闭" },
      ],
    };

    const items: FormItem[] = [
      { id: "sec_1", type: "section", title: "一、选择题" },
      {
        id: "q_complex",
        type: "single",
        title: "已知复数 z = 1 + i，求 |z|",
        required: true,
        options: [
          { id: "a", text: "1" },
          { id: "b", text: "2" },
        ],
        answer: "b",
        score: 5,
        knowledgePoint: "kp_complex",
      },
      {
        id: "q_solid_disabled",
        type: "single",
        title: "三棱锥 P-ABC 中，PA 垂直底面 ABC",
        required: true,
        options: [
          { id: "a", text: "30°" },
          { id: "b", text: "45°" },
        ],
        answer: "a",
        score: 5,
        knowledgePoint: "kp_solid",
      },
      ...Array.from({ length: 8 }, (_, idx): FormItem => ({
        id: `q_para_${String(idx + 1)}`,
        type: "single",
        title: `已知抛物线 y = x^2 - ${String(idx + 1)}x 的图像，求顶点`,
        required: true,
        options: [
          { id: "a", text: "A" },
          { id: "b", text: "B" },
        ],
        answer: "a",
        score: 5,
      })),
    ];

    const selected = selectAutoPreviewFigureItems(items, blueprint);
    expect(MAX_AUTO_PREVIEW_FIGURES).toBe(6);
    expect(selected.map((item) => item.id)).toEqual([
      "q_para_1",
      "q_para_2",
      "q_para_3",
      "q_para_4",
      "q_para_5",
      "q_para_6",
    ]);
  });

  it("构造的预览请求体严禁包含 answer 或 explanation", () => {
    const item: FormItem = {
      id: "q_safe_1",
      type: "single",
      title: "已知抛物线 y = x^2 的图像",
      required: true,
      options: [
        { id: "a", text: "开口向上" },
        { id: "b", text: "开口向下" },
      ],
      answer: "a",
      explanation: "系数 a=1>0 开口向上",
      score: 5,
    };

    const req = buildPreviewFigureRequest(item);
    expect(req).toEqual({
      itemId: "q_safe_1",
      stem: "已知抛物线 y = x^2 的图像",
      options: ["开口向上", "开口向下"],
    });
    expect("answer" in req).toBe(false);
    expect("explanation" in req).toBe(false);
  });

  it("并发执行：unsupported 静默跳过，失败不阻断，Abort 后晚到响应绝不回调", async () => {
    const items: FormItem[] = [1, 2, 3].map((n) => ({
      id: `q_fig_${String(n)}`,
      type: "short",
      title: `第 ${String(n)} 题抛物线图像`,
      required: true,
      score: 5,
      maxLength: 200,
    }));

    const updates: Array<{ readonly itemId: string; readonly entry: PreviewFigureEntry | null }> = [];
    const summary = await runAutoPreviewFigures({
      items,
      concurrency: 2,
      onUpdate: (u) => {
        updates.push(u);
      },
      previewFigure: async (req: PreviewFigureRequest): Promise<ApiResult<PreviewFigureResponse>> => {
        if (req.itemId === "q_fig_1") return { ok: true, data: makeReady() };
        if (req.itemId === "q_fig_2") {
          return {
            ok: true,
            data: {
              ok: true,
              status: "unsupported",
              reason: "无需画图",
              suggestion: "手工上传",
              source: "mock",
              promptVersion: "figure.v3",
            },
          };
        }
        return { ok: false, failure: { status: 500, code: "internal", message: "繁忙" } };
      },
    });

    expect(summary.cancelled).toBe(false);
    expect(summary.entries["q_fig_1"]?.status).toBe("ready");
    expect(summary.entries["q_fig_2"]).toBeUndefined();
    expect(summary.entries["q_fig_3"]?.status).toBe("failed");
    expect(updates.some((u) => u.itemId === "q_fig_2" && u.entry === null)).toBe(true);

    // 验证飞行中 Abort 不触发后续回调
    const controller = new AbortController();
    const lateUpdates: string[] = [];
    const pending: Array<(v: ApiResult<PreviewFigureResponse>) => void> = [];
    const promise = runAutoPreviewFigures({
      items,
      concurrency: 2,
      signal: controller.signal,
      onUpdate: (u) => {
        if (u.entry !== null && u.entry.status !== "loading") {
          lateUpdates.push(u.itemId);
        }
      },
      previewFigure: () =>
        new Promise<ApiResult<PreviewFigureResponse>>((resolve) => {
          pending.push(resolve);
        }),
    });

    await Promise.resolve();
    expect(pending).toHaveLength(2);
    controller.abort();
    for (const resolve of pending) resolve({ ok: true, data: makeReady() });

    const abortedSummary = await promise;
    expect(abortedSummary.cancelled).toBe(true);
    expect(abortedSummary.entries).toEqual({});
    expect(lateUpdates).toEqual([]);
  });

  it("Round 4 回归：同题 ID 下题干由 y=x² 改为 y=-x² 后，旧配图响应被丢弃绝不挂到新题干（Major #4）", async () => {
    const oldItem: FormItem = {
      id: "q_parabola",
      type: "single",
      title: "画出二次函数 y=x² 的图像",
      required: true,
      options: [
        { id: "a", text: "开口向上" },
        { id: "b", text: "开口向下" },
      ],
      answer: "a",
      explanation: "a=1>0",
      score: 5,
    };
    const answerOnlyEdited: FormItem = { ...oldItem, answer: "b", explanation: "修改解析不影响配图签名" };
    const stemChangedItem: FormItem = { ...oldItem, title: "画出二次函数 y=-x² 的图像" };
    const optionChangedItem: FormItem = {
      ...oldItem,
      options: [
        { id: "a", text: "开口向上" },
        { id: "b", text: "对称轴 x=1" },
      ],
    };

    // 仅改答案/解析不改变配图内容快照；改题干或选项必须改变快照
    expect(figureContentSignatureOf(oldItem)).toBe(figureContentSignatureOf(answerOnlyEdited));
    expect(figureContentSignatureOf(oldItem)).not.toBe(figureContentSignatureOf(stemChangedItem));
    expect(figureContentSignatureOf(oldItem)).not.toBe(figureContentSignatureOf(optionChangedItem));

    let currentItem: FormItem = oldItem;
    let resolvePreview: ((value: ApiResult<PreviewFigureResponse>) => void) | undefined;
    const readyEvents: Array<{ readonly itemId: string; readonly entry: PreviewFigureEntry | null }> = [];

    const runPromise = runAutoPreviewFigures({
      items: [oldItem],
      concurrency: 1,
      getCurrentContentSignature: (itemId) =>
        itemId === currentItem.id ? figureContentSignatureOf(currentItem) : undefined,
      onUpdate: (u) => {
        if (u.entry === null || u.entry.status !== "loading") {
          readyEvents.push({ itemId: u.itemId, entry: u.entry });
        }
      },
      previewFigure: () =>
        new Promise<ApiResult<PreviewFigureResponse>>((resolve) => {
          resolvePreview = resolve;
        }),
    });

    await Promise.resolve();
    // 请求在途期间将题干改为 y=-x²，旧响应随后返回
    currentItem = stemChangedItem;
    resolvePreview?.({ ok: true, data: makeReady("M01") });

    const summary = await runPromise;
    expect(summary.entries["q_parabola"]).toBeUndefined();
    expect(readyEvents).toEqual([]);
  });

  it("逐题蓝图 material 要求配图时联动自动配图队列（跳过 section 计数），且仍遵守 figurePlan 关闭开关", () => {
    const items: FormItem[] = [
      { id: "sec_1", type: "section", title: "一、基础题" },
      {
        id: "q_plain_calc",
        type: "single",
        title: "计算方程 $x^2 - 4 = 0$ 的解",
        required: true,
        options: [
          { id: "a", text: "±2" },
          { id: "b", text: "2" },
        ],
        answer: "a",
        score: 5,
        knowledgePoint: "kp_eq",
      },
      {
        id: "q_blocked_kp",
        type: "single",
        title: "求电阻两端的电压",
        required: true,
        options: [
          { id: "a", text: "2 V" },
          { id: "b", text: "4 V" },
        ],
        answer: "a",
        score: 5,
        knowledgePoint: "kp_off",
      },
    ];
    const blueprint: FormBlueprint = {
      title: "逐题材料联动测试",
      kind: "quiz",
      sections: [{ title: "一、基础题", count: 2 }],
      totalCount: 2,
      typeMix: { single: 2 },
      totalScore: 10,
      knowledgePoints: [
        { id: "kp_eq", name: "一元二次方程" },
        { id: "kp_off", name: "电路计算" },
      ],
      figurePlan: [{ knowledgePoint: "kp_off", enabled: false, reason: "手动关闭" }],
      items: [
        {
          number: 1,
          section: 1,
          score: 5,
          type: "single",
          knowledgePoint: "kp_eq",
          difficulty: "basic",
          action: "读取二次函数与 x 轴交点",
          material: "抛物线 y=x^2-4 与 x 轴交点示意图",
        },
        {
          number: 2,
          section: 1,
          score: 5,
          type: "single",
          knowledgePoint: "kp_off",
          difficulty: "basic",
          action: "计算电压",
          material: "简单电路示意图",
        },
      ],
    };

    const selected = selectAutoPreviewFigureItems(items, blueprint);
    expect(selected.map((item) => item.id)).toEqual(["q_plain_calc"]);
  });

  it("题干未提配图但逐题材料要求需图时：自动配图与构建请求透传 material 作为 intent，且仍零答案", async () => {
    const items: FormItem[] = [
      { id: "sec_1", type: "section", title: "一、选择题" },
      {
        id: "q_material_need",
        type: "single",
        title: "根据补充材料读出顶点坐标",
        required: true,
        options: [
          { id: "a", text: "(1, -4)" },
          { id: "b", text: "(1, 4)" },
        ],
        answer: "a",
        explanation: "抛物线开口向上，顶点为 (1, -4)",
        score: 5,
        knowledgePoint: "kp_quad",
      },
    ];
    const blueprint: FormBlueprint = {
      title: "二次函数测验",
      kind: "quiz",
      sections: [{ title: "一、选择题", count: 1 }],
      totalCount: 1,
      typeMix: { single: 1 },
      totalScore: 5,
      knowledgePoints: [{ id: "kp_quad", name: "二次函数" }],
      items: [
        {
          number: 1,
          section: 1,
          score: 5,
          type: "single",
          knowledgePoint: "kp_quad",
          difficulty: "basic",
          action: "读出图像顶点坐标",
          material: "给出二次函数 y = x^2 - 2x - 3 的图像",
        },
      ],
    };

    const selected = selectAutoPreviewFigureItems(items, blueprint);
    expect(selected.map((entry) => entry.id)).toEqual(["q_material_need"]);

    const specsById = findItemSpecById(items, blueprint);
    const directReq = buildPreviewFigureRequest(selected[0]!, specsById.get("q_material_need"));
    expect(directReq.intent).toBe("给出二次函数 y = x^2 - 2x - 3 的图像");
    expect("answer" in directReq).toBe(false);
    expect("explanation" in directReq).toBe(false);

    const captured: PreviewFigureRequest[] = [];
    await runAutoPreviewFigures({
      items: selected,
      itemSpecsById: specsById,
      previewFigure: async (req) => {
        captured.push(req);
        return { ok: true, data: makeReady("M01") };
      },
    });
    expect(captured).toHaveLength(1);
    expect(captured[0]?.intent).toBe("给出二次函数 y = x^2 - 2x - 3 的图像");
  });

  it("P1-1 回归：题目主考点/题型/分节偏离蓝图时停止继承该题规格材料，不误发另一道题的配图 intent", async () => {
    const items: FormItem[] = [
      { id: "sec_1", type: "section", title: "一、选择题" },
      {
        id: "q_drifted_em",
        type: "single",
        title: "计算穿过闭合线圈的磁通量变化量",
        required: true,
        options: [
          { id: "a", text: "0.2 Wb" },
          { id: "b", text: "0.4 Wb" },
        ],
        answer: "a",
        score: 5,
        knowledgePoint: "kp_em",
      },
    ];
    const blueprint: FormBlueprint = {
      title: "二次函数测验",
      kind: "quiz",
      sections: [{ title: "一、选择题", count: 1 }],
      totalCount: 1,
      typeMix: { single: 1 },
      totalScore: 5,
      knowledgePoints: [{ id: "kp_quad", name: "二次函数" }],
      items: [
        {
          number: 1,
          section: 1,
          score: 5,
          type: "single",
          knowledgePoint: "kp_quad",
          difficulty: "basic",
          action: "读出抛物线顶点坐标",
          material: "给出二次函数 y = x^2 - 2x - 3 的图像",
        },
      ],
    };

    expect(findItemSpecById(items, blueprint).get("q_drifted_em")).toBeUndefined();
    expect(selectAutoPreviewFigureItems(items, blueprint)).toEqual([]);

    const manualReq = buildPreviewFigureRequest(items[1]!, blueprint.items![0]!);
    expect(manualReq.intent).toBeUndefined();

    const selected = selectAutoPreviewFigureItems(items, blueprint);
    expect(selected).toEqual([]);

    const capturedEmpty: PreviewFigureRequest[] = [];
    const emptyResult = await runAutoPreviewFigures({
      items: selected,
      itemSpecsById: findItemSpecById(items, blueprint),
      previewFigure: async (req) => {
        capturedEmpty.push(req);
        return { ok: true, data: makeReady("M01") };
      },
    });
    expect(capturedEmpty).toEqual([]);
    expect(emptyResult.entries).toEqual({});

    // Even if invoked directly on the deviated item, intent is never inherited from the mismatched spec.
    const capturedDirect: PreviewFigureRequest[] = [];
    await runAutoPreviewFigures({
      items: [items[1]!],
      itemSpecsById: findItemSpecById(items, blueprint),
      previewFigure: async (req) => {
        capturedDirect.push(req);
        return { ok: true, data: makeReady("M01") };
      },
    });
    expect(capturedDirect).toHaveLength(1);
    expect(capturedDirect[0]?.intent).toBeUndefined();
  });

  it("P1-1 / P1-2：figureContentSignatureOf 绑定主考点与蓝图材料（改分值保留、改主考点立即失效），且有未修复缺口时停止继承", async () => {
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
          material: "给出二次函数 y = x^2 - 2x - 3 的图像",
        },
      ],
    };
    const alignedItem: Extract<FormItem, { readonly type: "single" }> = {
      id: "q_sig",
      type: "single",
      title: "根据补充材料求极值",
      required: true,
      options: [
        { id: "a", text: "-4" },
        { id: "b", text: "4" },
      ],
      answer: "a",
      score: 5,
      knowledgePoint: "kp_quad",
    };
    const spec = blueprint.items![0]!;
    const baseSig = figureContentSignatureOf(alignedItem, spec);
    // 仅改分值/答案/解析：签名保持一致，图得以保留
    expect(
      figureContentSignatureOf({ ...alignedItem, score: 10, answer: "b", explanation: "更新解析" }, spec),
    ).toBe(baseSig);
    // 改主考点后：无论是否传旧规格，签名立即变化，旧图失效
    const changedKp = { ...alignedItem, knowledgePoint: "kp_em" };
    expect(figureContentSignatureOf(changedKp, spec)).not.toBe(baseSig);
    expect(figureContentSignatureOf(changedKp, undefined)).not.toBe(baseSig);

    // 存在未修复逐行缺口时，findItemSpecById 与 selectAutoPreviewFigureItems 停止继承蓝图材料
    const itemsWithSec: readonly FormItem[] = [
      { id: "sec_1", type: "section", title: "一、选择题" },
      alignedItem,
    ];
    expect(findItemSpecById(itemsWithSec, blueprint, { hasUnresolvedPositionGap: true }).size).toBe(0);
    expect(
      selectAutoPreviewFigureItems(itemsWithSec, blueprint, { hasUnresolvedPositionGap: true }),
    ).toEqual([]);

    // 请求在途期间主考点被改：runAutoPreviewFigures 必须丢弃晚到响应，不写回旧图
    let latestSig = baseSig;
    const updates: PreviewFigureEntry[] = [];
    const result = await runAutoPreviewFigures({
      items: [alignedItem],
      itemSpecsById: new Map([["q_sig", spec]]),
      getCurrentContentSignature: () => latestSig,
      previewFigure: async () => {
        latestSig = figureContentSignatureOf(changedKp, undefined);
        return { ok: true, data: makeReady("M01") };
      },
      onUpdate: ({ entry }) => {
        if (entry !== null) updates.push(entry);
      },
    });
    expect(result.entries).toEqual({});
    expect(updates.every((entry) => entry.status === "loading")).toBe(true);
  });

  it("Round 4 P1：较晚分节出现题量漂移（第 1 节 1/1、第 2 节 2/1）时全卷 fail-closed，第 1 节与多余题均停止继承材料与自动配图", () => {
    const blueprint: FormBlueprint = {
      title: "二次函数双节测验",
      kind: "quiz",
      sections: [
        { title: "一、选择题", count: 1 },
        { title: "二、填空题", count: 1 },
      ],
      totalCount: 2,
      typeMix: { single: 1, fill: 1 },
      totalScore: 10,
      knowledgePoints: [{ id: "kp_quad", name: "二次函数" }],
      items: [
        {
          number: 1,
          section: 1,
          score: 5,
          type: "single",
          knowledgePoint: "kp_quad",
          difficulty: "basic",
          action: "读出抛物线开口方向",
          material: "给出二次函数 y = x^2 - 2x - 3 的图像",
        },
        {
          number: 2,
          section: 2,
          score: 5,
          type: "fill",
          knowledgePoint: "kp_quad",
          difficulty: "standard",
          action: "读出抛物线顶点坐标",
          material: "给出二次函数 y = -x^2 + 4x 的图像",
        },
      ],
    };
    const driftedItems: readonly FormItem[] = [
      { id: "sec_1", type: "section", title: "一、选择题" },
      {
        id: "q_1",
        type: "single",
        title: "如图所示，判断抛物线开口方向",
        required: true,
        options: [
          { id: "a", text: "向上" },
          { id: "b", text: "向下" },
        ],
        answer: "a",
        score: 5,
        knowledgePoint: "kp_quad",
      },
      { id: "sec_2", type: "section", title: "二、填空题" },
      {
        id: "q_2",
        type: "fill",
        title: "如图所示，写出抛物线顶点坐标",
        required: true,
        answer: ["(2,4)"],
        score: 5,
        knowledgePoint: "kp_quad",
      },
      {
        id: "q_extra",
        type: "fill",
        title: "如图所示，多出的二次函数图像题",
        required: true,
        answer: ["(0,0)"],
        score: 5,
        knowledgePoint: "kp_quad",
      },
    ];

    expect(findItemSpecById(driftedItems, blueprint).size).toBe(0);
    expect(selectAutoPreviewFigureItems(driftedItems, blueprint)).toEqual([]);
  });
});

it("配图请求异常时保留重试提示，不把程序异常写入题卡", async () => {
  const result = await runAutoPreviewFigures({
    items: [{ type: "short", id: "fig", title: "如图所示，请绘制抛物线图像", required: true, score: 5, maxLength: 100 }],
    previewFigure: async () => { throw new Error("SyntaxError: Unexpected JSON token"); },
  });
  expect(result.entries["fig"]).toMatchObject({ status: "failed", message: expect.stringContaining("重试") });
  expect(JSON.stringify(result.entries)).not.toContain("SyntaxError");
});
