/**
 * 四种生成来源：`live` / `record` / `replay` / `mock`，统一成同一个 `DeltaSource`。
 *
 * 这样做的理由只有一个：**下游（generate.ts）不知道也不允许知道当前是哪种模式**。
 * 否则「回放路径少校验一次」「mock 少发一个 usage」这类分叉会不断长出来，而它们
 * 正是评审最容易抓到的「演示走的路和文档写的不一样」。
 *
 * 唯一必须区分的差异是**持久化**：只有 `record` 往 `fixtures/replays/` 写文件。
 */

import { REPLAY_MISS_HINT, createFixtureMeta, tryReadFixture, writeFixture } from "./fixtures.ts";
import type { FixtureChunk, LoadedFixture, WriteFixtureResult } from "./fixtures.ts";
import { LlmError } from "./errors.ts";
import { LEGACY_PROMPT_VERSIONS, replayPromptVersions } from "./config.ts";
import type { LlmRuntimeConfig, ReplaySpeed } from "./config.ts";
import type { FetchLike, ProviderConfig, TokenUsage } from "./provider.ts";
import { streamChatCompletion } from "./provider.ts";
import { buildMessages, hasItemSpecSupport } from "./prompt.ts";
import type { ChatMessage } from "./provider.ts";
import { blueprintFingerprint, replayKey } from "./replay-key.ts";
import { SCHEMA_VERSION, parseBlueprint, type FormBlueprint } from "@intentform/schema";

export type SourceLabel = "live" | "record" | "replay" | "mock";

export interface ContentDelta {
  readonly kind: "content";
  readonly delta: string;
  /** 相对本次生成开始的毫秒数。 */
  readonly tMs: number;
}

export interface UsageDelta {
  readonly kind: "usage";
  readonly usage: TokenUsage;
  readonly tMs: number;
}

export interface MetaDelta {
  readonly kind: "meta";
  /** 本次流实际命中的提示词版本（replay 兼容旧录像时可能不同于当前版本）。 */
  readonly promptVersion: string;
  /** 当旧录像按未绑定蓝图指纹的兼容键命中时为 true。 */
  readonly legacyUnblueprinted?: boolean;
  readonly tMs: number;
}

export type SourceDelta = ContentDelta | UsageDelta | MetaDelta;

export interface StreamInput {
  readonly maxTokens?: number;
  readonly disableThinking?: boolean;
  readonly reasoningEffort?: LlmRuntimeConfig["reasoningEffort"];
  readonly requirement: string;
  readonly signal?: AbortSignal;
  /** 本次生成开始的时间戳（`clock()`），用于算 `tMs`。 */
  readonly startedAt: number;
  /**
   * 覆写 prompt 版本（省赛 R-06 的蓝图链路用 `plan.v5`）。
   * 它进回放键，所以蓝图与生成是**两个独立的键**，互不覆盖。
   */
  readonly promptVersion?: string;
  /** 已确认的蓝图：只对生成提示有效，会作为硬约束块进用户消息。 */
  readonly blueprint?: FormBlueprint;
  /** 教师选择的表单类型；省略时由需求文本推断。 */
  readonly kind?: "quiz" | "survey";
  /** 完全覆写消息（蓝图链路用自己的提示词）；缺省按需求 + 版本 + 蓝图组装。 */
  readonly messages?: readonly ChatMessage[];
  /** 参考卷原文（只有规划链路会带）；进回放键，避免带参考与不带参考命中同一录像。 */
  readonly reference?: string | undefined;
  /** P45 答案独立核对开关：仅 mock 模式用来追加 1 道可复现的核对争议题，不进回放键。 */
  readonly verifyAnswers?: boolean;
}

export interface DeltaSource {
  readonly label: SourceLabel;
  stream(input: StreamInput): AsyncGenerator<SourceDelta, void, undefined>;
}

export type Clock = () => number;

/** 可被 `AbortSignal` 打断的 sleep。信号已中止时立刻抛 `llm_cancelled`。 */
function sleep(ms: number, signal: AbortSignal | undefined, clock: Clock): Promise<void> {
  if (ms <= 0) {
    if (signal?.aborted === true) {
      return Promise.reject(new LlmError("llm_cancelled", "生成已被取消", { detail: "aborted in sleep" }));
    }
    return Promise.resolve();
  }
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = (): void => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      reject(new LlmError("llm_cancelled", "生成已被取消", { detail: "aborted in sleep" }));
    };
    if (signal?.aborted === true) {
      onAbort();
      return;
    }
    signal?.addEventListener("abort", onAbort, { once: true });
    void clock;
  });
}

