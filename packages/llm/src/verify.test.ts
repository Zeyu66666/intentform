import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import {
  SCHEMA_VERSION,
  answerDisputePayloadSchema,
  type FormItem,
} from "@intentform/schema";

import { resolveLlmRuntimeConfig } from "./config.ts";
import { LlmError } from "./errors.ts";
import { REPLAY_MISS_HINT, createFixtureMeta, writeFixture } from "./fixtures.ts";
import type { FetchLike } from "./provider.ts";
import { replayKey } from "./replay-key.ts";
import { MOCK_BROKEN_LINE_ID, mockLines, type DeltaSource, type SourceDelta } from "./sources.ts";
import {
  MOCK_DISPUTED_LINE_ID,
  VERIFY_PROMPT_VERSION,
  VERIFY_QUESTIONS_CLOSE,
  VERIFY_QUESTIONS_OPEN,
  buildVerifyMessages,
  canonicalVerifyInput,
  stripAnswersForVerify,
  toDisputePayload,
  verifyFormAnswers,
} from "./verify.ts";

const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(
    tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })),
  );
});

async function makeTempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "intentform-verify-"));
  tempDirs.push(dir);
  return dir;
}

function scriptedVerifySource(lines: readonly string[]): DeltaSource {
  return {
    label: "mock",
    async *stream(): AsyncGenerator<SourceDelta, void, undefined> {
      for (const line of lines) {
        yield { kind: "content", delta: `${line}\n`, tMs: 0 };
      }
    },
  };
}

function fakeOpenAiSseFetch(
  contentLines: readonly string[],
  onRequest?: (bodyText: string) => void,
): FetchLike {
  return async (_input, init) => {
    if (onRequest !== undefined) {
      onRequest(typeof init?.body === "string" ? init.body : "");
    }
    const encoder = new TextEncoder();
    const sseBody = [
      ...contentLines.map(
        (line) =>
          `data: ${JSON.stringify({ choices: [{ delta: { content: `${line}\n` } }] })}\n\n`,
      ),
      `data: ${JSON.stringify({ usage: { prompt_tokens: 120, completion_tokens: 45 } })}\n\n`,
      "data: [DONE]\n\n",
    ].join("");
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode(sseBody));
        controller.close();
      },
    });
    return new Response(stream, {
      status: 200,
      headers: { "content-type": "text/event-stream" },
    });
  };
}

const SAMPLE_ITEMS: readonly FormItem[] = [
  {
    type: "section",
    id: "sec_1",
    title: "第一部分",
    description: "分节说明",
  },
  {
    type: "single",
    id: "q_s1",
    title: "1+1 等于几？",
    required: true,
    score: 5,
    bloom: "remember",
    knowledgePoint: "kp_secret_add",
    options: [
      { id: "a", text: "2" },
      { id: "b", text: "3" },
    ],
    answer: "a",
    explanation: "SECRET_EXPLANATION_SINGLE_ONLY",
  },
  {
    type: "multi",
    id: "q_m1",
    title: "哪些是偶数？",
    required: true,
    score: 6,
    bloom: "understand",
    knowledgePoint: "kp_secret_even",
    options: [
      { id: "a", text: "2" },
      { id: "b", text: "3" },
      { id: "c", text: "4" },
    ],
    answer: ["a", "c"],
    explanation: "SECRET_EXPLANATION_MULTI_ONLY",
  },
  {
    type: "fill",
    id: "q_f1",
    title: "水的化学式是 ___，氧气的化学式是 ___。",
    required: true,
    score: 4,
    bloom: "apply",
    knowledgePoint: "kp_secret_chem",
    answer: ["SECRET_H2O_ANS", "SECRET_O2_ANS"],
    explanation: "SECRET_EXPLANATION_FILL_ONLY",
  },
  {
    type: "number",
    id: "q_n1",
    title: "计算结果保留两位小数是多少？",
    required: true,
    score: 5,
    bloom: "analyze",
    knowledgePoint: "kp_secret_pi",
    answer: { value: 42.75, tolerance: 0.01 },
    explanation: "SECRET_EXPLANATION_NUMBER_ONLY",
  },
  {
    type: "single",
    id: "q_no_answer",
    title: "无答案调查单选题",
    required: true,
    options: [
      { id: "a", text: "是" },
      { id: "b", text: "否" },
    ],
  },
  {
    type: "short",
    id: "q_short",
    title: "简述理由",
    required: false,
    score: 10,
    maxLength: 200,
    explanation: "SECRET_EXPLANATION_SHORT",
  },
  {
    type: "scale",
    id: "q_scale",
    title: "掌握程度",
    required: true,
    min: 1,
    max: 5,
  },
];

describe("stripAnswersForVerify & buildVerifyMessages", () => {
  it("只提取带答案的客观题，且零残留 answer/explanation/score/bloom/knowledgePoint", () => {
    const blind = stripAnswersForVerify(SAMPLE_ITEMS);
    expect(blind.map((item) => item.id)).toEqual(["q_s1", "q_m1", "q_f1", "q_n1"]);

    for (const item of blind) {
      expect(item).not.toHaveProperty("answer");
      expect(item).not.toHaveProperty("explanation");
      expect(item).not.toHaveProperty("score");
      expect(item).not.toHaveProperty("bloom");
      expect(item).not.toHaveProperty("knowledgePoint");
    }

    const fill = blind.find((item) => item.id === "q_f1");
    expect(fill).toEqual({
      id: "q_f1",
      type: "fill",
      title: "水的化学式是 ___，氧气的化学式是 ___。",
      blanks: 2,
    });
  });

  it("buildVerifyMessages 使用 <<<QUESTIONS 定界块，绝不泄露原答案、解析、分值、bloom 或知识点", () => {
    const blind = stripAnswersForVerify(SAMPLE_ITEMS);
    const messages = buildVerifyMessages(blind);

    expect(messages).toHaveLength(2);
    expect(messages[0]?.role).toBe("system");
    expect(messages[0]?.content).toContain(VERIFY_PROMPT_VERSION);
    expect(messages[1]?.role).toBe("user");
    expect(messages[1]?.content).toContain(VERIFY_QUESTIONS_OPEN);
    expect(messages[1]?.content).toContain(VERIFY_QUESTIONS_CLOSE);

    const serialized = JSON.stringify(messages);
    expect(serialized).not.toContain("SECRET_EXPLANATION_SINGLE_ONLY");
    expect(serialized).not.toContain("SECRET_EXPLANATION_MULTI_ONLY");
    expect(serialized).not.toContain("SECRET_EXPLANATION_FILL_ONLY");
    expect(serialized).not.toContain("SECRET_EXPLANATION_NUMBER_ONLY");
    expect(serialized).not.toContain("SECRET_EXPLANATION_SHORT");
    expect(serialized).not.toContain("SECRET_H2O_ANS");
    expect(serialized).not.toContain("SECRET_O2_ANS");
    expect(serialized).not.toContain("42.75");
    expect(serialized).not.toContain("kp_secret_");
    expect(serialized).not.toContain('"bloom"');
    expect(serialized).not.toContain('"score"');
    expect(serialized).not.toContain('"knowledgePoint"');
    expect(serialized).not.toContain('"explanation"');
  });
});

