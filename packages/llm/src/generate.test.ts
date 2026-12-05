import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { formItemSchema, parseDisputePayload, parseVerifySummary, SCHEMA_VERSION } from "@intentform/schema";
import type { SseEventBody } from "@intentform/schema";

import { checkFixtures } from "./check-fixtures.ts";
import { LlmError } from "./errors.ts";
import { createFixtureMeta, REPLAY_MISS_HINT, writeFixture } from "./fixtures.ts";
import { generateForm, inferFormKind, placeholderVersionId } from "./generate.ts";
import type { LlmRuntimeConfig } from "./config.ts";
import { resolveLlmRuntimeConfig } from "./config.ts";
import type { FetchLike } from "./provider.ts";
import { createProviderRepairHook, REPAIR_PROMPT_VERSION, repairReplayRequirement } from "./repair.ts";
import { replayKey } from "./replay-key.ts";
import type { DeltaSource, SourceDelta, SourceLabel } from "./sources.ts";
import {
  createRecordSource,
  MOCK_BROKEN_LINE_ID,
  MOCK_DISPUTED_LINE_ID,
  mockLines,
} from "./sources.ts";
import { VERIFY_PROMPT_VERSION } from "./verify.ts";

const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

async function makeTempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "intentform-generate-repair-"));
  tempDirs.push(dir);
  return dir;
}

function fakeSseResponse(content: string): Response {
  const chunks = [content.slice(0, 24), content.slice(24)];
  const body =
    chunks
      .map((piece) => `data: ${JSON.stringify({ choices: [{ delta: { content: piece } }] })}\n\n`)
      .join("") +
    `data: ${JSON.stringify({ choices: [], usage: { prompt_tokens: 120, completion_tokens: 80 } })}\n\n` +
    "data: [DONE]\n\n";
  return new Response(body, {
    status: 200,
    headers: { "content-type": "text/event-stream" },
  });
}

const MOCK_CONFIG: LlmRuntimeConfig = resolveLlmRuntimeConfig("mock", {}, {});

/** 用一个固定脚本替代真实来源：测试只关心「编排怎么处理这些 delta」。 */
function scriptedSource(deltas: readonly string[], label: SourceLabel = "mock"): DeltaSource {
  return {
    label,
    async *stream(): AsyncGenerator<SourceDelta, void, undefined> {
      let t = 0;
      for (const delta of deltas) {
        t += 1;
        yield { kind: "content", delta, tMs: t };
      }
    },
  };
}

async function collect(
  deps: Parameters<typeof generateForm>[0],
  requirement: string,
): Promise<SseEventBody[]> {
  const bodies: SseEventBody[] = [];
  for await (const body of generateForm(deps, { requirement })) bodies.push(body);
  return bodies;
}

function types(bodies: readonly SseEventBody[]): string[] {
  return bodies.map((body) => body.type);
}