function providerConfigOf(config: LlmRuntimeConfig, fetchImpl: FetchLike | undefined): ProviderConfig {
  if (config.apiKey === null) {
    throw new LlmError("llm_config", `${config.mode} 模式需要 LLM_API_KEY`, {
      detail: "apiKey is null",
    });
  }
  return {
    baseUrl: config.baseUrl,
    apiKey: config.apiKey,
    model: config.model,
    timeoutMs: config.timeoutMs,
    idleTimeoutMs: config.idleTimeoutMs,
    maxTokens: config.maxTokens,
    reasoningEffort: config.reasoningEffort,
    seed: config.seed,
    ...(fetchImpl === undefined ? {} : { fetchImpl }),
  };
}

export interface LiveSourceOptions {
  readonly fetchImpl?: FetchLike;
  readonly clock?: Clock;
}

/** `live`：真实上游，逐块转发，什么都不落盘。 */
export function createLiveSource(
  config: LlmRuntimeConfig,
  options: LiveSourceOptions = {},
): DeltaSource {
  const clock = options.clock ?? Date.now;
  const providerConfig = providerConfigOf(config, options.fetchImpl);

  return {
    label: "live",
    async *stream(input: StreamInput): AsyncGenerator<SourceDelta, void, undefined> {
      const messages =
        input.messages ??
        buildMessages(
          input.requirement,
          input.promptVersion ?? config.promptVersion,
          input.blueprint,
        );
      const streamOptions = input.signal === undefined ? {} : { signal: input.signal };
      for await (const event of streamChatCompletion({
        ...providerConfig,
        maxTokens: Math.min(input.maxTokens ?? config.maxTokens, config.maxTokens),
        reasoningEffort: input.reasoningEffort ?? config.reasoningEffort,
        ...(input.disableThinking ? { disableThinking: true } : {}),
      }, messages, streamOptions)) {
        const tMs = Math.max(0, Math.round(clock() - input.startedAt));
        if (event.kind === "content") yield { kind: "content", delta: event.delta, tMs };
        else if (event.kind === "reasoning") {
          // 思考原文对外只发 `thinking`，由 generate.ts 决定发不发；这里先不透传，
          // 避免把 reasoning 混进 NDJSON 管线（它会破坏逐行 JSON 的前提）。
        } else yield { kind: "usage", usage: event.usage, tMs };
      }
    },
  };
}

export interface RecordSourceOptions extends LiveSourceOptions {
  readonly onRecorded?: (result: WriteFixtureResult) => void;
}

/**
 * `record`：真实上游 + 边转发边收集 chunk，流正常结束后落盘。
 *
 * 只在**正常结束**时写：中途断流/取消留下的半截 fixture 会被读侧判成损坏，
 * 不如根本不写。写盘失败不静默：抛 `internal`，让使用者知道「这次录制没留下证据」。
 */
export function createRecordSource(
  config: LlmRuntimeConfig,
  options: RecordSourceOptions = {},
): DeltaSource {
  const clock = options.clock ?? Date.now;
  const live = createLiveSource(config, options);

  return {
    label: "record",
    async *stream(input: StreamInput): AsyncGenerator<SourceDelta, void, undefined> {
      const promptVersion = input.promptVersion ?? config.promptVersion;
      const chunks: FixtureChunk[] = [];
      let usage: TokenUsage | null = null;
      let lastTMs = 0;

      for await (const delta of live.stream(input)) {
        if (delta.kind === "content") {
          const dt = Math.max(0, Math.round(delta.tMs) - Math.round(lastTMs));
          lastTMs = delta.tMs;
          chunks.push({ d: delta.delta, dt });
        } else if (delta.kind === "usage") {
          usage = delta.usage;
        }
        yield delta;
      }

      if (chunks.length === 0) {
        throw new LlmError("llm_invalid_output", "上游没有产生任何内容增量，未写入回放文件", {
          detail: "empty stream",
        });
      }

      const hash = replayKey({
        requirement: input.requirement,
        model: config.model,
        promptVersion,
        schemaVersion: SCHEMA_VERSION,
        reference: input.reference,
        blueprint: input.blueprint,
      });
      const meta = createFixtureMeta(chunks, {
        requirement: input.requirement,
        model: config.model,
        promptVersion,
        schemaVersion: SCHEMA_VERSION,
        reference: input.reference,
        blueprint: input.blueprint,
        upstream: config.upstreamLabel,
        recordedAt: new Date(clock()),
        usage,
      });
      const result = await writeFixture(config.fixtureDir, hash, chunks, meta);
      options.onRecorded?.(result);
    },
  };
}

