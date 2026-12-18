import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import type { FormBlueprint, FormItem } from "@intentform/schema";

import { answerSignatureOfItem } from "../edit/answer-input";
import { figureContentSignatureOf } from "../figure/auto-preview";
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
  it("缺第 7 题时，逐题对账、审题清单和独立解答仍指向第 8 题", () => {
    const blueprint: FormBlueprint = {
      title:"电磁感应",kind:"quiz",sections:[{title:"解答题",count:8}],totalCount:8,
      typeMix:{short:8},totalScore:64,knowledgePoints:[{id:"ind",name:"电磁感应"}],
      items:Array.from({length:8},(_,i)=>({number:i+1,section:1,type:"short",score:8,
        difficulty:"advanced",knowledgePoint:"ind",action:"验证边界",material:"不可继承的实验数据"})),
    };
    const fields:FieldEntry[] = [{seq:1,index:0,node:{type:"section",title:"解答题",id:"sec"},tMs:0}];
    for (const i of [1,2,3,4,5,6,8]) {
      fields.push({seq:i+1,index:i,tMs:0,node:{id:"exercise_"+i,title:"实验记录 "+i,
        required:true,type:"short",score:8,maxLength:300,knowledgePoint:"ind"}});
    }
    const html=render({fields,blueprint,status:"error",missingNumbers:[7],onBackfillMissing:()=>undefined});
    expect(html).toContain("第 7 题未生成");
    expect(html).toContain("尚缺第 7 题");
    expect(html).toMatch(/review-jump-exercise_8[^>]*><span[^>]*>第 8 题/u);
    expect(html).toMatch(/difficulty-jump-exercise_8[^>]*><span[^>]*>第 8 题/u);
    expect(html).not.toMatch(/第 8 题未生成|不可继承的实验数据|目标压轴/u);
    expect(render({fields,blueprint,status:"error",mode:"fill"})).not.toMatch(/未生成|review-jump|difficulty-jump/u);
  });

  it("教师可按问题题目定位，学生、问卷和生成中隐藏审题提示", () => {
    const node: FormItem = {
      id: "q_rubric", type: "short", score: 8, required: true,
      title: "列式解答", explanation: "评分要点：建模（3分），计算（6分）", maxLength: 400,
    };
    const fields = [{ seq: 1, index: 0, node, tMs: 100 }];
    const html = render({ fields, status: "done" });
    expect(html).toContain("quiz-review-q_rubric");
    expect(html).toContain("评分点合计 9 分");
    expect(html).toContain('data-needs-review="q_rubric"');
    for (const safe of [render({ fields, mode: "fill" }), render({ fields, kind: "survey" }), render({ fields, status: "streaming" })]) {
      expect(safe).not.toContain("quiz-review");
      expect(safe).not.toContain("评分点合计");
    }
  });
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
    expect(markup).toContain("A（正确结论）");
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
    expect(editDoneMarkup).toContain("与出题计划不同");
    expect(editDoneMarkup).toContain("border-danger text-danger");

    const fillDoneMarkup = render({
      mode: "fill",
      status: "done",
      fields: SAMPLE_FIELDS,
      blueprint,
    });
    expect(fillDoneMarkup).not.toContain('data-testid="blueprint-compare"');
    expect(fillDoneMarkup).not.toContain("与出题计划不同");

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

  it("教师视角对单题蓝图偏差与材料状态逐题标记，学生视角彻底隐藏且零泄漏", () => {
    const secItem: FormItem = { id: "sec_1", type: "section", title: "基础" };
    const figItem: FormItem = {
      id: "q_fig_need",
      type: "single",
      title: "如图所示，判断导体棒电流方向",
      required: true,
      options: [
        { id: "a", text: "向上" },
        { id: "b", text: "向下" },
      ],
      answer: "a",
      score: 4,
      knowledgePoint: "kp_em",
    };
    const tableItem: FormItem = {
      id: "q_table_ok",
      type: "fill",
      title: "根据实验记录写出感应电动势",
      required: true,
      answer: ["0.4"],
      score: 6,
      knowledgePoint: "kp_em",
    };
    const blueprint: FormBlueprint = {
      title: "电磁感应测试",
      kind: "quiz",
      sections: [{ title: "基础", count: 2 }],
      totalCount: 2,
      typeMix: { single: 1, fill: 1 },
      totalScore: 10,
      knowledgePoints: [{ id: "kp_em", name: "电磁感应" }],
      items: [
        {
          number: 1,
          section: 1,
          score: 5,
          type: "single",
          knowledgePoint: "kp_em",
          difficulty: "basic",
          action: "判定感应电流方向",
          material: "平行金属导轨装置示意图",
        },
        {
          number: 2,
          section: 1,
          score: 5,
          type: "fill",
          knowledgePoint: "kp_em",
          difficulty: "standard",
          action: "从表格读取数据算电动势",
          material: "4 组磁通量随时间变化数据表",
        },
      ],
    };
    const fields: readonly FieldEntry[] = [
      { seq: 1, index: 0, node: secItem, tMs: 10 },
      { seq: 2, index: 1, node: figItem, tMs: 20 },
      { seq: 3, index: 2, node: tableItem, tMs: 30 },
    ];

    const editMarkup = render({
      mode: "edit",
      status: "done",
      fields,
      blueprint,
      onRegenerateFigure: () => undefined,
    });
    expect(editMarkup).toContain('data-testid="blueprint-item-mismatch-q_fig_need"');
    expect(editMarkup).toContain("第 1 题与计划不同，分值是 4，计划为 5");
    expect(editMarkup).toContain('data-testid="preview-material-status-q_fig_need"');
    expect(editMarkup).toContain("材料：待补配图");
    expect(editMarkup).toContain('data-testid="preview-material-generate-q_fig_need"');
    expect(editMarkup).toContain('data-testid="preview-material-status-q_table_ok"');
    expect(editMarkup).toContain("材料要求：4 组磁通量随时间变化数据表");

    const streamingMarkup = render({
      mode: "edit",
      status: "streaming",
      fields,
      blueprint,
      onRegenerateFigure: () => undefined,
    });
    expect(streamingMarkup).toContain('data-testid="preview-material-status-q_fig_need"');
    expect(streamingMarkup).not.toContain('data-testid="preview-material-generate-q_fig_need"');

    const readyMarkup = render({
      mode: "edit",
      status: "done",
      fields,
      blueprint,
      previewFigures: {
        q_fig_need: {
          status: "ready",
          candidate: {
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
            alt: "导轨示意图",
            legend: [],
            warnings: [],
            cached: false,
            source: "mock",
            promptVersion: "figure.v3",
          },
        },
      },
    });
    expect(readyMarkup).toContain("材料：已配图");
    expect(readyMarkup).not.toContain('data-testid="preview-material-generate-q_fig_need"');

    const fillMarkup = render({
      mode: "fill",
      status: "done",
      fields,
      blueprint,
      onRegenerateFigure: () => undefined,
    });
    expect(fillMarkup).not.toContain("blueprint-item-mismatch-");
    expect(fillMarkup).not.toContain("preview-material-status-");
    expect(fillMarkup).not.toContain("材料：待补配图");
    expect(fillMarkup).not.toContain("4 组磁通量随时间变化数据表");
  });

  it("P1-1：主考点偏离蓝图时停止继承材料要求并渲染教师复核提示，学生视角彻底隐藏", () => {
    const blueprint: FormBlueprint = {
      title: "二次函数测验",
      kind: "quiz",
      sections: [{ title: "基础", count: 1 }],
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
          action: "读出顶点坐标",
          material: "二次函数抛物线图像",
        },
      ],
    };
    const fields: readonly FieldEntry[] = [
      { seq: 1, index: 0, node: { id: "sec_1", type: "section", title: "基础" }, tMs: 10 },
      {
        seq: 2,
        index: 1,
        node: {
          id: "q_drifted",
          type: "single",
          title: "计算磁通量变化率",
          required: true,
          options: [
            { id: "a", text: "1" },
            { id: "b", text: "2" },
          ],
          answer: "a",
          score: 5,
          knowledgePoint: "kp_em",
        },
        tMs: 20,
      },
    ];

    const editMarkup = render({
      mode: "edit",
      status: "done",
      fields,
      blueprint,
      onRegenerateFigure: () => undefined,
    });
    expect(editMarkup).toContain('data-testid="preview-material-status-q_drifted"');
    expect(editMarkup).toContain("章节、题型或考点与计划不同，未使用原计划中的材料。请检查这道题。");
    expect(editMarkup).not.toContain('data-testid="preview-material-generate-q_drifted"');
    expect(editMarkup).not.toContain("材料：待补配图");

    const fillMarkup = render({
      mode: "fill",
      status: "done",
      fields,
      blueprint,
      onRegenerateFigure: () => undefined,
    });
    expect(fillMarkup).not.toContain("未使用原计划中的材料");
    expect(fillMarkup).not.toContain("preview-material-status-");
  });

  it("P1-1：改主考点后隐藏旧签名预览图并提示未使用原计划中的材料，仅改分值时保留原图", () => {
    const blueprint: FormBlueprint = {
      title: "二次函数测验",
      kind: "quiz",
      sections: [{ title: "基础", count: 1 }],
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
          material: "二次函数抛物线图像",
        },
      ],
    };
    const originalItem: Extract<FormItem, { readonly type: "single" }> = {
      id: "q_kp_edit",
      type: "single",
      title: "根据补充材料读出极值",
      required: true,
      options: [
        { id: "a", text: "1" },
        { id: "b", text: "2" },
      ],
      answer: "a",
      score: 5,
      knowledgePoint: "kp_quad",
    };
    const origSig = figureContentSignatureOf(originalItem, blueprint.items![0]!);
    const staleFigure = {
      q_kp_edit: {
        status: "ready" as const,
        contentSignature: origSig,
        candidate: {
          ok: true as const,
          status: "ready" as const,
          templateId: "M01" as const,
          spec: {
            templateId: "M01" as const,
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
          alt: "旧抛物线图",
          legend: [],
          warnings: [],
          cached: false,
          source: "mock" as const,
          promptVersion: "figure.v3",
        },
      },
    };

    // 1) 改主考点为 kp_em：旧签名图在教师视角与学生视角均被隐藏，教师视角弹出未使用原计划中的材料提示
    const editedKpFields: readonly FieldEntry[] = [
      { seq: 1, index: 0, node: { id: "sec_1", type: "section", title: "基础" }, tMs: 10 },
      { seq: 2, index: 1, node: { ...originalItem, knowledgePoint: "kp_em" }, tMs: 20 },
    ];
    const editAfterKp = render({
      mode: "edit",
      status: "done",
      fields: editedKpFields,
      blueprint,
      previewFigures: staleFigure,
      onRegenerateFigure: () => undefined,
    });
    expect(editAfterKp).not.toContain('data-testid="preview-figure-card-q_kp_edit"');
    expect(editAfterKp).toContain("未使用原计划中的材料");

    const fillAfterKp = render({
      mode: "fill",
      status: "done",
      fields: editedKpFields,
      blueprint,
      previewFigures: staleFigure,
    });
    expect(fillAfterKp).not.toContain('data-testid="preview-figure-card-q_kp_edit"');
    expect(fillAfterKp).not.toContain("未使用原计划中的材料");

    // 2) 仅改分值（5 -> 8）：签名仍然匹配，原配图保留显示
    const editedScoreFields: readonly FieldEntry[] = [
      { seq: 1, index: 0, node: { id: "sec_1", type: "section", title: "基础" }, tMs: 10 },
      { seq: 2, index: 1, node: { ...originalItem, score: 8 }, tMs: 20 },
    ];
    const editAfterScore = render({
      mode: "edit",
      status: "done",
      fields: editedScoreFields,
      blueprint,
      previewFigures: staleFigure,
      onRegenerateFigure: () => undefined,
    });
    expect(editAfterScore).toContain('data-testid="preview-figure-card-q_kp_edit"');
    expect(editAfterScore).toContain("材料：已配图");
  });

  it("A2：教师视角在中断残卷与完成态展示缺题补齐栏和单题重生成按钮；流式进行中与学生视角严格隐藏", () => {
    const blueprint: FormBlueprint = {
      title: "高三数学测验",
      kind: "quiz",
      sections: [{ title: "一、单项选择题", count: 2 }],
      totalCount: 2,
      typeMix: { single: 2 },
      totalScore: 10,
      knowledgePoints: [{ id: "kp_a", name: "知识点A" }],
    };

    const errorPartialEdit = render({
      mode: "edit",
      status: "error",
      fields: SAMPLE_FIELDS,
      blueprint,
      missingNumbers: [2],
      backfillStatus: { status: "idle" },
      onBackfillMissing: () => undefined,
      onRegenerateItem: () => undefined,
    });
    expect(errorPartialEdit).toContain('data-testid="blueprint-compare"');
    expect(errorPartialEdit).toContain('data-testid="preview-backfill-bar"');
    expect(errorPartialEdit).toContain('data-testid="preview-backfill-missing"');
    expect(errorPartialEdit).toContain("补齐缺失的 1 题");
    expect(errorPartialEdit).toContain('data-testid="preview-regenerate-q_verify_demo"');
    expect(errorPartialEdit).toContain("重新出这道题");

    const studentFill = render({
      mode: "fill",
      status: "error",
      fields: SAMPLE_FIELDS,
      errors: new Map([
        [
          0,
          {
            seq: 9,
            index: 0,
            id: "q_verify_demo",
            codes: ["E_SCHEMA_SHAPE"],
            raw: "bad",
            resolvedBySeq: null,
          },
        ],
      ]),
      blueprint,
      missingNumbers: [2],
      backfillStatus: { status: "idle" },
      onBackfillMissing: () => undefined,
      onRegenerateItem: () => undefined,
    });
    expect(studentFill).not.toContain('data-testid="blueprint-compare"');
    expect(studentFill).not.toContain('data-testid="preview-backfill-bar"');
    expect(studentFill).not.toContain('data-testid="preview-regenerate-q_verify_demo"');
    expect(studentFill).not.toContain("重新出这道题");
    expect(studentFill).not.toContain("校验未通过");
    expect(studentFill).not.toContain("E_SCHEMA_SHAPE");

    const streamingEdit = render({
      mode: "edit",
      status: "streaming",
      fields: SAMPLE_FIELDS,
      blueprint,
      missingNumbers: [2],
      onBackfillMissing: () => undefined,
      onRegenerateItem: () => undefined,
    });
    expect(streamingEdit).not.toContain('data-testid="preview-backfill-bar"');
    expect(streamingEdit).not.toContain('data-testid="preview-regenerate-q_verify_demo"');
  });
});

