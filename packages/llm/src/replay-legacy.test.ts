/**
 * 提示词版本升级后的回放兼容链（出题质量改善）。
 *
 * 规则：`record` 只写当前版本；`replay` 先查当前版本，未命中再按声明的旧版本**只读**命中，
 * 并在生成时间线上如实说明「按旧录像回放」。这里用临时目录里手写的 fixture 验证，
 * 不依赖仓库里的真实录像，也不伪造任何 fixture。
 */

import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { SCHEMA_VERSION, parseBlueprint, type FormBlueprint } from "@intentform/schema";

import { resolveLlmRuntimeConfig } from "./config.ts";
import { createFixtureMeta, writeFixture } from "./fixtures.ts";
import { generateForm } from "./generate.ts";
import { PLAN_PROMPT_VERSION, planForm, planFormWithMeta } from "./plan.ts";
import { replayKey } from "./replay-key.ts";
import { createReplaySource, type StreamInput } from "./sources.ts";

const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

async function makeTempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "intentform-legacy-replay-"));
  tempDirs.push(dir);
  return dir;
}

const REQUIRED_META = {
  upstream: "openai-compatible:api.deepseek.com",
  recordedAt: new Date("2026-01-01T00:00:00.000Z"),
  usage: { promptTokens: 50, completionTokens: 20 },
} as const;

function replayConfig(dir: string, promptVersion: string) {
  return resolveLlmRuntimeConfig("replay", {}, { fixtureDir: dir, promptVersion });
}

const GENERATE_REQUIREMENT = "出一份二次函数随堂测";

const GENERATE_NDJSON = [
  JSON.stringify({ type: "section", id: "sec1", title: "基础", description: "共 1 题" }),
  JSON.stringify({
    type: "single",
    id: "q01",
    title: "$1+1$ 等于几？",
    required: true,
    score: 5,
    bloom: "remember",
    knowledgePoint: "kp1",
    options: [
      { id: "a", text: "1" },
      { id: "b", text: "2" },
    ],
    explanation: "直接计算 $1+1=2$，对应选项 b。",
    answer: "b",
  }),
  "",
].join("\n");

async function writeGenerateFixture(
  dir: string,
  promptVersion: string,
  requirement = GENERATE_REQUIREMENT,
  blueprint?: FormBlueprint,
  delayMs = 0,
): Promise<string> {
  const chunks =
    delayMs > 0
      ? [
          { d: GENERATE_NDJSON.slice(0, 20), dt: delayMs },
          { d: GENERATE_NDJSON.slice(20), dt: delayMs },
        ]
      : [{ d: GENERATE_NDJSON, dt: 0 }];
  const hash = replayKey({
    requirement,
    model: "deepseek-chat",
    promptVersion,
    schemaVersion: SCHEMA_VERSION,
    blueprint,
  });
  const meta = createFixtureMeta(chunks, {
    requirement,
    model: "deepseek-chat",
    promptVersion,
    schemaVersion: SCHEMA_VERSION,
    ...(blueprint === undefined ? {} : { blueprint }),
    ...REQUIRED_META,
  });
  await writeFixture(dir, hash, chunks, meta);
  return hash;
}

const PLAN_REQUIREMENT = "出一份 5 题的选择题小测";
const PLAN_BLUEPRINT: FormBlueprint = {
  title: "选择题小测",
  kind: "quiz",
  sections: [{ title: "全部题目", count: 2 }],
  totalCount: 2,
  typeMix: { single: 2 },
  totalScore: 10,
  knowledgePoints: [{ id: "kp_vertex", name: "顶点坐标" }],
};

async function writePlanFixture(dir: string): Promise<void> {
  const chunks = [{ d: `${JSON.stringify(PLAN_BLUEPRINT)}\n`, dt: 0 }];
  const hash = replayKey({
    requirement: PLAN_REQUIREMENT,
    model: "deepseek-chat",
    promptVersion: "plan.v3",
    schemaVersion: SCHEMA_VERSION,
  });
  const meta = createFixtureMeta(chunks, {
    requirement: PLAN_REQUIREMENT,
    model: "deepseek-chat",
    promptVersion: "plan.v3",
    schemaVersion: SCHEMA_VERSION,
    ...REQUIRED_META,
  });
  await writeFixture(dir, hash, chunks, meta);
}

