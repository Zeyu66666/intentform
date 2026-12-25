import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { formItemSchema, parseDisputePayload, parseVerifySummary, SCHEMA_VERSION } from "@intentform/schema";
import type { FormKind, SseEventBody } from "@intentform/schema";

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
    // 5 个一次通过 + 1 个修复后按原槽位（index=2）补回，绝不追加到卷尾导致题序错位。
    expect(fields.map((field) => field.index)).toEqual([0, 1, 3, 4, 5, 2]);
    expect(fields.map((field) => field.index).sort((a, b) => a - b)).toEqual([0, 1, 2, 3, 4, 5]);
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

  it("蓝图带逐题规格时按题号报告没兑现的偏差（修复环保留原槽位，只点名真正缺考点的第 5 题）", async () => {
    // mock 内置脚本中 q_repair_demo 位于原槽位第 2 题；修复后回到第 2 题原位，第 1–4 题完全对齐，
    // 仅第 5 题 q_short 缺少 knowledgePoint，蓝图对照应精确点名「第 5 题（q_short）」而非把第 2 题推到卷尾。
    const specBlueprint = {
      title: "mock 逐题对账",
      kind: "quiz",
      sections: [{ title: "模拟表单", count: 5 }],
      totalCount: 5,
      typeMix: { single: 2, fill: 1, number: 1, short: 1 },
      totalScore: 25,
      knowledgePoints: [{ id: "kp_basic", name: "基础计算" }],
      difficultyMix: { basic: 2, standard: 2, comprehensive: 1, advanced: 0 },
      items: [
        { number: 1, section: 1, score: 5, type: "single", knowledgePoint: "kp_basic", difficulty: "basic", action: "直接读出加法结果" },
        { number: 2, section: 1, score: 5, type: "single", knowledgePoint: "kp_basic", difficulty: "basic", action: "改正错误选项" },
        { number: 3, section: 1, score: 5, type: "fill", knowledgePoint: "kp_basic", difficulty: "standard", action: "在等式中填出未知数" },
        { number: 4, section: 1, score: 5, type: "number", knowledgePoint: "kp_basic", difficulty: "standard", action: "开方求值" },
        { number: 5, section: 1, score: 5, type: "short", knowledgePoint: "kp_basic", difficulty: "comprehensive", action: "写一条建议并说明理由" },
      ],
    } as const;

    const bodies: SseEventBody[] = [];
    for await (const body of generateForm(
      { config: MOCK_CONFIG },
      { requirement: "出一份初二数学测验，5 道题", blueprint: specBlueprint },
    )) {
      bodies.push(body);
    }
    const note = bodies.find(
      (body) => body.type === "thinking" && body.delta.startsWith("蓝图对照："),
    );
    expect(note).toBeDefined();
    const text = note?.type === "thinking" ? note.delta : "";
    expect(text).toContain("逐题：");
    expect(text).toContain("第 5 题（q_short）");
    expect(text).not.toContain("q_repair_demo");
  });
});

