/**
 * 「一句话改成操作集」的单元测试。
 *
 * 守的四条：
 * 1. mock 脚本产出的 ops 必须真能应用（否则演示会卡在"建议生成成功但套用失败"）；
 * 2. 模型输出带代码围栏/前后废话时能抠出 JSON，但**只宽容这一种**；
 * 3. 结构不对的 ops 在 llm 层就被拒（不把脏数据交给路由层去补救）；
 * 4. 上游返回的合法 JSON 走通 live 路径——用注入的假 fetch，不联网。
 */

import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";
import { formSchema } from "@intentform/schema";
import { checkFixtures } from "./check-fixtures.ts";
import type { FetchLike } from "./provider.ts";
import { resolveLlmRuntimeConfig } from "./config.ts";
import {
  PATCH_PROMPT_VERSION,
  applySuggestedOps,
  buildPatchMessages,
  buildPatchSystemPrompt,
  describeForm,
  describeItem,
  extractOpsJson,
  mockPatchOps,
  parseOpsPayload,
  patchReplayRequirement,
  suggestPatch,
} from "./patch-suggest.ts";

const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

async function makeTempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "intentform-patch-replay-"));
  tempDirs.push(dir);
  return dir;
}

function sampleSchema(): ReturnType<typeof formSchema.parse> {
  // 用最小但**完整合法**的 quiz：单选题要够两个选项（LIMITS.optionsMin = 2），
  // meta 必须带 version / kind / title / objectives（objectives 可以是空数组）。
  return formSchema.parse({
    meta: { version: 1, kind: "quiz", title: "小测：分数加减", objectives: [], totalScore: 15 },
    items: [
      {
        type: "single",
        id: "q_one",
        title: "1/2 + 1/3 = ?",
        score: 5,
        options: [
          { id: "a", text: "5/6" },
          { id: "b", text: "2/5" },
        ],
        answer: "a",
      },
      { type: "short", id: "q_two", title: "说说你的思路", score: 10 },
    ],
  });
}

const liveConfig = resolveLlmRuntimeConfig(
  "live",
  { LLM_API_KEY: "sk-test-not-a-real-key" },
  {},
);

/** 把若干 SSE data 行拼成一个假的 fetch：内容即 `choices[0].delta.content`。 */
function fakeFetch(content: string): FetchLike {
  const chunks = [content.slice(0, 8), content.slice(8)];
  const body = chunks
    .map((piece) => `data: ${JSON.stringify({ choices: [{ delta: { content: piece } }] })}\n\n`)
    .join("") + "data: [DONE]\n\n";
  return async () =>
    new Response(body, {
      status: 200,
      headers: { "content-type": "text/event-stream" },
    });
}

describe("mock 的 ops", () => {
  it("单题建议只调整作答提示，不把执行模式或调试文字写入题目和解析", () => {
    const ops = mockPatchOps(sampleSchema(), "q_two");
    expect(ops).toEqual([{ op: "setStem", itemId: "q_two", title: "请按题意作答。说说你的思路" }]);
  });

  it("能原样应用，且差异非空", () => {
    const schema = sampleSchema();
    const ops = mockPatchOps(schema);
    expect(ops.length).toBeGreaterThan(0);
    const changes = applySuggestedOps(schema, ops);
    expect(changes.length).toBeGreaterThanOrEqual(ops.length);
  });

  it("不改 id、不改题型——只动题干与分值", () => {
    const schema = sampleSchema();
    for (const op of mockPatchOps(schema)) {
      expect(["setStem", "setScore"]).toContain(op.op);
    }
  });

  it("单题模式只产目标题的 op（mock 也能走通作用域链路）", () => {
    const ops = mockPatchOps(sampleSchema(), "q_two");
    expect(ops.length).toBeGreaterThan(0);
    for (const op of ops) {
      expect(op.op === "addItem" ? "" : op.itemId).toBe("q_two");
    }
    const changes = applySuggestedOps(sampleSchema(), ops, "q_two");
    expect(changes.every((change) => change.where.startsWith("第 2 题"))).toBe(true);
  });

  it("目标题不存在时返回空 op，不凭空造一道题", () => {
    expect(mockPatchOps(sampleSchema(), "q_nope")).toEqual([]);
  });
});

