import { createServer } from "node:http";
import type { Server } from "node:http";

import { afterEach, describe, expect, it } from "vitest";

import { parseDisputePayload, parseSseEvent, parseVerifySummary, LIMITS } from "@intentform/schema";
import type { SseEvent } from "@intentform/schema";

import { GENERATE_PATH, MAX_REQUEST_BYTES, createGenerateHandler, parseGenerateBody } from "./generate-route.ts";
import { CLARIFY_ANSWER_MAX_CHARS } from "@intentform/schema";
import { MOCK_DISPUTED_LINE_ID, resolveLlmRuntimeConfig } from "@intentform/llm";

const servers: Server[] = [];

afterEach(async () => {
  await Promise.all(
    servers.splice(0).map(
      (server) =>
        new Promise<void>((resolve) => {
          server.close(() => {
            resolve();
          });
          server.closeAllConnections();
        }),
    ),
  );
});

async function startServer(): Promise<string> {
  const handler = createGenerateHandler({
    config: resolveLlmRuntimeConfig("mock", {}, {}),
    heartbeatMs: 0,
  });
  const server = createServer((req, res) => {
    if (req.url === GENERATE_PATH) {
      void handler.handle(req, res);
      return;
    }
    res.writeHead(404).end();
  });
  servers.push(server);
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      resolve();
    });
  });
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("没拿到端口");
  return `http://127.0.0.1:${String(address.port)}`;
}

function parseFrames(text: string): SseEvent[] {
  return text
    .split("\n\n")
    .filter((frame) => frame.trim() !== "" && !frame.trimStart().startsWith(":"))
    .map((frame) => {
      const dataLine = frame.split("\n").find((line) => line.startsWith("data: "));
      if (dataLine === undefined) throw new Error(`帧里没有 data 行: ${frame}`);
      return parseSseEvent(JSON.parse(dataLine.slice("data: ".length)));
    });
}

describe("parseGenerateBody", () => {
  it("接受合法需求（两侧空白去掉）", () => {
    expect(parseGenerateBody(JSON.stringify({ requirement: "  出一份测验  " }))).toEqual({
      ok: true,
      request: {
        requirement: "出一份测验",
        composedRequirement: "出一份测验",
        clarifyNote: "",
      },
    });
  });

  it("坏 JSON / 非对象 / 缺字段 / 空串 → 400", () => {
    for (const body of ["{", "[]", "null", "{}", JSON.stringify({ requirement: 42 }), JSON.stringify({ requirement: "  " })]) {
      const result = parseGenerateBody(body);
      expect(result.ok, body).toBe(false);
      if (!result.ok) expect(result.status).toBe(400);
    }
  });

  it(`${String(LIMITS.requirementMaxChars)} 字边界：等长通过、多一字 422`, () => {
    const ok = parseGenerateBody(JSON.stringify({ requirement: "题".repeat(LIMITS.requirementMaxChars) }));
    expect(ok.ok).toBe(true);
    const tooLong = parseGenerateBody(JSON.stringify({ requirement: "题".repeat(LIMITS.requirementMaxChars + 1) }));
    expect(tooLong.ok).toBe(false);
    if (!tooLong.ok) {
      expect(tooLong.status).toBe(422);
      expect(tooLong.error).toBe("requirement_too_long");
    }
  });
});

/**
 * 澄清补充（省赛 R-05）：回答拼进需求、再交给生成器。
 *
 * 最重要的一条是「没有补充时字节不变」——回放键是需求原文的哈希，
 * 多一个空格就换一次键，三条预置 fixture 当场失效。
 */
