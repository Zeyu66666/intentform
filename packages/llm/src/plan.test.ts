/**
 * 蓝图调用（省赛 R-06）：一个独立 prompt、一个独立回放键、一条明确的失败路径。
 *
 * 这里刻意不测「模型答得好不好」——那是 eval 的事。这里只测**编排口径**：
 * 输出必须结构化、不合法必须重试一次、再不行必须报错（不许降级成没有蓝图）。
 */

import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";

import { LIMITS, parseBlueprint } from "@intentform/schema";

import { replayPromptVersions, resolveLlmRuntimeConfig } from "./config.ts";
import { LlmError } from "./errors.ts";
import { PLAN_PROMPT_VERSION, buildPlanMessages, buildPlanSystemPrompt, needsChineseName, planForm, planFormWithMeta } from "./plan.ts";
import type { ChatMessage } from "./provider.ts";
import type { DeltaSource, StreamInput } from "./sources.ts";

const MOCK_CONFIG = resolveLlmRuntimeConfig("mock", {}, {});

function scripted(
  outputs: readonly string[],
  calls?: { count: number; messages?: (readonly ChatMessage[] | undefined)[] },
): DeltaSource {
  let next = 0;
  return {
    label: "mock",
    async *stream(input: StreamInput) {
      if (calls !== undefined) {
        calls.count += 1;
        calls.messages?.push(input.messages);
      }
      const text = outputs[Math.min(next, outputs.length - 1)] ?? "";
      next += 1;
      yield { kind: "content", delta: text, tMs: 1 };
    },
  };
}

const GOOD_BLUEPRINT = JSON.stringify({
  title: "二次函数入门测验",
  kind: "quiz",
  sections: [{ title: "基础", count: 5 }],
  totalCount: 5,
  typeMix: { single: 5 },
  totalScore: 25,
  knowledgePoints: [{ id: "kp_vertex", name: "顶点坐标" }],
});

describe("取消出题计划", () => {
  it("开始前已取消就不创建请求", async () => {
    const calls = { count: 0 };
    const source = scripted([GOOD_BLUEPRINT], calls);
    await expect(planForm({ config: MOCK_CONFIG, source }, {
      requirement: "数学练习", signal: AbortSignal.abort(),
    })).rejects.toMatchObject({ code: "llm_cancelled" });
    expect(calls.count).toBe(0);
  });
  it.each(["不完整", GOOD_BLUEPRINT])("请求中止后不展示计划也不重试 %#", async delta => {
    const controller = new AbortController();
    let calls = 0;
    const source: DeltaSource = {
      label: "mock",
      async *stream() {
        calls++;
        yield { kind:"content", delta, tMs:1 };
        controller.abort();
      },
    };
    await expect(planForm({ config:MOCK_CONFIG, source }, {
      requirement:"数学练习", signal:controller.signal,
    })).rejects.toMatchObject({ code:"llm_cancelled" });
    expect(calls).toBe(1);
  });
});

describe("buildPlanMessages", () => {
  it("系统提示带 plan 版本，用户消息把需求包在定界块里", () => {
    const messages = buildPlanMessages("出一份测验");
    expect(messages[0]?.content).toContain(PLAN_PROMPT_VERSION);
    expect(messages[0]?.content).toContain("一行 JSON");
    expect(messages[1]?.content).toContain("出一份测验");
    expect(messages[1]?.content).toContain("<<<REQUIREMENT");
  });
});

