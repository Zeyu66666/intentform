import { createLiveSource } from "./sources.ts";
import { buildChatRequestBody } from "./provider.ts";
import { describe, expect, it } from "vitest";

import type { BlueprintItemSpec, FormBlueprint, SseEventBody } from "@intentform/schema";

import { resolveLlmRuntimeConfig } from "./config.ts";
import { LlmError } from "./errors.ts";
import { generateForm, type GenerateOptions } from "./generate.ts";
import type { DeltaSource, SourceDelta, StreamInput } from "./sources.ts";

const LIVE_CONFIG = resolveLlmRuntimeConfig(
  "live",
  { LLM_API_KEY: "test-key-not-a-real-secret" }, // secret-scan:allow 单测假 Key
  {},
);
const MOCK_CONFIG = resolveLlmRuntimeConfig("mock", {}, {});

function singleLine(number: number, id?: string): string {
  return JSON.stringify({
    type: "single",
    id: id ?? `q${String(number).padStart(2, "0")}`,
    title: `第 ${String(number)} 题：计算 ${String(number + 1)} - 1`,
    required: true,
    score: 5,
    bloom: "remember",
    knowledgePoint: "kp_usage",
    options: [
      { id: "a", text: String(number) },
      { id: "b", text: String(number + 1) },
    ],
    explanation: `计算得 ${String(number)}，故选 a。`,
    answer: "a",
  });
}

function makeBlueprint(): FormBlueprint {
  const items: BlueprintItemSpec[] = Array.from({ length: 8 }, (_, index) => {
    const number = index + 1;
    return {
      number,
      section: number <= 4 ? 1 : 2,
      score: 5,
      type: "single",
      knowledgePoint: "kp_usage",
      difficulty: "basic",
      action: `计算 ${String(number + 1)} 减 1 的值`,
    };
  });
  return {
    title: "用量专项测试卷",
    kind: "quiz",
    sections: [
      { title: "一、基础计算", count: 4 },
      { title: "二、基础计算", count: 4 },
    ],
    totalCount: 8,
    typeMix: { single: 8 },
    totalScore: 40,
    knowledgePoints: [{ id: "kp_usage", name: "基础计算" }],
    difficultyMix: { basic: 8 },
    items,
  };
}

function batchSpecs(input: StreamInput): readonly BlueprintItemSpec[] {
  const user = input.messages?.find((message) => message.role === "user")?.content ?? "";
  const matched = /<<<BATCH_SPECS\n([\s\S]*?)\nBATCH_SPECS>>>/u.exec(user);
  if (matched === null) return [];
  return JSON.parse(matched[1] ?? "[]") as BlueprintItemSpec[];
}

async function collectBodies(
  deps: Parameters<typeof generateForm>[0],
  options: GenerateOptions,
): Promise<SseEventBody[]> {
  const bodies: SseEventBody[] = [];
  for await (const body of generateForm(deps, options)) bodies.push(body);
  return bodies;
}

function findUsage(bodies: readonly SseEventBody[]): Extract<SseEventBody, { type: "usage" }> {
  const usage = bodies.find((body) => body.type === "usage");
  if (usage === undefined || usage.type !== "usage") throw new Error("missing usage event");
  return usage;
}

