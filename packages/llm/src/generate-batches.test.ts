import { describe, expect, it } from "vitest";

import type { BlueprintItemSpec, FormBlueprint, SseEventBody } from "@intentform/schema";

import { resolveLlmRuntimeConfig } from "./config.ts";
import { LlmError } from "./errors.ts";
import { generateForm } from "./generate.ts";
import {
  buildBatchMessages,
  planBlueprintBatches,
  resolveBatchLineTarget,
  shouldUseParallelBatches,
} from "./generate-batches.ts";
import { buildSystemPrompt } from "./prompt.ts";
import type { DeltaSource, SourceDelta, StreamInput } from "./sources.ts";

function buildGaokaoBlueprint19(): FormBlueprint {
  const items: BlueprintItemSpec[] = [];
  for (let number = 1; number <= 8; number += 1) {
    items.push({
      number,
      section: 1,
      score: 5,
      type: "single",
      knowledgePoint: "kp_func",
      difficulty: number <= 4 ? "basic" : number <= 7 ? "standard" : "advanced",
      action: `完成第 ${String(number)} 题函数与代数单选推导`,
    });
  }
  for (let number = 9; number <= 11; number += 1) {
    items.push({
      number,
      section: 2,
      score: 6,
      type: "multi",
      knowledgePoint: "kp_trig",
      difficulty: number === 11 ? "advanced" : "standard",
      action: `完成第 ${String(number)} 题三角与数列多选辨析`,
    });
  }
  for (let number = 12; number <= 14; number += 1) {
    items.push({
      number,
      section: 3,
      score: 5,
      type: "fill",
      knowledgePoint: "kp_geo",
      difficulty: number === 14 ? "comprehensive" : "standard",
      action: `完成第 ${String(number)} 题几何与概率填空计算`,
    });
  }
  const shortScores = [13, 15, 15, 17, 17];
  for (let offset = 0; offset < 5; offset += 1) {
    const number = 15 + offset;
    items.push({
      number,
      section: 4,
      score: shortScores[offset] ?? 15,
      type: "short",
      knowledgePoint: offset < 2 ? "kp_geo" : "kp_func",
      difficulty: offset === 0 ? "standard" : offset < 3 ? "comprehensive" : "advanced",
      action: `完成第 ${String(number)} 题综合解答证明`,
      rubric: "分步给分，关键推导与结论各计相应分值",
    });
  }
  return {
    title: "高三数学综合模拟卷",
    kind: "quiz",
    sections: [
      { title: "一、单项选择题", count: 8 },
      { title: "二、多项选择题", count: 3 },
      { title: "三、填空题", count: 3 },
      { title: "四、解答题", count: 5 },
    ],
    totalCount: 19,
    typeMix: { single: 8, multi: 3, fill: 3, short: 5 },
    totalScore: 150,
    knowledgePoints: [
      { id: "kp_func", name: "函数与导数" },
      { id: "kp_trig", name: "三角与数列" },
      { id: "kp_geo", name: "立体几何与解析几何" },
    ],
    difficultyMix: { basic: 4, standard: 8, comprehensive: 3, advanced: 4 },
    items,
  };
}

function buildPhysicsPilotBlueprint(): FormBlueprint {
  return {
    title: "高三物理电磁感应单元测验",
    kind: "quiz",
    sections: [
      { title: "单选题", count: 4 },
      { title: "填空题", count: 2 },
      { title: "解答题", count: 2 },
    ],
    totalCount: 8,
    totalScore: 40,
    typeMix: { single: 4, fill: 2, short: 2 },
    knowledgePoints: [
      { id: "kp_flux", name: "磁通量和法拉第定律" },
      { id: "kp_lenz", name: "楞次定律" },
      { id: "kp_circuit", name: "感应电路" },
      { id: "kp_energy", name: "能量与实验" },
    ],
    difficultyMix: { basic: 2, standard: 2, comprehensive: 2, advanced: 2 },
    styleNotes: "说明单位、观察方向与必要的连接关系。简答逐问列出评分要点。",
    items: [
      { number: 1, section: 1, score: 4, type: "single", knowledgePoint: "kp_flux", difficulty: "basic", action: "直接判断穿过单匝线圈的磁通量大小" },
      { number: 2, section: 1, score: 4, type: "single", knowledgePoint: "kp_lenz", difficulty: "basic", action: "依据磁场增减判断感应磁场方向" },
      { number: 3, section: 1, score: 4, type: "single", knowledgePoint: "kp_lenz", difficulty: "standard", action: "找出解释磁体靠近闭合线圈的一处推理错误", material: "给出有编号的原推理和磁极方位" },
      { number: 4, section: 1, score: 4, type: "single", knowledgePoint: "kp_circuit", difficulty: "comprehensive", action: "结合导体运动方向和回路连接判断电流的方向与大小" },
      { number: 5, section: 2, score: 4, type: "fill", knowledgePoint: "kp_flux", difficulty: "standard", action: "计算指定时段的平均感应电动势大小", material: "列明每个时刻单匝磁通量与匝数，空后印单位" },
      { number: 6, section: 2, score: 4, type: "fill", knowledgePoint: "kp_energy", difficulty: "comprehensive", action: "结合电阻分配和时间变化求焦耳热之比", material: "给出完整分段数据，填最简正整数比" },
      { number: 7, section: 3, score: 8, type: "short", knowledgePoint: "kp_circuit", difficulty: "advanced", action: "利用导轨棒的运动限制独立判断临界状态并验证其可达性", material: "装置、闭合回路、力和边界以文字给出，不列求解流程", rubric: "建立物理关系2分，找出临界条件3分，验证可达性与单位3分" },
      { number: 8, section: 3, score: 8, type: "short", knowledgePoint: "kp_energy", difficulty: "advanced", action: "用实验数据建立功率与速度的关系并论证适用条件", material: "给出多组独立的恒速记录与两种待检验的物理解释", rubric: "建立关系3分，用数据辨别两种模型3分，论证适用条件2分" },
    ],
  };
}