it("教师清单按非分节题号列出复算差异，学生预览、问卷、生成中不输出计算结果", () => {
  const node: FormItem = {
    type: "fill", id: "fun", title: "函数 $y=x^2$ 在区间[1,3]的最大值为____",
    required: true, score: 5, answer: ["8"], fillModes: ["decimal"], explanation: "示例",
  };
  const fields: FieldEntry[] = [
    { seq: 1, index: 0, node: { type:"section",id:"sec",title:"函数" }, tMs: 0 },
    { seq: 2, index: 1, node, tMs: 1 },
  ];
  const html = render({fields, status:"done"});
  expect(html).toContain("subject-facts-fun");
  expect(html).toContain("review-jump-fun");
  expect(html).toContain("第 1 题");
  expect(html).toContain("最大值 9");
  for (const overrides of [{ mode:"fill" },{kind:"survey"},{status:"streaming"}] as const) {
    const safe = render({fields, ...overrides});
    for (const flag of ["subject-facts","review-index","最大值 9","计算得 9"]) expect(safe).not.toContain(flag);
  }
});

it("统计题在教师预览中提示加权结果，填写预览不包含计算过程", () => {
  const node:FormItem = {type:"fill",id:"stats",title:"甲组80分，权重25%；乙组90分，权重75%。加权平均数为____。",
    required:true,score:4,answer:["85"],explanation:"求出结果。"};
  const fields = [{seq:1,index:0,node,tMs:1}];
  const teacher = render({fields,status:"done"});
  expect(teacher).toContain("加权平均数验算");
  expect(teacher).toContain("87.5");
  expect(teacher).toContain("review-jump-stats");
  expect(render({fields,status:"done",mode:"fill"})).not.toMatch(/验算|87\.5|review-jump/u);
});

it("问卷的教师预览保留选项，编辑时不出现正确答案、评分或知识点", () => {
  const item: FormItem = { type: "single", id: "pref", title: "偏好哪种形式？", required: true,
    options: [{ id: "a", text: "小组练习" }, { id: "b", text: "个人练习" }] };
  const preview = render({ kind: "survey", fields: [{ seq: 1, index: 0, node: item, tMs: 0 }] });
  const editor = renderToStaticMarkup(createElement(GeneratedItemEditor, {
    item, survey: true, objectives: [], onChange: () => undefined,
  }));
  for (const html of [preview, editor]) {
    expect(html).toContain("小组练习");
    expect(html).toContain("个人练习");
    expect(html).not.toMatch(/未设置|正确答案|分值|知识点|解析|preview-score-|preview-explanation-/u);
  }
});