describe("generateForm · mock 模式", () => {
  it("跑完整序列：phase 进度 → field → usage → done，终态唯一且在最后", async () => {
    const bodies = await collect({ config: MOCK_CONFIG }, "出一份初二数学测验，8 道题");

    const terminal = bodies.filter((body) => body.type === "done" || body.type === "error");
    expect(terminal.map((body) => body.type)).toEqual(["done"]);

    const phases = bodies
      .filter((body): body is Extract<SseEventBody, { type: "phase" }> => body.type === "phase")
      .map((body) => body.phase);
    // 没有蓝图就没有 plan 阶段：R-06 起这个阶段只在真的确认过蓝图时出现。
    expect(phases).toEqual(["understand", "generate", "validate", "repair", "done"]);
    expect(phases.at(-1)).toBe("done");

    const fields = bodies.filter((body): body is Extract<SseEventBody, { type: "field" }> => body.type === "field");
    // 5 个一次通过 + 1 个修复后补上的（索引按通过顺序分配，所以补上的排在最后）。
    expect(fields.map((field) => field.index)).toEqual([0, 1, 2, 3, 4, 5]);
    for (const field of fields) expect(() => formItemSchema.parse(field.node)).not.toThrow();

    const done = bodies.at(-1);
    expect(done).toMatchObject({
      type: "done",
      stats: { fields: mockLines("x").length, errors: 0, repairs: 1 },
    });
    const usage = bodies.find((body) => body.type === "usage");
    expect(usage).toMatchObject({ type: "usage" });
    if (usage !== undefined && usage.type === "usage") {
      expect(usage.promptTokens).toBeGreaterThan(0);
      expect(usage.completionTokens).toBeGreaterThan(0);
    }
  });

  it("教师选择 survey 时，生成器把 kind 传给 mock 生成源并产出无答案字段", async () => {
    const bodies: SseEventBody[] = [];
    for await (const body of generateForm(
      { config: MOCK_CONFIG },
      { requirement: "请收集课堂反馈", kind: "survey" },
    )) bodies.push(body);
    const fields = bodies.filter((body): body is Extract<SseEventBody, { type: "field" }> => body.type === "field");
    expect(bodies.at(-1)).toMatchObject({ type: "done" });
    expect(fields.some((field) => "answer" in field.node || "score" in field.node)).toBe(false);
  });
  it("修复环是真实路径：坏行 → field_error → repair(fixed) → 补回 field，门禁照样放行", async () => {
    const bodies = await collect({ config: MOCK_CONFIG }, "出一份初二数学测验，8 道题");

    const errors = bodies.filter(
      (body): body is Extract<SseEventBody, { type: "field_error" }> => body.type === "field_error",
    );
    expect(errors).toHaveLength(1);
    expect(errors[0]?.id).toBe(MOCK_BROKEN_LINE_ID);
    // bloom 不是 6 级之一 → 结构码 + 语义码都要报出来，前端才能提示"该修哪"
    expect(errors[0]?.codes).toEqual(expect.arrayContaining(["E_SCHEMA_SHAPE", "E_BLOOM_INVALID"]));

    const repairs = bodies.filter(
      (body): body is Extract<SseEventBody, { type: "repair" }> => body.type === "repair",
    );
    expect(repairs).toHaveLength(1);
    expect(repairs[0]).toMatchObject({
      id: MOCK_BROKEN_LINE_ID,
      round: 1,
      status: "fixed",
      codesAfter: [],
    });
    // 单调性：修复前的码集合非空且真包含修复后的空集合
    expect((repairs[0]?.codesBefore ?? []).length).toBeGreaterThan(0);

    const repaired = bodies
      .filter((body): body is Extract<SseEventBody, { type: "field" }> => body.type === "field")
      .find((body) => body.node.id === MOCK_BROKEN_LINE_ID);
    expect(repaired).toBeDefined();
    // 修好的行必须真的被改对了，而不是只把错误码吞掉：答案要回到选项集合内
    expect(JSON.stringify(repaired?.node)).toContain('"answer":"a"');

    // 修复有效 → 整表门禁通过 → 终态是 done，而不是"修过就报错"
    // `errors` 统计的是「修完仍未解决的行数」，这一行修好了所以是 0；`repairs` 记修复次数。
    expect(bodies.at(-1)).toMatchObject({ type: "done", stats: { errors: 0, repairs: 1 } });
  });

  it("mock 不落盘、不联网：重复跑两次事件体完全一致（除时间字段）", async () => {
    const strip = (bodies: readonly SseEventBody[]): string =>
      JSON.stringify(
        bodies.map((body) =>
          body.type === "field"
            ? { ...body, tMs: 0 }
            : body.type === "usage"
              ? { ...body, ms: 0 }
              : body.type === "phase"
                ? { ...body, ts: 0 }
                : body.type === "done"
                  ? { ...body, stats: { ...body.stats, ms: 0 } }
                  : body,
        ),
      );
    const first = strip(await collect({ config: MOCK_CONFIG }, "同一份需求"));
    const second = strip(await collect({ config: MOCK_CONFIG }, "同一份需求"));
    expect(first).toBe(second);
  });
});

describe("generateForm · replay timing", () => {
  it("回放输出的运行时字段可直接逐字节比较", async () => {
    const replayConfig = resolveLlmRuntimeConfig("replay", {}, {});
    const deltas: readonly SourceDelta[] = [
      {
        kind: "content",
        delta: `${JSON.stringify({
          type: "single",
          id: "q_replay",
          title: "回放题",
          required: true,
          score: 5,
          bloom: "remember",
          knowledgePoint: "kp_basic",
          options: [{ id: "a", text: "甲" }, { id: "b", text: "乙" }],
          answer: "a",
        })}\n`,
        tMs: 12,
      },
    ];
    const source = scriptedSource(deltas.map((delta) => delta.kind === "content" ? delta.delta : ""), "replay");
    const collectReplay = async (): Promise<SseEventBody[]> => {
      const bodies: SseEventBody[] = [];
      for await (const body of generateForm({ config: replayConfig, source }, { requirement: "回放测试" })) {
        bodies.push(body);
      }
      return bodies;
    };
    expect(JSON.stringify(await collectReplay())).toBe(JSON.stringify(await collectReplay()));
    expect((await collectReplay()).at(-1)).toMatchObject({ type: "done", stats: { ms: 0 } });
  });
});