describe("buildPlanSystemPrompt", () => {
  it("样例本身必须是合法蓝图（模型最爱照抄样例，样例坏=整份输出坏）", () => {
    const prompt = buildPlanSystemPrompt();
    expect(prompt).toContain("items");
    const sample = prompt.split("\n").filter((line) => line.startsWith('{"title"')).pop();
    expect(sample).toBeDefined();
    const parsed = parseBlueprint(JSON.parse(sample ?? "{}"));
    expect(parsed.ok).toBe(true);
    expect(parsed.ok ? parsed.blueprint.items?.length : 0).toBe(8);
  });

  it("plan.v3 保持原文本：没有逐题规格协议与 items 样例", () => {
    const v3 = buildPlanSystemPrompt("plan.v3");
    expect(v3).not.toContain("逐题规格");
    expect(v3).not.toContain("/ items");
    const sample = v3.split("\n").filter((line) => line.startsWith('{"title"')).pop();
    expect(sample).toBeDefined();
    const parsed = parseBlueprint(JSON.parse(sample ?? "{}"));
    expect(parsed.ok).toBe(true);
    expect(parsed.ok ? parsed.blueprint.items : undefined).toBeUndefined();
  });

  it(`知识点要求 id + name（题目里的 knowledgePoint 用的就是这些 id）`, () => {
    expect(buildPlanSystemPrompt()).toContain('"knowledgePoints":[{"id"');
  });

  it("提示词要求 name 是中文考点名，且显式禁止把 id 抄进 name", () => {
    // 回归：模型曾把 kp_set_logic 原样写进 name，教师看板整列显示英文 id。
    const prompt = buildPlanSystemPrompt();
    expect(prompt).toContain("中文考点名");
    expect(prompt).toContain("不得等于 id");
    expect(prompt).toContain("不得写拼音或英文标识符");
  });
});

