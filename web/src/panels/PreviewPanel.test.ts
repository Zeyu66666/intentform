import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { PreviewPanel, type PreviewPanelProps } from "./PreviewPanel";

function render(overrides: Partial<PreviewPanelProps> = {}): string {
  const props: PreviewPanelProps = {
    fields: [],
    errors: new Map(),
    mode: "edit",
    status: "idle",
    objectives: [],
    onModeChange: () => undefined,
    ...overrides,
  };
  return renderToStaticMarkup(createElement(PreviewPanel, props));
}

describe("PreviewPanel", () => {
  it("空态只保留精简文案，不出现冗余状态提示", () => {
    const markup = render();
    expect(markup).toContain("暂无题目");
    expect(markup).not.toContain("还没有字段");
    expect(markup).not.toContain("点左侧「生成表单」开始");
  });

  it("学生视角与完成态不渲染顶部技术微文案", () => {
    const fillMarkup = render({ mode: "fill", status: "done" });
    expect(fillMarkup).not.toContain("学生视角：答案、解析与分值都不渲染");
    expect(fillMarkup).not.toContain("publicView");

    const doneMarkup = render({ mode: "edit", status: "done" });
    expect(doneMarkup).not.toContain("生成完成，可以切到学生视角检查有没有漏答案");
  });
});