describe("generateForm · P45 答案独立核对", () => {
  it("mockLines 在 verifyAnswers 缺省或 false 时逐字节不变，仅 quiz + true 时追加 q_verify_demo", () => {
    const baseQuiz = mockLines("初二数学测验", "quiz");
    for (const row of [...baseQuiz, ...mockLines("教师内部备注", "survey")]) {
      const question = JSON.parse(row) as Record<string, unknown>;
      for (const key of ["title", "description", "explanation"]) {
        expect(String(question[key])).not.toMatch(/mock|联调|故意|修复环|bloom|教师内部备注|初二数学测验/iu);
      }
    }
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
      reason: "每袋有 3 个球，4 袋共有 3×4=12 个球。",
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

describe("generateForm · repair.* 录制与回放闭环（P48）", () => {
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

  it("record 写入 generate.* + repair.*，replay 断网无 Key 完整复现 field_error → repair(fixed) → field → done", async () => {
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

    // 确认 fixtureDir 同时录下了 generate.* 与 repair.* 两条 fixture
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

    // 确认配套 generate.* + repair.* 能通过 checkFixtures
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

  it("replay 模式下无伴随 repair.* 时安全返回空数组，不抛 llm_config", async () => {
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

describe("generateForm · 出题 explanation 与 answer 高置信自洽纠偏/拦截（#2）", () => {
  it("出题单选 explanation 末尾明确写「故选 b」而 answer 误落 c：自动纠偏为 b 后发 field", async () => {
    const line = JSON.stringify({
      type: "single",
      id: "q_gen_fix",
      title: "计算 $15 \\times 16$",
      required: true,
      score: 5,
      bloom: "apply",
      knowledgePoint: "kp_calc",
      options: [
        { id: "a", text: "160" },
        { id: "b", text: "240" },
        { id: "c", text: "320" },
      ],
      explanation: "计算得 $15 \\times 16 = 240$，故选 b。",
      answer: "c",
    });
    const bodies = await collect(
      { config: MOCK_CONFIG, source: scriptedSource([`${line}\n`], "mock") },
      "出一份数学测验",
    );
    const field = bodies.find(
      (body): body is Extract<SseEventBody, { type: "field" }> =>
        body.type === "field" && body.node.id === "q_gen_fix",
    );
    expect(field).toBeDefined();
    expect(field?.node.type === "single" ? field.node.answer : undefined).toBe("b");
    expect(bodies.at(-1)).toMatchObject({ type: "done" });
  });

  it("出题单选 explanation 结论与任何选项都不匹配且与 answer 矛盾：拦截为 field_error 交由修复环处理", async () => {
    const contradictory = JSON.stringify({
      type: "single",
      id: "q_gen_conflict",
      title: "计算某值",
      required: true,
      score: 5,
      bloom: "apply",
      knowledgePoint: "kp_calc",
      options: [
        { id: "a", text: "100" },
        { id: "b", text: "160" },
      ],
      explanation: "推导得最终结果 = 240",
      answer: "b",
    });
    const repaired = JSON.stringify({
      type: "single",
      id: "q_gen_conflict",
      title: "计算某值",
      required: true,
      score: 5,
      bloom: "apply",
      knowledgePoint: "kp_calc",
      options: [
        { id: "a", text: "100" },
        { id: "b", text: "160" },
      ],
      explanation: "重新核算得最终结果 = 160，故选 b。",
      answer: "b",
    });
    const bodies = await collect(
      {
        config: MOCK_CONFIG,
        source: scriptedSource([`${contradictory}\n`], "mock"),
        repair: async () => [repaired],
      },
      "出一份数学测验",
    );
    const errorEvent = bodies.find((body) => body.type === "field_error");
    expect(errorEvent).toBeDefined();
    const repairEvent = bodies.find((body) => body.type === "repair");
    expect(repairEvent).toMatchObject({ id: "q_gen_conflict", status: "fixed" });
    expect(bodies.at(-1)).toMatchObject({ type: "done", stats: { errors: 0, repairs: 1 } });
  });

  it("Round 2 回归：数值题含「验算：2×2=4」或裸等式时绝不把正确答案 2 误改成 4（Blocker #1）", async () => {
    const lineWithVerifyClause = JSON.stringify({
      type: "number",
      id: "q_num_eq",
      title: "解 $2x=4$",
      required: true,
      score: 5,
      bloom: "apply",
      knowledgePoint: "kp_eq",
      explanation: "故答案为 2。验算：2×2=4。",
      answer: { value: 2, tolerance: 0 },
    });
    const lineWithBareEq = JSON.stringify({
      type: "number",
      id: "q_num_bare",
      title: "解 $3x=6$",
      required: true,
      score: 5,
      bloom: "apply",
      knowledgePoint: "kp_eq",
      explanation: "两边同除 3，代入检查 3×2=6。",
      answer: { value: 2, tolerance: 0 },
    });
    const bodies = await collect(
      { config: MOCK_CONFIG, source: scriptedSource([`${lineWithVerifyClause}\n${lineWithBareEq}\n`], "mock") },
      "出一份解方程测验",
    );
    const fields = bodies.filter(
      (body): body is Extract<SseEventBody, { type: "field" }> => body.type === "field",
    );
    const f1 = fields.find((f) => f.node.id === "q_num_eq");
    const f2 = fields.find((f) => f.node.id === "q_num_bare");
    expect(f1?.node.type === "number" ? f1.node.answer?.value : undefined).toBe(2);
    expect(f2?.node.type === "number" ? f2.node.answer?.value : undefined).toBe(2);
    expect(bodies.at(-1)).toMatchObject({ type: "done" });
  });

  it("Round 2 回归：同一合成录像在 record 与 replay 模式下发出完全相同的标准答案与 versionId（Major #3）", async () => {
    const fixtureDir = await makeTempDir();
    const requirement = "出一道关于 record 与 replay 一致性的单选题";
    const line = JSON.stringify({
      type: "single",
      id: "q_rec_rep",
      title: "计算 $10+10$",
      required: true,
      score: 5,
      bloom: "remember",
      knowledgePoint: "kp_add",
      options: [
        { id: "a", text: "10" },
        { id: "b", text: "20" },
        { id: "c", text: "30" },
      ],
      explanation: "直接相加得 20，故选 B。",
      answer: "c",
    });

    const recordConfig = resolveLlmRuntimeConfig(
      "record",
      { LLM_API_KEY: "sk-test-parity" },
      { fixtureDir },
    );
    const fetchImpl: FetchLike = async () => fakeSseResponse(`${line}\n`);
    const recordSource = createRecordSource(recordConfig, {
      fetchImpl,
      clock: () => 1_700_000_000_000,
    });
    const recordedBodies = await collect({ config: recordConfig, source: recordSource }, requirement);

    const replayConfig = resolveLlmRuntimeConfig(
      "replay",
      { LLM_REPLAY_SPEED: "instant" },
      { fixtureDir },
    );
    const replayedBodies = await collect({ config: replayConfig }, requirement);

    const recordedField = recordedBodies.find(
      (b): b is Extract<SseEventBody, { type: "field" }> => b.type === "field" && b.node.id === "q_rec_rep",
    );
    const replayedField = replayedBodies.find(
      (b): b is Extract<SseEventBody, { type: "field" }> => b.type === "field" && b.node.id === "q_rec_rep",
    );
    const recordedDone = recordedBodies.find(
      (b): b is Extract<SseEventBody, { type: "done" }> => b.type === "done",
    );
    const replayedDone = replayedBodies.find(
      (b): b is Extract<SseEventBody, { type: "done" }> => b.type === "done",
    );

    expect(recordedDone?.versionId).toBe(replayedDone?.versionId);
    expect(recordedField?.node.type === "single" ? recordedField.node.answer : undefined).toBe("b");
    expect(replayedField?.node.type === "single" ? replayedField.node.answer : undefined).toBe("b");
  });

  it("Round 3 回归：反证/假设分句绝不误改答案，且显示字母与内部 ID 错位时保留正确答案不误改（Blocker #1/#2）", async () => {
    const hypoNum = JSON.stringify({
      type: "number",
      id: "q_r3_num",
      title: "解 $2x=4$",
      required: true,
      score: 5,
      bloom: "apply",
      knowledgePoint: "kp_eq",
      explanation: "若答案为 4，则 2×4≠4，所以 x=2。",
      answer: { value: 2, tolerance: 0 },
    });
    const hypoSingle = JSON.stringify({
      type: "single",
      id: "q_r3_opt",
      title: "$1+1$ 等于几？",
      required: true,
      score: 5,
      bloom: "remember",
      knowledgePoint: "kp_add",
      options: [
        { id: "a", text: "1" },
        { id: "b", text: "2" },
      ],
      explanation: "若 A 正确，则 1+1=1，矛盾。故 B 为正确选项。",
      answer: "b",
    });
    const scrambledIds = JSON.stringify({
      type: "single",
      id: "q_r3_scrambled",
      title: "$1+1$ 等于几？",
      required: true,
      score: 5,
      bloom: "remember",
      knowledgePoint: "kp_add",
      options: [
        { id: "b", text: "1" },
        { id: "c", text: "2" },
        { id: "a", text: "3" },
      ],
      explanation: "1+1=2，所以选 B。",
      answer: "c",
    });

    const bodies = await collect(
      {
        config: MOCK_CONFIG,
        source: scriptedSource([`${hypoNum}\n${hypoSingle}\n${scrambledIds}\n`], "mock"),
      },
      "出一份基础数学测验",
    );
    const fields = bodies.filter(
      (body): body is Extract<SseEventBody, { type: "field" }> => body.type === "field",
    );
    const fNum = fields.find((f) => f.node.id === "q_r3_num");
    const fOpt = fields.find((f) => f.node.id === "q_r3_opt");
    const fScrambled = fields.find((f) => f.node.id === "q_r3_scrambled");

    expect(fNum?.node.type === "number" ? fNum.node.answer?.value : undefined).toBe(2);
    expect(fOpt?.node.type === "single" ? fOpt.node.answer : undefined).toBe("b");
    expect(fScrambled?.node.type === "single" ? fScrambled.node.answer : undefined).toBe("c");
    expect(bodies.at(-1)).toMatchObject({ type: "done" });
  });

  it("Round 4 回归：「不妨假设答案为 4。代入后不成立，所以 x=2。」及未知前缀/错解/疑问句均绝不误改正确答案（Blocker #1）", async () => {
    const assumeLine = JSON.stringify({
      type: "number",
      id: "q_r4_assume",
      title: "解 $2x=4$",
      required: true,
      score: 5,
      bloom: "apply",
      knowledgePoint: "kp_eq",
      explanation: "不妨假设答案为 4。代入后不成立，所以 x=2。",
      answer: { value: 2, tolerance: 0 },
    });
    const arbitraryPrefixLine = JSON.stringify({
      type: "number",
      id: "q_r4_arbitrary",
      title: "解 $2x=4$",
      required: true,
      score: 5,
      bloom: "apply",
      knowledgePoint: "kp_eq",
      explanation: "试测得答案为 4，带回原式不符，最终所以 x=2。",
      answer: { value: 2, tolerance: 0 },
    });
    const commonWrongLine = JSON.stringify({
      type: "number",
      id: "q_r4_wrong_prefix",
      title: "解 $2x=4$",
      required: true,
      score: 5,
      bloom: "apply",
      knowledgePoint: "kp_eq",
      explanation: "常见错误答案为 4。由 2x=4 可知 x=2。",
      answer: { value: 2, tolerance: 0 },
    });
    const questionLine = JSON.stringify({
      type: "number",
      id: "q_r4_question",
      title: "解 $2x=4$",
      required: true,
      score: 5,
      bloom: "apply",
      knowledgePoint: "kp_eq",
      explanation: "答案为 4？代入 2×4≠4，所以 x=2。",
      answer: { value: 2, tolerance: 0 },
    });
    const unknownOpenerConflictTail = JSON.stringify({
      type: "number",
      id: "q_r4_unknown_tail",
      title: "解 $2x=4$",
      required: true,
      score: 5,
      bloom: "apply",
      knowledgePoint: "kp_eq",
      explanation: "甲算得答案为 4，最终所以 x=2。",
      answer: { value: 2, tolerance: 0 },
    });

    const bodies = await collect(
      {
        config: MOCK_CONFIG,
        source: scriptedSource(
          [
            `${assumeLine}\n${arbitraryPrefixLine}\n${commonWrongLine}\n${questionLine}\n${unknownOpenerConflictTail}\n`,
          ],
          "mock",
        ),
      },
      "出一份基础数学测验",
    );
    const fields = bodies.filter(
      (body): body is Extract<SseEventBody, { type: "field" }> => body.type === "field",
    );
    for (const id of [
      "q_r4_assume",
      "q_r4_arbitrary",
      "q_r4_wrong_prefix",
      "q_r4_question",
      "q_r4_unknown_tail",
    ] as const) {
      expect(fields.find((f) => f.node.id === id)?.node).toMatchObject({
        type: "number",
        answer: { value: 2, tolerance: 0 },
      });
    }
    expect(bodies.at(-1)).toMatchObject({ type: "done" });
  });

  it("Round 5 回归：数值题带单位结论「最终答案为 2 米」对 cm 数值框 200 绝不丢单位改错为 2，交由修复环处理（Blocker #1）", async () => {
    const unitMismatchLine = JSON.stringify({
      type: "number",
      id: "q_r5_unit_cm",
      title: "将 2 米换算为厘米，答案框单位为 cm",
      required: true,
      score: 5,
      bloom: "apply",
      knowledgePoint: "kp_unit",
      explanation: "1 米 = 100 厘米，2 米 = 200 厘米，最终答案为 2 米。",
      answer: { value: 200, tolerance: 0 },
    });
    const repairedLine = JSON.stringify({
      type: "number",
      id: "q_r5_unit_cm",
      title: "将 2 米换算为厘米，答案框单位为 cm",
      required: true,
      score: 5,
      bloom: "apply",
      knowledgePoint: "kp_unit",
      explanation: "1 米 = 100 厘米，故最终答案为 200。",
      answer: { value: 200, tolerance: 0 },
    });

    // 1) 无修复钩子时：绝不发出被改成 2 的 field，而是发 field_error 拦截
    const withoutRepair = await collect(
      {
        config: MOCK_CONFIG,
        source: scriptedSource([`${unitMismatchLine}\n`], "mock"),
      },
      "出一道长度单位换算题",
    );
    const badField = withoutRepair.find(
      (b): b is Extract<SseEventBody, { type: "field" }> =>
        b.type === "field" && b.node.id === "q_r5_unit_cm",
    );
    expect(badField).toBeUndefined();
    expect(withoutRepair.some((b) => b.type === "field_error" && b.id === "q_r5_unit_cm")).toBe(true);

    // 2) 有修复钩子时：交给修复环收敛为正确的 200
    const withRepair = await collect(
      {
        config: MOCK_CONFIG,
        source: scriptedSource([`${unitMismatchLine}\n`], "mock"),
        repair: async () => [repairedLine],
      },
      "出一道长度单位换算题",
    );
    const fixedField = withRepair.find(
      (b): b is Extract<SseEventBody, { type: "field" }> =>
        b.type === "field" && b.node.id === "q_r5_unit_cm",
    );
    expect(fixedField?.node.type === "number" ? fixedField.node.answer?.value : undefined).toBe(200);
    expect(withRepair.some((b) => b.type === "repair" && b.id === "q_r5_unit_cm" && b.status === "fixed")).toBe(true);
  });

  it("Round 6 回归：括号单位「2（米）」「2（单位：米）」「2（m）」均不丢单位改错 200→2，统一交修复环（Blocker #1）", async () => {
    const cases = [
      { id: "q_r6_paren_zh", explanation: "1 米 = 100 厘米，最终答案为 2（米）。" },
      { id: "q_r6_paren_label", explanation: "1 米 = 100 厘米，最终答案为 2（单位：米）。" },
      { id: "q_r6_paren_en", explanation: "1 米 = 100 厘米，最终答案为 2（m）。" },
    ] as const;
    const lines = cases
      .map((c) =>
        JSON.stringify({
          type: "number",
          id: c.id,
          title: "2 米换算为厘米",
          required: true,
          score: 5,
          bloom: "apply",
          knowledgePoint: "kp_unit",
          explanation: c.explanation,
          answer: { value: 200, tolerance: 0 },
        }),
      )
      .join("\n");

    const bodies = await collect(
      {
        config: MOCK_CONFIG,
        source: scriptedSource([`${lines}\n`], "mock"),
      },
      "出一组长度单位换算题",
    );
    const emittedFields = bodies.filter(
      (b): b is Extract<SseEventBody, { type: "field" }> => b.type === "field",
    );
    expect(emittedFields).toHaveLength(0);
    for (const c of cases) {
      expect(bodies.some((b) => b.type === "field_error" && b.id === c.id)).toBe(true);
    }
  });

  it("Round 7 回归：复合括号单位与未确认括注（「2（以米为单位）」「2（米，未换算）」「2（未换算）」）均绝不改错 200→2，统一交修复环（Blocker #1）", async () => {
    const cases = [
      { id: "q_r7_as_unit", explanation: "最终答案为 2（以米为单位）。" },
      { id: "q_r7_unconverted", explanation: "最终答案为 2（米，未换算）。" },
      { id: "q_r7_unknown_note", explanation: "最终答案为 2（未换算）。" },
    ] as const;
    const lines = cases
      .map((c) =>
        JSON.stringify({
          type: "number",
          id: c.id,
          title: "2 米换算为厘米",
          required: true,
          score: 5,
          bloom: "apply",
          knowledgePoint: "kp_unit",
          explanation: c.explanation,
          answer: { value: 200, tolerance: 0 },
        }),
      )
      .join("\n");

    const bodies = await collect(
      {
        config: MOCK_CONFIG,
        source: scriptedSource([`${lines}\n`], "mock"),
      },
      "出一组长度单位换算题",
    );
    const emittedFields = bodies.filter(
      (b): b is Extract<SseEventBody, { type: "field" }> => b.type === "field",
    );
    expect(emittedFields).toHaveLength(0);
    for (const c of cases) {
      expect(bodies.some((b) => b.type === "field_error" && b.id === c.id)).toBe(true);
    }
  });

  it("Round 8 回归：单位写在数值前/另起一句/省略单位时，带单位题干绝不改错 200→2，统一交修复环（Blocker #1）", async () => {
    const cases = [
      { id: "q_r8_prefix_unit", explanation: "以米为单位，最终答案为 2。" },
      { id: "q_r8_next_sentence_unit", explanation: "最终答案为 2。单位为米。" },
      { id: "q_r8_bare_unit_stem", explanation: "换算前数值如此，最终答案为 2。" },
    ] as const;
    const lines = cases
      .map((c) =>
        JSON.stringify({
          type: "number",
          id: c.id,
          title: "2 米换算成厘米，答案框单位为 cm",
          required: true,
          score: 5,
          bloom: "apply",
          knowledgePoint: "kp_unit",
          explanation: c.explanation,
          answer: { value: 200, tolerance: 0 },
        }),
      )
      .join("\n");

    const bodies = await collect(
      {
        config: MOCK_CONFIG,
        source: scriptedSource([`${lines}\n`], "mock"),
      },
      "出一组长度单位换算题",
    );
    const emittedFields = bodies.filter(
      (b): b is Extract<SseEventBody, { type: "field" }> => b.type === "field",
    );
    expect(emittedFields).toHaveLength(0);
    for (const c of cases) {
      expect(bodies.some((b) => b.type === "field_error" && b.id === c.id)).toBe(true);
    }
  });

  it("省略外层 kind 时优先采纳 blueprint.kind，不被需求文本里的「调查问卷」关键词推翻", async () => {
    let seenInputKind: FormKind | undefined;
    const baseSource = scriptedSource(mockLines("做一份课堂学情调查问卷", "quiz"), "mock");
    const spySource: DeltaSource = {
      label: "mock",
      async *stream(input) {
        seenInputKind = input.kind;
        yield* baseSource.stream(input);
      },
    };
    const quizBlueprint = {
      title: "数学测验蓝图",
      kind: "quiz" as const,
      sections: [{ title: "基础题", count: 1 }],
      totalCount: 1,
      typeMix: { single: 1 },
      totalScore: 5,
      knowledgePoints: [{ id: "kp_basic", name: "基础运算" }],
      items: [
        {
          number: 1,
          section: 1,
          score: 5,
          type: "single" as const,
          knowledgePoint: "kp_basic",
          difficulty: "basic" as const,
          action: "计算加法结果",
        },
      ],
    };

    const bodies: SseEventBody[] = [];
    for await (const body of generateForm(
      { config: MOCK_CONFIG, source: spySource },
      { requirement: "做一份课堂学情调查问卷", blueprint: quizBlueprint },
    )) {
      bodies.push(body);
    }
    expect(seenInputKind).toBe("quiz");
    expect(
      bodies.some(
        (b) => b.type === "thinking" && b.kind === "summary" && b.delta.includes("判定为 考卷"),
      ),
    ).toBe(true);
    expect(bodies.at(-1)?.type).toBe("done");
  });

  it("P1-2 回归：两道同节同考点同分值单选，第 1 题经修复环补回后仍保留原题位（index=1），绝不与第 2 题互换材料", async () => {
    const secLine = JSON.stringify({ type: "section", id: "sec_1", title: "一、单选题" });
    // 第 1 题首发答案越界触发修复环
    const brokenQ1 = JSON.stringify({
      type: "single",
      id: "q_one",
      title: "观察上开口抛物线，求顶点纵坐标",
      required: true,
      score: 5,
      bloom: "understand",
      knowledgePoint: "kp_quad",
      options: [
        { id: "a", text: "-1" },
        { id: "b", text: "1" },
      ],
      answer: "c",
      explanation: "上开口抛物线最小值为 -1。",
    });
    const fixedQ1 = JSON.stringify({
      type: "single",
      id: "q_one",
      title: "观察上开口抛物线，求顶点纵坐标",
      required: true,
      score: 5,
      bloom: "understand",
      knowledgePoint: "kp_quad",
      options: [
        { id: "a", text: "-1" },
        { id: "b", text: "1" },
      ],
      answer: "a",
      explanation: "上开口抛物线最小值为 -1，选 a。",
    });
    const validQ2 = JSON.stringify({
      type: "single",
      id: "q_two",
      title: "观察下开口抛物线，求最大值",
      required: true,
      score: 5,
      bloom: "understand",
      knowledgePoint: "kp_quad",
      options: [
        { id: "a", text: "3" },
        { id: "b", text: "5" },
      ],
      answer: "a",
      explanation: "下开口抛物线最大值为 3，选 a。",
    });
    const blueprint = {
      title: "二次函数双图测验",
      kind: "quiz" as const,
      sections: [{ title: "一、单选题", count: 2 }],
      totalCount: 2,
      typeMix: { single: 2 },
      totalScore: 10,
      knowledgePoints: [{ id: "kp_quad", name: "二次函数" }],
      items: [
        {
          number: 1,
          section: 1,
          score: 5,
          type: "single" as const,
          knowledgePoint: "kp_quad",
          difficulty: "basic" as const,
          action: "读出上开口抛物线顶点",
          material: "开口向上的抛物线 y = x^2 - 1",
        },
        {
          number: 2,
          section: 1,
          score: 5,
          type: "single" as const,
          knowledgePoint: "kp_quad",
          difficulty: "basic" as const,
          action: "读出下开口抛物线最大值",
          material: "开口向下的抛物线 y = -x^2 + 3",
        },
      ],
    };

    const bodies: SseEventBody[] = [];
    for await (const body of generateForm(
      {
        config: MOCK_CONFIG,
        source: scriptedSource([`${secLine}\n${brokenQ1}\n${validQ2}\n`], "mock"),
        repair: async () => [fixedQ1],
      },
      { requirement: "出两道二次函数单选题", blueprint },
    )) {
      bodies.push(body);
    }

    expect(bodies.at(-1)?.type).toBe("done");
    const fieldEvents = bodies.filter(
      (b): b is Extract<SseEventBody, { type: "field" }> => b.type === "field",
    );
    const orderedIds = [...fieldEvents]
      .sort((left, right) => left.index - right.index)
      .map((entry) => entry.node.id);
    expect(orderedIds).toEqual(["sec_1", "q_one", "q_two"]);
    expect(fieldEvents.find((entry) => entry.node.id === "q_one")?.index).toBe(1);
    expect(fieldEvents.find((entry) => entry.node.id === "q_two")?.index).toBe(2);
    const compareNote = bodies.find(
      (b) => b.type === "thinking" && b.delta.startsWith("蓝图对照："),
    );
    expect(compareNote?.type === "thinking" ? compareNote.delta : "").toContain("完全对上");
  });
});

describe("多错行的收敛和取消", () => {
  const broken = { id: "two_errors", type: "fill", title: "计算 2+2 的结果", bloom: "apply", knowledgePoint: "kp_add" };
  const first = { ...broken, score: 4 };
  const fixed = { ...first, answer: ["4"] };
  const valid = { ...fixed, id: "another", title: "计算 1+3" };
  const source = () => scriptedSource([JSON.stringify(broken) + "\n", JSON.stringify(valid)]);

  it("缺答案且缺分，首次只补分不能消除故障，第二轮基于新行修复并落在原槽位", async () => {
    const received: string[] = [];
    const events = await collect({
      config: MOCK_CONFIG, source: source(),
      repair: async req => {
        received.push(req.lines[0]?.raw ?? "");
        return [JSON.stringify(req.round === 1 ? first : fixed)];
      },
    }, "数学测验");
    expect(received).toEqual([JSON.stringify(broken), JSON.stringify(first)]);
    expect(events.filter(e => e.type === "repair")).toMatchObject([
      { round: 1, status: "failed", codesAfter: ["E_ANSWER_MISSING"] },
      { round: 2, status: "fixed", codesBefore: ["E_ANSWER_MISSING"], codesAfter: [] },
    ]);
    expect(events.filter(e => e.type === "field")).toMatchObject([{ index: 1 }, { index: 0, node: fixed }]);
    expect(events.at(-1)).toMatchObject({ type: "done", stats: { repairs: 1, errors: 0, fields: 2 } });
  });

  it("第二轮停滞仍计为失败，不得多出第三轮或把残缺行计为修复", async () => {
    const events = await collect({ config: MOCK_CONFIG, source: source(), repair: async () => [JSON.stringify(first)] }, "数学测验");
    expect(events.filter(e => e.type === "repair")).toMatchObject([{ status: "failed" }, { status: "failed" }]);
    expect(events.at(-1)).toMatchObject({ type: "done", stats: { repairs: 0, errors: 1, fields: 1 } });
  });

  it("教师在修复中停止，向上游透传取消并阻止迟到的替换行", async () => {
    const controller = new AbortController();
    const events: SseEventBody[] = [];
    for await (const event of generateForm({
      config: MOCK_CONFIG, source: source(),
      repair: async ({ signal }) => {
        expect(signal).toBe(controller.signal);
        controller.abort();
        return [JSON.stringify(fixed)];
      },
    }, { requirement: "数学测验", signal: controller.signal })) events.push(event);
    expect(events.at(-1)).toMatchObject({ type: "error", code: "llm_cancelled" });
    expect(events.filter(e => e.type === "field")).toHaveLength(1);
  });
});

describe("逐空判分建议按实际命中的版本执行", () => {
  const item = {
    id: "q_fill", type: "fill", title: "计算位移和路程，位移必须带正负号", score: 6,
    bloom: "apply", knowledgePoint: "kp_motion", answer: ["+7 m","11 m"],
  };
  it("整卷与修复都补齐缺省规则，显式 text 仍按教师或模型要求保留", async () => {
    const raw = [
      item, { ...item, id: "explicit", fillModes: ["text","text"] }, { ...item, id: "broken", answer: undefined },
    ].map(i => JSON.stringify(i)).join("\n");
    const events = await collect({ config: MOCK_CONFIG, source: scriptedSource([raw]),
      repair: async () => [JSON.stringify({ ...item, id: "broken" })] }, "物理测验");
    expect(events.filter(e => e.type === "field")).toMatchObject([
      { node: { fillModes: ["signedDecimal", "decimal"] } },
      { node: { fillModes: ["text","text"] } },
      { node: { fillModes: ["signedDecimal", "decimal"] } },
    ]);
  });
  it.each(["generate.v7","generate.v8","generate.v9"])("兼容回放 %s 不得引入新判分", async promptVersion => {
    const source: DeltaSource = {
      label: "replay",
      async *stream(): AsyncGenerator<SourceDelta, void, undefined> {
        yield { kind: "meta", promptVersion, tMs: 0 };
        yield { kind: "content", delta: JSON.stringify(item), tMs: 0 };
      },
    };
    const events = await collect({ config: MOCK_CONFIG, source }, "物理测验");
    const event = events.find(e => e.type === "field");
    expect(event).toMatchObject({ node: item });
    expect(event).not.toHaveProperty("node.fillModes");
  });
});

it("用三门样卷验证 v11 按题意纠正过宽的模型判分，实际命中 v10 时保持原卷", async () => {
  const base = { type:"fill",score:6,bloom:"apply",knowledgePoint:"kp_math" };
  const items = [
    { ...base, id:"units",title:"速度为 ____（允许单位换算），位移为 ____（单位为 m）",answer:["36 km/h","5 m"],fillModes:["quantity","quantity"] },
    { ...base, id:"sign",title:"位移为 ____，正号不可省略",answer:["+5 m"],fillModes:["decimal"] },
    { ...base, id:"frac",title:"计算结果为 ____，只允许填写分数",answer:["1/2"],fillModes:["rational"] },
    { ...base, id:"dec",title:"计算结果为 ____，只允许填写小数",answer:["0.5"],fillModes:["rational"] },
    { ...base, id:"geo",title:"则 AC = ____。（结果化为最简根式）",answer:["2\\sqrt{3}"],fillModes:["radical"] },
    { ...base, id:"phy",title:"位移与路程的单位均为 m，位移必须带正负号。____、____",answer:["-2 m","14 m"],fillModes:["quantity","quantity"] },
    { ...base, id:"avg",title:"求平均数 ____，可写成小数或最简分数", answer:["83.6"],fillModes:["rational"] },
    { ...base, id:"ratio1",title:"两阶段整个回路产生的总焦耳热之比 $Q_1:Q_2=$ ____ 。",answer:["1:4"],fillModes:["simplestRatio"] },
    { ...base, id:"ratio2",title:"两者之比为 ____（最简整数比）",answer:["1:4"],fillModes:["simplestRatio"] },
    { ...base, id:"txt",title:"计算长度，结果化为最简根式",answer:["2\\sqrt{3}"],fillModes:["text"] },
  ];
  const delta = items.map(i => JSON.stringify(i)).join("\n");
  const events = await collect({ config:MOCK_CONFIG,source:scriptedSource([delta]) },"数学测验");
  expect(events.filter(e=>e.type==="field").map(e=>e.node)).toMatchObject([
    {fillModes:["quantity","decimal"]}, {fillModes:["signedDecimal"]},
    {fillModes:["fraction"]},{fillModes:["decimal"]},
    {fillModes:["simplestRadical"]},{fillModes:["signedDecimal","decimal"]},{fillModes:["reducedRational"]},{fillModes:["ratio"]},{fillModes:["simplestRatio"]},{fillModes:["text"]},
  ]);
  const source: DeltaSource = {
    label:"replay",
    async *stream(): AsyncGenerator<SourceDelta,void,undefined> {
      yield { kind:"meta", promptVersion:"generate.v10", tMs:0 };
      yield { kind:"content", delta, tMs:0 };
    },
  };
  const legacy = await collect({config:MOCK_CONFIG,source},"数学测验");
  expect(legacy.filter(e=>e.type==="field").map(e=>e.node)).toMatchObject(items);
});