describe("planForm", () => {
  it("合法输出：解析成蓝图，字段齐全", async () => {
    const blueprint = await planForm(
      { config: MOCK_CONFIG, source: scripted([GOOD_BLUEPRINT]) },
      { requirement: "出 5 道单选题" },
    );
    expect(blueprint.totalCount).toBe(5);
    expect(blueprint.typeMix.single).toBe(5);
    expect(blueprint.knowledgePoints).toEqual([{ id: "kp_vertex", name: "顶点坐标" }]);
  });

  it("name 是机器代号 → 额外一次点名修复，换成中文考点名", async () => {
    // 回归：模型曾把 kp_line_slope 原样写进 name，教师看板整列英文 id。
    const idNamed = JSON.stringify({
      ...JSON.parse(GOOD_BLUEPRINT),
      knowledgePoints: [{ id: "kp_line_slope", name: "kp_line_slope" }],
    });
    const calls = { count: 0 };
    const blueprint = await planForm(
      { config: MOCK_CONFIG, source: scripted([idNamed, JSON.stringify({ kp_line_slope: "直线斜率" })], calls) },
      { requirement: "出 5 道单选题" },
    );
    expect(calls.count).toBe(2);
    expect(blueprint.knowledgePoints).toEqual([{ id: "kp_line_slope", name: "直线斜率" }]);
  });

  it("点名修复也只回代号 → 保留原样，不无限重试，也不让出题失败", async () => {
    const idNamed = JSON.stringify({
      ...JSON.parse(GOOD_BLUEPRINT),
      knowledgePoints: [{ id: "kp_line_slope", name: "kp_line_slope" }],
    });
    const calls = { count: 0 };
    const blueprint = await planForm(
      {
        config: MOCK_CONFIG,
        source: scripted([idNamed, JSON.stringify({ kp_line_slope: "kp_line_slope" })], calls),
      },
      { requirement: "出 5 道单选题" },
    );
    expect(calls.count).toBe(2);
    expect(blueprint.knowledgePoints[0]).toEqual({ id: "kp_line_slope", name: "kp_line_slope" });
  });

  it("名字已经是中文时不多发请求（不为什么都没问题的情况付一次调用）", async () => {
    const calls = { count: 0 };
    await planForm({ config: MOCK_CONFIG, source: scripted([GOOD_BLUEPRINT], calls) }, {
      requirement: "出 5 道单选题",
    });
    expect(calls.count).toBe(1);
  });

  it("needsChineseName 认得出「等于 id」和「纯 ASCII 标识符」两种代号名", () => {
    expect(needsChineseName([{ id: "kp_vertex", name: "顶点坐标" }])).toBe(false);
    expect(needsChineseName([{ id: "kp_vertex", name: "kp_vertex" }])).toBe(true);
    expect(needsChineseName([{ id: "kp_vertex", name: "vertex" }])).toBe(true);
  });

  it("模型加了代码围栏也能读（容错但不放宽校验）", async () => {    const fenced = ["```json", GOOD_BLUEPRINT, "```"].join("\n");
    const blueprint = await planForm(
      { config: MOCK_CONFIG, source: scripted([fenced]) },
      { requirement: "出 5 道单选题" },
    );
    expect(blueprint.totalCount).toBe(5);
  });

  it("第一次不合法 → 重试一次；第二次合法就成功", async () => {
    const calls = { count: 0 };
    const blueprint = await planForm(
      { config: MOCK_CONFIG, source: scripted(["这不是 JSON", GOOD_BLUEPRINT], calls) },
      { requirement: "出 5 道单选题" },
    );
    expect(calls.count).toBe(2);
    expect(blueprint.totalCount).toBe(5);
  });

  it("两次都不合法 → 抛 llm_invalid_output（不降级成没有蓝图）", async () => {
    const calls = { count: 0 };
    await expect(
      planForm({ config: MOCK_CONFIG, source: scripted(["坏", "还是坏"], calls) }, {
        requirement: "出 5 道单选题",
      }),
    ).rejects.toBeInstanceOf(LlmError);
    expect(calls.count).toBe(2);
  });

  it("自洽性不过（题量对不上）也算不合法", async () => {
    const inconsistent = JSON.stringify({
      ...JSON.parse(GOOD_BLUEPRINT),
      totalCount: 8,
    });
    await expect(
      planForm({ config: MOCK_CONFIG, source: scripted([inconsistent, inconsistent]) }, {
        requirement: "出 5 道单选题",
      }),
    ).rejects.toMatchObject({ code: "llm_invalid_output" });
  });

  it("mock 模式：确定性蓝图，题量/题型/总分从需求里读得出就读", async () => {
    const first = await planForm({ config: MOCK_CONFIG }, { requirement: "出 5 道单选题，每题 4 分" });
    const second = await planForm({ config: MOCK_CONFIG }, { requirement: "出 5 道单选题，每题 4 分" });
    expect(second).toEqual(first);
    expect(first.totalCount).toBe(5);
    expect(first.typeMix.single).toBe(5);
    expect(first.totalScore).toBe(20);
  });

  it.each([
    ["2 道单选，填空、数值和简答各 1 道，共 25 分", 5, {single:2, fill:1, number:1, short:1}, 25],
    ["出 6 道题：4 道单选、2 道填空，共 30 分", 6, {single:4,fill:2}, 30],
    ["共8题，填空题2道，单选、多选，每题4分", 8, {single:3,multi:3,fill:2}, 32],
    ["单选题三道，简答题两道，每题六分", 5, {single:3,short:2}, 30],
    ["单选4题，每题3分；填空2题，每题4分", 6, {single:4,fill:2}, 20],
    ["选择题共8道，每题5分，解答题2道各15分", 10, {single:8,short:2}, 70],
    ["选择题共8道，其中多选3道，另有简答2道，满分70分", 10, {single:5,multi:3,short:2}, 70],
    ["共10题，选择题8道，其中单选6题各3分，多选2题各4分，简答2题各15分", 10, {single:6,multi:2,short:2}, 56],
    ["单选4题共12分，填空2题共8分", 6, {single:4,fill:2}, 20],
    ["一共二十二道题，单选八道，多选四道，填空四道，解答题六道，满分一百五十分", 22, {single:8,multi:4,fill:4,short:6}, 150],
    ["共4题，3道单选、4道填空", 4, {single:3,fill:1}, 20],
  ] as const)("按题型保留明确的数量 %s", async (requirement, count, mix, score) => {
    const plan = await planForm({config:MOCK_CONFIG},{requirement});
    expect(plan.totalCount).toBe(count);
    expect(plan.typeMix).toEqual(mix);
    expect(plan.totalScore).toBe(score);
    expect(parseBlueprint(plan).ok).toBe(true);
  });

  it("按教师选择的问卷或测验生成相应计划", async () => {
    const requirement = "课程反馈，2 道单选，1 道简答题，共 15 分";
    const quiz = await planForm({config:MOCK_CONFIG},{requirement,kind:"quiz"});
    const survey = await planForm({config:MOCK_CONFIG},{requirement,kind:"survey"});
    expect(quiz.totalScore).toBe(15);
    expect(quiz.difficultyMix).toBeDefined();
    expect(survey.totalScore).toBe(0);
    expect(survey.title).toBe("课程反馈问卷");
    expect(survey.difficultyMix).toBeUndefined();
  });

  it("mock 带参考卷：styleNotes 如实只说「收到」，不回显原文", async () => {
    const blueprint = await planForm(
      { config: MOCK_CONFIG },
      { requirement: "出 5 道单选题", reference: "教师参考卷-唯一标记-GAMMA" },
    );
    expect(blueprint.styleNotes).toContain("参考卷");
    expect(blueprint.styleNotes).toContain("不解析原文");
    expect(blueprint.styleNotes).not.toContain("教师参考卷-唯一标记-GAMMA");
    const without = await planForm({ config: MOCK_CONFIG }, { requirement: "出 5 道单选题" });
    expect(without.styleNotes).toBeUndefined();
  });

  it("mock 问卷：总分恒为 0", async () => {
    const blueprint = await planForm({ config: MOCK_CONFIG }, { requirement: "做个 6 道题的学情问卷" });
    expect(blueprint.kind).toBe("survey");
    expect(blueprint.totalScore).toBe(0);
    expect(blueprint.totalCount).toBe(6);
  });

  it("题量不超过 schema 上限（模型写疯了也不让它过契约）", async () => {
    const crazy = JSON.stringify({
      ...JSON.parse(GOOD_BLUEPRINT),
      sections: [{ title: "全部", count: LIMITS.fieldsMax + 50 }],
      totalCount: LIMITS.fieldsMax + 50,
      typeMix: { single: LIMITS.fieldsMax + 50 },
    });
    await expect(
      planForm({ config: MOCK_CONFIG, source: scripted([crazy, crazy]) }, {
        requirement: "出一堆题",
      }),
    ).rejects.toMatchObject({ code: "llm_invalid_output" });
  });

  it("调用方指定 kind=survey 而模型返回带 items 的测验蓝图时，剥离逐题规格并保证问卷蓝图合法", async () => {
    const quizWithItems = JSON.stringify({
      title: "课堂反馈",
      kind: "quiz",
      sections: [{ title: "基础", count: 1 }],
      totalCount: 1,
      typeMix: { single: 1 },
      totalScore: 5,
      knowledgePoints: [{ id: "kp_feedback", name: "课堂感受" }],
      items: [
        {
          number: 1,
          section: 1,
          score: 5,
          type: "single",
          knowledgePoint: "kp_feedback",
          difficulty: "basic",
          action: "选择最符合实际情况的选项",
        },
      ],
    });
    const blueprint = await planForm(
      { config: MOCK_CONFIG, source: scripted([quizWithItems]) },
      { requirement: "做个反馈问卷", kind: "survey" },
    );
    expect(blueprint.kind).toBe("survey");
    expect(blueprint.totalScore).toBe(0);
    expect(blueprint.items).toBeUndefined();
    expect(parseBlueprint(blueprint).ok).toBe(true);
  });

  it("逐题规格合法但 difficultyMix 与 items 差 1 题 → 首轮自动按 items 同步 difficultyMix，无需额外重试", async () => {
    const offByOneDifficulty = JSON.stringify({
      title: "高三数学综合测评卷",
      kind: "quiz",
      sections: [{ title: "一、单项选择题", count: 4 }],
      totalCount: 4,
      typeMix: { single: 4 },
      totalScore: 20,
      knowledgePoints: [{ id: "kp_func", name: "函数性质" }],
      // 模型开头误写 basic: 3 / standard: 1，但逐题规格实际是 basic: 2 / standard: 2
      difficultyMix: { basic: 3, standard: 1, comprehensive: 0, advanced: 0 },
      items: [
        { number: 1, section: 1, score: 5, type: "single", knowledgePoint: "kp_func", difficulty: "basic", action: "判断函数奇偶性" },
        { number: 2, section: 1, score: 5, type: "single", knowledgePoint: "kp_func", difficulty: "basic", action: "求出定义域范围" },
        { number: 3, section: 1, score: 5, type: "single", knowledgePoint: "kp_func", difficulty: "standard", action: "比较对数与指数大小" },
        { number: 4, section: 1, score: 5, type: "single", knowledgePoint: "kp_func", difficulty: "standard", action: "分析单调区间并求参" },
      ],
    });
    const calls = { count: 0 };
    const blueprint = await planForm(
      { config: MOCK_CONFIG, source: scripted([offByOneDifficulty], calls) },
      { requirement: "出 4 道高三数学单选题" },
    );
    expect(calls.count).toBe(1);
    expect(blueprint.difficultyMix).toEqual({ basic: 2, standard: 2, comprehensive: 0, advanced: 0 });
    expect(blueprint.items).toHaveLength(4);
    expect(parseBlueprint(blueprint).ok).toBe(true);
  });

  it("difficultyMix 含未知键时不静默吞错，仍按非法触发纠错重试", async () => {
    const unknownKeyDifficulty = JSON.stringify({
      title: "函数测试",
      kind: "quiz",
      sections: [{ title: "基础", count: 2 }],
      totalCount: 2,
      typeMix: { single: 2 },
      totalScore: 10,
      knowledgePoints: [{ id: "kp_func", name: "函数性质" }],
      difficultyMix: { basic: 1, easy: 1 },
      items: [
        { number: 1, section: 1, score: 5, type: "single", knowledgePoint: "kp_func", difficulty: "basic", action: "判断奇偶性" },
        { number: 2, section: 1, score: 5, type: "single", knowledgePoint: "kp_func", difficulty: "standard", action: "求单调区间" },
      ],
    });
    const calls = { count: 0 };
    await expect(
      planForm(
        { config: MOCK_CONFIG, source: scripted([unknownKeyDifficulty, unknownKeyDifficulty], calls) },
        { requirement: "出 2 道函数单选题" },
      ),
    ).rejects.toMatchObject({ code: "llm_invalid_output" });
    expect(calls.count).toBe(2);
  });

  it("首次逐题分值对不上 → 第 2 次重试回传原输出、具体错因与分值差额，修正后保留完整 items", async () => {
    const scoreShort = JSON.stringify({
      title: "高三数学综合测试卷",
      kind: "quiz",
      sections: [
        { title: "一、单项选择题", count: 2 },
        { title: "二、解答题", count: 1 },
      ],
      totalCount: 3,
      typeMix: { single: 2, short: 1 },
      totalScore: 30,
      knowledgePoints: [{ id: "kp_func", name: "函数性质" }],
      difficultyMix: { basic: 1, standard: 1, comprehensive: 1, advanced: 0 },
      items: [
        { number: 1, section: 1, score: 5, type: "single", knowledgePoint: "kp_func", difficulty: "basic", action: "识别函数定义域" },
        { number: 2, section: 1, score: 5, type: "single", knowledgePoint: "kp_func", difficulty: "standard", action: "比较函数值大小" },
        { number: 3, section: 2, score: 12, type: "short", knowledgePoint: "kp_func", difficulty: "comprehensive", action: "分类讨论含参单调性" },
      ],
    });
    const fixed = JSON.stringify({
      ...JSON.parse(scoreShort),
      items: [
        { number: 1, section: 1, score: 5, type: "single", knowledgePoint: "kp_func", difficulty: "basic", action: "识别函数定义域" },
        { number: 2, section: 1, score: 5, type: "single", knowledgePoint: "kp_func", difficulty: "standard", action: "比较函数值大小" },
        { number: 3, section: 2, score: 20, type: "short", knowledgePoint: "kp_func", difficulty: "comprehensive", action: "分类讨论含参单调性" },
      ],
    });
    const calls: { count: number; messages: (readonly ChatMessage[] | undefined)[] } = {
      count: 0,
      messages: [],
    };
    const blueprint = await planForm(
      { config: MOCK_CONFIG, source: scripted([scoreShort, fixed], calls) },
      { requirement: "出一份高三数学卷，总分 30 分" },
    );
    expect(calls.count).toBe(2);
    expect(blueprint.items?.[2]?.score).toBe(20);
    const secondMessages = calls.messages[1] ?? [];
    expect(secondMessages).toHaveLength(4);
    expect(secondMessages[2]?.role).toBe("assistant");
    expect(secondMessages[2]?.content).toBe(scoreShort);
    expect(secondMessages[3]?.role).toBe("user");
    expect(secondMessages[3]?.content).toContain("逐题规格分值合计 22 ≠ 总分 30");
    expect(secondMessages[3]?.content).toContain("还差 +8 分");
  });

  it("重试后顶层蓝图合法但仅 items 仍未自洽 → 剥离 items 保留合法顶层蓝图，不卡死生题流程", async () => {
    const scoreMismatch = JSON.stringify({
      title: "高三数学综合测试卷",
      kind: "quiz",
      sections: [
        { title: "一、单项选择题", count: 2 },
        { title: "二、解答题", count: 1 },
      ],
      totalCount: 3,
      typeMix: { single: 2, short: 1 },
      totalScore: 30,
      knowledgePoints: [{ id: "kp_func", name: "函数性质" }],
      difficultyMix: { basic: 1, standard: 1, comprehensive: 1, advanced: 0 },
      items: [
        { number: 1, section: 1, score: 5, type: "single", knowledgePoint: "kp_func", difficulty: "basic", action: "识别函数定义域" },
        { number: 2, section: 1, score: 5, type: "single", knowledgePoint: "kp_func", difficulty: "standard", action: "比较函数值大小" },
        { number: 3, section: 2, score: 12, type: "short", knowledgePoint: "kp_func", difficulty: "comprehensive", action: "分类讨论含参单调性" },
      ],
    });
    const calls = { count: 0 };
    const logs: string[] = [];
    const { blueprint, itemSpecNotice } = await planFormWithMeta(
      {
        config: MOCK_CONFIG,
        source: scripted([scoreMismatch, scoreMismatch], calls),
        logger: (_level, message) => logs.push(message),
      },
      { requirement: "出一份高三数学卷，总分 30 分" },
    );
    expect(calls.count).toBe(2);
    expect(blueprint.items).toBeUndefined();
    expect(blueprint.totalCount).toBe(3);
    expect(blueprint.totalScore).toBe(30);
    expect(parseBlueprint(blueprint).ok).toBe(true);
    expect(itemSpecNotice).toContain("分值");
    expect(logs.join(" ")).not.toMatch(/raw=|识别函数定义域|kp_func/u);
    expect(logs.some((line) => line.includes("已剥离 items 保留合法顶层蓝图"))).toBe(true);
  });

  it("顶层蓝图本身不合法（即便带 items）→ 绝不降级剥离，依然抛 llm_invalid_output", async () => {
    const brokenTopLevel = JSON.stringify({
      title: "坏顶层蓝图",
      kind: "quiz",
      sections: [{ title: "基础", count: 2 }],
      totalCount: 3,
      typeMix: { single: 2 },
      totalScore: 10,
      knowledgePoints: [{ id: "kp_func", name: "函数性质" }],
      items: [
        { number: 1, section: 1, score: 5, type: "single", knowledgePoint: "kp_func", difficulty: "basic", action: "识别定义域" },
        { number: 2, section: 1, score: 5, type: "single", knowledgePoint: "kp_func", difficulty: "standard", action: "求单调区间" },
      ],
    });
    await expect(
      planForm(
        { config: MOCK_CONFIG, source: scripted([brokenTopLevel, brokenTopLevel]) },
        { requirement: "出 2 道函数题" },
      ),
    ).rejects.toMatchObject({ code: "llm_invalid_output" });
  });
});

