import { describe, expect, it } from "vitest";

import type { FormBlueprint, FormItem } from "@intentform/schema";

import { resolveLlmRuntimeConfig } from "./config.ts";
import { LlmError } from "./errors.ts";
import type { FetchLike } from "./provider.ts";
import {
  REGENERATE_ITEMS_PROMPT_VERSION,
  regenerateItems,
  resolveRegenerateTargets,
} from "./regenerate-items.ts";

function fakeSse(content: string): Response {
  const body =
    `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n` +
    "data: [DONE]\n\n";
  return new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } });
}

const SAMPLE_BLUEPRINT: FormBlueprint = {
  title: "高三数学测试卷",
  kind: "quiz",
  sections: [
    { title: "一、单项选择题", count: 2 },
    { title: "二、解答题", count: 1 },
  ],
  totalCount: 3,
  typeMix: { single: 2, short: 1 },
  totalScore: 25,
  knowledgePoints: [
    { id: "kp_func", name: "函数与导数" },
    { id: "kp_geo", name: "立体几何" },
  ],
  difficultyMix: { basic: 1, standard: 1, advanced: 1 },
  items: [
    {
      number: 1,
      section: 1,
      score: 5,
      type: "single",
      knowledgePoint: "kp_func",
      difficulty: "basic",
      action: "直接判断二次函数顶点",
    },
    {
      number: 2,
      section: 1,
      score: 5,
      type: "single",
      knowledgePoint: "kp_func",
      difficulty: "standard",
      action: "利用导数求函数单调区间",
    },
    {
      number: 3,
      section: 2,
      score: 15,
      type: "short",
      knowledgePoint: "kp_geo",
      difficulty: "advanced",
      action: "建立空间直角坐标系证明线面垂直并求二面角",
      rubric: "建系 3 分，证明 6 分，求角 6 分",
    },
  ],
};

const EXISTING_ITEMS: readonly FormItem[] = [
  { type: "section", id: "sec_1", title: "一、单项选择题" },
  {
    type: "single",
    id: "q01",
    title: "旧第 1 题",
    required: true,
    score: 5,
    bloom: "understand",
    knowledgePoint: "kp_func",
    options: [
      { id: "a", text: "1" },
      { id: "b", text: "2" },
    ],
    explanation: "解析 1",
    answer: "a",
  },
  {
    type: "single",
    id: "q02",
    title: "旧第 2 题",
    required: true,
    score: 5,
    bloom: "apply",
    knowledgePoint: "kp_func",
    options: [
      { id: "a", text: "3" },
      { id: "b", text: "4" },
    ],
    explanation: "解析 2",
    answer: "b",
  },
];