describe("parseGenerateBody · 澄清补充", () => {
  it("带补充：追加约束块，并给时间线备好一句话", () => {
    const result = parseGenerateBody(
      JSON.stringify({
        requirement: "帮我出一份英语卷子",
        clarifications: [
          { slot: "count", answer: "10 题" },
          { slot: "score", answer: "100 分" },
        ],
      }),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.request.requirement).toBe("帮我出一份英语卷子");
    expect(result.request.composedRequirement).toContain("【教师补充的约束】");
    expect(result.request.composedRequirement).toContain("- 题量：10 题");
    expect(result.request.composedRequirement).toContain("- 总分：100 分");
    expect(result.request.clarifyNote).toBe("澄清 2 项：题量=10 题、总分=100 分");
  });

  it("没有补充（缺省或空数组）：composedRequirement 逐字节等于原需求", () => {
    for (const body of [
      { requirement: "出十道判断题" },
      { requirement: "出十道判断题", clarifications: [] },
    ]) {
      const result = parseGenerateBody(JSON.stringify(body));
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.request.composedRequirement).toBe("出十道判断题");
      expect(result.request.clarifyNote).toBe("");
    }
  });

  it("kind 可显式传：survey 原样带出，非法值 400（R-09）", () => {
    const ok = parseGenerateBody(JSON.stringify({ requirement: "做一份课程反馈问卷", kind: "survey" }));
    expect(ok.ok).toBe(true);
    if (ok.ok) expect(ok.request.kind).toBe("survey");

    // 不传 kind 时请求形状与 R-08 之前逐字节相同（回放键不漂）。
    const omitted = parseGenerateBody(JSON.stringify({ requirement: "做一份课程反馈问卷" }));
    expect(omitted.ok).toBe(true);
    if (omitted.ok) expect(omitted.request).not.toHaveProperty("kind");

    const bad = parseGenerateBody(JSON.stringify({ requirement: "做一份课程反馈问卷", kind: "exam" }));
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.status).toBe(400);
  });

  it("拼完超过需求字数上限 → 422（而不是把超长串塞给模型）", () => {
    const almost = "题".repeat(LIMITS.requirementMaxChars - 10);
    const result = parseGenerateBody(
      JSON.stringify({
        requirement: almost,
        clarifications: [{ slot: "knowledge", answer: "知".repeat(50) }],
      }),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.status).toBe(422);
  });

  it("非法槽位 / 空回答 / 回答超长 / 不是数组 → 400", () => {
    const bad: readonly unknown[] = [
      [{ slot: "subject", answer: "数学" }],
      [{ slot: "count", answer: "   " }],
      [{ slot: "count", answer: 42 }],
      [{ slot: "knowledge", answer: "知".repeat(CLARIFY_ANSWER_MAX_CHARS + 1) }],
      "count=10",
    ];
    for (const clarifications of bad) {
      const result = parseGenerateBody(
        JSON.stringify({ requirement: "帮我出一份英语卷子", clarifications }),
      );
      expect(result.ok, JSON.stringify(clarifications)).toBe(false);
    }
  });
});

describe("POST /api/generate（mock 模式，端到端）", () => {
  it("返回 text/event-stream，seq 从 1 起单调递增，最后是 done", async () => {
    const baseUrl = await startServer();
    const response = await fetch(`${baseUrl}${GENERATE_PATH}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ requirement: "出一份初二数学测验" }),
    });

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("text/event-stream");
    expect(response.headers.get("cache-control")).toContain("no-cache");
    // §2.6 第 4 条：界面必须能分辨 live / replay / mock。模式走响应头，
    // 事件载荷一字不改，所以这里断言头而不去翻事件。
    expect(response.headers.get("x-intentform-llm-mode")).toBe("mock");

    const raw = await response.text();
    const events = parseFrames(raw);
    expect(events.length).toBeGreaterThan(3);
    expect(events.map((event) => event.seq)).toEqual(events.map((_, index) => index + 1));
    expect(events.at(-1)?.type).toBe("done");
    expect(events.filter((event) => event.type === "done")).toHaveLength(1);
    // 事件体不含任何上游细节字段
    expect(raw).not.toContain("api.deepseek.com");
    expect(raw).not.toContain("Bearer ");
  });

  it("非 POST → 405；非 JSON → 415；超大请求体 → 413", async () => {
    const baseUrl = await startServer();

    const get = await fetch(`${baseUrl}${GENERATE_PATH}`);
    expect(get.status).toBe(405);
    expect(get.headers.get("allow")).toBe("POST");

    const textPlain = await fetch(`${baseUrl}${GENERATE_PATH}`, {
      method: "POST",
      headers: { "content-type": "text/plain" },
      body: "requirement=x",
    });
    expect(textPlain.status).toBe(415);

    const huge = await fetch(`${baseUrl}${GENERATE_PATH}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ requirement: "题".repeat(MAX_REQUEST_BYTES) }),
    });
    expect(huge.status).toBe(413);
    const payload = (await huge.json()) as Record<string, unknown>;
    expect(payload["ok"]).toBe(false);
  });
});

