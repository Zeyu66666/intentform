import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import type { FormBlueprint } from "@intentform/schema";

import { BlueprintCard } from "./BlueprintCard";

/**
 * 回归：知识点行只给教师看中文名字，不暴露内部 id（`kp_op` 这种）。
 *
 * 内部 id 仍然留在蓝图里（题目引用它），但不该出现在教师可编辑的输入框里；
 * 改名字时 `blueprint-edit.ts` 负责保持 id 不变。
 */
describe("BlueprintCard 的知识点标签", () => {
  it("只在有原要求且数量不一致时提示核对，问卷隐藏总分", () => {
    const blueprint: FormBlueprint = { title:"练习", kind:"quiz", sections:[{title:"基础",count:2}],
      totalCount:2, typeMix:{single:2}, totalScore:10, knowledgePoints:[] };
    const render = (requirement: string, plan = blueprint) => renderToStaticMarkup(createElement(BlueprintCard,{
      blueprint:plan, requirement, onConfirm:()=>undefined,onSkip:()=>undefined,onChange:()=>undefined,
    }));
    expect(render("共3题，单选2道、填空1道，15分")).toContain("填空原要求 1 题，计划 0 题");
    expect(render("2道单选，每题5分")).not.toContain("plan-differences");
    const survey = render("2道单选，每题5分", {...blueprint,kind:"survey",totalScore:0});
    expect(survey).not.toContain("plan-total-score");
    expect(survey).not.toContain("plan-differences");
  });

  it("渲染中文名称，不把内部 id 当输入内容", () => {
    const blueprint = {
      title: "二次函数入门",
      kind: "quiz",
      sections: [{ title: "基础", count: 2 }],
      totalCount: 2,
      typeMix: { single: 2 },
      totalScore: 10,
      knowledgePoints: [{ id: "kp_op", name: "开口方向" }],
    } as const satisfies FormBlueprint;

    const markup = renderToStaticMarkup(
      createElement(BlueprintCard, {
        blueprint,
        onConfirm: () => undefined,
        onSkip: () => undefined,
        onChange: () => undefined,
      }),
    );

    expect(markup).toContain("开口方向");
    expect(markup).not.toContain("kp_op");
  });

  it("配额行显示知识点中文名与题型，内部 id 只作为 option value", () => {
    const blueprint = {
      title: "立体几何测验",
      kind: "quiz",
      sections: [{ title: "全部", count: 2 }],
      totalCount: 2,
      typeMix: { single: 1, short: 1 },
      totalScore: 10,
      knowledgePoints: [{ id: "kp_solid", name: "立体几何" }],
      quotas: [{ knowledgePoint: "kp_solid", type: "short", count: 1 }],
    } as const satisfies FormBlueprint;

    const markup = renderToStaticMarkup(
      createElement(BlueprintCard, {
        blueprint,
        onConfirm: () => undefined,
        onSkip: () => undefined,
        onChange: () => undefined,
      }),
    );

    expect(markup).toContain("按知识点指定题目");
    expect(markup).toContain("plan-quota");
    expect(markup).toContain("立体几何");
    expect(markup).toContain("简答");
    expect(markup).not.toContain(">kp_solid<");
    expect(markup).not.toContain('value="scale"');
  });

  it("旧配图计划不显示内部说明，开关和文字一致，保留教师写的学科名称", () => {
    const blueprint: FormBlueprint = {
      title:"示例",kind:"quiz",sections:[{title:"全卷",count:2}], totalCount:2,typeMix:{single:2},totalScore:10,
      knowledgePoints:[{id:"kp_optic",name:"凸透镜"},{id:"kp_eng",name:"Mock interviews"}],
      figurePlan:[{knowledgePoint:"kp_optic",enabled:false,reason:"蓝图已显式启用该考点的自动配图"},
        {knowledgePoint:"kp_eng",enabled:true,reason:"使用 CUSTOM 原语，模板 M08"}],
    };
    const html = renderToStaticMarkup(createElement(BlueprintCard,{blueprint,onConfirm:()=>undefined,
      onSkip:()=>undefined,onChange:()=>undefined}));
    expect(html).toContain("Mock interviews");
    expect(html).toContain("已关闭配图");
    expect(html).toContain("已开启配图");
    expect(html).not.toMatch(/蓝图|显式|CUSTOM|M08|无需配图/u);
  });

  it("渲染自动配图计划区块：区分建议配图与无需配图考点，且不暴露内部知识点 id", () => {
    const blueprint = {
      title: "高三综合小测",
      kind: "quiz",
      sections: [{ title: "全部", count: 2 }],
      totalCount: 2,
      typeMix: { single: 2 },
      totalScore: 10,
      knowledgePoints: [
        { id: "kp_solid_geo", name: "立体几何" },
        { id: "kp_complex_num", name: "复数运算" },
      ],
    } as const satisfies FormBlueprint;

    const markup = renderToStaticMarkup(
      createElement(BlueprintCard, {
        blueprint,
        onConfirm: () => undefined,
        onSkip: () => undefined,
        onChange: () => undefined,
      }),
    );

    expect(markup).toContain('data-testid="plan-figure-plan"');
    expect(markup).toContain("自动配图计划");
    expect(markup).toContain("建议配图");
    expect(markup).toContain("无需配图");
    expect(markup).toContain("已启用 1 / 2");
    expect(markup).not.toContain("kp_solid_geo");
    expect(markup).not.toContain("kp_complex_num");
  });
});