function makeItemLine(spec: BlueprintItemSpec, idOverride?: string): string {
  const id = idOverride ?? `q${String(spec.number).padStart(2, "0")}`;
  if (spec.type === "single") {
    return JSON.stringify({
      type: "single",
      id,
      title: `第 ${String(spec.number)} 题：求函数在 $x=${String(spec.number)}$ 处的值`,
      required: true,
      score: spec.score,
      bloom: "apply",
      knowledgePoint: spec.knowledgePoint,
      options: [
        { id: "a", text: String(spec.number) },
        { id: "b", text: String(spec.number + 1) },
      ],
      explanation: `代入得 ${String(spec.number)}，故选 a。`,
      answer: "a",
    });
  }
  if (spec.type === "multi") {
    return JSON.stringify({
      type: "multi",
      id,
      title: `第 ${String(spec.number)} 题：下列说法正确的是`,
      required: true,
      score: spec.score,
      bloom: "analyze",
      knowledgePoint: spec.knowledgePoint,
      options: [
        { id: "a", text: "结论一" },
        { id: "b", text: "结论二" },
        { id: "c", text: "干扰项" },
      ],
      explanation: "验证结论一、二均成立，故选 a、b。",
      answer: ["a", "b"],
    });
  }
  if (spec.type === "fill") {
    return JSON.stringify({
      type: "fill",
      id,
      title: `第 ${String(spec.number)} 题：结果等于 ____。`,
      required: true,
      score: spec.score,
      bloom: "apply",
      knowledgePoint: spec.knowledgePoint,
      explanation: `化简得 ${String(spec.number * 2)}。`,
      answer: [String(spec.number * 2)],
    });
  }
  return JSON.stringify({
    type: "short",
    id,
    title: `第 ${String(spec.number)} 题：证明并求值。`,
    required: true,
    score: spec.score,
    bloom: "evaluate",
    knowledgePoint: spec.knowledgePoint,
    explanation: "参考答案与分步评分要点：建立方程并严谨求解。",
  });
}

function extractBatchSpecs(input: StreamInput): readonly BlueprintItemSpec[] {
  const userMessage = input.messages?.find((entry) => entry.role === "user")?.content ?? "";
  const matched = /<<<BATCH_SPECS\n([\s\S]*?)\nBATCH_SPECS>>>/u.exec(userMessage);
  if (matched === null) return [];
  return JSON.parse(matched[1] ?? "[]") as BlueprintItemSpec[];
}