describe("generateForm · 坏行处理", () => {
  it("坏行发 field_error 但不掐流：后面的好行照常渲染", async () => {
    // 好行必须是**可判分题**：§2.5 门禁要求整表至少一道判分题，
    // 只给一个分节的话终态会是 error，这条测试要证明的「不掐流」就测不到了。
    const good = `${JSON.stringify({
      type: "single",
      id: "q01",
      title: "一题",
      score: 4,
      bloom: "remember",
      knowledgePoint: "kp1",
      options: [
        { id: "a", text: "甲" },
        { id: "b", text: "乙" },
      ],
      answer: "a",
    })}\n`;
    const bodies = await collect(
      { config: MOCK_CONFIG, source: scriptedSource(['{"type":"single","id":\n', good]) },
      "测试",
    );

    const errors = bodies.filter(
      (body): body is Extract<SseEventBody, { type: "field_error" }> => body.type === "field_error",
    );
    expect(errors).toHaveLength(1);
    expect(errors[0]?.codes).toEqual(["E_SCHEMA_SHAPE"]);
    expect(errors[0]?.raw.length).toBeLessThanOrEqual(200);
    expect(types(bodies).filter((type) => type === "field")).toHaveLength(1);
    expect(bodies.at(-1)).toMatchObject({ type: "done", stats: { fields: 1, errors: 1 } });
  });

  it("一个节点都没成功 → 终态 llm_invalid_output（不再假装 done）", async () => {
    const bodies = await collect(
      { config: MOCK_CONFIG, source: scriptedSource(["不是 JSON\n", '{"type":"nope"}\n']) },
      "测试",
    );
    expect(bodies.at(-1)).toMatchObject({ type: "error", code: "llm_invalid_output" });
  });

  it("修复只有在错误码集合严格变小时才算 fixed", async () => {
    const broken = `${JSON.stringify({
      type: "fill",
      id: "q_fill",
      title: "缺答案的填空题",
      score: 5,
      bloom: "remember",
      knowledgePoint: "kp_basic",
      answer: [],
    })}\n`;
    // 同上：门禁要求整表至少一道可判分题（§2.5），只给分节的话终态会是 error。
    const good = `${JSON.stringify({
      type: "single",
      id: "q_good",
      title: "一题",
      score: 5,
      bloom: "remember",
      knowledgePoint: "kp_basic",
      options: [
        { id: "a", text: "甲" },
        { id: "b", text: "乙" },
      ],
      answer: "a",
    })}\n`;
    const bodies = await collect(
      {
        config: MOCK_CONFIG,
        source: scriptedSource([broken, good]),
        // 第一轮：换了个错法（错误码集合没变小）→ 必须判 failed 并停止。
        repair: () =>
          Promise.resolve([
            `${JSON.stringify({
              type: "fill",
              id: "q_fill",
              title: "还是错的",
              score: 5,
              bloom: "memorize",
              knowledgePoint: "kp_basic",
              answer: [],
            })}\n`,
          ]),
      },
      "测试",
    );

    const repairs = bodies.filter(
      (body): body is Extract<SseEventBody, { type: "repair" }> => body.type === "repair",
    );
    expect(repairs).toHaveLength(1);
    expect(repairs[0]?.status).toBe("failed");
    expect(repairs[0]?.round).toBe(1);
    expect(bodies.at(-1)).toMatchObject({ type: "done", stats: { repairs: 0, errors: 1 } });
  });
});

describe("generateForm · replay 未命中", () => {
  it("没录过的需求 → error 事件码 llm_config，提示改 mock 或重录，绝不静默成功", async () => {
    const config = resolveLlmRuntimeConfig("replay", {}, { fixtureDir: "./fixtures/replays-does-not-exist" });
    const bodies = await collect({ config }, "这条需求从来没有被录过");

    const last = bodies.at(-1);
    expect(last?.type).toBe("error");
    if (last?.type === "error") {
      expect(last.code).toBe("llm_config");
      expect(last.retryable).toBe(false);
      expect(last.message).toContain("回放未命中");
    }
    expect(bodies.some((body) => body.type === "done")).toBe(false);
  });
});

describe("纯函数", () => {
  it("inferFormKind：问卷关键词判 survey，其余判 quiz", () => {
    expect(inferFormKind("做一份学习习惯调查问卷")).toBe("survey");
    expect(inferFormKind("出一份初二数学测验")).toBe("quiz");
  });

  it("placeholderVersionId 稳定且以 gen_ 开头", () => {
    const a = placeholderVersionId("需求", "deepseek-chat");
    const b = placeholderVersionId("需求", "deepseek-chat");
    expect(a).toBe(b);
    expect(a.startsWith("gen_")).toBe(true);
    expect(placeholderVersionId("需求", "other-model")).not.toBe(a);
  });

  it("REPLAY_MISS_HINT 明确说了「不伪造结果」与两条出路", () => {
    expect(REPLAY_MISS_HINT).toContain("回放未命中");
    expect(REPLAY_MISS_HINT).toContain("LLM_MODE=mock");
    expect(REPLAY_MISS_HINT).toContain("record");
  });
});