describe("extractOpsJson", () => {
  it("剥掉 ```json 围栏", () => {
    const parsed = extractOpsJson('```json\n{"ops":[]}\n```') as { ops: unknown[] };
    expect(parsed.ops).toEqual([]);
  });

  it("抠出夹在客套话里的对象", () => {
    const parsed = extractOpsJson('好的，改动如下：{"ops":[{"op":"setScore","itemId":"q_one","score":8}]} 请确认') as {
      ops: unknown[];
    };
    expect(parsed.ops).toHaveLength(1);
  });

  it("没有花括号 → llm_invalid_output", () => {
    expect(() => extractOpsJson("我建议你改一下分值")).toThrowError(/没有输出 JSON/);
  });

  it("JSON 坏掉 → llm_invalid_output", () => {
    expect(() => extractOpsJson('{"ops":[}')).toThrowError(/解析失败/);
  });
});

describe("parseOpsPayload", () => {
  it("缺 ops 字段 → 报错（而不是当成空改动）", () => {
    expect(() => parseOpsPayload({ changes: [] })).toThrowError(/没有 ops/);
  });

  it("op 名不在十种之内 → 报错", () => {
    expect(() => parseOpsPayload({ ops: [{ op: "renameForm", title: "x" }] })).toThrowError(/不合法/);
  });

  it("P18 的四种新 op 是合法 JSON 形状", () => {
    const ops = parseOpsPayload({
      ops: [
        { op: "setAnswer", itemId: "q_one", answer: { type: "single", answer: "b" } },
        { op: "setExplanation", itemId: "q_one", explanation: "因为通分" },
        { op: "setRequired", itemId: "q_one", required: false },
        { op: "setMeta", itemId: "q_one", bloom: "apply", knowledgePoint: null },
      ],
    });
    expect(ops).toHaveLength(4);
  });

  it("合法 ops 原样返回", () => {
    const ops = parseOpsPayload({ ops: [{ op: "setScore", itemId: "q_one", score: 8 }] });
    expect(ops).toHaveLength(1);
  });
});

describe("describeForm", () => {
  it("把 id / 题型 / 题干 / 分值 / 选项 id 都写进去（模型据此选 itemId）", () => {
    const text = describeForm(sampleSchema());
    expect(text).toContain("id=q_one");
    expect(text).toContain("type=short");
    expect(text).toContain("score=10");
    expect(text).toContain("options=a");
    expect(text).toContain("满分：15");
  });
});

describe("单题作用域（P18）", () => {
  it("提示词升到 patch.v2，四种新 op 的完整形状都在", () => {
    expect(PATCH_PROMPT_VERSION).toBe("patch.v2");
    const prompt = buildPatchSystemPrompt();
    for (const op of ["setAnswer", "setExplanation", "setRequired", "setMeta"]) {
      expect(prompt).toContain(`"${op}"`);
    }
  });

  it("describeItem 给全目标题：题干、选项文字、答案、解析、其它题只留一行", () => {
    const schema = sampleSchema();
    const target = schema.items[0];
    if (target === undefined) throw new Error("sample schema 缺第一题");
    const text = describeItem(schema, target);
    expect(text).toContain("目标题（唯一可改）");
    expect(text).toContain("id=q_one");
    expect(text).toContain("a:5/6");
    expect(text).toContain("answer=a");
    expect(text).toContain("本卷其它题（只读，不可改）：#1 short「说说你的思路」");
  });

  it("单题消息带硬约束 SCOPE，整表消息不带", () => {
    const single = buildPatchMessages(sampleSchema(), "改简单点", "q_two");
    const user = single[1]?.content ?? "";
    expect(user).toContain("SCOPE: 只允许修改 id=q_two");
    expect(user).toContain("目标题（唯一可改）");

    const whole = buildPatchMessages(sampleSchema(), "改简单点");
    expect(whole[1]?.content ?? "").not.toContain("SCOPE:");
    expect(whole[1]?.content ?? "").toContain("卷名：");
  });

  it("模型跨题 → applySuggestedOps 抛 llm_invalid_output（不静默过滤）", () => {
    expect(() =>
      applySuggestedOps(
        sampleSchema(),
        [{ op: "setStem", itemId: "q_two", title: "改到别的题" }],
        "q_one",
      ),
    ).toThrowError(/目标题之外/);
  });

  it("模型给结构性 op → 单题作用域拒绝", () => {
    expect(() =>
      applySuggestedOps(
        sampleSchema(),
        [{ op: "removeItem", itemId: "q_one" }],
        "q_one",
      ),
    ).toThrowError(/目标题之外/);
  });
});

