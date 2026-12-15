import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { piecewisePlot } from "@intentform/schema";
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
    expect(markup).toContain("添加图内文字");
    expect(markup).not.toContain("M01 ·");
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

it("受保护题不提供无效编辑入口，候选的旧图例、替代文本和标注同时被隐藏", () => {
  const html = renderToStaticMarkup(createElement(FigurePanel,{
    formId:"frm",baseVersionId:"ver",itemId:"q01",stem:"已知 y=x²，求顶点坐标。",api:DUMMY_API,
    currentImage:null,onImage:()=>undefined,batchCandidate:makeCandidate({
      alt:"顶点是原点",legend:[{symbol:"A",text:"顶点是原点"}],annotations:[{text:"顶点是原点",x:0.5,y:0.5}],
    }),
  }));
  expect(html).toContain("figure-protection");
  expect(html).toContain("二次函数在坐标系中的图像");
  expect(html).not.toMatch(/顶点是原点|figure-annotations-details|figure-alt|figure-legend/u);
  expect(html).toContain("请先更新预览");
});
it("编辑时直接指出题干和曲线不符", () => {
  const html = renderToStaticMarkup(createElement(FigurePanel,{
    formId:"frm",baseVersionId:"ver",itemId:"q01",stem:"已知 y=2x²-4",api:DUMMY_API,
    currentImage:null,onImage:()=>undefined,batchCandidate:makeCandidate(),
  }));
  expect(html).toContain("figure-mismatch");
  expect(html).toMatch(/data-testid="figure-adopt"[^>]* disabled=""/u);
  expect(html).toContain("保留这处差异");
});

it("无界分段函数只提示教师核对定义域和端点，不显示给模型的指令", () => {
  const stem = "分段函数，x ≤ 1 时 y = x + 1，x > 1 时 y = -0.5x + 3";
  const spec = piecewisePlot(stem);
  if (!spec) throw new Error("未读出分段函数");
  const html = renderToStaticMarkup(createElement(FigurePanel,{
    formId:"frm",baseVersionId:"ver",itemId:"q01",stem,api:DUMMY_API,
    currentImage:null,onImage:()=>undefined,batchCandidate:makeCandidate({
      templateId:"M02", spec:{...spec,segments:spec.segments.map(segment => ({...segment,b:segment.b+1}))},
    }),
  }));
  expect(html).toContain("定义域");
  expect(html).not.toMatch(/extendsLeft|extendsRight|xStart=|xEnd=/u);
});

it("只示意折射方向时，老师不会看到题干没有给出的介质参数", () => {
  const html = renderToStaticMarkup(createElement(FigurePanel,{
    formId:"frm",baseVersionId:"ver",itemId:"q01",stem:"光从空气射向玻璃，入射角 45°，画出反射与折射光路。",api:DUMMY_API,
    currentImage:null,onImage:()=>undefined,batchCandidate:makeCandidate({
      templateId:"P06",spec:{templateId:"P06",incidentAngleDeg:45,phenomenon:"both",n1:1,n2:1.5,
        hideIndices:true,schematicRefraction:true},
    }),
  }));
  expect(html).toContain("只示意折射方向");
  expect(html).not.toContain("figure-param-n1");
  expect(html).not.toContain("figure-param-n2");
  expect(html).toContain("figure-param-incident-angle");
});

it("只画入射条件时，不在光学现象栏误写折射，允许小数角度和精确折射率", () => {
  const html = renderToStaticMarkup(createElement(FigurePanel,{
    formId:"frm",baseVersionId:"ver",itemId:"q01",stem:"光从玻璃射向空气，入射角 41.8°，判断是否发生全反射。",api:DUMMY_API,
    currentImage:null,onImage:()=>undefined,batchCandidate:makeCandidate({
      templateId:"P06",spec:{templateId:"P06",incidentAngleDeg:41.8,phenomenon:"refraction",incidentOnly:true,n1:Math.SQRT2,n2:1},
    }),
  }));
  expect(html).toContain("仅入射光线");
  expect(html).not.toContain("figure-param-phenomenon");
  expect(html).toMatch(/data-testid="figure-param-incident-angle"[^>]* step="any"/u);
  expect(html).not.toContain("figure-param-n1");
  expect(html).not.toContain("figure-param-n2");
  expect(html).toContain("请在题干中补充折射率");
});

it("空题干时阻止按旧版生成并提示先填写", () => {
  const html = renderToStaticMarkup(createElement(FigurePanel, {
    formId:"frm", baseVersionId:"ver", itemId:"q01", stem:"  ", api:DUMMY_API,
    currentImage:null, onImage:()=>undefined, batchCandidate:makeCandidate(),
  }));
  expect(html).toMatch(/data-testid="figure-generate"[^>]*disabled/u);
  expect(html).toContain("请先填写题干");
  expect(html).not.toContain("figure-ready");
});