describe("generateForm · 整表门禁（§2.5）", () => {
  it("门禁不过时不发 done：survey 需求 + 判分题 → 终态是 error", async () => {
    // 需求里带「问卷/调查」→ kind 判为 survey；而模型给出的是一条带 answer 的单选题，
    // 逐行校验会放它过去（这一行自己是合法的），只有整表规则能看出矛盾。
    const single = {
      type: "single",
      id: "q_habit",
      title: "你每天学习多久？",
      required: true,
      score: 5,
      bloom: "remember",
      knowledgePoint: "kp1",
      options: [
        { id: "a", text: "1 小时以内" },
        { id: "b", text: "1 小时以上" },
      ],
      answer: "a",
    };
    const bodies = await collect(
      { config: MOCK_CONFIG, source: scriptedSource([`${JSON.stringify(single)}
`]) },
      "做一份学习习惯调查问卷，5 道题",
    );

    expect(bodies.some((body) => body.type === "done")).toBe(false);
    const terminal = bodies.at(-1);
    expect(terminal).toMatchObject({ type: "error", code: "llm_invalid_output" });
    // 报错文案不许把内部规则原文甩给用户
    expect(String(terminal?.type === "error" ? terminal.message : "")).toContain("整表校验未通过");
  });

  it("门禁不过时把节点级矛盾作为 field_error 回喂，而不是只给一个笼统终态", async () => {
    const broken = {
      type: "single",
      id: "q_bad",
      title: "答案 id 写错的题",
      required: true,
      score: 5,
      bloom: "remember",
      knowledgePoint: "kp1",
      options: [
        { id: "a", text: "甲" },
        { id: "b", text: "乙" },
      ],
      answer: "zzz",
    };
    const bodies = await collect(
      { config: MOCK_CONFIG, source: scriptedSource([`${JSON.stringify(broken)}
`]) },
      "出一份初二数学测验",
    );

    const gateErrors = bodies.filter(
      (body): body is Extract<SseEventBody, { type: "field_error" }> => body.type === "field_error",
    );
    expect(gateErrors.some((body) => body.codes.includes("E_ANSWER_NOT_IN_OPTIONS"))).toBe(true);
    expect(bodies.some((body) => body.type === "done")).toBe(false);
  });
});

describe("generateForm · 澄清说明（R-05）", () => {
  async function collectWithClarify(clarifyNote: string | undefined): Promise<SseEventBody[]> {
    const bodies: SseEventBody[] = [];
    const options =
      clarifyNote === undefined
        ? { requirement: "出一份初二数学测验，8 道题" }
        : { requirement: "出一份初二数学测验，8 道题", clarifyNote };
    for await (const body of generateForm({ config: MOCK_CONFIG }, options)) bodies.push(body);
    return bodies;
  }

  it("有澄清就多发一条 thinking，且排在 understand 之后、plan 之前", async () => {
    const bodies = await collectWithClarify("澄清 2 项：题量=8 题、总分=40 分");
    const clarifyIndex = bodies.findIndex(
      (body) => body.type === "thinking" && body.delta.includes("澄清 2 项"),
    );
    expect(clarifyIndex).toBeGreaterThan(-1);
    const understandIndex = bodies.findIndex(
      (body) => body.type === "phase" && body.phase === "understand",
    );
    const generateIndex = bodies.findIndex(
      (body) => body.type === "phase" && body.phase === "generate",
    );
    expect(clarifyIndex).toBeGreaterThan(understandIndex);
    expect(clarifyIndex).toBeLessThan(generateIndex);
  });

  it("没有澄清就不许在时间线上演出澄清（只发真实事件）", async () => {
    const bodies = await collectWithClarify(undefined);
    expect(
      bodies.some((body) => body.type === "thinking" && body.delta.includes("澄清")),
    ).toBe(false);
  });
});