const SPEED_FACTOR: Record<ReplaySpeed, number> = { "1x": 1, "2x": 0.5, instant: 0 };

export interface ReplaySourceOptions {
  readonly clock?: Clock;
}

/**
 * `replay`：读 fixture 重放。
 *
 * 未命中/损坏都由 `readFixture()` 抛 `LlmError`（码 `llm_config`，文案含
 * `REPLAY_MISS_HINT`）。**绝不降级成空流**——那会让前端显示一张空表单，
 * 而评委以为「模型生成了什么也没生成」。
 *
 * 版本兼容：先按当前提示词版本与蓝图指纹查；未命中再按 `LEGACY_PROMPT_VERSIONS`
 * 声明的旧版本只读命中。只有未带逐题规格且蓝图与旧 `plan.v3` 录像原样一致时，
 * 才允许只读兼容无蓝图指纹的旧生成录像；修改了蓝图或带 `items` 时绝不误用旧录像。
 * 实际命中版本通过单次流的 `MetaDelta` 传递，不在 `DeltaSource` 实例上写共享可变状态。
 */
async function matchesLegacyPlanBlueprint(
  fixtureDir: string,
  input: StreamInput,
  model: string,
): Promise<boolean> {
  if (input.blueprint === undefined) return false;
  const expectedFp = blueprintFingerprint(input.blueprint);
  // 只允许逐题规格出现前的 v3，不能随当前规划版本向后扩展。
  const planLegacyVersions = LEGACY_PROMPT_VERSIONS["plan.v4"] ?? [];
  for (const planVersion of planLegacyVersions) {
    const planHash = replayKey({
      requirement: input.requirement,
      model,
      promptVersion: planVersion,
      schemaVersion: SCHEMA_VERSION,
      reference: input.reference,
    });
    const planFixture = await tryReadFixture(fixtureDir, planHash);
    if (planFixture === null) continue;
    if (planFixture.meta.promptVersion !== planVersion) continue;
    const text = planFixture.chunks.map((chunk) => chunk.d).join("");
    const trimmed = text.trim();
    const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/iu.exec(trimmed);
    try {
      const raw = JSON.parse(fenced?.[1] ?? trimmed) as unknown;
      const parsed = parseBlueprint(raw);
      if (parsed.ok && blueprintFingerprint(parsed.blueprint) === expectedFp) {
        return true;
      }
    } catch {
      // 损坏的 plan 录像不视作匹配，防止掩盖异常或误用生成录像
    }
  }
  return false;
}

