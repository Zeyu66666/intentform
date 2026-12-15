import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import type { FormItem } from "@intentform/schema";

import { checkFixtures } from "./check-fixtures.ts";
import { resolveLlmRuntimeConfig } from "./config.ts";
import { LlmError } from "./errors.ts";
import { REPLAY_MISS_HINT, createFixtureMeta, writeFixture } from "./fixtures.ts";
import { replayKey } from "./replay-key.ts";
import { SCHEMA_VERSION } from "@intentform/schema";
import type { FetchLike } from "./provider.ts";
import {
  EXPLAIN_ITEM_OPEN,
  EXPLAIN_REASON_OPEN,
  REWRITE_EXPLANATION_PROMPT_VERSION,
  buildRewriteExplanationMessages,
  canonicalRewriteExplanationInput,
  parseRewriteExplanationOutput,
  rewriteItemExplanation,
} from "./rewrite-explanation.ts";

const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(
    tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })),
  );
});

async function makeTempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "intentform-rewrite-explain-"));
  tempDirs.push(dir);
  return dir;
}

function fakeOpenAiSseFetch(
  content: string,
  onRequest?: (bodyText: string) => void,
): FetchLike {
  return async (_input, init) => {
    if (onRequest !== undefined) {
      onRequest(typeof init?.body === "string" ? init.body : "");
    }
    const encoder = new TextEncoder();
    const sseBody =
      `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n` +
      `data: ${JSON.stringify({ usage: { prompt_tokens: 90, completion_tokens: 40 } })}\n\n` +
      "data: [DONE]\n\n";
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

const SINGLE_ITEM: FormItem = {
  type: "single",
  id: "q_calc_1",
  title: "计算 $3 \\times 4$ 等于多少？",
  required: true,
  score: 5,
  bloom: "apply",
  knowledgePoint: "kp_mul",
  options: [
    { id: "a", text: "12" },
    { id: "b", text: "7" },
  ],
  answer: "a",
  explanation: "OLD_WRONG_EXPLANATION_SHOULD_NOT_BE_SENT",
};

describe("buildRewriteExplanationMessages & parseRewriteExplanationOutput", () => {
  it("剔除旧 explanation 避免锚定错误推导，仅传最新答案与可选 verifyReason", () => {
    const messages = buildRewriteExplanationMessages({
      item: SINGLE_ITEM,
      verifyReason: "直接计算 3×4=12，对应选项 A。",
    });
    expect(messages).toHaveLength(2);
    expect(messages[0]?.content).toContain(REWRITE_EXPLANATION_PROMPT_VERSION);
    expect(messages[1]?.content).toContain(EXPLAIN_ITEM_OPEN);
    expect(messages[1]?.content).toContain(EXPLAIN_REASON_OPEN);
    expect(messages[1]?.content).not.toContain("OLD_WRONG_EXPLANATION_SHOULD_NOT_BE_SENT");
    expect(canonicalRewriteExplanationInput(SINGLE_ITEM)).not.toContain(
      "OLD_WRONG_EXPLANATION_SHOULD_NOT_BE_SENT",
    );
  });

  it("parseRewriteExplanationOutput 容忍代码围栏并还原双重转义换行，空值与坏 JSON 抛错", () => {
    const fenced = '```json\n{"explanation":"第一步：计算 $3\\\\times 4=12$。\\n第二步：选 A。"}\n```';
    const parsed = parseRewriteExplanationOutput(fenced);
    expect(parsed).toContain("第一步");
    expect(parsed).toContain("\n第二步");

    expect(() => parseRewriteExplanationOutput("not json")).toThrow(LlmError);
    expect(() => parseRewriteExplanationOutput('{"explanation":"   "}')).toThrow(LlmError);
  });
});

describe("rewriteItemExplanation · 四模式支持", () => {
  const ordered = [
    {id:"planet_red",text:"火星"},{id:"planet_blue",text:"地球"},{id:"planet_small",text:"水星"},
  ];
  const base = {id:"q_planet",required:true,title:"哪一项符合题意？",options:ordered};
  it.each([
    [{...base,type:"single",answer:"planet_blue"},["B（地球）"]],
    [{...base,type:"multi",answer:["planet_red","planet_small"]},["A（火星）","C（水星）"]],
    [{...base,type:"single",answer:"a",options:[{id:"b",text:"火星"},{id:"a",text:"地球"}]},["B（地球）"]],
  ] satisfies [FormItem,string[]][])("重写解析按当前卷面顺序标字母 %j",async (item,labels) => {
    const config = resolveLlmRuntimeConfig("mock", {}, {});
    const output = await rewriteItemExplanation({config},{item});
    expect(output.explanation).not.toMatch(/planet_/iu);
    for (const label of labels) expect(output.explanation).toContain(label);
  });

  it("给模型的选项和已核对答案都用卷面字母，旧记录读取仍按原始编号查找",() => {
    const item:FormItem = {...base,type:"single",answer:"planet_blue"};
    const messages = buildRewriteExplanationMessages({item,verifyReason:"排除其他行星，故选 planet_blue。"});
    expect(messages[1]?.content).not.toMatch(/planet_|q_planet/iu);
    expect(messages[1]?.content).toContain('"answer":"B"');
    expect(messages[1]?.content).toContain('"letter":"B","text":"地球"');
    expect(messages[1]?.content).toContain("故选 B");
    expect(canonicalRewriteExplanationInput(item)).toContain("planet_blue");
  });

  it("旧记录保持原始查找方式，按卷面翻译编号并报告原版本",async () => {
    const item:FormItem = {...base,type:"single",answer:"planet_blue"};
    const fixtureDir = await makeTempDir();
    const config = resolveLlmRuntimeConfig("replay",{LLM_REPLAY_SPEED:"instant"},{fixtureDir});
    const key = {requirement:canonicalRewriteExplanationInput(item),model:config.model,
      schemaVersion:SCHEMA_VERSION,promptVersion:"explain.v1"};
    const chunks = [{d:JSON.stringify({explanation:"正确选项 planet_blue，其余行星均不符合。"}),dt:1}];
    await writeFixture(fixtureDir,replayKey(key),chunks,createFixtureMeta(chunks,{
      ...key,upstream:"local-test",recordedAt:new Date(),usage:{promptTokens:20,completionTokens:10},
    }));
    await expect(rewriteItemExplanation({config},{item})).resolves.toEqual({
      source:"replay",promptVersion:"explain.v1",explanation:"正确选项 B，其余行星均不符合。",
    });
  });

  it("mock 模式结合最新答案与 verifyReason 生成确定性解析", async () => {
    const config = resolveLlmRuntimeConfig("mock", {}, {});
    const withReason = await rewriteItemExplanation(
      { config },
      { item: SINGLE_ITEM, verifyReason: "3×4=12，应选 A" },
    );
    expect(withReason.source).toBe("mock");
    expect(withReason.promptVersion).toBe(REWRITE_EXPLANATION_PROMPT_VERSION);
    expect(withReason.explanation).toContain("3×4=12");
    expect(withReason.explanation).toContain("A");

    const withoutReason = await rewriteItemExplanation({ config }, { item: SINGLE_ITEM });
    expect(withoutReason.explanation).toContain("12");
  });

  it("拒绝 section/scale 或无答案的客观题", async () => {
    const config = resolveLlmRuntimeConfig("mock", {}, {});
    await expect(
      rewriteItemExplanation(
        { config },
        { item: { type: "section", id: "sec_1", title: "分节" } },
      ),
    ).rejects.toMatchObject({ code: "llm_invalid_output" });

    await expect(
      rewriteItemExplanation(
        { config },
        {
          item: {
            type: "single",
            id: "q_no_ans",
            title: "无答案单选",
            required: true,
            options: [
              { id: "a", text: "是" },
              { id: "b", text: "否" },
            ],
          },
        },
      ),
    ).rejects.toMatchObject({ code: "llm_invalid_output" });
  });

  it("live 模式正常调用上游并返回新解析", async () => {
    let capturedBody = "";
    const fetchImpl = fakeOpenAiSseFetch(
      JSON.stringify({ explanation: "计算 $3\\times 4=12$，故正确答案为选项 A。" }),
      (body) => {
        capturedBody = body;
      },
    );
    const config = resolveLlmRuntimeConfig("live", { LLM_API_KEY: "sk-test-explain" }, {});
    const result = await rewriteItemExplanation(
      { config, fetchImpl },
      { item: SINGLE_ITEM, verifyReason: "3×4=12" },
    );
    expect(result).toEqual({
      explanation: "计算 $3\\times 4=12$，故正确答案为选项 A。",
      source: "live",
      promptVersion: REWRITE_EXPLANATION_PROMPT_VERSION,
    });
    expect(capturedBody).not.toContain("OLD_WRONG_EXPLANATION_SHOULD_NOT_BE_SENT");
  });

  it("record 录制后 replay 可无网复现，未命中时抛出 llm_config（绝不回落 mock）", async () => {
    const fixtureDir = await makeTempDir();
    const replayConfig = resolveLlmRuntimeConfig(
      "replay",
      { LLM_REPLAY_SPEED: "instant" },
      { fixtureDir },
    );

    await expect(
      rewriteItemExplanation({ config: replayConfig }, { item: SINGLE_ITEM }),
    ).rejects.toSatisfy(
      (error: unknown) =>
        error instanceof LlmError &&
        error.code === "llm_config" &&
        error.message.includes(REPLAY_MISS_HINT),
    );

    const recordConfig = resolveLlmRuntimeConfig(
      "record",
      { LLM_API_KEY: "sk-test-record-explain" },
      { fixtureDir },
    );
    const fetchImpl = fakeOpenAiSseFetch(
      JSON.stringify({ explanation: "录制回放解析：$3\\times 4=12$，选 A。" }),
    );
    const recorded = await rewriteItemExplanation(
      { config: recordConfig, fetchImpl, clock: () => 1_700_000_000_000 },
      { item: SINGLE_ITEM },
    );
    expect(recorded.source).toBe("record");

    const replayed = await rewriteItemExplanation(
      { config: replayConfig },
      { item: SINGLE_ITEM },
    );
    expect(replayed).toEqual({
      explanation: "录制回放解析：$3\\times 4=12$，选 A。",
      source: "replay",
      promptVersion: REWRITE_EXPLANATION_PROMPT_VERSION,
    });

    // Round 2 回归（Major #5）：record 落盘的 explain.v2 录像必须通过 checkFixtures 门禁
    const report = await checkFixtures(fixtureDir);
    expect(report.ok, report.problems.join("\n")).toBe(true);
    expect(report.fixtures).toHaveLength(1);
    expect(report.fixtures[0]?.ok).toBe(true);

    // 非法 explain.v2 录像（空 explanation）必须被 checkFixtures 拦截
    const badDir = await makeTempDir();
    const badReq = canonicalRewriteExplanationInput(SINGLE_ITEM);
    const badHash = replayKey({
      requirement: badReq,
      model: replayConfig.model,
      promptVersion: REWRITE_EXPLANATION_PROMPT_VERSION,
      schemaVersion: SCHEMA_VERSION,
    });
    const badChunks = [{ d: '{"explanation":"   "}\n', dt: 10 }];
    const badMeta = createFixtureMeta(badChunks, {
      requirement: badReq,
      model: replayConfig.model,
      promptVersion: REWRITE_EXPLANATION_PROMPT_VERSION,
      schemaVersion: SCHEMA_VERSION,
      upstream: "local-test",
      recordedAt: new Date(1_700_000_000_000),
      usage: { promptTokens: 20, completionTokens: 10 },
    });
    await writeFixture(badDir, badHash, badChunks, badMeta);
    const badReport = await checkFixtures(badDir);
    expect(badReport.ok).toBe(false);
    expect(badReport.problems.some((p) => p.includes("explain 录像不合法"))).toBe(true);
  });
});