describe("generateForm · 蓝图阶段（R-06）", () => {
  const BLUEPRINT = {
    title: "二次函数入门测验",
    kind: "quiz",
    sections: [{ title: "全部", count: 6 }],
    totalCount: 6,
    typeMix: { single: 6 },
    totalScore: 30,
    knowledgePoints: [{ id: "kp-basic", name: "基础运算" }],
  } as const;

  async function collectWithBlueprint(): Promise<SseEventBody[]> {
    const bodies: SseEventBody[] = [];
    for await (const body of generateForm(
      { config: MOCK_CONFIG },
      { requirement: "出一份初二数学测验，6 道题", blueprint: BLUEPRINT },
    )) {
      bodies.push(body);
    }
    return bodies;
  }

  it("有蓝图时 plan 阶段真实出现，且紧跟一条蓝图摘要", async () => {
    const bodies = await collectWithBlueprint();
    const phases = bodies
      .filter((body): body is Extract<SseEventBody, { type: "phase" }> => body.type === "phase")
      .map((body) => body.phase);
    expect(phases[0]).toBe("understand");
    expect(phases[1]).toBe("plan");
    expect(phases[2]).toBe("generate");

    const summary = bodies.find(
      (body) => body.type === "thinking" && body.delta.startsWith("蓝图已确认："),
    );
    expect(summary).toBeDefined();
  });

  it("流结束给出蓝图对照（mock 只出 6 个节点，与蓝图 6 题的题量能对上）", async () => {
    const bodies = await collectWithBlueprint();
    const comparison = bodies.find(
      (body) => body.type === "thinking" && body.delta.startsWith("蓝图对照："),
    );
    expect(comparison).toBeDefined();
    expect(comparison?.type === "thinking" ? comparison.delta : "").toContain("题量 6 →");
  });

  it("没有蓝图时既不出现 plan，也不出现蓝图对照", async () => {
    const bodies: SseEventBody[] = [];
    for await (const body of generateForm({ config: MOCK_CONFIG }, { requirement: "出一份测验" })) {
      bodies.push(body);
    }
    expect(bodies.some((body) => body.type === "phase" && body.phase === "plan")).toBe(false);
    expect(
      bodies.some((body) => body.type === "thinking" && body.delta.includes("蓝图")),
    ).toBe(false);
  });
});

