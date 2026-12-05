import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import type { FormBlueprint, FormItem } from "@intentform/schema";

import type { FieldEntry, FieldErrorEntry } from "../stream/generate-machine";
import { PreviewPanel, type PreviewPanelProps } from "./PreviewPanel";
import { extractDisputes } from "./verify-dispute";

const SINGLE_ITEM: FormItem = {
  id: "q_verify_demo",
  type: "single",
  title: "下列哪项正确？",
  required: true,
  options: [
    { id: "a", text: "正确结论" },
    { id: "b", text: "干扰结论" },
  ],
  answer: "b",
  score: 5,
};

const DISPUTE_RAW = JSON.stringify({
  verdict: "disagree",
  itemType: "single",
  suggestedAnswer: "a",
  reason: "经核对选项 a 才是正确结论",
});

const SAMPLE_FIELDS: readonly FieldEntry[] = [
  { seq: 1, index: 0, node: SINGLE_ITEM, tMs: 120 },
];

const SAMPLE_ERRORS: ReadonlyMap<number, FieldErrorEntry> = new Map([
  [
    0,
    {
      seq: 2,
      index: 0,
      id: "q_verify_demo",
      codes: ["E_ANSWER_DISPUTED"],
      raw: DISPUTE_RAW,
      resolvedBySeq: null,
    },
  ],
]);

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

  it("教师视角对未解决的 E_ANSWER_DISPUTED 渲染专属复核卡并隐藏通用错误框", () => {
    const markup = render({
      mode: "edit",
      status: "done",
      fields: SAMPLE_FIELDS,
      errors: SAMPLE_ERRORS,
    });
    expect(markup).toContain("待复核");
    expect(markup).toContain("模型建议答案");
    expect(markup).toContain("a（正确结论）");
    expect(markup).toContain("经核对选项 a 才是正确结论");
    expect(markup).toContain('data-testid="dispute-accept-q_verify_demo"');
    expect(markup).toContain('data-testid="dispute-keep-q_verify_demo"');
    expect(markup).toContain("采纳模型答案");
    expect(markup).toContain("保留原答案");
    expect(markup).not.toContain("校验未通过");
    expect(markup).not.toContain("E_ANSWER_DISPUTED");
  });

  it("已处理的争议隐藏复核卡与通用错误框", () => {
    const resolved = extractDisputes(SAMPLE_FIELDS, SAMPLE_ERRORS, new Set(["q_verify_demo"]));
    const markup = render({
      mode: "edit",
      status: "done",
      fields: SAMPLE_FIELDS,
      errors: SAMPLE_ERRORS,
      disputes: resolved,
    });
    expect(markup).not.toContain("待复核");
    expect(markup).not.toContain('data-testid="dispute-accept-q_verify_demo"');
    expect(markup).not.toContain("校验未通过");
    expect(markup).not.toContain("E_ANSWER_DISPUTED");
  });

  it("学生视角（fill）绝不渲染争议卡、原答案、建议答案或理由", () => {
    const markup = render({
      mode: "fill",
      status: "done",
      fields: SAMPLE_FIELDS,
      errors: SAMPLE_ERRORS,
    });
    expect(markup).not.toContain("待复核");
    expect(markup).not.toContain("模型建议答案");
    expect(markup).not.toContain("采纳模型答案");
    expect(markup).not.toContain("保留原答案");
    expect(markup).not.toContain("经核对选项 a 才是正确结论");
    expect(markup).not.toContain("E_ANSWER_DISPUTED");
    expect(markup).not.toContain("✓ 正确");
    expect(markup).not.toContain("答案：");
  });

  it("N-13 蓝图对照栏仅在 status === done && mode === edit && blueprint 时渲染，并高亮偏差项", () => {
    const blueprint: FormBlueprint = {
      title: "随堂小测",
      kind: "quiz",
      sections: [{ title: "基础", count: 2 }],
      totalCount: 2,
      typeMix: { single: 2, multi: 0, fill: 0, number: 0, short: 0, scale: 0 },
      totalScore: 10,
      knowledgePoints: [{ id: "kp_a", name: "知识点A" }],
    };

    const editDoneMarkup = render({
      mode: "edit",
      status: "done",
      fields: SAMPLE_FIELDS,
      blueprint,
    });
    expect(editDoneMarkup).toContain('data-testid="blueprint-compare"');
    expect(editDoneMarkup).toContain("蓝图有偏差");
    expect(editDoneMarkup).toContain("border-danger text-danger");

    const fillDoneMarkup = render({
      mode: "fill",
      status: "done",
      fields: SAMPLE_FIELDS,
      blueprint,
    });
    expect(fillDoneMarkup).not.toContain('data-testid="blueprint-compare"');
    expect(fillDoneMarkup).not.toContain("蓝图有偏差");

    const streamingMarkup = render({
      mode: "edit",
      status: "streaming",
      fields: SAMPLE_FIELDS,
      blueprint,
    });
    expect(streamingMarkup).not.toContain('data-testid="blueprint-compare"');

    const nullBlueprintMarkup = render({
      mode: "edit",
      status: "done",
      fields: SAMPLE_FIELDS,
      blueprint: null,
    });
    expect(nullBlueprintMarkup).not.toContain('data-testid="blueprint-compare"');
  });
});
