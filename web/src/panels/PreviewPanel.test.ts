import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import type { FormBlueprint, FormItem } from "@intentform/schema";

import { answerSignatureOfItem } from "../edit/answer-input";
import type { FieldEntry, FieldErrorEntry } from "../stream/generate-machine";
import { GeneratedItemEditor, syncIncomingExplanation } from "./GeneratedItemEditor";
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

  it("#3/#5 教师视角展示解析同步状态与自动预览配图操作，学生视角只展示干净配图且零信息泄漏", () => {
    const readyFigure = {
      status: "ready" as const,
      candidate: {
        ok: true as const,
        status: "ready" as const,
        templateId: "M01" as const,
        spec: {
          templateId: "M01" as const,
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
        warnings: ["内部警告不应泄漏"],
        cached: false,
        source: "mock" as const,
        promptVersion: "figure.v3",
      },
    };

    const editMarkup = render({
      mode: "edit",
      status: "done",
      fields: SAMPLE_FIELDS,
      explanationSync: { q_verify_demo: { status: "loading" } },
      previewFigures: { q_verify_demo: readyFigure },
      onRegenerateFigure: () => undefined,
      onRemoveFigure: () => undefined,
    });
    expect(editMarkup).toContain("正在按新答案更新解析…");
    expect(editMarkup).toContain('data-testid="preview-figure-image-q_verify_demo"');
    expect(editMarkup).toContain("重新生成");
    expect(editMarkup).toContain("移除配图");

    const fillMarkup = render({
      mode: "fill",
      status: "done",
      fields: SAMPLE_FIELDS,
      errors: SAMPLE_ERRORS,
      explanationSync: { q_verify_demo: { status: "loading" } },
      previewFigures: { q_verify_demo: readyFigure },
      onRegenerateFigure: () => undefined,
      onRemoveFigure: () => undefined,
    });
    expect(fillMarkup).toContain('data-testid="preview-figure-image-q_verify_demo"');
    expect(fillMarkup).toContain("data:image/svg+xml");
    expect(fillMarkup).not.toContain("正在按新答案更新解析");
    expect(fillMarkup).not.toContain("重新生成");
    expect(fillMarkup).not.toContain("移除配图");
    expect(fillMarkup).not.toContain("内部警告不应泄漏");
    expect(fillMarkup).not.toContain("待复核");
    expect(fillMarkup).not.toContain("✓ 正确");
  });

  it("Round 3：采纳 B 后改选 C 且晚到回退被丢弃，收起卸载并重新展开 GeneratedItemEditor 仍保留解析过期提示与重写按钮", () => {
    const originalItem: FormItem = {
      id: "q_collapse_reopen",
      type: "single",
      title: "下列哪项正确？",
      required: true,
      options: [
        { id: "a", text: "A项" },
        { id: "b", text: "B项" },
        { id: "c", text: "C项" },
      ],
      answer: "a",
      explanation: "原解析（针对 A）",
      score: 5,
    };
    // 采纳 B → 改选 C → 晚到回退被丢弃，因此父级持有的解析基线仍是原始答案 a，而题目答案已是 c。
    const editedToC: FormItem = { ...originalItem, answer: "c" };
    const persistedBaseline = answerSignatureOfItem(originalItem);

    // 模拟收起编辑卸载后，再次点击「编辑这题」重新挂载 GeneratedItemEditor
    const remountedMarkup = renderToStaticMarkup(
      createElement(GeneratedItemEditor, {
        item: editedToC,
        objectives: [],
        onChange: () => undefined,
        onRewriteExplanation: async () => ({
          ok: true as const,
          data: {
            ok: true as const,
            explanation: "C的解析",
            source: "mock" as const,
            promptVersion: "explain.v1",
          },
        }),
        explanationBaseline: persistedBaseline,
        onExplanationBaselineChange: () => undefined,
      }),
    );

    expect(remountedMarkup).toContain('data-testid="preview-rewrite-bar-q_collapse_reopen"');
    expect(remountedMarkup).toContain("答案已修改，解析可能与新答案不一致");
    expect(remountedMarkup).toContain('data-testid="preview-rewrite-explanation-q_collapse_reopen"');
    expect(remountedMarkup).toContain("按新答案重写解析");
  });

  it("Round 7：在途重写跨题卡收起重开保持按钮禁用，且新解析同步进草稿不覆盖教师在途手写解析（Major #3）", () => {
    const editedToB: FormItem = {
      id: "q_reopen_inflight",
      type: "single",
      title: "下列哪项正确？",
      required: true,
      options: [
        { id: "a", text: "A项" },
        { id: "b", text: "B项" },
      ],
      answer: "b",
      explanation: "旧解析（针对 A）",
      score: 5,
    };

    // 1) 重写请求在途期间收起并重新展开题卡：透传父级 explanationSync={status:"loading"} 后按钮必须禁用且显示「重写中…」
    const loadingMarkup = renderToStaticMarkup(
      createElement(GeneratedItemEditor, {
        item: editedToB,
        objectives: [],
        onChange: () => undefined,
        onRewriteExplanation: async () => ({
          ok: true as const,
          data: {
            ok: true as const,
            explanation: "新解析（针对 B）",
            source: "mock" as const,
            promptVersion: "explain.v1",
          },
        }),
        explanationSync: { status: "loading" },
        explanationBaseline: answerSignatureOfItem({ ...editedToB, answer: "a" }),
        onExplanationBaselineChange: () => undefined,
      }),
    );
    expect(loadingMarkup).toContain('data-testid="preview-rewrite-explanation-q_reopen_inflight"');
    expect(loadingMarkup).toContain("disabled");
    expect(loadingMarkup).toContain("重写中…");

    // 2) 父级异步重写完成后下发新解析：若教师未手改解析正文，草稿同步为新解析（后续仅改分值 5→6 不会把旧解析带回父级）
    expect(syncIncomingExplanation("旧解析（针对 A）", "旧解析（针对 A）", "新解析（针对 B）")).toBe(
      "新解析（针对 B）",
    );
    // 3) 若教师在途手写了自定义解析，父级下发的新解析绝不覆盖教师输入
    expect(syncIncomingExplanation("教师手写解析", "旧解析（针对 A）", "新解析（针对 B）")).toBe(
      "教师手写解析",
    );
  });
});