describe("generateForm · usage 单流", () => {
  it("同一请求多个 usage 只取最后一个有效值，非法 usage 不覆盖，明细不加到总量", async () => {
    const source: DeltaSource = {
      label: "mock",
      async *stream(): AsyncGenerator<SourceDelta, void, undefined> {
        yield { kind: "content", delta: `${singleLine(1, "q_usage_1")}\n`, tMs: 1 };
        yield {
          kind: "usage",
          usage: { promptTokens: 10, completionTokens: 5, reasoningTokens: 2, cachedTokens: 1 },
          tMs: 2,
        };
        yield {
          kind: "usage",
          usage: { promptTokens: 30, completionTokens: 15, reasoningTokens: 6, cachedTokens: 4 },
          tMs: 3,
        };
        yield { kind: "usage", usage: { promptTokens: -1, completionTokens: 99 }, tMs: 4 };
        yield { kind: "usage", usage: { promptTokens: Number.NaN, completionTokens: 99 }, tMs: 5 };
      },
    };
    const bodies = await collectBodies(
      { config: MOCK_CONFIG, source },
      { requirement: "用量单流测试" },
    );
    expect(bodies.at(-1)).toMatchObject({ type: "done", stats: { fields: 1, errors: 0 } });
    expect(findUsage(bodies)).toEqual({
      type: "usage",
      promptTokens: 30,
      completionTokens: 15,
      reasoningTokens: 6,
      cachedTokens: 4,
      calls: 1,
      reportedCalls: 1,
      estimated: false,
      ms: expect.any(Number),
    });
  });

  it("单流全缺失：落回估算并标记 estimated=true、reportedCalls=0，不伪造明细", async () => {
    const source: DeltaSource = {
      label: "mock",
      async *stream(): AsyncGenerator<SourceDelta, void, undefined> {
        yield { kind: "content", delta: `${singleLine(2, "q_usage_2")}\n`, tMs: 1 };
      },
    };
    const bodies = await collectBodies(
      { config: MOCK_CONFIG, source },
      { requirement: "用量全缺失测试" },
    );
    expect(bodies.at(-1)).toMatchObject({ type: "done" });
    const usage = findUsage(bodies);
    expect(usage).toMatchObject({ calls: 1, reportedCalls: 0, estimated: true });
    expect(usage.promptTokens).toBeGreaterThan(0);
    expect(usage.completionTokens).toBeGreaterThan(0);
    expect("reasoningTokens" in usage).toBe(false);
    expect("cachedTokens" in usage).toBe(false);
  });
});