describe("generateForm · P45 答案独立核对", () => {
  it("mockLines 在 verifyAnswers 缺省或 false 时逐字节不变，仅 quiz + true 时追加 q_verify_demo", () => {
    const baseQuiz = mockLines("初二数学测验", "quiz");
    const falseQuiz = mockLines("初二数学测验", "quiz", { verifyAnswers: false });
    const verifyQuiz = mockLines("初二数学测验", "quiz", { verifyAnswers: true });
    expect(falseQuiz).toEqual(baseQuiz);
    expect(baseQuiz.some((line) => line.includes(MOCK_DISPUTED_LINE_ID))).toBe(false);
    expect(verifyQuiz.length).toBe(baseQuiz.length + 1);
    expect(verifyQuiz.slice(0, baseQuiz.length)).toEqual(baseQuiz);
    expect(verifyQuiz.at(-1)).toContain(MOCK_DISPUTED_LINE_ID);

    const baseSurvey = mockLines("课堂问卷", "survey");
    const verifySurvey = mockLines("课堂问卷", "survey", { verifyAnswers: true });
    expect(verifySurvey).toEqual(baseSurvey);
  });

  it("mock 模式开启 verifyAnswers：发 phase=verify、E_ANSWER_DISPUTED 争议载荷、核对摘要，且不阻塞 done", async () => {
    const bodies: SseEventBody[] = [];
    for await (const body of generateForm(
      { config: MOCK_CONFIG },
      { requirement: "出一份初二数学测验", verifyAnswers: true },
    )) {
      bodies.push(body);
    }

    const phases = bodies
      .filter((body): body is Extract<SseEventBody, { type: "phase" }> => body.type === "phase")
      .map((body) => body.phase);
    expect(phases).toEqual(["understand", "generate", "validate", "repair", "verify", "done"]);

    const fields = bodies.filter(
      (body): body is Extract<SseEventBody, { type: "field" }> => body.type === "field",
    );
    const demoField = fields.find((field) => field.node.id === MOCK_DISPUTED_LINE_ID);
    expect(demoField).toBeDefined();

    const disputedErrors = bodies.filter(
      (body): body is Extract<SseEventBody, { type: "field_error" }> =>
        body.type === "field_error" && body.codes.includes("E_ANSWER_DISPUTED"),
    );
    expect(disputedErrors).toHaveLength(1);
    expect(disputedErrors[0]?.id).toBe(MOCK_DISPUTED_LINE_ID);
    expect(disputedErrors[0]?.index).toBe(demoField?.index);
    expect(parseDisputePayload(disputedErrors[0]?.raw ?? "")).toEqual({
      itemType: "single",
      verdict: "disagree",
      suggestedAnswer: "a",
      reason: "3×4=12，应选选项 a",
    });

    const summaryThinking = bodies.find(
      (body): body is Extract<SseEventBody, { type: "thinking" }> =>
        body.type === "thinking" && body.kind === "summary" && parseVerifySummary(body.delta) !== null,
    );
    expect(summaryThinking).toBeDefined();
    expect(parseVerifySummary(summaryThinking?.delta ?? "")).toEqual({
      total: 5,
      agree: 4,
      disagree: 1,
      unsure: 0,
    });
    expect(bodies.at(-1)).toMatchObject({ type: "done", stats: { errors: 0, repairs: 1 } });
  });

  it("number 题争议使用 number 类型的 suggestedAnswer（符合 numberDisputePayloadSchema）", async () => {
    const bodies: SseEventBody[] = [];
    for await (const body of generateForm(
      {
        config: MOCK_CONFIG,
        verify: async () => ({
          results: [
            {
              id: "q_number",
              itemType: "number",
              verdict: "disagree",
              suggestedAnswer: 8,
              reason: "验算结果为 8",
            },
          ],
          summary: { total: 4, agree: 3, disagree: 1, unsure: 0 },
        }),
      },
      { requirement: "出一份初二数学测验", verifyAnswers: true },
    )) {
      bodies.push(body);
    }

    const disputed = bodies.find(
      (body): body is Extract<SseEventBody, { type: "field_error" }> =>
        body.type === "field_error" && body.codes.includes("E_ANSWER_DISPUTED"),
    );
    expect(disputed?.id).toBe("q_number");
    const payload = parseDisputePayload(disputed?.raw ?? "");
    expect(payload).toEqual({
      itemType: "number",
      verdict: "disagree",
      suggestedAnswer: 8,
      reason: "验算结果为 8",
    });
    expect(bodies.at(-1)).toMatchObject({ type: "done" });
  });

  it("survey 即使传 verifyAnswers=true 也不进入 verify 阶段", async () => {
    let called = false;
    const bodies: SseEventBody[] = [];
    for await (const body of generateForm(
      {
        config: MOCK_CONFIG,
        verify: async () => {
          called = true;
          return { results: [], summary: { total: 0, agree: 0, disagree: 0, unsure: 0 } };
        },
      },
      { requirement: "收集课堂反馈", kind: "survey", verifyAnswers: true },
    )) {
      bodies.push(body);
    }
    expect(called).toBe(false);
    expect(bodies.some((body) => body.type === "phase" && body.phase === "verify")).toBe(false);
    expect(bodies.at(-1)).toMatchObject({ type: "done" });
  });

  it("replay 模式下 verify fixture 未命中时必须显式报错 llm_config，绝不静默成功", async () => {
    const replayConfig = resolveLlmRuntimeConfig(
      "replay",
      { LLM_REPLAY_SPEED: "instant" },
      { fixtureDir: "./fixtures/replays-does-not-exist" },
    );
    const singleLine = `${JSON.stringify({
      type: "single",
      id: "q_replay_v",
      title: "回放核对题",
      required: true,
      score: 5,
      bloom: "remember",
      knowledgePoint: "kp_basic",
      options: [
        { id: "a", text: "1" },
        { id: "b", text: "2" },
      ],
      answer: "a",
    })}\n`;
    const bodies: SseEventBody[] = [];
    for await (const body of generateForm(
      { config: replayConfig, source: scriptedSource([singleLine], "replay") },
      { requirement: "回放核对测试", verifyAnswers: true },
    )) {
      bodies.push(body);
    }

    expect(bodies.some((body) => body.type === "phase" && body.phase === "verify")).toBe(true);
    expect(bodies.some((body) => body.type === "done")).toBe(false);
    const last = bodies.at(-1);
    expect(last?.type).toBe("error");
    if (last?.type === "error") {
      expect(last.code).toBe("llm_config");
      expect(last.message).toContain("回放未命中");
    }
  });

  it("非配置类异常（如上游抖动）降级为全部 unsure 摘要，且不阻塞 done", async () => {
    const bodies: SseEventBody[] = [];
    for await (const body of generateForm(
      {
        config: MOCK_CONFIG,
        verify: async () => {
          throw new LlmError("llm_upstream", "上游临时超时");
        },
      },
      { requirement: "出一份初二数学测验", verifyAnswers: true },
    )) {
      bodies.push(body);
    }

    const summaryThinking = bodies.find(
      (body): body is Extract<SseEventBody, { type: "thinking" }> =>
        body.type === "thinking" && body.kind === "summary" && parseVerifySummary(body.delta) !== null,
    );
    expect(parseVerifySummary(summaryThinking?.delta ?? "")).toEqual({
      total: 5,
      agree: 0,
      disagree: 0,
      unsure: 5,
    });
    expect(bodies.at(-1)).toMatchObject({ type: "done" });
  });
});