/**
 * 生成请求带蓝图（省赛 R-06）。三个命题：
 * 1. 合法蓝图透传到生成器，事件流里出现「蓝图已确认」；
 * 2. 非法蓝图**拒收**，不许静默丢掉——丢掉就等于两阶段退化成单阶段；
 * 3. 不带蓝图时请求体行为与以前一致。
 */
describe("POST /api/generate · 蓝图", () => {
  const BLUEPRINT = {
    title: "二次函数入门测验",
    kind: "quiz",
    sections: [{ title: "全部", count: 4 }],
    totalCount: 4,
    typeMix: { single: 4 },
    totalScore: 20,
    knowledgePoints: [{ id: "kp-basic", name: "基础运算" }],
  };

  it("带合法蓝图：事件流里出现 plan 阶段与蓝图摘要", async () => {
    const baseUrl = await startServer();
    const response = await fetch(`${baseUrl}${GENERATE_PATH}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ requirement: "出一份小测验", blueprint: BLUEPRINT }),
    });
    expect(response.status).toBe(200);
    const text = await response.text();
    expect(text).toContain('"phase":"plan"');
    expect(text).toContain("蓝图已确认");
  });

  it("非法蓝图（题量对不上）→ 400，且不开始流", async () => {
    const baseUrl = await startServer();
    const response = await fetch(`${baseUrl}${GENERATE_PATH}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        requirement: "出一份小测验",
        blueprint: { ...BLUEPRINT, totalCount: 9 },
      }),
    });
    expect(response.status).toBe(400);
    expect(response.headers.get("content-type")).toContain("application/json");
  });

  it("不带蓝图：事件流里没有 plan 阶段（未发生不许演出）", async () => {
    const baseUrl = await startServer();
    const response = await fetch(`${baseUrl}${GENERATE_PATH}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ requirement: "出一份小测验" }),
    });
    const text = await response.text();
    expect(text).not.toContain('"phase":"plan"');
  });
});

describe("POST /api/generate · P45 答案独立核对", () => {
  it("parseGenerateBody 接受布尔 verifyAnswers，缺省不附加字段，非布尔返回 400 invalid_verify_answers", () => {
    const withTrue = parseGenerateBody(
      JSON.stringify({ requirement: "出一份初二数学测验", verifyAnswers: true }),
    );
    expect(withTrue.ok).toBe(true);
    if (withTrue.ok) expect(withTrue.request.verifyAnswers).toBe(true);

    const withFalse = parseGenerateBody(
      JSON.stringify({ requirement: "出一份初二数学测验", verifyAnswers: false }),
    );
    expect(withFalse.ok).toBe(true);
    if (withFalse.ok) expect(withFalse.request.verifyAnswers).toBe(false);

    const omitted = parseGenerateBody(JSON.stringify({ requirement: "出一份初二数学测验" }));
    expect(omitted.ok).toBe(true);
    if (omitted.ok) expect(omitted.request).not.toHaveProperty("verifyAnswers");

    for (const bad of ["true", 1, null, {}, []]) {
      const result = parseGenerateBody(
        JSON.stringify({ requirement: "出一份初二数学测验", verifyAnswers: bad }),
      );
      expect(result.ok, JSON.stringify(bad)).toBe(false);
      if (!result.ok) {
        expect(result.status).toBe(400);
        expect(result.error).toBe("invalid_verify_answers");
      }
    }
  });

  it("带 verifyAnswers=true：透传到生成器，SSE 流产出 verify 阶段、争议载荷与核对摘要并正常 done", async () => {
    const baseUrl = await startServer();
    const response = await fetch(`${baseUrl}${GENERATE_PATH}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ requirement: "出一份初二数学测验", verifyAnswers: true }),
    });

    expect(response.status).toBe(200);
    const events = parseFrames(await response.text());
    expect(events.some((event) => event.type === "phase" && event.phase === "verify")).toBe(true);

    const dispute = events.find(
      (event): event is Extract<SseEvent, { type: "field_error" }> =>
        event.type === "field_error" && event.codes.includes("E_ANSWER_DISPUTED"),
    );
    expect(dispute?.id).toBe(MOCK_DISPUTED_LINE_ID);
    expect(parseDisputePayload(dispute?.raw ?? "")).toEqual({
      itemType: "single",
      verdict: "disagree",
      suggestedAnswer: "a",
      reason: "每袋有 3 个球，4 袋共有 3×4=12 个球。",
    });

    const summary = events.find(
      (event): event is Extract<SseEvent, { type: "thinking" }> =>
        event.type === "thinking" && event.kind === "summary" && parseVerifySummary(event.delta) !== null,
    );
    expect(parseVerifySummary(summary?.delta ?? "")).toEqual({
      total: 5,
      agree: 4,
      disagree: 1,
      unsure: 0,
    });
    expect(events.at(-1)?.type).toBe("done");
  });

  it("非法 verifyAnswers 返回 400 JSON 且不启动 SSE", async () => {
    const baseUrl = await startServer();
    const response = await fetch(`${baseUrl}${GENERATE_PATH}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ requirement: "出一份初二数学测验", verifyAnswers: "yes" }),
    });
    expect(response.status).toBe(400);
    const payload = (await response.json()) as Record<string, unknown>;
    expect(payload).toMatchObject({ ok: false, error: "invalid_verify_answers" });
  });

  it("不带 verifyAnswers 时不触发 verify 阶段也不产出 q_verify_demo", async () => {
    const baseUrl = await startServer();
    const response = await fetch(`${baseUrl}${GENERATE_PATH}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ requirement: "出一份初二数学测验" }),
    });
    const text = await response.text();
    expect(text).not.toContain('"phase":"verify"');
    expect(text).not.toContain(MOCK_DISPUTED_LINE_ID);
  });

  it("40 题中文满字段逐题蓝图超过 64KiB 仍能正常受理，不再误报 413", async () => {
    const baseUrl = await startServer();
    const longAction = "自己设计实验步骤".padEnd(120, "析");
    const longMaterial = "给出分段数据对照".padEnd(200, "材");
    const longPitfall = "忽略边界条件检验".padEnd(120, "错");
    const longRubric = "列式给分关键步骤".padEnd(200, "分");
    const blueprint = {
      kind: "quiz" as const,
      title: "物理综合压力测试",
      sections: [{ title: "综合题", count: 40 }],
      totalCount: 40,
      typeMix: { single: 1, short: 39 },
      totalScore: 200,
      knowledgePoints: [{ id: "kp_em", name: "电磁感应" }],
      items: Array.from({ length: 40 }, (_, index) => ({
        number: index + 1,
        section: 1,
        score: 5,
        type: (index === 0 ? "single" : "short") as "single" | "short",
        knowledgePoint: "kp_em",
        difficulty: "basic" as const,
        action: longAction,
        material: longMaterial,
        pitfall: longPitfall,
        rubric: longRubric,
      })),
    };
    const body = JSON.stringify({ requirement: "出 40 道电磁感应简答题", blueprint });
    expect(Buffer.byteLength(body, "utf8")).toBeGreaterThan(65_536);

    const response = await fetch(`${baseUrl}${GENERATE_PATH}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body,
    });
    expect(response.status).toBe(200);
    const events = parseFrames(await response.text());
    expect(events.at(-1)?.type).toBe("done");
  });

  it("外层 kind 与 blueprint.kind 冲突（例如 kind=survey 带测验逐题蓝图）→ 400 blueprint_kind_mismatch", async () => {
    const baseUrl = await startServer();
    const conflictBody = JSON.stringify({
      requirement: "出一份随堂小测",
      kind: "survey",
      blueprint: {
        kind: "quiz",
        title: "冲突蓝图",
        sections: [{ title: "单选题", count: 1 }],
        totalCount: 1,
        typeMix: { single: 1 },
        totalScore: 5,
        knowledgePoints: [{ id: "kp_1", name: "基础概念" }],
        items: [
          {
            number: 1,
            section: 1,
            score: 5,
            type: "single",
            knowledgePoint: "kp_1",
            difficulty: "basic",
            action: "判断概念正误",
          },
        ],
      },
    });
    const parsed = parseGenerateBody(conflictBody);
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) {
      expect(parsed.status).toBe(400);
      expect(parsed.error).toBe("blueprint_kind_mismatch");
    }

    const response = await fetch(`${baseUrl}${GENERATE_PATH}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: conflictBody,
    });
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ ok: false, error: "blueprint_kind_mismatch" });
  });

  it("省略外层 kind 且携带带 items 的 quiz 蓝图时，即使需求含「问卷」字样也按 blueprint.kind=quiz 生成到 done", async () => {
    const baseUrl = await startServer();
    const rawBody = JSON.stringify({
      requirement: "做一份课堂学情调查问卷",
      blueprint: {
        kind: "quiz",
        title: "课堂随堂测",
        sections: [{ title: "单选题", count: 1 }],
        totalCount: 1,
        typeMix: { single: 1 },
        totalScore: 5,
        knowledgePoints: [{ id: "kp_1", name: "基础概念" }],
        items: [
          {
            number: 1,
            section: 1,
            score: 5,
            type: "single",
            knowledgePoint: "kp_1",
            difficulty: "basic",
            action: "判断概念正误",
          },
        ],
      },
    });
    const parsed = parseGenerateBody(rawBody);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(parsed.request.kind).toBe("quiz");

    const response = await fetch(`${baseUrl}${GENERATE_PATH}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: rawBody,
    });
    expect(response.status).toBe(200);
    const events = parseFrames(await response.text());
    expect(
      events.some((event) => event.type === "thinking" && event.delta.includes("判定为 考卷")),
    ).toBe(true);
    expect(events.at(-1)?.type).toBe("done");
  });

  it("P1-5：仅含简答题的测验逐题蓝图直接被 POST /api/generate 返回 400 invalid_blueprint", async () => {
    const baseUrl = await startServer();
    const rawBody = JSON.stringify({
      requirement: "出两道简答题小测",
      kind: "quiz",
      blueprint: {
        kind: "quiz",
        title: "纯简答测验",
        sections: [{ title: "解答题", count: 2 }],
        totalCount: 2,
        typeMix: { short: 2 },
        totalScore: 20,
        knowledgePoints: [{ id: "kp_1", name: "基础概念" }],
        items: [
          {
            number: 1,
            section: 1,
            score: 10,
            type: "short",
            knowledgePoint: "kp_1",
            difficulty: "standard",
            action: "阐述概念定义",
          },
          {
            number: 2,
            section: 1,
            score: 10,
            type: "short",
            knowledgePoint: "kp_1",
            difficulty: "standard",
            action: "举出反例说明",
          },
        ],
      },
    });
    const response = await fetch(`${baseUrl}${GENERATE_PATH}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: rawBody,
    });
    expect(response.status).toBe(400);
    const json = (await response.json()) as { ok: boolean; error: string; message: string };
    expect(json).toMatchObject({ ok: false, error: "invalid_blueprint" });
    expect(json.message).toContain("可自动判分题");
  });
});