describe("verifyFormAnswers · mock 模式", () => {
  it("mock 独立核对：q_verify_demo 检出 disagree，其余客观题 agree", async () => {
    const lines = mockLines("初二数学测验", "quiz", { verifyAnswers: true });
    const parsedItems: FormItem[] = lines.map((line) => {
      const node = JSON.parse(line) as Record<string, unknown>;
      if (node["id"] === MOCK_BROKEN_LINE_ID) {
        return { ...node, bloom: "apply", answer: "a" } as unknown as FormItem;
      }
      return node as unknown as FormItem;
    });

    const config = resolveLlmRuntimeConfig("mock", {}, {});
    const outcome = await verifyFormAnswers({ config }, parsedItems);

    expect(outcome.summary).toEqual({ total: 5, agree: 4, disagree: 1, unsure: 0 });
    const disputed = outcome.results.find((item) => item.id === MOCK_DISPUTED_LINE_ID);
    expect(disputed).toEqual({
      id: MOCK_DISPUTED_LINE_ID,
      itemType: "single",
      verdict: "disagree",
      suggestedAnswer: "a",
      reason: "每袋有 3 个球，4 袋共有 3×4=12 个球。",
    });
  });

  it("自编题即使使用演示题的编号，也不会套上演示答案或解析", async () => {
    const config = resolveLlmRuntimeConfig("mock", {}, {});
    const result = await verifyFormAnswers({ config }, [{
      type:"single",id:MOCK_DISPUTED_LINE_ID,title:"选出英语单词 apple 的意思。",required:true,
      options:[{id:"a",text:"香蕉"},{id:"b",text:"苹果"}],answer:"b",
    }]);
    expect(result.results[0]).toEqual({id:MOCK_DISPUTED_LINE_ID,itemType:"single",verdict:"agree"});
  });

  it("没有带答案的客观题时直接返回全 0 摘要", async () => {
    const config = resolveLlmRuntimeConfig("mock", {}, {});
    const outcome = await verifyFormAnswers({ config }, [
      { type: "section", id: "sec_only", title: "分节" },
      { type: "short", id: "q_short_only", title: "简答", required: false, maxLength: 200 },
    ]);
    expect(outcome).toEqual({
      results: [],
      summary: { total: 0, agree: 0, disagree: 0, unsure: 0 },
    });
  });
});