describe("planBlueprintBatches & resolveBatchLineTarget", () => {
  it("仅在 live + quiz + 逐题规格 >=8 题时启用分批；mock/replay/record 绝不拆批", () => {
    const bp = buildGaokaoBlueprint19();
    expect(shouldUseParallelBatches("live", "quiz", bp)).toBe(true);
    expect(shouldUseParallelBatches("mock", "quiz", bp)).toBe(false);
    expect(shouldUseParallelBatches("replay", "quiz", bp)).toBe(false);
    expect(shouldUseParallelBatches("record", "quiz", bp)).toBe(false);
    expect(shouldUseParallelBatches("live", "survey", bp)).toBe(false);
    expect(shouldUseParallelBatches("live", "quiz", { ...bp, items: undefined })).toBe(false);

    const plan = planBlueprintBatches(bp);
    expect(plan).not.toBeNull();
    expect(plan?.sections).toHaveLength(4);
    expect(plan?.batches).toHaveLength(4);
    expect(plan?.totalSlots).toBe(23);
    const numbers = plan?.batches.flatMap((batch) => batch.entries.map((entry) => entry.spec.number));
    expect(numbers).toEqual(Array.from({ length: 19 }, (_, idx) => idx + 1));
  });

  it("P0-1：按服务端指定目标 ID 路由槽位，拒绝跨批 ID、重复 ID 与多目标未知 ID", () => {
    const plan = planBlueprintBatches(buildGaokaoBlueprint19());
    expect(plan).not.toBeNull();
    const batch2 = plan!.batches[1]!;
    const batchEntryById = new Map(batch2.entries.map((e) => [e.recommendedId, e] as const));
    const allReservedIds = new Set(plan!.batches.flatMap((b) => b.entries.map((e) => e.recommendedId)));
    const filledSlots = new Set<number>();

    expect(
      resolveBatchLineTarget('{"type":"section","id":"sec_x","title":"多余"}', {
        remainingEntries: batch2.entries,
        batchEntryById,
        filledSlots,
        allReservedIds,
      }),
    ).toEqual({ kind: "skip_section" });

    // 漏发第 1 个目标，直接先发第 2 个目标（例如 q08）：必须精准落到第 2 个目标槽，绝不顶进第 1 个槽。
    const secondTarget = batch2.entries[1]!;
    const routedSecond = resolveBatchLineTarget(
      JSON.stringify({ type: secondTarget.spec.type, id: secondTarget.recommendedId, title: "后题先到" }),
      { remainingEntries: batch2.entries, batchEntryById, filledSlots, allReservedIds },
    );
    expect(routedSecond.kind).toBe("matched");
    if (routedSecond.kind === "matched") {
      expect(routedSecond.entry.slotIndex).toBe(secondTarget.slotIndex);
    }

    // 重复输出已填目标：拒收。
    filledSlots.add(secondTarget.slotIndex);
    const dup = resolveBatchLineTarget(
      JSON.stringify({ type: secondTarget.spec.type, id: secondTarget.recommendedId, title: "重复" }),
      { remainingEntries: batch2.entries.filter((e) => !filledSlots.has(e.slotIndex)), batchEntryById, filledSlots, allReservedIds },
    );
    expect(dup.kind).toBe("rejected");

    // 跨批次 ID（q01 属于第 1 批）：必须拒收，绝不改写塞入本批。
    const cross = resolveBatchLineTarget('{"type":"single","id":"q01","title":"跨批"}', {
      remainingEntries: batch2.entries.filter((e) => !filledSlots.has(e.slotIndex)),
      batchEntryById,
      filledSlots,
      allReservedIds,
    });
    expect(cross.kind).toBe("rejected");
  });
});

