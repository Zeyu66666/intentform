import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { createHttpClient } from "../api/http";
import { createTeacherApi } from "../api/teacher";
import type { ReadyFigureCandidate } from "../figure/figure-state";
import { FigurePanel } from "./FigurePanel";

const DUMMY_API = createTeacherApi(
  createHttpClient({
    fetchImpl: (async () => {
      throw new Error("FigurePanel SSR 测试不应发起网络请求");
    }) as typeof fetch,
  }),
);

function makeCandidate(overrides: Partial<ReadyFigureCandidate> = {}): ReadyFigureCandidate {
  return {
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
    ...overrides,
  };
}

describe("FigurePanel（#6 标注默认折叠与空图例隐藏）", () => {
  it("图内文字标注收纳在默认折叠的 <details> 中，无图例时不渲染空图例区块", () => {
    const markup = renderToStaticMarkup(
      createElement(FigurePanel, {
        formId: "form-1",
        baseVersionId: "ver-1",
        itemId: "q-1",
        stem: "已知抛物线 y = x^2",
        api: DUMMY_API,
        currentImage: null,
        onImage: () => undefined,
        batchCandidate: makeCandidate({ legend: [] }),
      }),
    );

    expect(markup).toContain('data-testid="figure-annotations-details"');
    expect(markup).toContain("高级：手动添加图内文字标注");
    expect(markup).not.toMatch(/<details[^>]*\bopen\b[^>]*data-testid="figure-annotations-details"/);
    expect(markup).not.toMatch(/data-testid="figure-annotations-details"[^>]*\bopen\b/);
    expect(markup).not.toContain('data-testid="figure-legend"');
  });

  it("存在有效图例时正常渲染图例列表", () => {
    const markup = renderToStaticMarkup(
      createElement(FigurePanel, {
        formId: "form-1",
        baseVersionId: "ver-1",
        itemId: "q-1",
        stem: "已知抛物线 y = x^2",
        api: DUMMY_API,
        currentImage: null,
        onImage: () => undefined,
        batchCandidate: makeCandidate({ legend: [{ symbol: "O", text: "坐标原点" }] }),
      }),
    );

    expect(markup).toContain('data-testid="figure-legend"');
    expect(markup).toContain("坐标原点");
  });
});