describe("plan 提示词 · 难度与参考卷", () => {
  it("系统提示要求 difficultyMix 与 styleNotes，并写明不得复用原题", () => {
    const prompt = buildPlanSystemPrompt();
    expect(prompt).toContain("difficultyMix");
    expect(prompt).toContain("styleNotes");
    expect(prompt).toContain("不得");
    expect(prompt).toContain("原题");
  });

  it("参考卷与搜索结果各自进独立定界块", () => {
    const messages = buildPlanMessages("出一份高三数学试卷", {
      reference: "参考题干唯一标记-ALPHA",
      searchResults: [{ title: "搜索结果", snippet: "摘要-BETA", url: "https://example.com/paper" }],
    });
    const user = messages[1]?.content ?? "";
    expect(user).toContain("<<<REFERENCE");
    expect(user).toContain("参考题干唯一标记-ALPHA");
    expect(user).toContain("<<<SEARCH");
    expect(user).toContain("摘要-BETA");
    expect(user).toContain("https://example.com/paper");
  });
});

it("合法蓝图没有降级提示，失败日志不含模型原文", async () => {
  const logs: string[] = [];
  const info = await planFormWithMeta({
    config:MOCK_CONFIG,source:scripted(["模型无关的样本内容",GOOD_BLUEPRINT]),
    logger:(_level,line)=>logs.push(line),
  }, { requirement:"测验" });
  expect(info.itemSpecNotice).toBeUndefined();
  expect(logs.join(" ")).not.toContain("模型无关的样本内容");
});

