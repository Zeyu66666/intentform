import { describe, expect, it } from "vitest";

import type { FigureGenerateRequest, FigureGenerateResponse, FormItem } from "@intentform/schema";

import type { ApiResult } from "../api/http";
import {
  MAX_FIGURE_BATCH,
  defaultSelectedMissingFigureIds,
  findMissingFigureItems,
  figureBinding,
  validBatchResults,
  runFigureBatch,
} from "./batch";

function makeReady(templateId: "M01" | "P03" = "M01"): Extract<FigureGenerateResponse, { readonly status: "ready" }> {
  return {
    ok: true,
    status: "ready",
    templateId,
    spec: {
      templateId: "M01",
      a: 1,
      b: 0,
      c: 0,
      xMin: -4,
      xMax: 4,
      showAxisOfSymmetry: true,
      showVertex: true,
      showRoots: true,
      showYIntercept: false,
    },
    svg: '<svg xmlns="http://www.w3.org/2000/svg" width="480" height="320"></svg>',
    width: 480,
    height: 320,
    alt: "函数图像",
    legend: [{ symbol: "V", text: "顶点 (0, 0)" }],
    warnings: [],
    cached: false,
    source: "mock",
    promptVersion: "figure.v3",
  };
}

function makeItems(count: number): FormItem[] {
  const items: FormItem[] = [
    { id: "sec-1", type: "section", title: "第一部分", description: "分节不计入缺图" },
  ];
  for (let i = 1; i <= count; i += 1) {
    if (i === 2) {
      items.push({
        id: `q-${String(i)}`,
        type: "single",
        title: `第 ${String(i)} 题已有图`,
        required: true,
        score: 5,
        options: [
          { id: "a", text: "A" },
          { id: "b", text: "B" },
        ],
        answer: "a",
        image: { assetId: "asset-existing", alt: "已有图" },
      });
    } else {
      items.push({
        id: `q-${String(i)}`,
        type: "short",
        title: `第 ${String(i)} 题求抛物线顶点`,
        required: true,
        score: 5,
        maxLength: 200,
      });
    }
  }
  return items;
}

