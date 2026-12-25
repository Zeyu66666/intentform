import { describe, expect, it } from "vitest";

import { FIXTURE_FRAMES } from "./__fixtures__/fake-frames";
import { parseSseFrame } from "./frames";
import { generateReducer, initialGenerateState, type GenerateState } from "./generate-machine";
import { ANOMALY_LABELS, PHASE_LABELS, buildTimeline, formatMs, repairText } from "./timeline";

function stateFromFixture(): GenerateState {
  return FIXTURE_FRAMES.reduce<GenerateState>((acc, frame) => {
    const parsed = parseSseFrame(frame);
    if (parsed.kind !== "event") return acc;
    return generateReducer(acc, { type: "event", event: parsed.event });
  }, { ...initialGenerateState, status: "streaming" });
}

it("分批用量保留缺报与推理明细",()=>{
  const entry={seq:1,ms:20,promptTokens:10,completionTokens:30,calls:3,reportedCalls:2,reasoningTokens:25,cachedTokens:4};
  const state=generateReducer({...initialGenerateState,status:"streaming"},{type:"event",event:{type:"usage",...entry}});
  expect(buildTimeline(state).stages.flatMap(s=>s.usages)).toEqual([entry]);
});

describe("PHASE_LABELS", () => {
  it("七个阶段加 prelude 都有中文标签（新增阶段会编译报错）", () => {
    expect(PHASE_LABELS.understand).toBe("理解需求");
    expect(PHASE_LABELS.plan).toBe("规划结构");
    expect(PHASE_LABELS.generate).toBe("逐题生成");
    expect(PHASE_LABELS.validate).toBe("检查题目");
    expect(PHASE_LABELS.repair).toBe("修复问题");
    expect(PHASE_LABELS.verify).toBe("答案独立核对");
    expect(PHASE_LABELS.done).toBe("整理结果");
    expect(PHASE_LABELS.prelude).toBe("准备");
  });
});

describe("formatMs", () => {
  it("毫秒 → 人能扫读的字符串", () => {
    expect(formatMs(0)).toBe("0ms");
    expect(formatMs(870)).toBe("870ms");
    expect(formatMs(1_200)).toBe("1.2s");
    expect(formatMs(Number.NaN)).toBe("—");
  });
});

describe("buildTimeline", () => {
  const state = stateFromFixture();
  const timeline = buildTimeline(state);

  it("按 phase 事件分阶段，且顺序与事件一致", () => {
    expect(timeline.stages.map((stage) => stage.phase)).toEqual([
      "understand",
      "plan",
      "generate",
      "validate",
      "done",
    ]);
  });

  it("阶段耗时用相邻 phase.ts 相减；最后一段用 done.stats.ms", () => {
    const [understand, plan, generate, validate, done] = timeline.stages;
    // understand 起点 0，plan 在 +780
    expect(understand?.startsAtMs).toBe(0);
    expect(understand?.durationMs).toBe(780);
    // plan → generate(+1620)
    expect(plan?.durationMs).toBe(840);
    // generate → validate(+3560)
    expect(generate?.durationMs).toBe(1_940);
    // validate → done(+4120)
    expect(validate?.durationMs).toBe(560);
    // 最后一段：stats.ms(4200) − 相对入场(4120)
    expect(done?.startsAtMs).toBe(4_120);
    expect(done?.durationMs).toBe(80);
  });

  it("总耗时取 done.stats.ms", () => {
    expect(timeline.totalElapsedMs).toBe(4_200);
    expect(timeline.stats).toEqual({ fields: 7, errors: 1, repairs: 1, ms: 4_200 });
  });

  it("thinking 按 kind 分流：summary 一行，reasoning 拼原文", () => {
    const understand = timeline.stages[0];
    expect(understand?.summaries).toHaveLength(1);
    expect(understand?.summaries[0]).toContain("已理解需求");

    const plan = timeline.stages[1];
    expect(plan?.summaries).toHaveLength(0);
    expect(plan?.reasoningChunks).toBe(2);
    expect(plan?.reasoning).toContain("三个知识点");
    expect(plan?.reasoning).toContain("单选 4 道");
  });

  it("field 挂到它到达时正在进行的阶段，并带上 tMs", () => {
    const generate = timeline.stages[2];
    expect(generate?.fields).toHaveLength(7);
    expect(generate?.fields[0]?.index).toBe(0);
    expect(generate?.fields[0]?.typeLabel).toBe("分节");
    expect(generate?.fields[1]?.tMs).toBe(1_740);
  });

  it("已解决的问题保留原始记录，去掉过期的操作提示", () => {
    const generate = timeline.stages[2];
    const [error] = generate?.errors ?? [];
    expect(error?.codes).toEqual(["E_ANSWER_MISSING"]);
    expect(error?.hints).toEqual([]);
    expect(error?.resolved).toBe(true);
    expect(error?.id).toBe("q-axis");
  });

  it("修复结果无需教师再次修改", () => {
    const generate = timeline.stages[2];
    expect(generate?.repairs[0]?.text).toBe("第 1 轮 · 已修复");
  });

  it("usage 挂到对应阶段", () => {
    const generate = timeline.stages[2];
    expect(generate?.usages).toHaveLength(1);
    expect(generate?.usages[0]?.completionTokens).toBe(466);
  });

  it("统计事件数与异常数，供界面上报", () => {
    expect(timeline.appliedCount).toBeGreaterThan(0);
    expect(timeline.anomalyCount).toBe(0);
  });
});