describe("regenerateItems", () => {
  const MOCK_CONFIG = resolveLlmRuntimeConfig("mock", {}, {});
  const REPLAY_CONFIG = resolveLlmRuntimeConfig("replay", {}, {});
  const LIVE_CONFIG = resolveLlmRuntimeConfig(
    "live",
    { LLM_API_KEY: "test-key-not-a-real-secret" }, // secret-scan:allow 单测假 Key
    {},
  );

  it.each(["missing","single"] as const)("实际 %s 请求首次与重试均发送回执对应的压轴提示",async mode=>{
    const last:FormItem={id:"q03",type:"short",required:true,score:15,bloom:"evaluate",
      title:"旧题：求解。原样泄露XYZ",knowledgePoint:"kp_geo",explanation:"教师解答 XYZ",maxLength:500};
    const seen:string[]=[];
    const result=await regenerateItems({
      config:{...LIVE_CONFIG,promptVersion:"generate.v20"},fetchImpl:async(_url,init)=>{
        const body=JSON.parse(init.body) as {messages:{role:string;content:string}[]};
        seen.push(body.messages[0]!.content);
        return fakeSse(seen.length===1 ? "{}\n" : JSON.stringify({...last,title:"新的几何问题"})+"\n");
      },
    },{kind:"quiz",mode,requirement:"高三数学卷",blueprint:SAMPLE_BLUEPRINT,
      existingItems:mode==="missing"?EXISTING_ITEMS:[...EXISTING_ITEMS,{type:"section",id:"sec_2",title:"二、解答题"},last],
      ...(mode==="missing"?{missingNumbers:[3]}:{targetItemId:"q03"})});
    expect(seen).toHaveLength(2);
    expect(result.promptVersion).toBe("regenerate.v11");
    for (const system of seen) {
      expect(system).toContain(result.promptVersion);
      expect(system).toContain("只交付 TARGET_SPECS");
      expect(system).toContain(mode==="single"?"在边界失效":"分别不足");
      expect(system).not.toMatch(/XYZ|generate\.v20|第一行建议是 section/u);
    }
  });

  it("mock 模式支持 single 原地重生成与 missing 缺题补齐，严格保留 id、题型与分值", async () => {
    const singleResult = await regenerateItems(
      { config: MOCK_CONFIG },
      {
        requirement: "高三数学卷",
        kind: "quiz",
        mode: "single",
        blueprint: SAMPLE_BLUEPRINT,
        existingItems: EXISTING_ITEMS,
        targetItemId: "q02",
      },
    );
    expect(singleResult.source).toBe("mock");
    expect(singleResult.promptVersion).toBe(REGENERATE_ITEMS_PROMPT_VERSION);
    expect(singleResult.items).toHaveLength(1);
    expect(singleResult.items[0]?.item.id).toBe("q02");
    expect(singleResult.items[0]?.item.type).toBe("single");
    if (singleResult.items[0]?.item.type === "single") {
      expect(singleResult.items[0].item.score).toBe(5);
      expect(singleResult.items[0].item.knowledgePoint).toBe("kp_func");
    }

    const missingResult = await regenerateItems(
      { config: MOCK_CONFIG },
      {
        requirement: "高三数学卷",
        kind: "quiz",
        mode: "missing",
        blueprint: SAMPLE_BLUEPRINT,
        existingItems: EXISTING_ITEMS,
        missingNumbers: [3],
      },
    );
    expect(missingResult.items).toHaveLength(1);
    expect(missingResult.items[0]?.number).toBe(3);
    expect(missingResult.items[0]?.section).toBe(2);
    expect(missingResult.items[0]?.item.id).toBe("q03");
    expect(missingResult.items[0]?.item.type).toBe("short");
    if (missingResult.items[0]?.item.type === "short") {
      expect(missingResult.items[0].item.score).toBe(15);
      expect(missingResult.items[0].item.knowledgePoint).toBe("kp_geo");
    }
  });

  it("无逐题规格的旧蓝图也能推算缺失题的题型与分值", () => {
    const legacyBlueprint: FormBlueprint = {
      ...SAMPLE_BLUEPRINT,
      items: undefined,
    };
    const targets = resolveRegenerateTargets({
      requirement: "高三数学卷",
      kind: "quiz",
      mode: "missing",
      blueprint: legacyBlueprint,
      existingItems: EXISTING_ITEMS,
      missingNumbers: [3],
    });
    expect(targets).toHaveLength(1);
    expect(targets[0]).toMatchObject({
      id: "q03",
      number: 3,
      section: 2,
      type: "short",
      score: 15,
      knowledgePoint: "kp_geo",
    });
  });

  it("replay 与 record 模式均明确抛 llm_config，绝不静默回落 mock 或伪造录像证据（P2-3）", async () => {
    const RECORD_CONFIG = resolveLlmRuntimeConfig(
      "record",
      { LLM_API_KEY: "test-key-not-a-real-secret" }, // secret-scan:allow 单测假 Key
      {},
    );
    for (const cfg of [REPLAY_CONFIG, RECORD_CONFIG]) {
      const error = await regenerateItems(
        { config: cfg },
        {
          requirement: "高三数学卷",
          kind: "quiz",
          mode: "single",
          existingItems: EXISTING_ITEMS,
          targetItemId: "q01",
        },
      ).catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(LlmError);
      expect((error as LlmError).code).toBe("llm_config");
    }
  });

  it("P0-1/P1-3/P1-6/P1-7：按目标 ID 路由不串槽、残卷不借不可信绑定、强验分值/主考点/问卷字段、断流保留已收合法题", async () => {
    // 1) P1-3：残卷缺第 1 题时，q02 位置前移导致蓝图绑定 matched=false，重生成 q02 必须保持原题自身分值(5)和考点(kp_func)，不借隔壁题(第 3 题 15 分 kp_geo)。
    const partialWithGap: readonly FormItem[] = [
      { type: "section", id: "sec_1", title: "一、单项选择题" },
      { ...EXISTING_ITEMS[2]!, id: "q02" },
    ];
    const singleTargets = resolveRegenerateTargets({
      requirement: "高三数学卷",
      kind: "quiz",
      mode: "single",
      blueprint: SAMPLE_BLUEPRINT,
      existingItems: partialWithGap,
      targetItemId: "q02",
    });
    expect(singleTargets[0]).toMatchObject({
      id: "q02",
      type: "single",
      score: 5,
      knowledgePoint: "kp_func",
    });
    expect(singleTargets[0]?.action).toBeUndefined();

    // 2) P1-7：超范围 missingNumbers 与 kind 不一致直接抛 llm_config。
    expect(() =>
      resolveRegenerateTargets({
        requirement: "高三数学卷",
        kind: "quiz",
        mode: "missing",
        blueprint: SAMPLE_BLUEPRINT,
        existingItems: EXISTING_ITEMS,
        missingNumbers: [4],
      }),
    ).toThrow(LlmError);
    expect(() =>
      resolveRegenerateTargets({
        requirement: "高三数学卷",
        kind: "survey",
        mode: "single",
        blueprint: SAMPLE_BLUEPRINT,
        existingItems: EXISTING_ITEMS,
        targetItemId: "q01",
      }),
    ).toThrow(LlmError);

    // 3) P0-1 + P1-6：missing=[2,3]，首轮故意跳过 q02 先发 q03 后中途触发 finish_reason=length 截断；
    //    q03 必须立刻保留为 number=3（绝不标成第 2 题），第 2 轮仅请求 q02 并成功收官。
    let missingCalls = 0;
    const missingFetch: FetchLike = async (_url, init) => {
      missingCalls += 1;
      if (missingCalls === 1) {
        const body =
          `data: ${JSON.stringify({
            choices: [
              {
                delta: {
                  content:
                    '{"type":"short","id":"q03","title":"第3题立体几何证明","required":true,"score":15,"bloom":"evaluate","knowledgePoint":"kp_geo","explanation":"建系证明"}\n',
                },
              },
            ],
          })}\n\n` +
          `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: "length" }] })}\n\n`;
        return new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } });
      }
      const parsedBody = JSON.parse(init.body) as {
        messages: { role: string; content: string }[];
      };
      const userPrompt = parsedBody.messages.find((m) => m.role === "user")?.content ?? "";
      expect(userPrompt).toContain('"id":"q02"');
      expect(userPrompt).not.toContain('"id":"q03"');
      return fakeSse(
        '{"type":"single","id":"q02","title":"补齐第2题","required":true,"score":5,"bloom":"apply","knowledgePoint":"kp_func","options":[{"id":"a","text":"1"},{"id":"b","text":"2"}],"explanation":"选 a","answer":"a"}\n',
      );
    };
    const missingResult = await regenerateItems(
      { config: LIVE_CONFIG, fetchImpl: missingFetch },
      {
        requirement: "高三数学卷",
        kind: "quiz",
        mode: "missing",
        blueprint: SAMPLE_BLUEPRINT,
        existingItems: EXISTING_ITEMS.slice(0, 2),
        missingNumbers: [2, 3],
      },
    );
    expect(missingCalls).toBe(2);
    expect(missingResult.items.map((e) => ({ number: e.number, id: e.item.id }))).toEqual([
      { number: 2, id: "q02" },
      { number: 3, id: "q03" },
    ]);

    // 4) P1-3 + P1-7：quiz 强验分值与主考点；survey 拒绝带 score/bloom/knowledgePoint 的简答题。
    let surveyCalls = 0;
    const surveyFetch: FetchLike = async () => {
      surveyCalls += 1;
      if (surveyCalls === 1) {
        return fakeSse(
          '{"type":"short","id":"q_sv","title":"带分值的错误问卷题","required":false,"score":5,"bloom":"apply","knowledgePoint":"kp_x"}\n',
        );
      }
      return fakeSse('{"type":"short","id":"q_sv","title":"合法问卷简答题","required":false}\n');
    };
    const surveyResult = await regenerateItems(
      { config: LIVE_CONFIG, fetchImpl: surveyFetch },
      {
        requirement: "课堂体验问卷",
        kind: "survey",
        mode: "single",
        existingItems: [{ type: "short", id: "q_sv", title: "旧问卷题", required: false, maxLength: 800 }],
        targetItemId: "q_sv",
      },
    );
    expect(surveyCalls).toBe(2);
    expect(surveyResult.items[0]?.item.title).toBe("合法问卷简答题");
  });

  it("live 模式在首次返回错题型/坏行/错分值时自动带原因重试一次并强制保持单题原 id", async () => {
    let calls = 0;
    const fetchImpl: FetchLike = async (_url, init) => {
      calls += 1;
      if (calls === 1) {
        // 故意先输出一个错误的 section + 错题型 fill，触发重试。
        return fakeSse(
          '{"type":"section","id":"sec_x","title":"多余"}\n' +
            '{"type":"fill","id":"q99","title":"错题型","score":5,"bloom":"apply","knowledgePoint":"kp_func","explanation":"x=1","answer":["1"]}\n',
        );
      }
      expect(init.body).toContain("题型应为 single");
      return fakeSse(
        '{"type":"single","id":"wrong_id","title":"新命制的单选导数题","required":true,"score":5,"bloom":"apply","knowledgePoint":"kp_func","options":[{"id":"a","text":"增区间 $(1,+\\\\infty)$"},{"id":"b","text":"减区间 $(1,+\\\\infty)$"}],"explanation":"求导得 $f\'(x)=2x-2>0 \\\\Rightarrow x>1$，故选 a。","answer":"a"}\n',
      );
    };

    const result = await regenerateItems(
      { config: LIVE_CONFIG, fetchImpl },
      {
        requirement: "高三数学卷",
        kind: "quiz",
        mode: "single",
        blueprint: SAMPLE_BLUEPRINT,
        existingItems: EXISTING_ITEMS,
        targetItemId: "q02",
      },
    );
    expect(calls).toBe(2);
    expect(result.source).toBe("live");
    expect(result.items).toHaveLength(1);
    expect(result.items[0]?.item.id).toBe("q02");
    expect(result.items[0]?.item.title).toContain("新命制的单选导数题");
  });
});