describe("batch（缺图清单与有界批量候选）", () => {
  it("仅统计 type !== section 且 image === undefined 的缺图题目，并保留真实题号", () => {
    const items = makeItems(5);
    const missing = findMissingFigureItems(items);

    expect(missing.map((m) => ({ itemId: m.itemId, ordinal: m.ordinal }))).toEqual([
      { itemId: "q-1", ordinal: 1 },
      { itemId: "q-3", ordinal: 3 },
      { itemId: "q-4", ordinal: 4 },
      { itemId: "q-5", ordinal: 5 },
    ]);
  });

  it("强制上限 MAX_FIGURE_BATCH = 5：传入超过 5 道题时仅处理前 5 道", async () => {
    expect(MAX_FIGURE_BATCH).toBe(5);
    const missing = findMissingFigureItems(makeItems(8));
    expect(missing.length).toBe(7);

    const calledIds: string[] = [];
    const summary = await runFigureBatch({
      items: missing,
      formId: "form-1",
      baseVersionId: "ver-1",
      concurrency: 2,
      generateFigure: async (_formId, req: FigureGenerateRequest): Promise<ApiResult<FigureGenerateResponse>> => {
        calledIds.push(req.itemId);
        return { ok: true, data: makeReady() };
      },
    });

    expect(summary.cancelled).toBe(false);
    expect(calledIds).toHaveLength(5);
    expect(Object.keys(summary.results)).toHaveLength(5);
  });

  it("单题失败 / clarify / unsupported 不阻塞队列后续题目", async () => {
    const missing = findMissingFigureItems(makeItems(5));
    const progressEvents: string[] = [];

    const summary = await runFigureBatch({
      items: missing,
      formId: "form-1",
      baseVersionId: "ver-1",
      concurrency: 1,
      onProgress: (update) => {
        progressEvents.push(`${update.itemId}:${update.state}`);
      },
      generateFigure: async (_formId, req): Promise<ApiResult<FigureGenerateResponse>> => {
        if (req.itemId === "q-1") {
          return { ok: false, failure: { status: 500, code: "internal", message: "服务繁忙" } };
        }
        if (req.itemId === "q-3") {
          return {
            ok: true,
            data: {
              ok: true,
              status: "clarify",
              question: "请补充斜面倾角",
              hints: ["30°"],
              source: "mock",
              promptVersion: "figure.v3",
            },
          };
        }
        if (req.itemId === "q-4") {
          return {
            ok: true,
            data: {
              ok: true,
              status: "unsupported",
              reason: "写实照片不支持",
              suggestion: "请手工上传",
              source: "mock",
              promptVersion: "figure.v3",
            },
          };
        }
        return { ok: true, data: makeReady() };
      },
    });

    expect(summary.cancelled).toBe(false);
    expect(summary.results["q-1"]?.status).toBe("error");
    expect(summary.results["q-3"]?.status).toBe("clarify");
    expect(summary.results["q-4"]?.status).toBe("unsupported");
    expect(summary.results["q-5"]?.status).toBe("ready");
    expect(progressEvents).toEqual([
      "q-1:running",
      "q-1:done",
      "q-3:running",
      "q-3:done",
      "q-4:running",
      "q-4:done",
      "q-5:running",
      "q-5:done",
    ]);
  });

  it("中途取消停止后续请求并保留已完成候选结果", async () => {
    const missing = findMissingFigureItems(makeItems(6));
    const controller = new AbortController();
    const calledIds: string[] = [];

    const summary = await runFigureBatch({
      items: missing,
      formId: "form-1",
      baseVersionId: "ver-1",
      concurrency: 1,
      signal: controller.signal,
      onProgress: (update) => {
        if (update.itemId === "q-1" && update.state === "done") {
          controller.abort();
        }
      },
      generateFigure: async (_formId, req): Promise<ApiResult<FigureGenerateResponse>> => {
        calledIds.push(req.itemId);
        return { ok: true, data: makeReady() };
      },
    });

    expect(summary.cancelled).toBe(true);
    expect(calledIds).toEqual(["q-1"]);
    expect(summary.results["q-1"]?.status).toBe("ready");
    expect(summary.results["q-3"]).toBeUndefined();
  });

  it("并发在途请求飞行中取消：晚到 resolve 不写回 results 也不触发 done 回调", async () => {
    const missing = findMissingFigureItems(makeItems(5));
    const controller = new AbortController();
    const calledIds: string[] = [];
    const doneIds: string[] = [];
    const pendingResolvers: Array<(value: ApiResult<FigureGenerateResponse>) => void> = [];

    const batchPromise = runFigureBatch({
      items: missing,
      formId: "form-1",
      baseVersionId: "ver-1",
      concurrency: 2,
      signal: controller.signal,
      onProgress: (update) => {
        if (update.state === "done") {
          doneIds.push(update.itemId);
        }
      },
      generateFigure: (_formId, req, signal) => {
        expect(signal).toBe(controller.signal);
        calledIds.push(req.itemId);
        return new Promise<ApiResult<FigureGenerateResponse>>((resolve) => {
          pendingResolvers.push(resolve);
        });
      },
    });

    // 等两个并发 worker 都进入在途请求
    await Promise.resolve();
    expect(calledIds).toEqual(["q-1", "q-3"]);
    expect(pendingResolvers).toHaveLength(2);

    // 两个在途请求尚未完成时取消
    controller.abort();
    for (const resolve of pendingResolvers) {
      resolve({ ok: true, data: makeReady() });
    }

    const summary = await batchPromise;
    expect(summary.cancelled).toBe(true);
    expect(summary.results).toEqual({});
    expect(doneIds).toEqual([]);
    expect(calledIds).toEqual(["q-1", "q-3"]);
  });

  it("缺图智能默认勾选（#5）：仅默认勾选建议配图题，跳过复数/数列等纯计算题", () => {
    const mixed: FormItem[] = [
      {
        id: "q-calc-1",
        type: "single",
        title: "已知复数 z = 1 + 2i，求 z 的共轭复数",
        required: true,
        options: [
          { id: "a", text: "1-2i" },
          { id: "b", text: "-1+2i" },
        ],
        answer: "a",
        score: 5,
      },
      {
        id: "q-geo-1",
        type: "short",
        title: "在三棱锥 P-ABC 中，PA 垂直底面 ABC，求二面角大小",
        required: true,
        maxLength: 200,
        score: 10,
      },
      {
        id: "q-seq-1",
        type: "fill",
        title: "等差数列前 n 项和为 S_n，已知 a_1 = 2，求 a_5",
        required: true,
        answer: ["10"],
        score: 5,
      },
      {
        id: "q-func-1",
        type: "single",
        title: "已知抛物线 y = x^2 - 4x + 3 的图像，求顶点坐标",
        required: true,
        options: [
          { id: "a", text: "(2, -1)" },
          { id: "b", text: "(1, 0)" },
        ],
        answer: "a",
        score: 5,
      },
    ];

    const missing = findMissingFigureItems(mixed);
    expect(missing.map((m) => ({ id: m.itemId, recommended: m.recommended }))).toEqual([
      { id: "q-calc-1", recommended: false },
      { id: "q-geo-1", recommended: true },
      { id: "q-seq-1", recommended: false },
      { id: "q-func-1", recommended: true },
    ]);
    expect(defaultSelectedMissingFigureIds(missing)).toEqual(["q-geo-1", "q-func-1"]);
  });
});