describe("BlueprintCard 的逐题规格", () => {
  const SPEC_BLUEPRINT = {
    title: "二次函数入门",
    kind: "quiz",
    sections: [{ title: "基础", count: 2 }],
    totalCount: 2,
    typeMix: { single: 2 },
    totalScore: 10,
    knowledgePoints: [{ id: "kp_op", name: "开口方向" }],
    items: [
      {
        number: 1,
        section: 1,
        score: 5,
        type: "single",
        knowledgePoint: "kp_op",
        difficulty: "basic",
        action: "说出抛物线的开口方向",
      },
      {
        number: 2,
        section: 1,
        score: 5,
        type: "single",
        knowledgePoint: "kp_op",
        difficulty: "basic",
        action: "",
      },
    ],
  } as const satisfies FormBlueprint;

  it("逐行渲染题号、题型、分值、考点与关键动作，不把内部 id 当文本", () => {
    const markup = renderToStaticMarkup(
      createElement(BlueprintCard, {
        blueprint: SPEC_BLUEPRINT,
        onConfirm: () => undefined,
        onSkip: () => undefined,
        onChange: () => undefined,
      }),
    );

    expect(markup).toContain('data-testid="plan-items"');
    expect(markup).toContain('data-testid="plan-item"');
    expect(markup).toContain("第 2 题");
    expect(markup).toContain("说出抛物线的开口方向");
    expect(markup).toContain("开口方向");
    expect(markup).not.toContain(">kp_op<");
  });

  function warningText(plan: FormBlueprint): string {
    const markup = renderToStaticMarkup(createElement(BlueprintCard,{
      blueprint:plan, onConfirm:()=>undefined, onSkip:()=>undefined, onChange:()=>undefined,
    }));
    return (markup.match(/data-testid="plan-summary"[^>]*>[^<]+|data-testid="plan-issues"[\s\S]*?<\/ul>/gu) ?? [])
      .join("\n").replace(/<[^>]+>/gu, "");
  }

  it("保留出错题号和限制，不把英文错误、字段名或正则给教师看", () => {
    const text = warningText({...SPEC_BLUEPRINT, items:[SPEC_BLUEPRINT.items[0],
      {...SPEC_BLUEPRINT.items[1], action:"计算".repeat(61), score:101, knowledgePoint:"??"}]});
    expect(text).toContain("第 2 题：解题步骤最多 120 个字");
    expect(text).toContain("第 2 题：分值不能超过 100");
    expect(text).toContain("第 2 题：请重新选择主考点");
    expect(text).not.toMatch(/String must|Number must|Expected|需匹配| id |\^\[|knowledgePoint|规格/u);
  });

  it("按章节和知识点定位过长文本，不混淆整卷标题", () => {
    const text = warningText({...SPEC_BLUEPRINT,title:"文".repeat(201),sections:[{title:"字".repeat(501),count:2}],
      knowledgePoints:[{id:"kp_op",name:"字".repeat(65)}]});
    expect(text).toContain("标题最多 200 个字");
    expect(text).toContain("第 1 节：章节标题最多 500 个字");
    expect(text).toContain("第 1 个知识点：名称最多 64 个字");
  });

  it("指定的出题数或配图引用了已经删除的知识点时不暴露编号", () => {
    const text = warningText({...SPEC_BLUEPRINT,quotas:[{knowledgePoint:"kp_deleted",type:"single",count:1}],
      figurePlan:[{knowledgePoint:"kp_missing",enabled:true}]});
    expect(text).not.toMatch(/kp_deleted|kp_missing|配额/u);
    expect(text).toContain("第 1 项题量要求");
    expect(text).toContain("第 1 项配图计划");
    expect(text).toContain("请重新选择知识点");
  });

  it("教师的章节名即使包含程序术语也要原样保留", () => {
    const text = warningText({...SPEC_BLUEPRINT, sections:[{title:"蓝图与 items 的测试", count:1},{title:"阅读", count:1}]});
    expect(text).toContain("「蓝图与 items 的测试」");
  });

  it("关键动作没写时逐条点名，并挡住确认按钮", () => {
    const markup = renderToStaticMarkup(
      createElement(BlueprintCard, {
        blueprint: SPEC_BLUEPRINT,
        onConfirm: () => undefined,
        onSkip: () => undefined,
        onChange: () => undefined,
      }),
    );

    expect(markup).toContain('data-testid="plan-issues"');
    expect(markup).toContain("第 2 题：请写清学生需要完成的步骤");
    expect(markup).toMatch(/data-testid="plan-confirm"[^>]*disabled/u);
  });

  it("没有逐题规格时给出补全入口，而不是一排空行", () => {
    const blueprint = {
      title: "二次函数入门",
      kind: "quiz",
      sections: [{ title: "基础", count: 2 }],
      totalCount: 2,
      typeMix: { single: 2 },
      totalScore: 10,
      knowledgePoints: [{ id: "kp_op", name: "开口方向" }],
    } as const satisfies FormBlueprint;

    const markup = renderToStaticMarkup(
      createElement(BlueprintCard, {
        blueprint,
        onConfirm: () => undefined,
        onSkip: () => undefined,
        onChange: () => undefined,
      }),
    );

    expect(markup).toContain('data-testid="plan-items-add"');
    expect(markup).not.toContain('data-testid="plan-item"');
    expect(markup).toContain("按这个结构生成");
  });

  it("逐题规格指向已删分节或已删考点时展示禁用占位选项，且不暴露内部 id", () => {
    const brokenRefs: FormBlueprint = {
      ...SPEC_BLUEPRINT,
      items: [
        {
          number: 1,
          section: 2,
          score: 5,
          type: "single",
          knowledgePoint: "kp_deleted",
          difficulty: "basic",
          action: "说出抛物线的开口方向",
        },
        SPEC_BLUEPRINT.items[1],
      ],
    };

    const markup = renderToStaticMarkup(
      createElement(BlueprintCard, {
        blueprint: brokenRefs,
        onConfirm: () => undefined,
        onSkip: () => undefined,
        onChange: () => undefined,
      }),
    );

    expect(markup).toContain("第 2 节（已删）");
    expect(markup).toContain("已删考点（请重选）");
    expect(markup).not.toContain(">kp_deleted<");
    const issuesMarkup = markup.slice(markup.indexOf('data-testid="plan-issues"'));
    expect(issuesMarkup).toContain("第 1 题的主考点已删除，请重新选择");
    expect(issuesMarkup).not.toContain("kp_deleted");
  });

  it("分节标记为 0 时展示「已删分节（请重选）」；超过 6 条错误提供展开切换按钮", () => {
    const manyErrorsBlueprint: FormBlueprint = {
      title: "多错蓝图",
      kind: "quiz",
      sections: [{ title: "一、选择题", count: 7 }],
      totalCount: 7,
      typeMix: { single: 7 },
      totalScore: 35,
      knowledgePoints: [{ id: "kp_1", name: "知识点一" }],
      items: [
        { number: 1, section: 0, score: 5, type: "single", knowledgePoint: "kp_1", difficulty: "basic", action: "" },
        { number: 2, section: 1, score: 5, type: "single", knowledgePoint: "kp_1", difficulty: "basic", action: "" },
        { number: 3, section: 1, score: 5, type: "single", knowledgePoint: "kp_1", difficulty: "basic", action: "" },
        { number: 4, section: 1, score: 5, type: "single", knowledgePoint: "kp_1", difficulty: "basic", action: "" },
        { number: 5, section: 1, score: 5, type: "single", knowledgePoint: "kp_1", difficulty: "basic", action: "" },
        { number: 6, section: 1, score: 5, type: "single", knowledgePoint: "kp_1", difficulty: "basic", action: "" },
        { number: 7, section: 1, score: 5, type: "single", knowledgePoint: "kp_1", difficulty: "basic", action: "" },
      ],
    };
    const markup = renderToStaticMarkup(
      createElement(BlueprintCard, {
        blueprint: manyErrorsBlueprint,
        onConfirm: () => undefined,
        onSkip: () => undefined,
        onChange: () => undefined,
      }),
    );

    expect(markup).toContain("已删分节（请重选）");
    expect(markup).toContain('data-testid="plan-issues-toggle"');
    expect(markup).toContain("展开其余");
  });

  it("已有逐题规格时展示新增一题与逐行删题入口，总题量增加后新增按钮立即可点", () => {
    const fullMarkup = renderToStaticMarkup(
      createElement(BlueprintCard, {
        blueprint: SPEC_BLUEPRINT,
        onConfirm: () => undefined,
        onSkip: () => undefined,
        onChange: () => undefined,
      }),
    );
    expect(fullMarkup).toContain('data-testid="plan-items-append"');
    expect(fullMarkup).toMatch(/data-testid="plan-items-append"[^>]*\sdisabled=""/u);
    expect(fullMarkup).toContain('data-testid="plan-item-remove-1"');
    expect(fullMarkup).toContain('data-testid="plan-item-remove-2"');

    const expandedMarkup = renderToStaticMarkup(
      createElement(BlueprintCard, {
        blueprint: {
          ...SPEC_BLUEPRINT,
          sections: [{ title: "基础", count: 3 }],
          totalCount: 3,
          typeMix: { single: 3 },
          totalScore: 15,
        },
        onConfirm: () => undefined,
        onSkip: () => undefined,
        onChange: () => undefined,
      }),
    );
    expect(expandedMarkup).toContain('data-testid="plan-items-append"');
    expect(expandedMarkup).not.toMatch(/data-testid="plan-items-append"[^>]*\sdisabled=""/u);
  });

  it("P2-1：含量表题型或分节题量失衡时禁用新增一题按钮并展示可读原因", () => {
    const scaleBlocked: FormBlueprint = {
      ...SPEC_BLUEPRINT,
      sections: [{ title: "综合", count: 3 }],
      totalCount: 3,
      typeMix: { single: 2, scale: 1 },
      totalScore: 15,
    };
    const markup = renderToStaticMarkup(
      createElement(BlueprintCard, {
        blueprint: scaleBlocked,
        onConfirm: () => undefined,
        onSkip: () => undefined,
        onChange: () => undefined,
      }),
    );
    expect(markup).toMatch(/data-testid="plan-items-append"[^>]*\sdisabled=""/u);
    expect(markup).toContain('data-testid="plan-items-append-reason"');
    expect(markup).toContain("量表");
  });
});

it("因逐题分值不符退回整卷结构时解释原因，补全后移除提示", () => {
  const blueprint = {
    title:"函数",kind:"quiz",sections:[{title:"基础",count:1}],totalCount:1,
    typeMix:{single:1},totalScore:5,knowledgePoints:[{id:"kp",name:"函数"}],
  } as const satisfies FormBlueprint;
  const render = (value:FormBlueprint) => renderToStaticMarkup(createElement(BlueprintCard,{
    blueprint:value,itemSpecNotice:"逐题规格的分值未通过校验。",onConfirm:()=>undefined,onSkip:()=>undefined,onChange:()=>undefined,
  }));
  expect(render(blueprint)).toContain("逐题设置的分值有误。可补全");
  expect(render({ ...blueprint,items:[{number:1,section:1,score:5,type:"single",knowledgePoint:"kp",
    difficulty:"basic",action:"求函数值"}] })).not.toContain("plan-item-spec-notice");
});
