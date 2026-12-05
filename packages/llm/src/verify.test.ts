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
      reason: "3×4=12，应选选项 a",
    });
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

  it("fill 与 number 容差内精确判 agree", async () => {
    const source = scriptedVerifySource([
      JSON.stringify({ id: "q_s1", verdict: "solved", answer: "a" }),
      JSON.stringify({ id: "q_m1", verdict: "solved", answer: ["a", "c"] }),
      JSON.stringify({ id: "q_f1", verdict: "solved", answer: [" secret_h2o_ans ", "secret_o2_ans"] }),
      JSON.stringify({ id: "q_n1", verdict: "solved", answer: 42.755 }),
    ]);

    const outcome = await verifyFormAnswers({ config, source }, SAMPLE_ITEMS);
    expect(outcome.summary).toEqual({ total: 4, agree: 4, disagree: 0, unsure: 0 });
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
    const outcome = await verifyFormAnswers({ config, fetchImpl }, SAMPLE_ITEMS);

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