describe("buildTimeline · 边界", () => {
  it("空状态产出空时间线，不炸", () => {
    const timeline = buildTimeline(initialGenerateState);
    expect(timeline.stages).toEqual([]);
    expect(timeline.totalElapsedMs).toBeNull();
    expect(timeline.stats).toBeNull();
  });

  it("phase 之前的零星事件进 prelude，而不是被丢掉", () => {
    const state: GenerateState = {
      ...initialGenerateState,
      status: "streaming",
      thinking: [{ seq: 1, kind: "summary", delta: "开工" }],
      phases: [{ seq: 2, phase: "understand", ts: 1_000 }],
    };
    const timeline = buildTimeline(state);
    expect(timeline.stages.map((stage) => stage.phase)).toEqual(["prelude", "understand"]);
    expect(timeline.stages[0]?.summaries).toEqual(["开工"]);
  });

  it("同名阶段重复出现时标第 N 次（修复环会二次进入 generate）", () => {
    const state: GenerateState = {
      ...initialGenerateState,
      status: "streaming",
      phases: [
        { seq: 1, phase: "generate", ts: 1_000 },
        { seq: 2, phase: "validate", ts: 2_000 },
        { seq: 3, phase: "generate", ts: 3_000 },
      ],
    };
    const timeline = buildTimeline(state);
    expect(timeline.stages.map((stage) => stage.occurrence)).toEqual([1, 1, 2]);
    expect(timeline.stages[2]?.phase).toBe("generate");
  });

  it("流式中最后一个阶段耗时未知 → null（界面显示「进行中」）", () => {
    const state: GenerateState = {
      ...initialGenerateState,
      status: "streaming",
      phases: [{ seq: 1, phase: "generate", ts: 1_000 }],
    };
    const timeline = buildTimeline(state);
    expect(timeline.stages[0]?.durationMs).toBeNull();
    expect(timeline.totalElapsedMs).toBe(0);
  });

  it("支持 verify（答案独立核对）阶段与 E_ANSWER_DISPUTED 摘要", () => {
    const state: GenerateState = {
      ...initialGenerateState,
      status: "done",
      phases: [
        { seq: 1, phase: "generate", ts: 1_000 },
        { seq: 3, phase: "verify", ts: 2_500 },
        { seq: 6, phase: "done", ts: 3_200 },
      ],
      thinking: [{ seq: 4, kind: "summary", delta: "答案核对完成：共 2 题，一致 1、存疑 1、不确定 0" }],
      fieldErrors: [
        {
          seq: 5,
          index: 0,
          id: "q1",
          codes: ["E_ANSWER_DISPUTED"],
          raw: '{"verdict":"disagree","itemType":"single","suggestedAnswer":"a"}',
          resolvedBySeq: null,
        },
      ],
      terminal: {
        kind: "done",
        seq: 7,
        versionId: "v1",
        stats: { fields: 2, errors: 1, repairs: 0, ms: 2_400 },
      },
    };
    const timeline = buildTimeline(state);
    const verify = timeline.stages[1];
    expect(verify?.phase).toBe("verify");
    expect(verify?.label).toBe("答案独立核对");
    expect(verify?.durationMs).toBe(700);
    expect(verify?.summaries).toEqual(["答案核对完成：共 2 题，一致 1、存疑 1、不确定 0"]);
    expect(verify?.errors).toHaveLength(1);
    expect(verify?.errors[0]?.codes).toEqual(["E_ANSWER_DISPUTED"]);
    expect(verify?.errors[0]?.hints[0]).toContain("不一致");
  });
});

