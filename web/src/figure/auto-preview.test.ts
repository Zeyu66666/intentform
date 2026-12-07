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

describe("auto-preview（生成后自动并行配图）", () => {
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
});