describe("suggestPatch", () => {
  it("mock 模式不碰上游", async () => {
    const result = await suggestPatch({
      config: resolveLlmRuntimeConfig("mock", {}, {}),
      schema: sampleSchema(),
      instruction: "改一下",
    });
    expect(result.source).toBe("mock");
    expect(result.ops.length).toBeGreaterThan(0);
  });

  it("replay 模式明确报缺录像", async () => {
    await expect(
      suggestPatch({
        config: resolveLlmRuntimeConfig("replay", {}, {}),
        schema: sampleSchema(),
        instruction: "改一下",
      }),
    ).rejects.toThrowError(/回放/);
  });

  it("live 模式：合法 JSON 走通并算出差异（假 fetch，不联网）", async () => {
    const result = await suggestPatch({
      config: liveConfig,
      schema: sampleSchema(),
      instruction: "把第一题分值改成 8",
      fetchImpl: fakeFetch('{"ops":[{"op":"setScore","itemId":"q_one","score":8}]}'),
    });
    expect(result.source).toBe("live");
    expect(result.ops).toHaveLength(1);
    expect(result.changes.length).toBeGreaterThan(0);
  });

  it("live 模式：ops 引用了不存在的 itemId → 在 llm 层就拒", async () => {
    await expect(
      suggestPatch({
        config: liveConfig,
        schema: sampleSchema(),
        instruction: "改第九题",
        fetchImpl: fakeFetch('{"ops":[{"op":"setScore","itemId":"nope","score":8}]}'),
      }),
    ).rejects.toThrowError(/没法应用/);
  });

  it("patchReplayRequirement 与 buildPatchMessages 用户消息逐字一致，并区分整表与单题", () => {
    const schema = sampleSchema();
    const wholeMessages = buildPatchMessages(schema, "把第一题分值改成 8");
    expect(patchReplayRequirement(schema, "把第一题分值改成 8")).toBe(wholeMessages[1]?.content);

    const itemMessages = buildPatchMessages(schema, "改一下解析", "q_one");
    expect(patchReplayRequirement(schema, "改一下解析", "q_one")).toBe(itemMessages[1]?.content);
    expect(patchReplayRequirement(schema, "改一下解析", "q_one")).not.toBe(
      patchReplayRequirement(schema, "改一下解析"),
    );
  });

  it("record → replay 闭环（整表与 targetItemId 单题模式，无 Key 断网命中并算出一致 ops/changes）", async () => {
    const fixtureDir = await makeTempDir();
    const schema = sampleSchema();
    const recordConfig = resolveLlmRuntimeConfig(
      "record",
      { LLM_API_KEY: "sk-test-not-a-real-key" },
      { fixtureDir },
    );
    const replayConfig = resolveLlmRuntimeConfig(
      "replay",
      { LLM_REPLAY_SPEED: "instant" },
      { fixtureDir },
    );
    expect(replayConfig.apiKey).toBeNull();

    // 1. 整表模式：record 落盘 → replay 离线命中
    const wholeRecorded = await suggestPatch({
      config: recordConfig,
      schema,
      instruction: "把第一题分值改成 8 分",
      fetchImpl: fakeFetch('{"ops":[{"op":"setScore","itemId":"q_one","score":8}]}'),
    });
    expect(wholeRecorded.source).toBe("record");
    expect(wholeRecorded.ops).toEqual([{ op: "setScore", itemId: "q_one", score: 8 }]);

    const wholeReplayed = await suggestPatch({
      config: replayConfig,
      schema,
      instruction: "把第一题分值改成 8 分",
    });
    expect(wholeReplayed.source).toBe("replay");
    expect(wholeReplayed.ops).toEqual(wholeRecorded.ops);
    expect(wholeReplayed.changes).toEqual(wholeRecorded.changes);

    // 2. 单题模式：targetItemId 进入回放键，与整表录像互不串台
    const itemRecorded = await suggestPatch({
      config: recordConfig,
      schema,
      targetItemId: "q_one",
      instruction: "补充通分步骤解析",
      fetchImpl: fakeFetch(
        '{"ops":[{"op":"setExplanation","itemId":"q_one","explanation":"先通分为 3/6 + 2/6 = 5/6"}]}',
      ),
    });
    expect(itemRecorded.source).toBe("record");

    const itemReplayed = await suggestPatch({
      config: replayConfig,
      schema,
      targetItemId: "q_one",
      instruction: "补充通分步骤解析",
    });
    expect(itemReplayed.source).toBe("replay");
    expect(itemReplayed.ops).toEqual(itemRecorded.ops);
    expect(itemReplayed.changes).toEqual(itemRecorded.changes);

    // 3. 不同指令/作用域仍显式报错（不串读既有录像）
    await expect(
      suggestPatch({
        config: replayConfig,
        schema,
        targetItemId: "q_two",
        instruction: "补充通分步骤解析",
      }),
    ).rejects.toThrowError(/回放/);

    // 4. 录出的 patch.v2 fixture 能通过 checkFixtures 校验
    const report = await checkFixtures(fixtureDir);
    expect(report.ok, report.problems.join("\n")).toBe(true);
    expect(report.fixtures).toHaveLength(2);
  });
});