describe("repairText", () => {
  it("失败时给出剩余问题的处理方法", () => {
    expect(
      repairText({
        seq: 1,
        id: "q1",
        round: 2,
        codesBefore: ["E_ANSWER_MISSING"],
        codesAfter: ["E_OPTIONS_INVALID"],
        status: "failed",
      }),
    ).toBe("第 2 轮 · 请填写 2 至 8 个互不重复的选项");
  });

  it("再次尝试后只在最后一轮给出处理建议", () => {
    const timeline = buildTimeline({
      ...initialGenerateState,
      repairs: [
        { seq: 1, id: "first", round: 1, status: "failed", codesBefore: ["E_SCORE_SUM", "E_OPTIONS_INVALID"], codesAfter: ["E_SCORE_SUM"] },
        { seq: 2, id: "other", round: 1, status: "failed", codesBefore: ["E_ANSWER_MISSING"], codesAfter: ["E_ANSWER_MISSING"] },
        { seq: 3, id: "first", round: 2, status: "fixed", codesBefore: ["E_SCORE_SUM"], codesAfter: [] },
      ],
    });
    expect(timeline.stages[0]?.repairs.map(entry => entry.text)).toEqual([
      "第 1 轮 · 未完全修复，已再次尝试", "第 1 轮 · 请补全答案并检查允许误差", "第 2 轮 · 已修复",
    ]);
  });
});

describe("协议异常", () => {
  it("每种 seq 异常都有作者可读的中文名（新增 kind 会编译报错）", () => {
    expect(ANOMALY_LABELS["gap-buffered"]).toBe("部分内容提前到达，正在等待前面的内容");
    expect(ANOMALY_LABELS["out-of-order-drained"]).toBe("已按原顺序恢复显示");
    expect(ANOMALY_LABELS["stale-dropped"]).toBe("已忽略重复或过期的内容");
    expect(ANOMALY_LABELS.malformed).toBe("收到无法读取的内容，请核对题目");
    expect(ANOMALY_LABELS["gap-skipped"]).toBe("部分内容未收到，请检查题目是否完整");
  });

  it("timeline.anomalies 把 kind 翻成 label 并保留 seq 与说明", () => {
    const state: GenerateState = {
      ...initialGenerateState,
      status: "streaming",
      anomalies: [
        { kind: "gap-buffered", seq: 3, note: "期待 seq 2，先收到 3" },
        {
          kind: "gap-skipped",
          seq: 2,
          note: "seq 2 等了 3.0s 仍未到达，已跳过 1 个号继续应用后续事件（这一帧确实丢了）",
        },
      ],
    };

    const timeline = buildTimeline(state);

    expect(timeline.anomalyCount).toBe(2);
    expect(timeline.anomalies.map((item) => item.label)).toEqual(["部分内容提前到达，正在等待前面的内容", "部分内容未收到，请检查题目是否完整"]);
    expect(timeline.anomalies[1]?.seq).toBe(2);
    expect(timeline.anomalies[1]?.note).toContain("这一帧确实丢了");
  });
});