it("补中文名称时收到取消不会继续返回可确认的蓝图", async () => {
  const source: DeltaSource = {
    label:"mock",
    async *stream() {
      if (already) throw new LlmError("llm_cancelled","已取消");
      already = true;
      yield {kind:"content",tMs:1,delta:JSON.stringify({...JSON.parse(GOOD_BLUEPRINT),knowledgePoints:[{id:"kp_name",name:"kp_name"}]})};
    },
  };
  let already = false;
  await expect(planFormWithMeta({config:MOCK_CONFIG,source},{requirement:"测验"})).rejects.toMatchObject({code:"llm_cancelled"});
});

it("压轴规划按全卷关键步骤区分设问，保留 v6 至 v3 的只读回放顺序",()=>{
  expect(replayPromptVersions(PLAN_PROMPT_VERSION)).toEqual(["plan.v7","plan.v6","plan.v5","plan.v4","plan.v3"]);
  expect(createHash("sha256").update(buildPlanSystemPrompt("plan.v5")).digest("hex"))
    .toBe("467787af9a3831eedb4e0a6fadb8301e4784b3da15ffe1482b70f17e79f13af8");
  const v4=buildPlanSystemPrompt("plan.v4");
  expect(createHash("sha256").update(v4).digest("hex"))
    .toBe("b6d7fb102699868a351b9248c14de2f1ab67f89f0295cc6e57d3e21f70f5ebfa");
  const system=buildPlanSystemPrompt();
  expect(system).toContain("教师指定的重复训练");
  expect(system).toContain("决定性步骤");
  expect(system).toContain("多道压轴应有不同的论证任务");
  expect(system).toContain("竞争解释应各能通过初始记录");
  const parsed=parseBlueprint(JSON.parse(system.split("\n").at(-1)!));
  expect(parsed.ok && parsed.blueprint.items?.at(-1)).toMatchObject({
    difficulty:"advanced",action:expect.stringContaining("全部参数"),
    material:expect.stringContaining("位置会改变"),rubric:expect.stringContaining("完备性2分"),
  });
});