describe("generateForm · B1 live 蓝图分批并行生成", () => {
  const LIVE_CONFIG = resolveLlmRuntimeConfig(
    "live",
    { LLM_API_KEY: "test-key-not-a-real-secret" }, // secret-scan:allow 单测假 Key
    {},
  );

  it("并发 4 批乱序流式汇入、跳过多余 section、漏题时按目标 ID 精准回槽并在第 2 轮只补缺题", async () => {
    const blueprint = buildGaokaoBlueprint19();
    let inFlight = 0;
    let maxInFlight = 0;
    let batch2Attempt = 0;

    const liveSource: DeltaSource = {
      label: "live",
      async *stream(input: StreamInput): AsyncGenerator<SourceDelta, void, undefined> {
        const specs = extractBatchSpecs(input);
        inFlight += 1;
        maxInFlight = Math.max(maxInFlight, inFlight);
        const delayMs = specs[0]?.number === 1 ? 50 : specs[0]?.number === 17 ? 5 : 20;
        await new Promise((resolve) => setTimeout(resolve, delayMs));
        try {
          yield {
            kind: "content",
            delta: '{"type":"section","id":"dup_sec","title":"多余分节"}\n',
            tMs: delayMs,
          };
          // P0-1 回归场景：第 2 批首轮故意漏发第 7 题（先吐第 8..11 题），
          // 第 8..11 题必须直接落到各自槽位，第 2 轮只应请求第 7 题并补回第 7 槽。
          if (specs.some((spec) => spec.number === 7)) {
            batch2Attempt += 1;
            if (batch2Attempt === 1) {
              for (const spec of specs.filter((s) => s.number !== 7)) {
                yield { kind: "content", delta: `${makeItemLine(spec)}\n`, tMs: delayMs + spec.number };
              }
            } else {
              expect(specs.map((spec) => spec.number)).toEqual([7]);
              for (const spec of specs) {
                yield { kind: "content", delta: `${makeItemLine(spec)}\n`, tMs: delayMs + 30 };
              }
            }
          } else {
            for (const spec of specs) {
              yield { kind: "content", delta: `${makeItemLine(spec)}\n`, tMs: delayMs + spec.number };
            }
          }
          yield {
            kind: "usage",
            usage: { promptTokens: 100, completionTokens: specs.length * 40 },
            tMs: delayMs + 40,
          };
        } finally {
          inFlight -= 1;
        }
      },
    };

    const bodies: SseEventBody[] = [];
    for await (const body of generateForm(
      { config: LIVE_CONFIG, source: liveSource },
      { requirement: "出一份高三数学综合模拟卷，19 题 150 分", blueprint },
    )) {
      bodies.push(body);
    }

    expect(batch2Attempt).toBe(2);
    expect(maxInFlight).toBeGreaterThanOrEqual(2);
    expect(bodies.at(-1)).toMatchObject({ type: "done", stats: { fields: 23, errors: 0 } });

    const fieldEvents = bodies.filter(
      (body): body is Extract<SseEventBody, { type: "field" }> => body.type === "field",
    );
    const ordered = [...fieldEvents].sort((left, right) => left.index - right.index);
    expect(ordered.map((entry) => entry.node.id)).toEqual([
      "sec_1",
      "q01",
      "q02",
      "q03",
      "q04",
      "q05",
      "q06",
      "q07",
      "q08",
      "sec_2",
      "q09",
      "q10",
      "q11",
      "sec_3",
      "q12",
      "q13",
      "q14",
      "sec_4",
      "q15",
      "q16",
      "q17",
      "q18",
      "q19",
    ]);
    const compareNote = bodies.find(
      (body) => body.type === "thinking" && body.delta.startsWith("蓝图对照："),
    );
    expect(compareNote?.type === "thinking" ? compareNote.delta : "").toContain("完全对上");
  });

  it("P1-1：每批严格最多尝试 2 次（少题 + 抛错共享预算）；仍少题绝不假发 done；同时保留其他批坏行的修复机会", async () => {
    const blueprint = buildGaokaoBlueprint19();
    let batch4Attempts = 0;
    let repairCalled = false;

    const source: DeltaSource = {
      label: "live",
      async *stream(input: StreamInput): AsyncGenerator<SourceDelta, void, undefined> {
        const specs = extractBatchSpecs(input);
        // 第 4 批：第 1 次少题（只吐 17 题），第 2 次直接抛错 → 严禁出现第 3 次调用！
        if (specs.some((spec) => spec.number === 19)) {
          batch4Attempts += 1;
          if (batch4Attempts === 1) {
            const first = specs[0];
            if (first !== undefined) {
              yield { kind: "content", delta: `${makeItemLine(first)}\n`, tMs: 10 };
            }
            return;
          }
          throw new LlmError("llm_timeout", "第 2 次补齐超时");
        }
        // 第 1 批：q01 两轮都给坏 bloom，验证即使第 4 批失败，公共 repair 依然会修好 q01。
        for (const spec of specs) {
          if (spec.number === 1) {
            yield {
              kind: "content",
              delta: `${JSON.stringify({
                type: "single",
                id: "q01",
                title: "第 1 题坏 bloom",
                required: true,
                score: 5,
                bloom: "invalid_bloom",
                knowledgePoint: "kp_func",
                options: [
                  { id: "a", text: "1" },
                  { id: "b", text: "2" },
                ],
                explanation: "选 a",
                answer: "a",
              })}\n`,
              tMs: 12,
            };
            continue;
          }
          yield { kind: "content", delta: `${makeItemLine(spec)}\n`, tMs: 15 };
        }
      },
    };

    const bodies: SseEventBody[] = [];
    for await (const body of generateForm(
      {
        config: LIVE_CONFIG,
        source,
        repair: async ({ lines }) => {
          repairCalled = true;
          return lines.map((line) =>
            line.id === "q01" ? makeItemLine(blueprint.items![0]!) : line.raw,
          );
        },
      },
      { requirement: "高三数学卷", blueprint },
    )) {
      bodies.push(body);
    }

    expect(batch4Attempts).toBe(2);
    expect(repairCalled).toBe(true);
    expect(bodies.some((body) => body.type === "repair" && body.id === "q01" && body.status === "fixed")).toBe(true);
    const terminal = bodies.at(-1);
    expect(terminal?.type).toBe("error");
    if (terminal?.type === "error") {
      expect(terminal.message).toContain("缺失第 18、19 题");
      expect(terminal.message).toContain("补齐缺题");
    }

    // 静默少题（两轮都 HTTP 200 却漏了 q19）也绝不能发 done！
    let silentShortAttempts = 0;
    const silentShortSource: DeltaSource = {
      label: "live",
      async *stream(input: StreamInput): AsyncGenerator<SourceDelta, void, undefined> {
        const specs = extractBatchSpecs(input);
        if (specs.some((spec) => spec.number === 19)) {
          silentShortAttempts += 1;
          for (const spec of specs.filter((s) => s.number !== 19)) {
            yield { kind: "content", delta: `${makeItemLine(spec)}\n`, tMs: 10 };
          }
          return;
        }
        for (const spec of specs) {
          yield { kind: "content", delta: `${makeItemLine(spec)}\n`, tMs: 10 };
        }
      },
    };
    const silentBodies: SseEventBody[] = [];
    for await (const body of generateForm(
      { config: LIVE_CONFIG, source: silentShortSource },
      { requirement: "高三数学卷", blueprint },
    )) {
      silentBodies.push(body);
    }
    expect(silentShortAttempts).toBe(2);
    expect(silentBodies.at(-1)?.type).toBe("error");
  });

  it("P1-8：消费者提前退出生成器时，finally 立即中止全部并发 worker，不遗留后台请求", async () => {
    const blueprint = buildGaokaoBlueprint19();
    let startedStreams = 0;
    let abortedSignals = 0;

    const slowSource: DeltaSource = {
      label: "live",
      async *stream(input: StreamInput): AsyncGenerator<SourceDelta, void, undefined> {
        startedStreams += 1;
        const specs = extractBatchSpecs(input);
        const first = specs[0];
        if (first !== undefined) {
          yield { kind: "content", delta: `${makeItemLine(first)}\n`, tMs: 5 };
        }
        await new Promise<void>((resolve) => {
          if (input.signal?.aborted === true) {
            abortedSignals += 1;
            resolve();
            return;
          }
          input.signal?.addEventListener(
            "abort",
            () => {
              abortedSignals += 1;
              resolve();
            },
            { once: true },
          );
        });
      },
    };

    const gen = generateForm(
      { config: LIVE_CONFIG, source: slowSource },
      { requirement: "高三数学卷", blueprint },
    );
    // 等到 4 个并发批全部启动并收到首个非分节题目后提前 break，触发生成器 return() 与 finally 清理。
    for await (const event of gen) {
      if (event.type === "field" && event.node.type !== "section" && startedStreams === 4) {
        break;
      }
    }
    expect(startedStreams).toBe(4);
    expect(abortedSignals).toBe(4);
  });

  it("B1 核对蓝图分值与主考点：首轮错分值/错主考点被拦截重试修复；两轮与修复环均不符则拒发 done 并保留为缺题", async () => {
    const blueprint = buildGaokaoBlueprint19();
    let q02Attempts = 0;

    // 1) 首轮 q02 返回错分值(3≠5) + 错主考点(kp_geo≠kp_func)，第 2 轮带反馈修正后成功 done。
    const recoverableMismatchSource: DeltaSource = {
      label: "live",
      async *stream(input: StreamInput): AsyncGenerator<SourceDelta, void, undefined> {
        const specs = extractBatchSpecs(input);
        const userText = input.messages?.find((m) => m.role === "user")?.content ?? "";
        for (const spec of specs) {
          if (spec.number === 2) {
            q02Attempts += 1;
            if (q02Attempts === 1) {
              yield {
                kind: "content",
                delta: `${JSON.stringify({
                  ...JSON.parse(makeItemLine(spec)),
                  score: 3,
                  knowledgePoint: "kp_geo",
                })}\n`,
                tMs: 10,
              };
              continue;
            }
            expect(userText).toContain("分值应为 5");
            expect(userText).toContain("kp_func");
          }
          yield { kind: "content", delta: `${makeItemLine(spec)}\n`, tMs: 15 };
        }
      },
    };
    const recoveredBodies: SseEventBody[] = [];
    for await (const body of generateForm(
      { config: LIVE_CONFIG, source: recoverableMismatchSource },
      { requirement: "高三数学卷", blueprint },
    )) {
      recoveredBodies.push(body);
    }
    expect(q02Attempts).toBe(2);
    expect(recoveredBodies.at(-1)).toMatchObject({ type: "done", stats: { fields: 23, errors: 0 } });
    const acceptedQ02 = recoveredBodies.find(
      (body) => body.type === "field" && body.node.id === "q02",
    );
    expect(acceptedQ02?.type === "field" && acceptedQ02.node.type === "single" ? acceptedQ02.node.score : 0).toBe(5);
    expect(
      acceptedQ02?.type === "field" && acceptedQ02.node.type === "single"
        ? acceptedQ02.node.knowledgePoint
        : "",
    ).toBe("kp_func");

    // 2) 两轮且修复环均持续返回错分值/错考点：绝不写入 fields、绝不发 done，报错并指出缺失第 2 题。
    const persistentMismatchSource: DeltaSource = {
      label: "live",
      async *stream(input: StreamInput): AsyncGenerator<SourceDelta, void, undefined> {
        const specs = extractBatchSpecs(input);
        for (const spec of specs) {
          if (spec.number === 2) {
            yield {
              kind: "content",
              delta: `${JSON.stringify({
                ...JSON.parse(makeItemLine(spec)),
                score: 3,
                knowledgePoint: "kp_geo",
              })}\n`,
              tMs: 10,
            };
            continue;
          }
          yield { kind: "content", delta: `${makeItemLine(spec)}\n`, tMs: 15 };
        }
      },
    };
    const rejectedBodies: SseEventBody[] = [];
    for await (const body of generateForm(
      {
        config: LIVE_CONFIG,
        source: persistentMismatchSource,
        repair: async ({ lines }) => lines.map((line) => line.raw),
      },
      { requirement: "高三数学卷", blueprint },
    )) {
      rejectedBodies.push(body);
    }
    expect(rejectedBodies.some((body) => body.type === "field" && body.node.id === "q02")).toBe(false);
    const terminal = rejectedBodies.at(-1);
    expect(terminal?.type).toBe("error");
    if (terminal?.type === "error") {
      expect(terminal.message).toContain("缺失第 2 题");
    }
  });
});

