import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { PLAN_REFERENCE_MAX_CHARS } from "@intentform/schema";

import { RequirementPanel, type RequirementPanelProps } from "./RequirementPanel";

function render(overrides: Partial<RequirementPanelProps> = {}): string {
  const props: RequirementPanelProps = {
    requirement: "出 5 道单选题",
    status: "idle",
    kind: "quiz",
    onKindChange: () => undefined,
    onRequirementChange: () => undefined,
    onStart: () => undefined,
    onCancel: () => undefined,
    onReset: () => undefined,
    demoNotice: null,
    planFirst: true,
    onPlanFirstChange: () => undefined,
    reference: "",
    referenceUpload: { status: "idle" },
    onReferenceFileChange: () => undefined,
    webSearch: false,
    onWebSearchChange: () => undefined,
    webSearchDisabled: true,
    webSearchHint: "当前为离线演示模式，联网参考不会生效。",
    ...overrides,
  };
  return renderToStaticMarkup(createElement(RequirementPanel, props));
}

function inputTag(markup: string, testId: string): string {
  const index = markup.indexOf(`data-testid="${testId}"`);
  const start = markup.lastIndexOf("<input", index);
  const end = markup.indexOf(">", index);
  return markup.slice(start, end);
}

describe("RequirementPanel 的参考卷与联网开关", () => {
  it("解析参考卷时允许清空，避免先用没读完的参考卷生成计划", () => {
    const html = render({referenceUpload:{status:"loading", filename:"参考卷.docx"}});
    expect(html).toMatch(/<button[^>]* disabled=""[^>]*>[^<]*等待参考卷/u);
    expect(html).not.toMatch(/<button[^>]* disabled=""[^>]*>清空重来/u);
  });

  it("确认前可以清空，出题过程中仍保留取消按钮", () => {
    expect(render({preStepSlot:createElement("p", null, "确认计划")})).not.toMatch(/<button[^>]* disabled=""[^>]*>清空重来/u);
    expect(render({status:"streaming"})).toMatch(/<button[^>]* disabled=""[^>]*>清空重来/u);
    expect(render({preparing:true})).not.toMatch(/<button[^>]* disabled=""[^>]*>取消准备/u);
  });

  it("离线模式禁用联网勾选框，并显示原因", () => {
    const markup = render();
    expect(inputTag(markup, "web-search")).toContain("disabled");
    expect(markup).toContain("当前为离线演示模式，联网参考不会生效。");
  });

  it("live 模式可勾选；参考卷改为上传 .docx/.pdf，标出上限", () => {
    const markup = render({
      webSearchDisabled: false,
      webSearchHint: "仅在当前 live 模式生效；服务端还要配置搜索端点与 Key。",
    });
    expect(inputTag(markup, "web-search")).not.toContain("disabled");
    expect(markup).toContain("参考试卷（可选）");
    expect(inputTag(markup, "reference-file")).toContain('accept=".docx,.pdf');
    expect(markup).toContain(`提取后最多 ${String(PLAN_REFERENCE_MAX_CHARS)} 字`);
    expect(markup).toContain("不会复制原题");
  });

  it("解析成功后显示文件名、字数与提取文字；失败显示服务端原因", () => {
    const ready = render({
      reference: "一、选择题\n1. 已知函数……",
      referenceUpload: {
        status: "ready",
        filename: "参考卷.pdf",
        charCount: 15,
        truncated: false,
        warnings: [],
      },
    });
    expect(ready).toContain("参考卷.pdf · 15 字");
    expect(ready).toContain("查看提取的文字");
    expect(ready).toContain("一、选择题");

    const failed = render({
      referenceUpload: { status: "error", filename: "扫描件.pdf", message: "没有可提取的文字层" },
    });
    expect(failed).toContain("没有可提取的文字层");
  });
});