export function createReplaySource(
  config: LlmRuntimeConfig,
  options: ReplaySourceOptions = {},
): DeltaSource {
  const clock = options.clock ?? Date.now;
  const factor = SPEED_FACTOR[config.replaySpeed];

  return {
    label: "replay",
    async *stream(input: StreamInput): AsyncGenerator<SourceDelta, void, undefined> {
      const promptVersion = input.promptVersion ?? config.promptVersion;
      const hasItemSpecs = (input.blueprint?.items?.length ?? 0) > 0;
      if (hasItemSpecs && !hasItemSpecSupport(promptVersion)) {
        throw new LlmError(
          "llm_config",
          `当前回放版本 ${promptVersion} 不支持逐题规格（blueprint.items），请升级到支持逐题规格的提示词版本后重录`,
          { detail: `promptVersion=${promptVersion} does not support blueprint.items` },
        );
      }
      const versions = replayPromptVersions(promptVersion).filter(
        (version) => !hasItemSpecs || hasItemSpecSupport(version),
      );
      let fixture: LoadedFixture | null = null;
      let usedVersion = promptVersion;
      let legacyUnblueprinted = false;
      for (const version of versions) {
        const hash = replayKey({
          requirement: input.requirement,
          model: config.model,
          promptVersion: version,
          schemaVersion: SCHEMA_VERSION,
          reference: input.reference,
          blueprint: input.blueprint,
        });
        const candidate = await tryReadFixture(config.fixtureDir, hash);
        if (candidate !== null) {
          if (candidate.meta.promptVersion !== version) {
            throw new LlmError(
              "llm_config",
              `回放录像损坏（${hash.slice(0, 8)}）：meta.promptVersion=${candidate.meta.promptVersion} 与命中版本 ${version} 不一致`,
              { detail: `${hash}: meta.promptVersion=${candidate.meta.promptVersion}, expected=${version}` },
            );
          }
          fixture = candidate;
          usedVersion = version;
          break;
        }
      }
      if (
        fixture === null &&
        input.blueprint !== undefined &&
        (input.blueprint.items?.length ?? 0) === 0
      ) {
        const legacyVersions = LEGACY_PROMPT_VERSIONS[promptVersion] ?? [];
        if (
          legacyVersions.length > 0 &&
          (await matchesLegacyPlanBlueprint(config.fixtureDir, input, config.model))
        ) {
          for (const version of legacyVersions) {
            const hash = replayKey({
              requirement: input.requirement,
              model: config.model,
              promptVersion: version,
              schemaVersion: SCHEMA_VERSION,
              reference: input.reference,
            });
            const candidate = await tryReadFixture(config.fixtureDir, hash);
            if (candidate !== null) {
              if (candidate.meta.promptVersion !== version) {
                throw new LlmError(
                  "llm_config",
                  `回放录像损坏（${hash.slice(0, 8)}）：meta.promptVersion=${candidate.meta.promptVersion} 与命中版本 ${version} 不一致`,
                  { detail: `${hash}: meta.promptVersion=${candidate.meta.promptVersion}, expected=${version}` },
                );
              }
              fixture = candidate;
              usedVersion = version;
              legacyUnblueprinted = true;
              break;
            }
          }
        }
      }
      if (fixture === null) {
        throw new LlmError("llm_config", REPLAY_MISS_HINT, {
          detail: `no fixture for prompt versions ${versions.join(", ")} under ${config.fixtureDir}`,
        });
      }
      yield {
        kind: "meta",
        promptVersion: usedVersion,
        ...(legacyUnblueprinted ? { legacyUnblueprinted: true } : {}),
        tMs: 0,
      };

      let elapsed = 0;
      for (const chunk of fixture.chunks) {
        const wait = Math.round(chunk.dt * factor);
        if (wait > 0) await sleep(wait, input.signal, clock);
        elapsed += wait;
        yield { kind: "content", delta: chunk.d, tMs: elapsed };
      }
      yield {
        kind: "usage",
        usage: {
          promptTokens: fixture.meta.usage.promptTokens,
          completionTokens: fixture.meta.usage.completionTokens,
        },
        tMs: elapsed,
      };
    },
  };
}

/**
 * mock 的确定性脚本：与需求无关的固定几行（但标题里带需求前 12 个字，便于肉眼分辨
 * 是哪一次请求）。刻意覆盖 4 种题型 + 1 个分节，让前端能看见真实渲染。
 */
/**
 * mock 内置脚本里那条**故意写坏**的行的 id。
 *
 * `createMockRepairHook()` 认这个 id 把它改对，从而让 `field_error` → `repair(fixed)`
 * 在 mock 模式下是真实路径而非测试桩（录制回放里没有这两类事件，见 P02 已知缺口）。
 */
export const MOCK_BROKEN_LINE_ID = "q_repair_demo";

/**
 * mock 内置脚本里只在 `verifyAnswers: true` 时追加的**答案争议示例题** id（P45）。
 *
 * 默认不追加，保证未开启核对时 mock 输出与历史版本逐字节一致（VC4 与浏览器闭环不受影响）。
 */
export const MOCK_DISPUTED_LINE_ID = "q_verify_demo";

export interface MockLinesOptions {
  readonly verifyAnswers?: boolean;
}