describe("verifyFormAnswers · 比较器与边界容错", () => {
  const config = resolveLlmRuntimeConfig("mock", {}, {});

  it("填空盲做不发送判分模式，返回后共享逐空等价规则", async () => {
    const item = {
      id: "q_f1", type: "fill", required: true, title: "填电压和比值",
      answer: ["0.40 V", "2:3"], fillModes: ["decimal", "ratio"],
    } as const;
    expect(stripAnswersForVerify([item])[0]).not.toHaveProperty("fillModes");
    const source = scriptedVerifySource([
      JSON.stringify({ id: item.id, verdict: "solved", answer: ["0.4 V", "4:6"] }),
    ]);
    const outcome = await verifyFormAnswers({ config, source }, [item]);
    expect(outcome.summary).toEqual({ total: 1, agree: 1, disagree: 0, unsure: 0 });
  });

  it("覆盖 single/multi/fill/number 的 agree 与 disagree，且 toDisputePayload 满足 schema", async () => {
    const source = scriptedVerifySource([
      JSON.stringify({ id: "q_s1", verdict: "solved", answer: "b", reason: "算错成 3" }),
      JSON.stringify({ id: "q_m1", verdict: "solved", answer: ["c", "a"], reason: "顺序无关应一致" }),
      JSON.stringify({ id: "q_f1", verdict: "solved", answer: "H2O / CO2", reason: "第二空不同" }),
      JSON.stringify({ id: "q_n1", verdict: "solved", answer: "43.5", reason: "应为 43.5" }),
    ]);

    const outcome = await verifyFormAnswers({ config, source }, SAMPLE_ITEMS);
    expect(outcome.summary).toEqual({ total: 4, agree: 1, disagree: 3, unsure: 0 });

    const byId = new Map(outcome.results.map((item) => [item.id, item]));
    expect(byId.get("q_m1")?.verdict).toBe("agree");

    const singleDispute = byId.get("q_s1");
    expect(singleDispute?.verdict).toBe("disagree");
    if (singleDispute?.verdict === "disagree") {
      expect(answerDisputePayloadSchema.parse(toDisputePayload(singleDispute))).toEqual({
        itemType: "single",
        verdict: "disagree",
        suggestedAnswer: "b",
        reason: "算错成 3",
      });
    }

    const fillDispute = byId.get("q_f1");
    expect(fillDispute?.verdict).toBe("disagree");
    if (fillDispute?.verdict === "disagree") {
      expect(answerDisputePayloadSchema.parse(toDisputePayload(fillDispute))).toEqual({
        itemType: "fill",
        verdict: "disagree",
        suggestedAnswer: ["H2O", "CO2"],
        reason: "第二空不同",
      });
    }

    const numberDispute = byId.get("q_n1");
    expect(numberDispute?.verdict).toBe("disagree");
    if (numberDispute?.verdict === "disagree") {
      expect(typeof numberDispute.suggestedAnswer).toBe("number");
      expect(answerDisputePayloadSchema.parse(toDisputePayload(numberDispute))).toMatchObject({
        itemType: "number",
        verdict: "disagree",
        suggestedAnswer: 43.5,
      });
    }
  });

  it("非法选项、重复选项、非有限数字、缺行、坏 JSON、verdict=unsure 全部落为 unsure 且不抛错", async () => {
    const source = scriptedVerifySource([
      "```json",
      "not valid json",
      JSON.stringify({ id: "q_s1", verdict: "solved", answer: "z" }),
      JSON.stringify({ id: "q_m1", verdict: "solved", answer: ["a", "a"] }),
      JSON.stringify({ id: "q_f1", verdict: "unsure", reason: "题干有歧义" }),
      JSON.stringify({ id: "q_n1", verdict: "solved", answer: "not-a-number" }),
      "```",
    ]);

    const outcome = await verifyFormAnswers({ config, source }, SAMPLE_ITEMS);
    expect(outcome.summary).toEqual({ total: 4, agree: 0, disagree: 0, unsure: 4 });
    expect(outcome.results.find((item) => item.id === "q_f1")).toEqual({
      id: "q_f1",
      itemType: "fill",
      verdict: "unsure",
      reason: "题干有歧义",
    });
  });

  it("填空去除首尾空格，数值在容差内判 agree", async () => {
    const source = scriptedVerifySource([
      JSON.stringify({ id: "q_s1", verdict: "solved", answer: "a" }),
      JSON.stringify({ id: "q_m1", verdict: "solved", answer: ["a", "c"] }),
      JSON.stringify({ id: "q_f1", verdict: "solved", answer: [" SECRET_H2O_ANS ", "SECRET_O2_ANS"] }),
      JSON.stringify({ id: "q_n1", verdict: "solved", answer: 42.755 }),
    ]);

    const outcome = await verifyFormAnswers({ config, source }, SAMPLE_ITEMS);
    expect(outcome.summary).toEqual({ total: 4, agree: 4, disagree: 0, unsure: 0 });
  });

  it.each([
    [["H2O", "O2"], ["h2o", "o2"], "disagree"],
    [["Fe", "Co"], ["FE", "CO"], "disagree"],
    [["Hello", "World"], [" hello ", "WORLD"], "agree"],
  ] as const)("填空核对与学生判分一致 %j / %j", async (answer, candidate, verdict) => {
    const source = scriptedVerifySource([
      JSON.stringify({id: "q_f1", verdict: "solved", answer: candidate}),
    ]);
    const item = SAMPLE_ITEMS.find(i => i.type === "fill");
    if (!item || item.type !== "fill") throw Error("missing test fill");
    const outcome = await verifyFormAnswers({config, source}, [{...item, answer: [...answer]}]);
    expect(outcome.results[0]?.verdict).toBe(verdict);
  });
});

