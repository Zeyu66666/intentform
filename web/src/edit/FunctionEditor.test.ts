import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { piecewisePlot, quadraticPlot } from "@intentform/schema";
import { FunctionEditor } from "./FunctionEditor";

it("两段各自可改斜率、截距、范围和开闭，自动纵轴与手动纵轴分开", () => {
  const stem = "已知 $f(x)=\\begin{cases}2x+1,&-2\\le x\\le0,\\\\-x+3,&0<x\\le2.\\end{cases}$";
  const spec = piecewisePlot(stem)!;
  const attrs = { disabled: false, stem, onChange: () => undefined };
  const html = renderToStaticMarkup(createElement(FunctionEditor,{ ...attrs,spec }));
  for (const key of ["k","b","xStart","xEnd","start-open","end-open","split","remove"]) {
    expect(html).toContain("figure-param-seg-"+key);
    expect(html).toContain("figure-param-seg-2-"+key);
  }
  expect(html).not.toContain("figure-param-ymin");
  const manual = renderToStaticMarkup(createElement(FunctionEditor,{ ...attrs,spec:{ ...spec,yMin:-10,yMax:10 } }));
  expect(manual).toContain("figure-param-ymin");
  expect(manual).toContain("figure-param-ymax");
});

it("求顶点题不允许手动打开坐标，教师能看验算值", () => {
  const stem = "已知函数 y=x^2-4x+3，求顶点坐标。";
  const spec = quadraticPlot(stem,"")!;
  const html = renderToStaticMarkup(createElement(FunctionEditor,{ stem,spec,disabled:false,onChange:()=>undefined }));
  expect(html).toMatch(/figure-param-showCoordinates[^>]*disabled/u);
  expect(html).toContain("顶点 (2, -1)");
});

it("半直线只编辑有定义的那端", () => {
  const stem = "分段函数在 x<0 时 y=3x+5，在 x≥0 时 y=2x-1。";
  const spec = piecewisePlot(stem)!;
  const html = renderToStaticMarkup(createElement(FunctionEditor,{ stem,spec,disabled:false,onChange:()=>undefined }));
  expect(html).toContain("−∞");
  expect(html).toContain("+∞");
  expect(html).not.toContain("figure-param-seg-xStart");
  expect(html).not.toContain("figure-param-seg-2-end-open");
});