describe("generateForm · repair.v1 录制与回放闭环（P48）", () => {
  it("repairReplayRequirement 对坏行顺序与空白差异具备确定性", () => {
    const lineA = {
      index: 1,
      id: "q_a",
      raw: '{"id":"q_a"}',
      codes: ["E_SCHEMA_SHAPE"] as const,
      detail: "bad a",
    };
    const lineB = {
      index: 3,
      id: "q_b",
      raw: '{"id":"q_b"}',
      codes: ["E_BLOOM_INVALID"] as const,
      detail: "bad b",
    };
    const first = repairReplayRequirement({
      requirement: "  出一份   初二数学测验 \r\n",
      round: 1,
      lines: [lineB, lineA],
    });
    const second = repairReplayRequirement({
      requirement: "出一份 初二数学测验",
      round: 1,
      lines: [lineA, lineB],
    });
    expect(first).toBe(second);
    expect(first.startsWith("round=1\n出一份 初二数学测验\n")).toBe(true);
  });

  it("record 写入 generate.v7 + repair.v1，replay 断网无 Key 完整复现 field_error → repair(fixed) → field → done", async () => {
    const fixtureDir = await makeTempDir();
    const requirement = "出一份初二数学随堂小测（带修复演示）";

    const goodLine = JSON.stringify({
      type: "single",
      id: "q_good",
      title: "2 + 3 等于几？",
      required: true,
      score: 5,
      bloom: "remember",
      knowledgePoint: "kp_basic",
      options: [
        { id: "a", text: "5" },
        { id: "b", text: "6" },
      ],
      answer: "a",
    });
    const brokenLine = JSON.stringify({
      type: "single",
      id: "q_fix_me",
      title: "3 × 4 等于几？",
      required: true,
      score: 5,
      bloom: "memorize",
      knowledgePoint: "kp_basic",
      options: [
        { id: "a", text: "12" },
        { id: "b", text: "9" },
      ],
      answer: "z",
    });
    const fixedLine = JSON.stringify({
      type: "single",
      id: "q_fix_me",
      title: "3 × 4 等于几？",
      required: true,
      score: 5,
      bloom: "apply",
      knowledgePoint: "kp_basic",
      options: [
        { id: "a", text: "12" },
        { id: "b", text: "9" },
      ],
      answer: "a",
    });

    let calls = 0;
    const fetchImpl: FetchLike = async () => {
      calls += 1;
      if (calls === 1) {
        return fakeSseResponse(`${goodLine}\n${brokenLine}\n`);
      }
      return fakeSseResponse(`${fixedLine}\n`);
    };

    const recordConfig = resolveLlmRuntimeConfig(
      "record",
      { LLM_API_KEY: "sk-test-not-a-real-key" },
      { fixtureDir },
    );

    const recordedBodies = await collect(
      {
        config: recordConfig,
        source: createRecordSource(recordConfig, { fetchImpl }),
        repair: createProviderRepairHook(recordConfig, { fetchImpl }),
      },
      requirement,
    );
    expect(calls).toBe(2);
    expect(recordedBodies.at(-1)).toMatchObject({
      type: "done",
      stats: { fields: 2, errors: 0, repairs: 1 },
    });

    // 确认 fixtureDir 同时录下了 generate.* 与 repair.v1 两条 fixture
    const metaFiles = (await readdir(fixtureDir)).filter((name) => name.endsWith(".meta.json"));
    expect(metaFiles).toHaveLength(2);
    const versions = await Promise.all(
      metaFiles.map(async (name) => {
        const parsed = JSON.parse(await readFile(join(fixtureDir, name), "utf8")) as {
          promptVersion: string;
        };
        return parsed.promptVersion;
      }),
    );
    expect(versions.sort()).toEqual([recordConfig.promptVersion, REPAIR_PROMPT_VERSION].sort());

    // 确认配套 generate.* + repair.v1 能通过 checkFixtures
    const checkReport = await checkFixtures(fixtureDir);
    expect(checkReport.ok, checkReport.problems.join("\n")).toBe(true);

    // 切换到 replay 模式（无 Key、不注入 source/repair、不联网）完整复现修复事件链
    const replayConfig = resolveLlmRuntimeConfig(
      "replay",
      { LLM_REPLAY_SPEED: "instant" },
      { fixtureDir },
    );
    expect(replayConfig.apiKey).toBeNull();

    const replayedBodies = await collect({ config: replayConfig }, requirement);
    const fieldErrorIdx = replayedBodies.findIndex(
      (body) => body.type === "field_error" && body.id === "q_fix_me",
    );
    const repairPhaseIdx = replayedBodies.findIndex(
      (body) => body.type === "phase" && body.phase === "repair",
    );
    const repairedFieldIdx = replayedBodies.findIndex(
      (body) => body.type === "field" && body.node.id === "q_fix_me",
    );
    const repairEventIdx = replayedBodies.findIndex(
      (body) =>
        body.type === "repair" &&
        body.id === "q_fix_me" &&
        body.round === 1 &&
        body.status === "fixed" &&
        body.codesAfter.length === 0,
    );
    expect(fieldErrorIdx).toBeGreaterThan(-1);
    expect(repairPhaseIdx).toBeGreaterThan(fieldErrorIdx);
    expect(repairedFieldIdx).toBeGreaterThan(repairPhaseIdx);
    expect(repairEventIdx).toBeGreaterThan(repairPhaseIdx);
    expect(replayedBodies.at(-1)).toMatchObject({
      type: "done",
      stats: { fields: 2, errors: 0, repairs: 1 },
    });
  });

  it("replay 模式下无伴随 repair.v1 时安全返回空数组，不抛 llm_config", async () => {
    const fixtureDir = await makeTempDir();
    const replayConfig = resolveLlmRuntimeConfig(
      "replay",
      { LLM_REPLAY_SPEED: "instant" },
      { fixtureDir },
    );
    const goodLine = `${JSON.stringify({
      type: "single",
      id: "q_ok",
      title: "正常题",
      required: true,
      score: 5,
      bloom: "remember",
      knowledgePoint: "kp1",
      options: [
        { id: "a", text: "甲" },
        { id: "b", text: "乙" },
      ],
      answer: "a",
    })}\n`;
    const brokenLine = `${JSON.stringify({
      type: "single",
      id: "q_bad_no_repair",
      title: "坏行",
      required: true,
      score: 5,
      bloom: "memorize",
      knowledgePoint: "kp1",
      options: [
        { id: "a", text: "甲" },
        { id: "b", text: "乙" },
      ],
      answer: "a",
    })}\n`;

    const bodies = await collect(
      { config: replayConfig, source: scriptedSource([goodLine, brokenLine], "replay") },
      "无修复录像的回放测试",
    );
    expect(bodies.some((body) => body.type === "phase" && body.phase === "repair")).toBe(true);
    expect(bodies.some((body) => body.type === "repair")).toBe(false);
    expect(bodies.at(-1)).toMatchObject({
      type: "done",
      stats: { fields: 1, errors: 1, repairs: 0 },
    });
  });

  it("checkFixtures：覆盖 verify.v1 通过，并拒绝无配套 repair.* 的坏 generate.* 录像", async () => {
    const dirGood = await makeTempDir();
    const verifyChunks = [
      {
        d: `${JSON.stringify({ id: "q1", verdict: "solved", answer: "a", reason: "计算得 a" })}\n${JSON.stringify({ id: "q2", verdict: "unsure", reason: "题干不足" })}\n`,
        dt: 10,
      },
    ];
    const verifyReq = '[{"id":"q1","type":"single","title":"t","options":[{"id":"a","text":"1"}]}]';
    const verifyHash = replayKey({
      requirement: verifyReq,
      model: "deepseek-chat",
      promptVersion: VERIFY_PROMPT_VERSION,
      schemaVersion: SCHEMA_VERSION,
    });
    const verifyMeta = createFixtureMeta(verifyChunks, {
      requirement: verifyReq,
      model: "deepseek-chat",
      promptVersion: VERIFY_PROMPT_VERSION,
      schemaVersion: SCHEMA_VERSION,
      upstream: "openai-compatible:api.deepseek.com",
      recordedAt: new Date("2026-01-01T00:00:00.000Z"),
      usage: { promptTokens: 50, completionTokens: 20 },
    });
    await writeFixture(dirGood, verifyHash, verifyChunks, verifyMeta);
    const verifyReport = await checkFixtures(dirGood);
    expect(verifyReport.ok, verifyReport.problems.join("\n")).toBe(true);

    // 孤立坏行 generate.*（目录无 repair.*）必须被拒绝
    const dirBad = await makeTempDir();
    const badGenReq = "出一份初二数学测验";
    const badGenChunks = [
      {
        d: `${JSON.stringify({
          type: "single",
          id: "q_ok",
          title: "好题",
          required: true,
          score: 5,
          bloom: "remember",
          knowledgePoint: "kp1",
          options: [
            { id: "a", text: "1" },
            { id: "b", text: "2" },
          ],
          answer: "a",
        })}\n{"type":"single","id":"q_broken","bloom":"memorize"}\n`,
        dt: 10,
      },
    ];
    const badGenHash = replayKey({
      requirement: badGenReq,
      model: "deepseek-chat",
      promptVersion: "generate.v7",
      schemaVersion: SCHEMA_VERSION,
    });
    const badGenMeta = createFixtureMeta(badGenChunks, {
      requirement: badGenReq,
      model: "deepseek-chat",
      promptVersion: "generate.v7",
      schemaVersion: SCHEMA_VERSION,
      upstream: "openai-compatible:api.deepseek.com",
      recordedAt: new Date("2026-01-01T00:00:00.000Z"),
      usage: { promptTokens: 50, completionTokens: 20 },
    });
    await writeFixture(dirBad, badGenHash, badGenChunks, badGenMeta);
    const badReport = await checkFixtures(dirBad);
    expect(badReport.ok).toBe(false);
    expect(badReport.problems.some((problem) => problem.includes("合法 FormItem"))).toBe(true);
  });
});