it("旧 v5 录像仍有逐题规格，不声称当时已按新版整卷去重",async()=>{
  const source:DeltaSource={label:"replay",async *stream(){
    yield {kind:"meta",tMs:0,promptVersion:"plan.v5"};
    yield {kind:"content",tMs:1,delta:buildPlanSystemPrompt("plan.v5").split("\n").at(-1)!};
  }};
  const result=await planFormWithMeta({source,config:MOCK_CONFIG},{requirement:"二次函数"});
  expect(result.promptVersion).toBe("plan.v5");
  expect(result.blueprint.items).toHaveLength(8);
  expect(result.legacyReplayNotice).toContain("未使用新版整卷去重与压轴规划要求");
});

it("v4 旧录像可以带逐题规格，提醒不再错误宣称缺失",async()=>{
  const source:DeltaSource={label:"replay",async *stream(){
    yield {kind:"meta",tMs:0,promptVersion:"plan.v4"};
    yield {kind:"content",tMs:1,delta:buildPlanSystemPrompt("plan.v4").split("\n").at(-1)!};
  }};
  const result=await planFormWithMeta({source,config:MOCK_CONFIG},{requirement:"二次函数"});
  expect(result.promptVersion).toBe("plan.v4");
  expect(result.blueprint.items).toHaveLength(8);
  expect(result.legacyReplayNotice).toContain("未使用新版压轴规划要求");
  expect(result.legacyReplayNotice).not.toContain("不含逐题规格");
});