it("单题重生成与整卷使用同一数值填空缺省规则", async () => {
  const result = await regenerateItems(
    { config: resolveLlmRuntimeConfig("mock", {}, {}) },
    { mode: "single", requirement: "数学测验", kind: "quiz", targetItemId: "q01", existingItems: [
      { id: "q01", type: "fill", title: "计算 1+1", answer: ["2"], score: 5, required: true },
    ] },
  );
  expect(result.items[0]?.item).toMatchObject({ type: "fill", fillModes: ["decimal"] });
});

it("上游在完整对象末尾截断且没有换行，已校验的单题不重复请求", async () => {
  let calls = 0;
  const row = { type: "single", id: "q02", title: "数据完整", required: true, score: 5,
    bloom: "apply", knowledgePoint: "kp_func", options: [{id:"a",text:"是"},{id:"b",text:"否"}],
    explanation: "选 a", answer: "a" };
  const config = resolveLlmRuntimeConfig("live", { LLM_API_KEY: "test-key-not-a-real-secret" }, {}); // secret-scan:allow 单测假 Key
  const result = await regenerateItems({
    config, fetchImpl: async () => {
      calls++;
      const frames = [{delta:{content:JSON.stringify(row)}},{delta:{},finish_reason:"length"}];
      return new Response(frames.map(choice => "data: "+JSON.stringify({choices:[choice]})+"\n\n").join(""),
        { status: 200, headers: { "content-type": "text/event-stream" } });
    },
  }, { mode: "single", targetItemId: "q02", kind: "quiz", requirement: "数学测验",
    existingItems: EXISTING_ITEMS, blueprint: SAMPLE_BLUEPRINT });
  expect(result.items[0]?.item).toMatchObject(row);
  expect(calls).toBe(1);
});