describe("generateForm · usage 并行与重试", () => {
  it("逐次请求计数，单请求只取最后有效 usage；缺报不补齐、残缺明细不返回", async () => {
    const attempts = new Map<number, number>();
    let totalCalls = 0;
    const source: DeltaSource = {
      label: "live",
      async *stream(input: StreamInput): AsyncGenerator<SourceDelta, void, undefined> {
        totalCalls += 1;
        const specs = batchSpecs(input);
        const batchKey = (specs[0]?.number ?? 0) <= 4 ? 1 : 5;
        const attempt = (attempts.get(batchKey) ?? 0) + 1;
        attempts.set(batchKey, attempt);

        if (batchKey === 1) {
          for (const spec of specs) {
            yield { kind: "content", delta: `${singleLine(spec.number)}\n`, tMs: 1 };
          }
          yield {
            kind: "usage",
            usage: { promptTokens: 50, completionTokens: 20, reasoningTokens: 8, cachedTokens: 3 },
            tMs: 2,
          };
          yield {
            kind: "usage",
            usage: { promptTokens: 120, completionTokens: 50, reasoningTokens: 15, cachedTokens: 6 },
            tMs: 3,
          };
          yield { kind: "usage", usage: { promptTokens: -9, completionTokens: 999 }, tMs: 4 };
          return;
        }
        if (attempt === 1) {
          for (const spec of specs.filter((item) => item.number <= 7)) {
            yield { kind: "content", delta: `${singleLine(spec.number)}\n`, tMs: 1 };
          }
          yield {
            kind: "usage",
            usage: { promptTokens: 200, completionTokens: 80, reasoningTokens: 25 },
            tMs: 2,
          };
          throw new LlmError("llm_upstream", "模拟断流");
        }
        for (const spec of specs) {
          yield { kind: "content", delta: `${singleLine(spec.number)}\n`, tMs: 1 };
        }
      },
    };
    const bodies = await collectBodies(
      { config: LIVE_CONFIG, source },
      { requirement: "用量并行重试测试", blueprint: makeBlueprint() },
    );
    expect(totalCalls).toBe(3);
    expect(attempts.get(1)).toBe(1);
    expect(attempts.get(5)).toBe(2);
    expect(bodies.at(-1)).toMatchObject({ type: "done" });
    const usage = findUsage(bodies);
    expect(usage).toEqual({
      type: "usage",
      promptTokens: 320,
      completionTokens: 130,
      reasoningTokens: 40,
      calls: 3,
      reportedCalls: 2,
      estimated: false,
      ms: expect.any(Number),
    });
    expect("cachedTokens" in usage).toBe(false);
  });

  it("并行全部回报：calls=reportedCalls，明细跨请求合计且不进入总量", async () => {
    const source: DeltaSource = {
      label: "live",
      async *stream(input: StreamInput): AsyncGenerator<SourceDelta, void, undefined> {
        const specs = batchSpecs(input);
        const firstNumber = specs[0]?.number ?? 0;
        for (const spec of specs) {
          yield { kind: "content", delta: `${singleLine(spec.number)}\n`, tMs: 1 };
        }
        if (firstNumber <= 4) {
          yield {
            kind: "usage",
            usage: { promptTokens: 100, completionTokens: 40, reasoningTokens: 10, cachedTokens: 5 },
            tMs: 2,
          };
        } else {
          yield {
            kind: "usage",
            usage: { promptTokens: 200, completionTokens: 80, reasoningTokens: 20, cachedTokens: 7 },
            tMs: 2,
          };
        }
      },
    };
    const bodies = await collectBodies(
      { config: LIVE_CONFIG, source },
      { requirement: "用量并行完整测试", blueprint: makeBlueprint() },
    );
    expect(bodies.at(-1)).toMatchObject({ type: "done" });
    expect(findUsage(bodies)).toEqual({
      type: "usage",
      promptTokens: 300,
      completionTokens: 120,
      reasoningTokens: 30,
      cachedTokens: 12,
      calls: 2,
      reportedCalls: 2,
      estimated: false,
      ms: expect.any(Number),
    });
  });

  it("并行全缺失：calls 记录实际请求次数，reportedCalls=0 且 estimated=true", async () => {
    const source: DeltaSource = {
      label: "live",
      async *stream(input: StreamInput): AsyncGenerator<SourceDelta, void, undefined> {
        for (const spec of batchSpecs(input)) {
          yield { kind: "content", delta: `${singleLine(spec.number)}\n`, tMs: 1 };
        }
      },
    };
    const bodies = await collectBodies(
      { config: LIVE_CONFIG, source },
      { requirement: "用量并行全缺失测试", blueprint: makeBlueprint() },
    );
    expect(bodies.at(-1)).toMatchObject({ type: "done" });
    const usage = findUsage(bodies);
    expect(usage).toMatchObject({ calls: 2, reportedCalls: 0, estimated: true });
    expect(usage.promptTokens).toBeGreaterThan(0);
    expect(usage.completionTokens).toBeGreaterThan(0);
    expect("reasoningTokens" in usage).toBe(false);
    expect("cachedTokens" in usage).toBe(false);
  });
});
describe("单流出题的首轮和结构修复共用上限", () => {
  async function run(label: DeltaSource["label"], limit: number, report = true) {
    const broken = { id: "q02", type: "fill", title: "计算 2+2", bloom: "apply", knowledgePoint: "kp_usage" };
    const calls: number[] = [];
    const source: DeltaSource = {
      label,
      async *stream() {
        calls.push(0);
        yield { kind: "content", delta: singleLine(1) + "\n" + JSON.stringify(broken) + "\n", tMs: 1 };
        if (report) yield { kind: "usage", usage: { promptTokens: 20, completionTokens: 30 }, tMs: 2 };
      },
    };
    const events = await collectBodies({
      config: { ...LIVE_CONFIG, mode: label, generationCallLimit: limit }, source,
      repair: async req => {
        calls.push(req.round);
        if (report) req.onUsage?.({ promptTokens: 4, completionTokens: 5 });
        return [JSON.stringify({ ...broken, score: 5, ...(req.round === 2 ? { answer: ["4"] } : {}) })];
      },
    }, { requirement: "数学测验", kind: "quiz" });
    return { events, calls };
  }

  for (const mode of ["live", "record"] as const) {
    it.each([1, 2])(`${mode} 上限 %i 次时保留题目、报告用量且不把残卷标为成功`, async limit => {
      const { events, calls } = await run(mode, limit);
      expect(calls).toEqual([0, 1].slice(0, limit));
      expect(events.filter(e => e.type === "field")).toMatchObject([{ node: { id: "q01" } }]);
      expect(findUsage(events)).toMatchObject({ calls: limit, reportedCalls: limit });
      expect(events.at(-1)).toMatchObject({ type: "error", code: "llm_invalid_output", message: expect.stringContaining("上限") });
      expect(events.some(e => e.type === "done")).toBe(false);
    });
    it(`${mode} 无用量回执也计入请求上限`, async () => {
      const { events, calls } = await run(mode, 2, false);
      expect(calls).toEqual([0, 1]);
      expect(findUsage(events)).toMatchObject({ calls: 2, reportedCalls: 0, estimated: true });
    });
    it(`${mode} 恰好用完 3 次修完两处错误仍成功`, async () => {
      const { events, calls } = await run(mode, 3);
      expect(calls).toEqual([0, 1, 2]);
      expect(findUsage(events)).toMatchObject({ calls: 3, promptTokens: 28, completionTokens: 40 });
      expect(events.at(-1)).toMatchObject({ type: "done", stats: { fields: 2, errors: 0 } });
    });
  }
  it.each(["mock", "replay"] as const)("%s 不受付费上限影响", async mode => {
    const { events, calls } = await run(mode, 1);
    expect(calls).toEqual([0, 1, 2]);
    expect(events.at(-1)?.type).toBe("done");
  });
});