it("八题实卷中将两道长解答分开，仍保留全部槽位并服从并发上限", () => {
  const fixture = buildGaokaoBlueprint19();
  const items: BlueprintItemSpec[] = Array.from({ length: 8 }, (_, i) => ({
    number: i + 1, section: i < 3 ? 1 : i === 3 ? 2 : i < 6 ? 3 : 4,
    type: i < 3 ? "single" : i === 3 ? "multi" : i < 6 ? "fill" : "short",
    score: i < 6 ? 4 : 8, difficulty: i < 2 ? "basic" : i < 5 ? "standard" : i === 7 ? "advanced" : "comprehensive",
    action: "根据区间和参数求解", knowledgePoint: "kp_func",
  }));
  const bp: FormBlueprint = {
    ...fixture, totalCount: 8, totalScore: 40, items,
    typeMix: { single: 3, multi: 1, fill: 2, short: 2 },
    difficultyMix: { basic: 2, standard: 3, comprehensive: 2, advanced: 1 },
    sections: fixture.sections.map((s, i) => ({ ...s, count: [3,1,2,2][i] ?? 0 })),
  };
  const plan = planBlueprintBatches(bp);
  expect(plan?.batches).toHaveLength(3);
  expect(plan?.batches.at(-1)?.entries.map(e => e.spec.number)).toEqual([8]);
  expect(plan?.batches.flatMap(b => b.entries.map(e => e.spec.number))).toEqual([1,2,3,4,5,6,7,8]);
  expect(planBlueprintBatches(bp, 2)?.batches).toHaveLength(2);
  expect(planBlueprintBatches(bp, 1)).toBeNull();
});