describe("verifyFormAnswers · live / record / replay", () => {
  it("live 模式外呼消息绝对不含原答案或解析", async () => {
    let capturedBody = "";
    const fetchImpl = fakeOpenAiSseFetch(
      [
        JSON.stringify({ id: "q_s1", verdict: "solved", answer: "a" }),
        JSON.stringify({ id: "q_m1", verdict: "solved", answer: ["a", "c"] }),
        JSON.stringify({ id: "q_f1", verdict: "solved", answer: ["SECRET_H2O_ANS", "SECRET_O2_ANS"] }),
        JSON.stringify({ id: "q_n1", verdict: "solved", answer: 42.75 }),
      ],
      (body) => {
        capturedBody = body;
      },
    );
    const config = resolveLlmRuntimeConfig("live", { LLM_API_KEY: "sk-test-verify" }, {});
    const reports:unknown[]=[];
    const outcome = await verifyFormAnswers({ config, fetchImpl,onUsage:value=>reports.push(value) }, SAMPLE_ITEMS);
    expect(reports).toEqual([undefined,{promptTokens:120,completionTokens:45}]);

    expect(outcome.summary).toEqual({ total: 4, agree: 4, disagree: 0, unsure: 0 });
    expect(capturedBody).toContain(VERIFY_QUESTIONS_OPEN);
    expect(capturedBody).not.toContain("SECRET_EXPLANATION_");
    expect(capturedBody).not.toContain("SECRET_H2O_ANS");
    expect(capturedBody).not.toContain("SECRET_O2_ANS");
    expect(capturedBody).not.toContain("kp_secret_");
  });

  it("record 写入 verify.v1 fixture 后，replay 能无网精确复现", async () => {
    const fixtureDir = await makeTempDir();
    const fetchImpl = fakeOpenAiSseFetch([
      JSON.stringify({ id: "q_s1", verdict: "solved", answer: "b", reason: "独立验算为 b" }),
      JSON.stringify({ id: "q_m1", verdict: "solved", answer: ["a", "c"] }),
      JSON.stringify({ id: "q_f1", verdict: "solved", answer: ["SECRET_H2O_ANS", "SECRET_O2_ANS"] }),
      JSON.stringify({ id: "q_n1", verdict: "solved", answer: 42.75 }),
    ]);

    const recordConfig = resolveLlmRuntimeConfig(
      "record",
      { LLM_API_KEY: "sk-test-record" },
      { fixtureDir },
    );
    const recorded = await verifyFormAnswers(
      { config: recordConfig, fetchImpl, clock: () => 1_700_000_000_000 },
      SAMPLE_ITEMS,
    );
    expect(recorded.summary).toEqual({ total: 4, agree: 3, disagree: 1, unsure: 0 });

    const replayConfig = resolveLlmRuntimeConfig(
      "replay",
      { LLM_REPLAY_SPEED: "instant" },
      { fixtureDir },
    );
    const replayed = await verifyFormAnswers({ config: replayConfig }, SAMPLE_ITEMS);
    expect(replayed).toEqual(recorded);
  });

  it("replay 模式读取手写的临时 verify.v1 fixture，并在未命中时抛出 llm_config（绝不回落 mock）", async () => {
    const fixtureDir = await makeTempDir();
    const replayConfig = resolveLlmRuntimeConfig(
      "replay",
      { LLM_REPLAY_SPEED: "instant" },
      { fixtureDir },
    );

    // 1. 未命中：必须抛出 LlmError("llm_config")
    await expect(verifyFormAnswers({ config: replayConfig }, SAMPLE_ITEMS)).rejects.toSatisfy(
      (error: unknown) =>
        error instanceof LlmError &&
        error.code === "llm_config" &&
        error.message.includes(REPLAY_MISS_HINT),
    );

    // 2. 写入 verify.v1 fixture 后命中
    const requirement = canonicalVerifyInput(stripAnswersForVerify(SAMPLE_ITEMS));
    const hash = replayKey({
      requirement,
      model: replayConfig.model,
      promptVersion: VERIFY_PROMPT_VERSION,
      schemaVersion: SCHEMA_VERSION,
    });
    const chunks = [
      {
        d: `${JSON.stringify({ id: "q_s1", verdict: "solved", answer: "a" })}\n${JSON.stringify({ id: "q_m1", verdict: "solved", answer: ["a", "b"], reason: "选了 b" })}\n`,
        dt: 0,
      },
      {
        d: `${JSON.stringify({ id: "q_f1", verdict: "unsure" })}\n${JSON.stringify({ id: "q_n1", verdict: "solved", answer: 42.75 })}\n`,
        dt: 0,
      },
    ];
    const meta = createFixtureMeta(chunks, {
      requirement,
      model: replayConfig.model,
      promptVersion: VERIFY_PROMPT_VERSION,
      schemaVersion: SCHEMA_VERSION,
      upstream: "local-test",
      recordedAt: new Date(1_700_000_000_000),
      usage: { promptTokens: 88, completionTokens: 32 },
    });
    await writeFixture(fixtureDir, hash, chunks, meta);

    const outcome = await verifyFormAnswers({ config: replayConfig }, SAMPLE_ITEMS);
    expect(outcome.summary).toEqual({ total: 4, agree: 2, disagree: 1, unsure: 1 });
    expect(outcome.results.find((item) => item.id === "q_m1")).toEqual({
      id: "q_m1",
      itemType: "multi",
      verdict: "disagree",
      suggestedAnswer: ["a", "b"],
      reason: "选了 b",
    });
  });
});