describe("分批预算在发出请求前生效",()=>{
  async function simulate(limit:number,broken:boolean){
    const inputs:StreamInput[]=[];
    let repairs=0;
    const source:DeltaSource={
      label:"live",
      async *stream(input){
        inputs.push(input);
        for(const spec of batchSpecs(input)){
          const line=broken && spec.number===2 ? '{"id":"q02","type":"single"}' : singleLine(spec.number);
          yield {kind:"content",delta:line+"\n",tMs:1};
        }
        yield {kind:"usage",usage:{promptTokens:50,completionTokens:80},tMs:2};
      }
    };
    const events=await collectBodies({
      config:{...LIVE_CONFIG,reasoningEffort:"medium",generationCallLimit:limit},source,
      repair:async req=>{
        repairs++;
        req.onUsage?.({promptTokens:20,completionTokens:40});
        return [singleLine(2)];
      }
    },{requirement:"预算验证",blueprint:makeBlueprint()});
    return {inputs,events,repairs};
  }
  it("首轮预算不足时零请求",async()=>{
    const {inputs,events}=await simulate(1,false);
    expect(inputs).toHaveLength(0);
    expect(events.at(-1)).toMatchObject({type:"error",code:"llm_config"});
  });
  it("基础首轮降档、仅对缺题恢复推理，修复也记账",async()=>{
    const {inputs,events,repairs}=await simulate(4,true);
    expect(inputs.map(i=>i.reasoningEffort)).toEqual(["low","low","medium"]);
    expect(inputs[0]?.messages?.[0]?.content).toContain("压缩解析");
    expect(batchSpecs(inputs[2]!).map(s=>s.number)).toEqual([2]);
    expect(repairs).toBe(1);
    expect(findUsage(events)).toMatchObject({calls:4,reportedCalls:4,promptTokens:170,completionTokens:280});
    expect(events.at(-1)?.type).toBe("done");
  });
  it.each([2,3])("上限 %i 不会被重试或修复绕过，残卷仍报告用量",async limit=>{
    const {inputs,events,repairs}=await simulate(limit,true);
    expect(inputs).toHaveLength(limit);
    expect(repairs).toBe(0);
    expect(findUsage(events)).toMatchObject({calls:limit,reportedCalls:limit});
    expect(events.at(-1)).toMatchObject({type:"error",message:expect.stringContaining("上限")});
  });
});