export function mockLines(
  _requirement: string,
  kind: "quiz" | "survey" = "quiz",
  options?: MockLinesOptions,
): readonly string[] {
  // 固定示例不得把教师的原始需求截进学生卷面。
  if (kind === "survey") {
    const lines = [
      { type: "section", id: "sec_survey", title: "课程反馈", description: "本页使用演示题目。" },
      { type: "short", id: "s_feedback", title: "这次课程最有收获的一点是什么？", required: true, maxLength: 200 },
      { type: "scale", id: "s_confidence", title: "你对本章内容的掌握信心有多大？", required: true, min: 1, max: 5, labels: ["没把握", "很有把握"] },
      { type: "short", id: "s_suggest", title: "还有什么建议？", required: false, maxLength: 200 },
    ];
    return lines.map((line) => `${JSON.stringify(line)}\n`);
  }
  const lines = [
    { type: "section", id: "sec_main", title: "基础练习", description: "本页使用演示题目。" },
    {
      type: "single",
      id: "q_single",
      title: "计算 $2+2$，结果是多少？",
      required: true,
      score: 5,
      bloom: "remember",
      knowledgePoint: "kp_basic",
      options: [
        { id: "a", text: "3" },
        { id: "b", text: "4" },
      ],
      answer: "b",
      explanation: "从 2 开始再数两个数，得到 4。",
    },
    // 故意写坏的一行。理由：《计划 v3.0》§2.4 的修复环（校验失败 → 回喂 → 重发）
    // 必须有可复现的素材，而三条回放 fixture 录的是模型一次写对（干净生成），
    // 回放只能如实重放，不许事后补造事件。所以把「坏行」放进 mock 的内置脚本：
    // 它照常经过 validateLine 被判错、照常走两轮修复循环，坏与好都是真实跑出来的。
    {
      type: "single",
      id: MOCK_BROKEN_LINE_ID,
      title: "正方形的边长为 3 厘米，它的面积是多少平方厘米？",
      required: true,
      score: 5,
      // 两处真实模型常犯的错：
      // ① bloom 写成不在 6 级里的 "memorize" → 逐行校验即 E_SCHEMA_SHAPE + E_BLOOM_INVALID；
      // ② 答案指向不存在的选项 c（正确答案是 a = 9）→ 修复后仍要被整表门禁复核。
      bloom: "memorize",
      knowledgePoint: "kp_basic",
      options: [
        { id: "a", text: "9" },
        { id: "b", text: "6" },
      ],
      answer: "c",
      explanation: "正方形的面积等于边长的平方，因此面积为 $3\\times3=9$ 平方厘米。",
    },
    // 空位必须能在公式里正常显示：模型常把整段算式包进 `$...$`，空位写成
    // `___`。KaTeX 会把连续下划线当坏下标，这里用它做回归素材。
    {
      type: "fill",
      id: "q_fill",
      title: "在横线上填入合适的数，$12-___=7$。",
      required: true,
      score: 5,
      bloom: "understand",
      knowledgePoint: "kp_basic",
      answer: ["5"],
    },
    {
      type: "number",
      id: "q_number",
      title: "求 $\\sqrt{81}$ 的值。",
      required: true,
      score: 5,
      bloom: "apply",
      knowledgePoint: "kp_basic",
      answer: { value: 9, tolerance: 0 },
    },
    // 省赛 R-01 之后简答也带分值：它是唯一走「教师人工批改」的题型，mock 里必须有一个，
    // 否则演示链路永远看不到「待批改」这一态（浏览器闭环第 8 步批的就是这一题）。
    // 多行题干是打印/Word 导出的回归素材：换行必须落成结构，不能只在某个页面恰好生效。
    {
      type: "short",
      id: "q_short",
      title: "用 12 根同样长的小棒围成一个长方形，每条边都由整根小棒组成。\n（1）列出所有可能的长和宽。\n（2）哪种围法面积最大？说明理由。",
      required: false,
      score: 5,
    },
    ...(options?.verifyAnswers === true
      ? [
          {
            type: "single",
            id: MOCK_DISPUTED_LINE_ID,
            title: "每袋有 3 个球，4 袋共有多少个球？",
            required: true,
            score: 5,
            bloom: "apply",
            knowledgePoint: "kp_basic",
            options: [
              { id: "a", text: "12" },
              { id: "b", text: "7" },
            ],
            answer: "b",
            explanation: "请检查这里应使用加法还是乘法。",
          },
        ]
      : []),
  ];
  return lines.map((line) => `${JSON.stringify(line)}\n`);
}

export interface MockSourceOptions {
  readonly clock?: Clock;
  /** 每个 chunk 之间的间隔，默认 12ms；测试传 0。 */
  readonly chunkDelayMs?: number;
}

/** `mock`：确定性模板流，不碰网络、不落盘。 */
export function createMockSource(options: MockSourceOptions = {}): DeltaSource {
  const clock = options.clock ?? Date.now;
  const chunkDelayMs = options.chunkDelayMs ?? 12;

  return {
    label: "mock",
    async *stream(input: StreamInput): AsyncGenerator<SourceDelta, void, undefined> {
      const lines = mockLines(
        input.requirement,
        input.kind ?? "quiz",
        input.verifyAnswers === true ? { verifyAnswers: true } : undefined,
      );
      let elapsed = 0;
      for (const line of lines) {
        if (chunkDelayMs > 0) await sleep(chunkDelayMs, input.signal, clock);
        elapsed += chunkDelayMs;
        yield { kind: "content", delta: line, tMs: elapsed };
      }
      yield {
        kind: "usage",
        usage: {
          promptTokens: Math.ceil(input.requirement.length / 2),
          completionTokens: Math.ceil(lines.join("").length / 2),
        },
        tMs: elapsed,
      };
    },
  };
}