describe("P115 · 批次结构错误重试反馈", () => {
  it("重试只带剩余 q07 的结构自检、小问保护和有界反馈；初始提示及旧版系统提示保持不变", () => {
    const blueprint = buildPhysicsPilotBlueprint();
    const plan = planBlueprintBatches(blueprint);
    expect(plan).not.toBeNull();
    const batches = plan?.batches ?? [];
    expect(batches.map((batch) => batch.entries.map((entry) => entry.spec.number))).toEqual([
      [1, 2, 3, 4],
      [5, 6, 7],
      [8],
    ]);
    const batch = batches[1]!;
    const allEntries = batches.flatMap((entryBatch) => entryBatch.entries);
    const q07 = batch.entries.filter((entry) => entry.spec.number === 7);
    const common = {
      requirement: "物理电磁感应测验",
      blueprint,
      entries: q07,
      batchIndex: batch.batchIndex,
      totalBatches: batches.length,
      allEntries,
      existingTitles: ["第 5 题：已通过的题干", "第 6 题：已通过的题干"],
    } as const;
    const longFeedback = `q07: bloom: Invalid enum value；${"重复说明".repeat(400)}`;
    const retried = buildBatchMessages({
      ...common,
      promptVersion: "generate.v12",
      retryFeedback: longFeedback,
    });
    const user = retried[1]?.content ?? "";

    expect(retried[0]?.content).toBe(buildSystemPrompt("generate.v12", "items"));
    expect(user).toContain("【本轮定向重试（只补下列未落位题）】");
    expect(user).toContain("E_SCHEMA_SHAPE");
    expect(user).toContain("已落位的题不得重出，也不要复述已有题干、材料或上次输出");
    expect(user).toContain("必须保留原题全部小问");
    expect(user).toContain("不得合并、删减或把多问压成单问");
    expect(user).toContain("只压缩重复叙述和冗长推导");
    expect(user).toContain("short 行：");
    expect(user).toContain("不得写 answer");
    expect(user).not.toContain("single 行：");
    expect(user).toContain("action、material、rubric");
    expect(user).toContain("第 7 题→q07（short）");
    expect(user).toContain("物理电磁感应测验");
    expect(user).toContain("命题风格备注");
    expect(user).toContain("逐题 difficulty 是单题硬约束");
    expect(user).toContain("验证可达性与单位3分");

    const specMatch = /<<<BATCH_SPECS\n([\s\S]*?)\nBATCH_SPECS>>>/u.exec(user);
    const specs = JSON.parse(specMatch?.[1] ?? "[]") as readonly { readonly number: number }[];
    expect(specs.map((spec) => spec.number)).toEqual([7]);
    const feedbackMatch = /<<<RETRY_FEEDBACK\n([\s\S]*?)\nRETRY_FEEDBACK>>>/u.exec(user);
    const payload = JSON.parse(feedbackMatch?.[1] ?? "{}") as { readonly feedback?: string };
    expect(payload.feedback).toContain("q07:");
    expect(payload.feedback).toContain("反馈过长已截短");
    expect((payload.feedback ?? "").length).toBeLessThan(1400);
    expect(user).not.toContain("重复说明".repeat(400));

    for (const promptVersion of ["generate.v11", "generate.v12"] as const) {
      const initial = buildBatchMessages({ ...common, promptVersion });
      expect(initial[0]?.content).toBe(buildSystemPrompt(promptVersion, "items"));
      expect(initial[1]?.content).not.toContain("【本轮定向重试");
      expect(initial[1]?.content).toContain("<<<BATCH_SPECS");
      const oldVersionRetry = buildBatchMessages({
        ...common,
        promptVersion,
        retryFeedback: "q07: bloom: Invalid enum value",
      });
      expect(oldVersionRetry[0]?.content).toBe(buildSystemPrompt(promptVersion, "items"));
      expect(oldVersionRetry[1]?.content).toContain("【本轮定向重试");
    }
  });

  it("路由失败反馈带结构码与可执行修复要求，不把长原文或超长异常 id 灌入重试提示", () => {
    const plan = planBlueprintBatches(buildPhysicsPilotBlueprint());
    expect(plan).not.toBeNull();
    const batch = plan!.batches[1]!;
    const batchEntryById = new Map(batch.entries.map((entry) => [entry.recommendedId, entry] as const));
    const allReservedIds = new Set(
      plan!.batches.flatMap((entryBatch) => entryBatch.entries.map((entry) => entry.recommendedId)),
    );
    const routeOptions = {
      remainingEntries: batch.entries,
      batchEntryById,
      filledSlots: new Set<number>(),
      allReservedIds,
    } as const;

    const truncated = resolveBatchLineTarget(
      `{"type":"short","id":"q07","title":"${"超长原文".repeat(300)}未闭合`,
      routeOptions,
    );
    expect(truncated.kind).toBe("rejected");
    if (truncated.kind === "rejected") {
      expect(truncated.entry?.recommendedId).toBe("q07");
      expect(truncated.reason).toContain("E_SCHEMA_SHAPE");
      expect(truncated.reason).toContain("q07");
      expect(truncated.reason).toContain("单行且括号与引号闭合");
      expect(truncated.reason).not.toContain("超长原文");
    }

    const nonObject = resolveBatchLineTarget("[1,2]", routeOptions);
    expect(nonObject.kind).toBe("rejected");
    if (nonObject.kind === "rejected") {
      expect(nonObject.reason).toContain("E_SCHEMA_SHAPE");
      expect(nonObject.reason).toContain("不是 JSON 对象");
    }

    const hugeId = `q99_${"超".repeat(300)}`;
    const unknown = resolveBatchLineTarget(
      JSON.stringify({ type: "short", id: hugeId, title: "错 id" }),
      routeOptions,
    );
    expect(unknown.kind).toBe("rejected");
    if (unknown.kind === "rejected") {
      expect(unknown.reason).toContain("E_SCHEMA_SHAPE");
      expect(unknown.reason).toContain("…");
      expect(unknown.reason).not.toContain(hugeId);
      expect(unknown.reason.length).toBeLessThan(500);
    }
  });

  it("q07 首轮结构校验失败后仅带定向反馈重试 q07，保留已落位 q08 并在修复后 done", async () => {
    const blueprint = buildPhysicsPilotBlueprint();
    // 完整档保留 q05–07 混批，用已成功的同批题检验部分重试。
    const config = { ...resolveLlmRuntimeConfig("mock", {}, {}), costMode: "full" as const };
    let q07Attempts = 0;
    const q07Prompts: string[] = [];
    const attemptSpecsByQ07: number[][] = [];

    const source: DeltaSource = {
      label: "live",
      async *stream(input: StreamInput): AsyncGenerator<SourceDelta, void, undefined> {
        const specs = extractBatchSpecs(input);
        const userText = input.messages?.find((message) => message.role === "user")?.content ?? "";
        if (specs.some((spec) => spec.number === 7)) {
          q07Attempts += 1;
          q07Prompts.push(userText);
          attemptSpecsByQ07.push(specs.map((spec) => spec.number));
          for (const spec of specs) {
            if (spec.number === 7 && q07Attempts === 1) {
              const badLine = {
                ...(JSON.parse(makeItemLine(spec)) as Record<string, unknown>),
                bloom: "invalid_bloom",
                title: `第 7 题：${"很长的旧原文".repeat(200)}，保留全部小问`,
              };
              yield { kind: "content", delta: `${JSON.stringify(badLine)}\n`, tMs: 1 };
              continue;
            }
            yield { kind: "content", delta: `${makeItemLine(spec)}\n`, tMs: 2 };
          }
          return;
        }
        for (const spec of specs) {
          yield { kind: "content", delta: `${makeItemLine(spec)}\n`, tMs: 2 };
        }
      },
    };

    const events: SseEventBody[] = [];
    for await (const event of generateForm({ config, source }, { requirement: "物理电磁感应测验", blueprint })) {
      events.push(event);
    }

    expect(q07Attempts).toBe(2);
    expect(attemptSpecsByQ07).toEqual([[5, 6, 7], [7]]);
    expect(q07Prompts[0]).not.toContain("【本轮定向重试");
    const retryPrompt = q07Prompts[1] ?? "";
    expect(retryPrompt).toContain("【本轮定向重试（只补下列未落位题）】");
    expect(retryPrompt).toContain("E_SCHEMA_SHAPE");
    expect(retryPrompt).toContain("short 行：");
    expect(retryPrompt).toContain("必须保留原题全部小问");
    expect(retryPrompt).toContain("已落位的题不得重出");
    expect(retryPrompt).not.toContain("single 行：");
    expect(retryPrompt).not.toContain("很长的旧原文".repeat(20));
    const feedbackMatch = /<<<RETRY_FEEDBACK\n([\s\S]*?)\nRETRY_FEEDBACK>>>/u.exec(retryPrompt);
    const payload = JSON.parse(feedbackMatch?.[1] ?? "{}") as { readonly feedback?: string };
    expect(payload.feedback).toContain("q07:");
    expect(payload.feedback).toContain("bloom");
    expect(events.at(-1)).toMatchObject({ type: "done", stats: { fields: 11, errors: 0 } });
    const ids = events.flatMap((event) =>
      event.type === "field" ? [event.node.id] : [],
    );
    expect(ids.filter((id) => id === "q07")).toHaveLength(1);
    expect(ids.filter((id) => id === "q08")).toHaveLength(1);
  });
});