it("快速档仅对官方 Flash 的基础批关闭思考，截断后的用量计入且只补缺题", async () => {
  const config = { ...LIVE_CONFIG, model:"deepseek-flash", costMode:"quick" as const,
    baseUrl:"https://api.deepseek.com/v1", reasoningEffort:"medium" as const };
  type Body = { messages: NonNullable<StreamInput["messages"]>; reasoning_effort?:string; thinking?:unknown };
  const bodies: Body[] = [];
  const numbers = (body:Body) => batchSpecs({messages:body.messages,requirement:"测验",startedAt:0}).map(e=>e.number);
  const source = createLiveSource(config,{fetchImpl:async (_url,init) => {
    const body = JSON.parse(init.body) as Body;
    bodies.push(body);
    const ids = numbers(body);
    const truncate = ids.includes(1);
    const content = (truncate ? ids.slice(0,1) : ids).map(id=>singleLine(id)+"\n").join("");
    const frames = [
      {choices:[{delta:{content}}]},
      ...(truncate ? [{choices:[{finish_reason:"length",delta:{}}]}] : []),
      {choices:[],usage:{prompt_tokens:10,completion_tokens:truncate ? 16384 : 20}},
    ];
    return new Response(frames.map(f=>"data: "+JSON.stringify(f)+"\n\n").join("")+"data: [DONE]\n\n",
      {headers:{"content-type":"text/event-stream"}});
  }});
  const events = await collectBodies({config,source,repair:async()=>[]},
    {kind:"quiz",blueprint:makeBlueprint(),requirement:"测验",verifyAnswers:false});
  expect(events.at(-1)?.type).toBe("done");
  expect(bodies.map(numbers)).toEqual([[1,2,3,4],[5,6,7,8],[2,3,4]]);
  for (const body of bodies.slice(0,2)) {
    expect(body.thinking).toEqual({type:"disabled"});
    expect(body.reasoning_effort).toBeUndefined();
  }
  expect(bodies[2]?.reasoning_effort).toBe("low");
  expect(bodies[2]?.thinking).toBeUndefined();
  expect(bodies[2]?.messages[0]?.content).toContain("上次输出被长度截断");
  expect(findUsage(events)).toMatchObject({calls:3,reportedCalls:3,promptTokens:30,completionTokens:16424});
});

it("不向代理、非 HTTPS 或其他模型发送 thinking 字段", () => {
  const config = {...LIVE_CONFIG, model:"deepseek-flash",reasoningEffort:"low" as const,disableThinking:true};
  for (const override of [{model:"deepseek-chat"},{baseUrl:"http://api.deepseek.com"},
    {baseUrl:"https://api.deepseek.com.example.com/v1"},{baseUrl:"https://api.deepseek.com/proxy"}]) {
    const body = buildChatRequestBody({...config,...override},[]);
    expect(body["thinking"]).toBeUndefined();
    expect(body["reasoning_effort"]).toBe("low");
  }
});

it("v14 在线短卷仅在逐题规格完整且无风险时降档", async () => {
  const config = { ...LIVE_CONFIG, reasoningEffort:"high" as const, costMode:"standard" as const };
  const base = makeBlueprint();
  const blueprint: FormBlueprint = { ...base, sections:[{title:"计算",count:2}], totalCount:2,
    totalScore:10, typeMix:{single:2}, difficultyMix:{basic:2}, items:base.items!.slice(0,2) };
  for (const [requirement, expected] of [["基础计算","low"], ["请根据下图计算","high"]]) {
    const sent: StreamInput[]=[];
    const source: DeltaSource = { label:"live", async *stream(input) {
      sent.push(input);
      yield {kind:"content",delta:singleLine(1)+"\n"+singleLine(2)+"\n",tMs:1};
    }};
    const events=await collectBodies({config,source,repair:async()=>[]},
      {kind:"quiz",blueprint,requirement:requirement!,verifyAnswers:false});
    expect(events.at(-1)?.type).toBe("done");
    expect(sent).toHaveLength(1);
    expect(sent[0]?.reasoningEffort ?? config.reasoningEffort).toBe(expected);
    if(expected==="low") expect(sent[0]?.messages?.[0]?.content).toContain("必要验算");
  }
});