describe("verifyFormAnswers · 先推导后落答案与结论自洽拦截（#4）", () => {
  const config = resolveLlmRuntimeConfig("mock", {}, {});

  it("系统提示词要求先输出 reason 推导过程、再输出 verdict 与 answer", () => {
    const messages = buildVerifyMessages(stripAnswersForVerify(SAMPLE_ITEMS));
    const system = messages[0]?.content ?? "";
    expect(system).toContain("必须先在 reason 中独立推导并得出最终数值或选项结论");
    expect(system.indexOf('"reason"')).toBeLessThan(system.indexOf('"answer"'));
    expect(VERIFY_PROMPT_VERSION).toBe("verify.v1");
  });

  it("单选 reason 明确写「选 b」但 answer 错写成 c：高置信纠偏为 b，绝不产出矛盾 suggestedAnswer", async () => {
    const items: readonly FormItem[] = [
      {
        type: "single",
        id: "q_self_1",
        title: "计算 $(2x-1)^4$ 的 $x^2$ 系数？",
        required: true,
        score: 5,
        options: [
          { id: "a", text: "16" },
          { id: "b", text: "24" },
          { id: "c", text: "32" },
        ],
        answer: "a",
      },
    ];
    const source = scriptedVerifySource([
      JSON.stringify({
        id: "q_self_1",
        reason: "展开式通项为 $C_4^2 \\cdot 2^2 = 24$，故选b",
        verdict: "solved",
        answer: "c",
      }),
    ]);

    const outcome = await verifyFormAnswers({ config, source }, items);
    expect(outcome.summary).toEqual({ total: 1, agree: 0, disagree: 1, unsure: 0 });
    expect(outcome.results[0]).toMatchObject({
      id: "q_self_1",
      itemType: "single",
      verdict: "disagree",
      suggestedAnswer: "b",
    });
  });

  it("单选 reason 明确声明「故答案为 240」与原题一致而 solver 错填 a：高置信纠偏后恢复 agree", async () => {
    const items: readonly FormItem[] = [
      {
        type: "single",
        id: "q_self_2",
        title: "求展开式某项系数",
        required: true,
        score: 5,
        options: [
          { id: "a", text: "160" },
          { id: "b", text: "240" },
          { id: "c", text: "320" },
        ],
        answer: "b",
      },
    ];
    const source = scriptedVerifySource([
      JSON.stringify({
        id: "q_self_2",
        reason: "展开式系数为 $C_6^2 \\cdot 2^4 = 15 \\times 16 = 240$，故答案为 240。",
        verdict: "solved",
        answer: "a",
      }),
    ]);

    const outcome = await verifyFormAnswers({ config, source }, items);
    expect(outcome.summary).toEqual({ total: 1, agree: 1, disagree: 0, unsure: 0 });
  });

  it("单选 reason 算得数值与所有选项都不匹配却与候选选项矛盾：降级 unsure 并说明理由，绝不建议矛盾答案", async () => {
    const items: readonly FormItem[] = [
      {
        type: "single",
        id: "q_self_3",
        title: "求某代数式的值",
        required: true,
        score: 5,
        options: [
          { id: "a", text: "100" },
          { id: "b", text: "160" },
        ],
        answer: "a",
      },
    ];
    const source = scriptedVerifySource([
      JSON.stringify({
        id: "q_self_3",
        reason: "计算得结果 = 240",
        verdict: "solved",
        answer: "b",
      }),
    ]);

    const outcome = await verifyFormAnswers({ config, source }, items);
    expect(outcome.summary).toEqual({ total: 1, agree: 0, disagree: 0, unsure: 1 });
    expect(outcome.results[0]).toMatchObject({
      id: "q_self_3",
      verdict: "unsure",
    });
    expect(outcome.results[0]).not.toHaveProperty("suggestedAnswer");
    expect(outcome.results[0]?.reason).toContain("请核对");
    expect(outcome.results[0]?.reason).toContain("选项 B");
  });

  it("填空与数值题：显式最终答案高置信纠偏，裸等式冲突则降级 unsure 不产出矛盾建议", async () => {
    const items: readonly FormItem[] = [
      {
        type: "fill",
        id: "q_fill_self",
        title: "已知分段函数求 $f(f(-1))=$ ___。",
        required: true,
        score: 5,
        answer: ["1"],
      },
      {
        type: "number",
        id: "q_num_self",
        title: "求展开式系数",
        required: true,
        score: 5,
        answer: { value: 160, tolerance: 0 },
      },
      {
        type: "fill",
        id: "q_fill_bare",
        title: "求 $f(0)=$ ___。",
        required: true,
        score: 5,
        answer: ["2"],
      },
    ];
    const source = scriptedVerifySource([
      JSON.stringify({
        id: "q_fill_self",
        reason: "先算 $f(-1)=0$，再算 $f(0)=0$，故填 0。",
        verdict: "solved",
        answer: ["1"],
      }),
      JSON.stringify({
        id: "q_num_self",
        reason: "展开式系数 $= 15 \\times 16 = 240$，故答案为 240。",
        verdict: "solved",
        answer: 160,
      }),
      JSON.stringify({
        id: "q_fill_bare",
        reason: "先算 $f(-1)=0$，再算 $f(0)=0$",
        verdict: "solved",
        answer: ["1"],
      }),
    ]);

    const outcome = await verifyFormAnswers({ config, source }, items);
    expect(outcome.summary).toEqual({ total: 3, agree: 0, disagree: 2, unsure: 1 });
    expect(outcome.results[0]).toMatchObject({
      id: "q_fill_self",
      verdict: "disagree",
      suggestedAnswer: ["0"],
    });
    expect(outcome.results[1]).toMatchObject({
      id: "q_num_self",
      verdict: "disagree",
      suggestedAnswer: 240,
    });
    expect(outcome.results[2]).toMatchObject({
      id: "q_fill_bare",
      verdict: "unsure",
    });
    expect(outcome.results[2]).not.toHaveProperty("suggestedAnswer");
  });

  it("Round 2 回归：验算子句不误改、非字母 option.id 位置冲突、多选单项排他与带单位数值冲突均拦截为 unsure", async () => {
    const items: readonly FormItem[] = [
      {
        type: "number",
        id: "q_verify_check",
        title: "解 $2x=4$",
        required: true,
        score: 5,
        answer: { value: 2, tolerance: 0 },
      },
      {
        type: "single",
        id: "q_opt_pos",
        title: "下列哪项正确？",
        required: true,
        score: 5,
        options: [
          { id: "opt_one", text: "甲" },
          { id: "opt_two", text: "乙" },
          { id: "opt_three", text: "丙" },
        ],
        answer: "opt_one",
      },
      {
        type: "multi",
        id: "q_multi_only",
        title: "哪些选项正确？",
        required: true,
        score: 5,
        options: [
          { id: "a", text: "1" },
          { id: "b", text: "2" },
          { id: "c", text: "3" },
        ],
        answer: ["a", "b"],
      },
      {
        type: "number",
        id: "q_unit_num",
        title: "求总费用（元）",
        required: true,
        score: 5,
        answer: { value: 100, tolerance: 0 },
      },
    ];

    const source = scriptedVerifySource([
      // (1) 验算子句「验算：2×2=4」不得把正确答案 2 误判冲突
      JSON.stringify({
        id: "q_verify_check",
        reason: "故答案为 2。验算：2×2=4。",
        verdict: "solved",
        answer: 2,
      }),
      // (2a) 显示字母 B 对应索引 1 (opt_two)，与建议 opt_three (索引 2) 冲突 → unsure 无 suggestedAnswer
      JSON.stringify({
        id: "q_opt_pos",
        reason: "综上推理成立，因此选 B",
        verdict: "solved",
        answer: "opt_three",
      }),
      // (2b) 多选题「故只选 B」与 ["b","c"] 冲突 → unsure 无 suggestedAnswer
      JSON.stringify({
        id: "q_multi_only",
        reason: "经逐项验证，故只选 B",
        verdict: "solved",
        answer: ["b", "c"],
      }),
      // (2c) 「计算可得 240 元」与 160 冲突 → unsure 无 suggestedAnswer
      JSON.stringify({
        id: "q_unit_num",
        reason: "按单价乘数量计算可得 240 元",
        verdict: "solved",
        answer: 160,
      }),
    ]);

    const outcome = await verifyFormAnswers({ config, source }, items);
    expect(outcome.summary).toEqual({ total: 4, agree: 1, disagree: 0, unsure: 3 });

    const byId = new Map(outcome.results.map((item) => [item.id, item]));
    expect(byId.get("q_verify_check")?.verdict).toBe("agree");

    expect(byId.get("q_opt_pos")?.reason).toContain("选项 B");
    expect(byId.get("q_opt_pos")?.reason).toContain("选项 C");
    expect(byId.get("q_opt_pos")?.reason).not.toMatch(/opt_two|opt_three|落盘|自洽|降级/u);
    for (const id of ["q_opt_pos", "q_multi_only", "q_unit_num"] as const) {
      const result = byId.get(id);
      expect(result?.verdict).toBe("unsure");
      expect(result).not.toHaveProperty("suggestedAnswer");
      expect(result?.reason).toContain("请核对");
    }
  });

  it("Round 3 回归：反证/假设分句不误抽、ID 与位置错位歧义降级 unsure、带单位冲突（240 元 vs 240 分）降级 unsure", async () => {
    const items: readonly FormItem[] = [
      {
        type: "number",
        id: "q_r3_hypo_num",
        title: "解 $2x=4$",
        required: true,
        score: 5,
        answer: { value: 2, tolerance: 0 },
      },
      {
        type: "single",
        id: "q_r3_hypo_opt",
        title: "$1+1$ 等于几？",
        required: true,
        score: 5,
        options: [
          { id: "a", text: "1" },
          { id: "b", text: "2" },
        ],
        answer: "b",
      },
      {
        type: "single",
        id: "q_r3_scrambled",
        title: "$1+1$ 等于几？",
        required: true,
        score: 5,
        options: [
          { id: "b", text: "1" },
          { id: "c", text: "2" },
          { id: "a", text: "3" },
        ],
        answer: "c",
      },
      {
        type: "fill",
        id: "q_r3_unit_fill",
        title: "求总费用",
        required: true,
        score: 5,
        answer: ["100 元"],
      },
      {
        type: "single",
        id: "q_r3_unit_single",
        title: "求总费用",
        required: true,
        score: 5,
        options: [
          { id: "a", text: "240 分" },
          { id: "b", text: "160 元" },
        ],
        answer: "b",
      },
    ];

    const source = scriptedVerifySource([
      // 1(a) 反证假设子句「若答案为 4，则 2×4≠4」不得误抽为 4
      JSON.stringify({
        id: "q_r3_hypo_num",
        reason: "若答案为 4，则 2×4≠4，所以 x=2。",
        verdict: "solved",
        answer: 2,
      }),
      // 1(b) 反证「若 A 正确，则 1+1=1，矛盾。故 B 为正确选项。」准确识别 B
      JSON.stringify({
        id: "q_r3_hypo_opt",
        reason: "若 A 正确，则 1+1=1，矛盾。故 B 为正确选项。",
        verdict: "solved",
        answer: "b",
      }),
      // 2 乱序 ID [b,c,a] + 「选 B」在 verify 侧属 ID/位置错位歧义 → 降级 unsure，绝不发矛盾建议 "b"
      JSON.stringify({
        id: "q_r3_scrambled",
        reason: "1+1=2，所以选 B。",
        verdict: "solved",
        answer: "b",
      }),
      // 3(a) 填空单位冲突：「最终答案为 240 元」配 ["240 分"] → 降级 unsure 且省略 suggestedAnswer
      JSON.stringify({
        id: "q_r3_unit_fill",
        reason: "最终答案为 240 元",
        verdict: "solved",
        answer: ["240 分"],
      }),
      // 3(b) 单选单位冲突：「最终答案为 240 元」配选项 a（"240 分"） → 降级 unsure 且省略 suggestedAnswer
      JSON.stringify({
        id: "q_r3_unit_single",
        reason: "最终答案为 240 元",
        verdict: "solved",
        answer: "a",
      }),
    ]);

    const outcome = await verifyFormAnswers({ config, source }, items);
    expect(outcome.summary).toEqual({ total: 5, agree: 2, disagree: 0, unsure: 3 });

    const byId = new Map(outcome.results.map((item) => [item.id, item]));
    expect(byId.get("q_r3_hypo_num")?.verdict).toBe("agree");
    expect(byId.get("q_r3_hypo_opt")?.verdict).toBe("agree");

    expect(byId.get("q_r3_scrambled")?.reason).toContain("选项顺序");
    expect(byId.get("q_r3_scrambled")?.reason).not.toMatch(/错位|位置歧义|内部|ID/u);
    for (const id of ["q_r3_scrambled", "q_r3_unit_fill", "q_r3_unit_single"] as const) {
      const result = byId.get(id);
      expect(result?.verdict).toBe("unsure");
      expect(result).not.toHaveProperty("suggestedAnswer");
      expect(result?.reason).toContain("请核对");
    }
  });

  it("Round 4 回归：保留「经检验，答案为 0」真实结论并拦阻矛盾建议 1；「不妨假设答案为 4」不误改 2", async () => {
    const items: readonly FormItem[] = [
      {
        type: "number",
        id: "q_r4_checked_same",
        title: "解分式方程",
        required: true,
        score: 5,
        answer: { value: 0, tolerance: 0 },
      },
      {
        type: "number",
        id: "q_r4_checked_diff",
        title: "解分式方程（原题误标 2）",
        required: true,
        score: 5,
        answer: { value: 2, tolerance: 0 },
      },
      {
        type: "number",
        id: "q_r4_checked_bare",
        title: "解分式方程（简短检验结论）",
        required: true,
        score: 5,
        answer: { value: 2, tolerance: 0 },
      },
      {
        type: "number",
        id: "q_r4_assume",
        title: "解 $2x=4$",
        required: true,
        score: 5,
        answer: { value: 2, tolerance: 0 },
      },
    ];

    const source = scriptedVerifySource([
      // 经检验后明确结论为 0，模型错填 1：不得丢掉「答案为 0」从而误发 suggestedAnswer: 1
      JSON.stringify({
        id: "q_r4_checked_same",
        reason: "解方程得到两个根。经检验，答案为 0。",
        verdict: "solved",
        answer: 1,
      }),
      JSON.stringify({
        id: "q_r4_checked_diff",
        reason: "解方程得到两个根。经检验，答案为 0。",
        verdict: "solved",
        answer: 1,
      }),
      JSON.stringify({
        id: "q_r4_checked_bare",
        reason: "解方程得到两个根。经检验，x=0。",
        verdict: "solved",
        answer: 1,
      }),
      // 不妨假设答案为 4，代入后不成立，所以 x=2 → 保持 2
      JSON.stringify({
        id: "q_r4_assume",
        reason: "不妨假设答案为 4。代入后不成立，所以 x=2。",
        verdict: "solved",
        answer: 2,
      }),
    ]);

    const outcome = await verifyFormAnswers({ config, source }, items);
    const byId = new Map(outcome.results.map((item) => [item.id, item]));

    // q_r4_checked_same：检验结论 0 与原题 0 一致，绝不返回 disagree(1)
    expect(byId.get("q_r4_checked_same")?.verdict).toBe("agree");
    // q_r4_checked_diff：原题为 2，检验结论为 0，绝不把错误模型值 1 当建议答案
    const diffRes = byId.get("q_r4_checked_diff");
    expect(diffRes?.verdict === "disagree" ? diffRes.suggestedAnswer : undefined).not.toBe(1);
    expect(diffRes?.verdict === "disagree" ? diffRes.suggestedAnswer : 0).toBe(0);
    // q_r4_checked_bare：「经检验，x=0」配模型 1 → 无法确认一致性，降级 unsure 并省略 suggestedAnswer
    const bareRes = byId.get("q_r4_checked_bare");
    expect(bareRes?.verdict).toBe("unsure");
    expect(bareRes).not.toHaveProperty("suggestedAnswer");
    // q_r4_assume：保持一致
    expect(byId.get("q_r4_assume")?.verdict).toBe("agree");
  });

  it("Round 5 回归：识别「故选 B 项」后缀与「正确答案为 \\(0\\)（符合题意）」括注，及数值带单位冲突降级 unsure（Blocker #1 / Major #2）", async () => {
    const items: readonly FormItem[] = [
      {
        type: "single",
        id: "q_r5_suffix",
        title: "下列哪项正确？",
        required: true,
        score: 5,
        options: [
          { id: "a", text: "甲" },
          { id: "b", text: "乙" },
          { id: "c", text: "丙" },
        ],
        answer: "a",
      },
      {
        type: "number",
        id: "q_r5_paren",
        title: "解方程求唯一有效根",
        required: true,
        score: 5,
        answer: { value: 2, tolerance: 0 },
      },
      {
        type: "number",
        id: "q_r5_unit",
        title: "2 米换算为厘米，答案框单位为 cm",
        required: true,
        score: 5,
        answer: { value: 200, tolerance: 0 },
      },
    ];

    const source = scriptedVerifySource([
      // 「故选 B 项」配错误建议 "c" → 不得返回 suggestedAnswer: "c"
      JSON.stringify({
        id: "q_r5_suffix",
        reason: "代入检验可知乙成立，故选 B 项。",
        verdict: "solved",
        answer: "c",
      }),
      // 「正确答案为 \(0\)（符合题意）」配错误建议 1 → 不得返回 suggestedAnswer: 1
      JSON.stringify({
        id: "q_r5_paren",
        reason: "经分析增根已舍去，正确答案为 \\(0\\)（符合题意）。",
        verdict: "solved",
        answer: 1,
      }),
      // 「最终答案为 2 米」配 200（cm） → 单位不确认时降级 unsure 且省略 suggestedAnswer，绝不丢单位建议 2
      JSON.stringify({
        id: "q_r5_unit",
        reason: "最终答案为 2 米。",
        verdict: "solved",
        answer: 200,
      }),
    ]);

    const outcome = await verifyFormAnswers({ config, source }, items);
    const byId = new Map(outcome.results.map((item) => [item.id, item]));

    const suffixRes = byId.get("q_r5_suffix");
    expect(suffixRes?.verdict === "disagree" ? suffixRes.suggestedAnswer : undefined).not.toBe("c");
    expect(suffixRes?.verdict === "disagree" ? suffixRes.suggestedAnswer : "b").toBe("b");

    const parenRes = byId.get("q_r5_paren");
    expect(parenRes?.verdict === "disagree" ? parenRes.suggestedAnswer : undefined).not.toBe(1);
    expect(parenRes?.verdict === "disagree" ? parenRes.suggestedAnswer : 0).toBe(0);

    const unitRes = byId.get("q_r5_unit");
    expect(unitRes?.verdict).toBe("unsure");
    expect(unitRes).not.toHaveProperty("suggestedAnswer");
  });

  it("Round 6 回归：「因此应选择 B 项」「正确选项为 B」「只有 A、B 正确，C 不成立」及括号单位均拦阻矛盾建议（Blocker #1 / Major #2）", async () => {
    const items: readonly FormItem[] = [
      {
        type: "single",
        id: "q_r6_should_choose",
        title: "下列哪项正确？",
        required: true,
        score: 5,
        options: [
          { id: "a", text: "甲" },
          { id: "b", text: "乙" },
          { id: "c", text: "丙" },
        ],
        answer: "a",
      },
      {
        type: "single",
        id: "q_r6_correct_opt",
        title: "下列哪项正确？",
        required: true,
        score: 5,
        options: [
          { id: "a", text: "甲" },
          { id: "b", text: "乙" },
          { id: "c", text: "丙" },
        ],
        answer: "a",
      },
      {
        type: "multi",
        id: "q_r6_multi_only",
        title: "下列哪些正确？",
        required: true,
        score: 6,
        options: [
          { id: "a", text: "甲" },
          { id: "b", text: "乙" },
          { id: "c", text: "丙" },
        ],
        answer: ["a", "b"],
      },
      {
        type: "number",
        id: "q_r6_paren_unit",
        title: "2 米换算为厘米",
        required: true,
        score: 5,
        answer: { value: 200, tolerance: 0 },
      },
    ];

    const source = scriptedVerifySource([
      JSON.stringify({
        id: "q_r6_should_choose",
        reason: "代入检验可知乙正确，因此应选择 B 项。",
        verdict: "solved",
        answer: "c",
      }),
      JSON.stringify({
        id: "q_r6_correct_opt",
        reason: "经计算正确选项为 B。",
        verdict: "solved",
        answer: "c",
      }),
      JSON.stringify({
        id: "q_r6_multi_only",
        reason: "逐项核对可知只有 A、B 正确，C 不成立。",
        verdict: "solved",
        answer: ["a", "c"],
      }),
      JSON.stringify({
        id: "q_r6_paren_unit",
        reason: "最终答案为 2（米）。",
        verdict: "solved",
        answer: 200,
      }),
    ]);

    const outcome = await verifyFormAnswers({ config, source }, items);
    const byId = new Map(outcome.results.map((item) => [item.id, item]));

    const r1 = byId.get("q_r6_should_choose");
    expect(r1?.verdict === "disagree" ? r1.suggestedAnswer : undefined).not.toBe("c");
    expect(r1?.verdict === "disagree" ? r1.suggestedAnswer : "b").toBe("b");

    const r2 = byId.get("q_r6_correct_opt");
    expect(r2?.verdict === "disagree" ? r2.suggestedAnswer : undefined).not.toBe("c");
    expect(r2?.verdict === "disagree" ? r2.suggestedAnswer : "b").toBe("b");

    // 理由结论 ["a","b"] 与原题 ["a","b"] 一致，模型错填 ["a","c"] 纠偏后应 agree（绝不放行 ["a","c"]）
    const r3 = byId.get("q_r6_multi_only");
    expect(r3?.verdict).toBe("agree");

    // 括号单位冲突降级 unsure 并省略建议值
    const r4 = byId.get("q_r6_paren_unit");
    expect(r4?.verdict).toBe("unsure");
    expect(r4).not.toHaveProperty("suggestedAnswer");
  });

  it("Round 7 回归：复核先校验理由单位与题干要求相容——厘米题理由「最终答案为 2 米」配模型答案 2 必须降级 unsure 并省略建议（Major #2）", async () => {
    const items: readonly FormItem[] = [
      {
        type: "number",
        id: "q_r7_cm_same_val",
        title: "2 米换算为厘米，答案框单位为 cm",
        required: true,
        score: 5,
        answer: { value: 200, tolerance: 0 },
      },
      {
        type: "number",
        id: "q_r7_no_stem_unit",
        title: "求该线段长度",
        required: true,
        score: 5,
        answer: { value: 200, tolerance: 0 },
      },
    ];

    const source = scriptedVerifySource([
      // 理由为「最终答案为 2 米」、模型答案也填 2（数字相同但单位 m 与题干 cm 冲突）→ 绝不返回 suggestedAnswer: 2
      JSON.stringify({
        id: "q_r7_cm_same_val",
        reason: "最终答案为 2 米。",
        verdict: "solved",
        answer: 2,
      }),
      // 题干未明确单位而理由带单位「最终答案为 2 米」且与原答案 200 不同 → 无法确认单位相容，降级 unsure
      JSON.stringify({
        id: "q_r7_no_stem_unit",
        reason: "最终答案为 2 米。",
        verdict: "solved",
        answer: 2,
      }),
    ]);

    const outcome = await verifyFormAnswers({ config, source }, items);
    const byId = new Map(outcome.results.map((item) => [item.id, item]));
    for (const id of ["q_r7_cm_same_val", "q_r7_no_stem_unit"] as const) {
      const res = byId.get(id);
      expect(res?.verdict).toBe("unsure");
      expect(res).not.toHaveProperty("suggestedAnswer");
      expect(res?.reason).toContain("请核对");
    }
  });

  it("Round 8 回归：题干含原始计量单位与换算目标或多单位歧义时，优先认换算目标并拦截矛盾建议（Major #2）", async () => {
    const items: readonly FormItem[] = [
      {
        type: "number",
        id: "q_r8_raw_vs_target",
        title: "原始记录单位为米，读数为 2。请将这段长度换算成厘米",
        required: true,
        score: 5,
        answer: { value: 200, tolerance: 0 },
      },
      {
        type: "number",
        id: "q_r8_multi_units_ambiguous",
        title: "一段长 2 米，另一段长 50 厘米，求两者关系读数",
        required: true,
        score: 5,
        answer: { value: 200, tolerance: 0 },
      },
    ];

    const source = scriptedVerifySource([
      JSON.stringify({
        id: "q_r8_raw_vs_target",
        reason: "最终答案为 2 米。",
        verdict: "solved",
        answer: 2,
      }),
      JSON.stringify({
        id: "q_r8_multi_units_ambiguous",
        reason: "最终答案为 2 米。",
        verdict: "solved",
        answer: 2,
      }),
    ]);

    const outcome = await verifyFormAnswers({ config, source }, items);
    const byId = new Map(outcome.results.map((item) => [item.id, item]));
    for (const id of ["q_r8_raw_vs_target", "q_r8_multi_units_ambiguous"] as const) {
      const res = byId.get(id);
      expect(res?.verdict).toBe("unsure");
      expect(res).not.toHaveProperty("suggestedAnswer");
      expect(res?.reason).toContain("请核对");
    }
  });

  it("填空题原答案是 LaTeX（$\\sqrt{6}$）而核对模型返回 Unicode（√6）时判 agree，不再误报争议", async () => {
    const items: readonly FormItem[] = [
      {
        type: "fill",
        id: "q_sqrt6",
        title: "在正四棱锥 $P-ABCD$ 中，底面边长为 $2$，侧棱长为 $\\sqrt{5}$，截面 $\\triangle PAC$ 的面积为____。",
        required: true,
        score: 5,
        answer: ["$\\sqrt{6}$"],
      },
    ];
    const source = scriptedVerifySource([
      JSON.stringify({
        id: "q_sqrt6",
        reason: "正四棱锥底面边长 2，AC=2√2，PO=√3，面积=(1/2)·2√2·√3=√6。",
        verdict: "solved",
        answer: ["√6"],
      }),
    ]);

    const outcome = await verifyFormAnswers({ config, source }, items);
    expect(outcome.summary).toEqual({ total: 1, agree: 1, disagree: 0, unsure: 0 });
    expect(outcome.results[0]?.verdict).toBe("agree");
  });
});