describe("批量配图与当前题目保持一致", () => {
  const items = makeItems(3);
  const drafts = { "q-2": { stem: "新题干", image: null, options: [{ id: "a", text: "新甲" }, { id: "b", text: "新乙" }] } };
  const missing = findMissingFigureItems(items, drafts);
  const choice = missing[1];
  if (!choice) throw new Error("应包含移除图片后的题目");
  const results = { "q-2": { binding: figureBinding("f", "v", choice), status: "ready" as const, candidate: makeReady() } };

  it("即使另有未完成的题，使用当前题干、选项以及移除配图的改动", () => {
    expect(choice).toMatchObject({ itemId: "q-2", ordinal: 2, stem: "新题干", options: drafts["q-2"].options });
    expect(findMissingFigureItems(items, { "q-1": { stem: " " } }).map(q => q.itemId)).toEqual(["q-3"]);
    expect(validBatchResults(results, "f", "v", [{ ...choice, ordinal: 4 }])).toBe(results);
  });

  it("换表、换版本、改题干、改选项、已上传或删题后不再复用原图", () => {
    expect(validBatchResults(results, "f2", "v", missing)).toEqual({});
    expect(validBatchResults(results, "f", "v2", missing)).toEqual({});
    expect(validBatchResults(results, "f", "v", [{ ...choice, stem: "已改" }])).toEqual({});
    expect(validBatchResults(results, "f", "v", [{ ...choice, options: [...drafts["q-2"].options].reverse() }])).toEqual({});
    expect(validBatchResults(results, "f", "v", findMissingFigureItems(items))).toEqual({});
    expect(validBatchResults(results, "f", "v", [])).toEqual({});
  });
});

it("手动改图后丢弃当前题的迟到配图、跳过尚未开始的题，其他题照常完成", async () => {
  const revisions = new Map<string, number>();
  const calls: string[] = [];
  const summary = await runFigureBatch({
    items: findMissingFigureItems(makeItems(4)), formId: "f", baseVersionId: "v", concurrency: 1,
    revisionOf: id => revisions.get(id) ?? 0,
    generateFigure: async (_, request) => {
      calls.push(request.itemId);
      revisions.set("q-1", 1);
      revisions.set("q-3", 1);
      return { ok: true, data: makeReady() };
    },
  });
  expect(calls).toEqual(["q-1", "q-4"]);
  expect(Object.keys(summary.results)).toEqual(["q-4"]);
});

it("选择题的选项不完整或重复时，批量配图不传旧选项", () => {
  for (const texts of [["甲"], ["甲", "  "], ["甲", " 甲 "], ["甲", "乙".repeat(201)]]) {
    const options = texts.map((text, index) => ({ id: String(index), text }));
    expect(findMissingFigureItems(makeItems(2), { "q-2": { image: null, options } })
      .map(item => item.itemId)).toEqual(["q-1"]);
  }
});