describe("回放兼容链", () => {
  it("当前版本未命中时只读命中旧版本，并通过 MetaDelta 如实报告命中的版本", async () => {
    const dir = await makeTempDir();
    await writeGenerateFixture(dir, "generate.v7");
    const source = createReplaySource(replayConfig(dir, "generate.v8"));

    const input: StreamInput = {
      requirement: GENERATE_REQUIREMENT,
      startedAt: 0,
    };
    let content = "";
    let metaVersion: string | undefined;
    for await (const delta of source.stream(input)) {
      if (delta.kind === "meta") metaVersion = delta.promptVersion;
      if (delta.kind === "content") content += delta.delta;
    }
    expect(content).toContain('"id":"q01"');
    expect(metaVersion).toBe("generate.v7");
  });

  it("当前版本有录像时优先用当前版本，不回落到旧录像", async () => {
    const dir = await makeTempDir();
    await writeGenerateFixture(dir, "generate.v7");
    await writeGenerateFixture(dir, "generate.v8");
    const source = createReplaySource(replayConfig(dir, "generate.v8"));

    let metaVersion: string | undefined;
    for await (const delta of source.stream({ requirement: GENERATE_REQUIREMENT, startedAt: 0 })) {
      if (delta.kind === "meta") metaVersion = delta.promptVersion;
    }
    expect(metaVersion).toBe("generate.v8");
  });

  it("同一 ReplaySource 实例并发拉取多个请求时，MetaDelta 互不覆盖", async () => {
    const dir = await makeTempDir();
    const otherReq = "出一份电磁感应随堂测";
    await writeGenerateFixture(dir, "generate.v7", GENERATE_REQUIREMENT, undefined, 25);
    await writeGenerateFixture(dir, "generate.v8", otherReq, undefined, 5);
    const source = createReplaySource(
      resolveLlmRuntimeConfig(
        "replay",
        { LLM_REPLAY_SPEED: "1x" },
        { fixtureDir: dir, promptVersion: "generate.v8" },
      ),
    );

    const readMeta = async (requirement: string): Promise<string | undefined> => {
      let version: string | undefined;
      for await (const delta of source.stream({ requirement, startedAt: 0 })) {
        if (delta.kind === "meta") version = delta.promptVersion;
      }
      return version;
    };

    const [first, second] = await Promise.all([readMeta(GENERATE_REQUIREMENT), readMeta(otherReq)]);
    expect(first).toBe("generate.v7");
    expect(second).toBe("generate.v8");
  });

  it("旧录像命中时生成时间线明确说明「按旧录像回放」，不冒充新版输出", async () => {
    const dir = await makeTempDir();
    await writeGenerateFixture(dir, "generate.v7");
    const config = replayConfig(dir, "generate.v8");

    const events = [];
    for await (const event of generateForm({ config }, { requirement: GENERATE_REQUIREMENT })) {
      events.push(event);
    }
    const notice = events.find(
      (event) => event.type === "thinking" && event.kind === "summary" && event.delta.startsWith("回放说明："),
    );
    expect(notice).toBeDefined();
    expect(notice?.type === "thinking" ? notice.delta : "").toContain("generate.v7");
    expect(events.some((event) => event.type === "field" && event.node.id === "q01")).toBe(true);
    expect(events.at(-1)?.type).toBe("done");
  });

  it("带逐题规格的蓝图绑定回放键：改逐题规格绝不误命中旧录像或原蓝图录像", async () => {
    const dir = await makeTempDir();
    const bpA: FormBlueprint = {
      ...PLAN_BLUEPRINT,
      sections: [{ title: "全部题目", count: 1 }],
      totalCount: 1,
      typeMix: { single: 1 },
      totalScore: 5,
      items: [
        {
          number: 1,
          section: 1,
          score: 5,
          type: "single",
          knowledgePoint: "kp_vertex",
          difficulty: "basic",
          action: "计算 1+1",
        },
      ],
    };
    const bpModified: FormBlueprint = {
      ...bpA,
      totalScore: 8,
      items: [{ ...bpA.items![0]!, score: 8 }],
    };

    // 同时存在无蓝图旧录像和 bpA 的新版录像
    await writeGenerateFixture(dir, "generate.v7", GENERATE_REQUIREMENT);
    await writeGenerateFixture(dir, "generate.v8", GENERATE_REQUIREMENT, bpA);
    const config = replayConfig(dir, "generate.v8");

    // 1) 原样 bpA 命中
    const okEvents = [];
    for await (const event of generateForm({ config }, { requirement: GENERATE_REQUIREMENT, blueprint: bpA })) {
      okEvents.push(event);
    }
    expect(okEvents.at(-1)?.type).toBe("done");

    // 2) 修改逐题分值后绝不误用旧录像或 bpA 录像
    const missEvents = [];
    for await (const event of generateForm(
      { config },
      { requirement: GENERATE_REQUIREMENT, blueprint: bpModified },
    )) {
      missEvents.push(event);
    }
    const last = missEvents.at(-1);
    expect(last?.type).toBe("error");
    expect(last?.type === "error" ? last.code : "").toBe("llm_config");
    expect(missEvents.some((event) => event.type === "field")).toBe(false);
  });

  it("不带 items 的旧蓝图仅在与 plan.v3 录像一致时只读兼容 generate.v7，改动蓝图即拒绝", async () => {
    const dir = await makeTempDir();
    await writePlanFixture(dir);
    await writeGenerateFixture(dir, "generate.v7", PLAN_REQUIREMENT);
    const config = replayConfig(dir, "generate.v8");

    const planned = await planForm({ config }, { requirement: PLAN_REQUIREMENT });
    const okEvents = [];
    for await (const event of generateForm({ config }, { requirement: PLAN_REQUIREMENT, blueprint: planned })) {
      okEvents.push(event);
    }
    expect(okEvents.at(-1)?.type).toBe("done");
    const notice = okEvents.find(
      (event) => event.type === "thinking" && event.kind === "summary" && event.delta.includes("未绑定蓝图指纹"),
    );
    expect(notice).toBeDefined();

    // 教师改动总分后不再与 plan.v3 一致，拒绝回落旧生成录像
    const missEvents = [];
    for await (const event of generateForm(
      { config },
      { requirement: PLAN_REQUIREMENT, blueprint: { ...planned, totalScore: 20 } },
    )) {
      missEvents.push(event);
    }
    const last = missEvents.at(-1);
    expect(last?.type).toBe("error");
    expect(last?.type === "error" ? last.code : "").toBe("llm_config");
    expect(missEvents.some((event) => event.type === "field")).toBe(false);
  });

  it("两个版本都没有录像时仍按旧口径报未命中（不静默回 mock）", async () => {
    const dir = await makeTempDir();
    const config = replayConfig(dir, "generate.v8");
    const events = [];
    for await (const event of generateForm({ config }, { requirement: GENERATE_REQUIREMENT })) {
      events.push(event);
    }
    const last = events.at(-1);
    expect(last?.type).toBe("error");
    expect(last?.type === "error" ? last.code : "").toBe("llm_config");
    expect(events.some((event) => event.type === "field")).toBe(false);
  });

  it("蓝图回放同样兼容 plan.v3：旧录像返回不带逐题规格的蓝图并附教师可见提示", async () => {
    const dir = await makeTempDir();
    await writePlanFixture(dir);
    const config = replayConfig(dir, "generate.v8");

    const result = await planFormWithMeta({ config }, { requirement: PLAN_REQUIREMENT });
    expect(PLAN_PROMPT_VERSION).not.toBe("plan.v3");
    expect(result.promptVersion).toBe("plan.v3");
    expect(result.legacyReplayNotice).toContain("plan.v3");
    expect(result.legacyReplayNotice).toContain(PLAN_PROMPT_VERSION);
    expect(result.blueprint.totalCount).toBe(2);
    expect(result.blueprint.items).toBeUndefined();
    expect(parseBlueprint(result.blueprint).ok).toBe(true);
  });

  it("自定义目录里存在带指纹的 generate.v7 录像时，带逐题规格的 generate.v8 请求仍必须拒绝", async () => {
    const dir = await makeTempDir();
    const bpWithItems: FormBlueprint = {
      title: "带规格蓝图",
      kind: "quiz",
      sections: [{ title: "基础", count: 1 }],
      totalCount: 1,
      typeMix: { single: 1 },
      totalScore: 5,
      knowledgePoints: [{ id: "kp1", name: "基础" }],
      items: [
        {
          number: 1,
          section: 1,
          score: 5,
          type: "single",
          knowledgePoint: "kp1",
          difficulty: "basic",
          action: "选择正确结果",
        },
      ],
    };

    await writeGenerateFixture(dir, "generate.v7", GENERATE_REQUIREMENT, bpWithItems);
    const config = replayConfig(dir, "generate.v8");

    const events = [];
    for await (const event of generateForm(
      { config },
      { requirement: GENERATE_REQUIREMENT, blueprint: bpWithItems },
    )) {
      events.push(event);
    }
    const last = events.at(-1);
    expect(last?.type).toBe("error");
    expect(last?.type === "error" ? last.code : "").toBe("llm_config");
    expect(events.some((event) => event.type === "field")).toBe(false);
  });

  it("P1-4：显式指定旧版 promptVersion=generate.v7 且携带 items 时必须直接拒绝，不绕过版本约束", async () => {
    const dir = await makeTempDir();
    const bpWithItems: FormBlueprint = {
      title: "带规格蓝图",
      kind: "quiz",
      sections: [{ title: "基础", count: 1 }],
      totalCount: 1,
      typeMix: { single: 1 },
      totalScore: 5,
      knowledgePoints: [{ id: "kp1", name: "基础" }],
      items: [
        {
          number: 1,
          section: 1,
          score: 5,
          type: "single",
          knowledgePoint: "kp1",
          difficulty: "basic",
          action: "选择正确结果",
        },
      ],
    };

    await writeGenerateFixture(dir, "generate.v7", GENERATE_REQUIREMENT, bpWithItems);
    const config = replayConfig(dir, "generate.v7");

    const events = [];
    for await (const event of generateForm(
      { config },
      { requirement: GENERATE_REQUIREMENT, blueprint: bpWithItems },
    )) {
      events.push(event);
    }
    const last = events.at(-1);
    expect(last?.type).toBe("error");
    expect(last?.type === "error" ? last.code : "").toBe("llm_config");
    expect(events.some((event) => event.type === "field")).toBe(false);
  });

  it("P1-4：录像落在 generate.v8 键位但 meta.promptVersion 写着 generate.v7 时，必须判定损坏并拒绝", async () => {
    const dir = await makeTempDir();
    const bpWithItems: FormBlueprint = {
      title: "带规格蓝图",
      kind: "quiz",
      sections: [{ title: "基础", count: 1 }],
      totalCount: 1,
      typeMix: { single: 1 },
      totalScore: 5,
      knowledgePoints: [{ id: "kp1", name: "基础" }],
      items: [
        {
          number: 1,
          section: 1,
          score: 5,
          type: "single",
          knowledgePoint: "kp1",
          difficulty: "basic",
          action: "选择正确结果",
        },
      ],
    };

    const chunks = [{ d: GENERATE_NDJSON, dt: 0 }];
    const v8Hash = replayKey({
      requirement: GENERATE_REQUIREMENT,
      model: "deepseek-chat",
      promptVersion: "generate.v8",
      schemaVersion: SCHEMA_VERSION,
      blueprint: bpWithItems,
    });
    const forgedMeta = {
      ...createFixtureMeta(chunks, {
        requirement: GENERATE_REQUIREMENT,
        model: "deepseek-chat",
        promptVersion: "generate.v8",
        schemaVersion: SCHEMA_VERSION,
        blueprint: bpWithItems,
        ...REQUIRED_META,
      }),
      promptVersion: "generate.v7",
    };
    await writeFixture(dir, v8Hash, chunks, forgedMeta);

    const config = replayConfig(dir, "generate.v8");
    const events = [];
    for await (const event of generateForm(
      { config },
      { requirement: GENERATE_REQUIREMENT, blueprint: bpWithItems },
    )) {
      events.push(event);
    }
    const last = events.at(-1);
    expect(last?.type).toBe("error");
    expect(last?.type === "error" ? last.code : "").toBe("llm_config");
    expect(events.some((event) => event.type === "field")).toBe(false);
  });
});