it("长度截断前最后一题恰好闭合但无换行，重试仅补未落位题", async () => {
  const blueprint = buildGaokaoBlueprint19();
  const calls: number[][] = [];
  const source: DeltaSource = {
    label: "live",
    async *stream(input: StreamInput): AsyncGenerator<SourceDelta, void, undefined> {
      const specs = extractBatchSpecs(input);
      calls.push(specs.map(s => s.number));
      if (specs[0]?.number === 1) {
        yield { kind: "content", delta: makeItemLine(specs[0]), tMs: 1 };
        throw new LlmError("llm_invalid_output", "截断", { detail: "finish_reason=length" });
      }
      for (const spec of specs) yield { kind: "content", delta: makeItemLine(spec) + "\n", tMs: 2 };
    },
  };
  const events: SseEventBody[] = [];
  const config = resolveLlmRuntimeConfig("mock", {}, {});
  for await (const e of generateForm({ config, source }, { requirement: "数学测验", blueprint })) events.push(e);
  expect(calls.filter(ns => ns.includes(1))).toHaveLength(1);
  expect(events.at(-1)).toMatchObject({ type: "done", stats: { fields: 23, errors: 0 } });
  expect(events.some(e => e.type === "thinking" && e.delta.includes("输出被截断"))).toBe(true);
});
