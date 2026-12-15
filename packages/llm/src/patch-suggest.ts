/**
 * 「一句话改这份表单」：让模型输出**受限操作集**（R-03），而不是重发整份 JSON。
 *
 * 为什么不让模型直接改整份 schema：
 * - 整份重发时，只要模型少写一个字段，整卷就退化成"生成失败"；改一份已有表单的
 *   代价必须小于重生成，否则使用者宁可自己手改。
 * - 受限操作集只有十一种 op（P18 从六种扩到十一种），每一种都是可枚举、可校验、可撤销的。撤销能成立，前提
 *   正是"每一步改动都是一个有限集合里的元素"，而不是一坨自由文本。
 *
 * 与 `generate.ts` 的关系：两者都不信任模型，但**信任的方式不同**。
 * 生成是 NDJSON 逐行校验；这里是"整块 JSON → 结构校验 → 应用一次 → 跑一遍全表校验"，
 * 任何一步不过都不把 ops 交给调用方，而是在这里抛 `llm_invalid_output`。
 *
 * 已实现模式：`live` / `record` / `replay`（统一经 `DeltaSource`）、`mock`（内置脚本）。
 * `replay` 下缺少匹配录像时会显式报错而不是静默返回空改动。
 */

import { LIMITS, formSchema, patchOpsSchema, applyPatch, ITEM_SCOPE_PATCH_OPS_SET } from "@intentform/schema";
import type { FormItem, FormSchema, PatchChange, PatchOp } from "@intentform/schema";

import { LlmError } from "./errors.ts";
import type { LlmRuntimeConfig } from "./config.ts";
import type { ChatMessage, FetchLike } from "./provider.ts";
import { createLiveSource, createRecordSource, createReplaySource } from "./sources.ts";
import type { DeltaSource, SourceLabel } from "./sources.ts";
/** 提示词版本进日志、响应与回放键（`patch.v2`）。 */
export const PATCH_PROMPT_VERSION = "patch.v2";

/** 一次建议最多接受多少条 op：防止模型把「重排整卷」写成几十条细碎移动。 */
export const MAX_SUGGESTED_OPS = 24;

export interface PatchSuggestInput {
  readonly config: LlmRuntimeConfig;
  readonly schema: FormSchema;
  readonly instruction: string;
  /** 单题作用域（P18）：给了就只允许改这道题；省略 = 整表。 */
  readonly targetItemId?: string;
  readonly signal?: AbortSignal;
  readonly fetchImpl?: FetchLike;
}

export interface PatchSuggestResult {
  readonly ops: readonly PatchOp[];
  readonly changes: readonly PatchChange[];
  /** 实际生效的来源，界面据此显示「本次由 mock 脚本产生」。 */
  readonly source: SourceLabel;
  readonly promptVersion: string;
}

/** 指令定界块：指令是用户输入，必须当数据看，不能拼进系统提示的指令位置。 */
export const INSTRUCTION_OPEN = "<<<INSTRUCTION";
export const INSTRUCTION_CLOSE = "INSTRUCTION>>>";

/**
 * 系统提示。刻意把「六种 op 的完整形状 + 三条禁令」写在最前面，样例放最后：
 * 模型对末尾样例的服从度最高，而样例必须是合法 JSON（多一个逗号就整条失效）。
 */
export function buildPatchSystemPrompt(): string {
  return [
    `你是「意卷 IntentForm」的表单修改器（prompt ${PATCH_PROMPT_VERSION}）。`,
    "任务：把用户的一句中文修改要求，翻译成一个**受限操作集**。",
    "",
    "输出协议（必须严格遵守）：",
    '1. 只输出一个 JSON 对象：{"ops": [...]}。不要代码围栏、不要解释文字、不要注释。',
    `2. ops 最多 ${String(MAX_SUGGESTED_OPS)} 条；能一条改完的不要拆成多条。`,
    "3. 只能用下面十一种 op，字段名一个都不能造：",
    '   - {"op":"setStem","itemId":"…","title":"新题干"}',
    '   - {"op":"setOptions","itemId":"…","options":[{"id":"a","text":"…"}]}（整组替换，不是追加）',
    '   - {"op":"setScore","itemId":"…","score":5}（整数；简答题也可以带分值，表示人工批改额度）',
    '   - {"op":"addItem","index":0,"item":{…完整的 FormItem…}}（index 从 0 开始，0 表示插到最前）',
    '   - {"op":"removeItem","itemId":"…"}',
    '   - {"op":"moveItem","itemId":"…","toIndex":2}',
    '   - {"op":"setAnswer","itemId":"…","answer":{"type":"single","answer":"a"}}（multi/fill 的 answer 是字符串数组；number 是 {"value":3,"tolerance":0.01}）',
    '   - {"op":"setExplanation","itemId":"…","explanation":"解析文字"}（null 表示清空）',
    '   - {"op":"setRequired","itemId":"…","required":false}',
    '   - {"op":"setMeta","itemId":"…","bloom":"apply","knowledgePoint":"kp2"}（两个字段都必须给，null 表示清空）',
    '   - {"op":"setMaxLength","itemId":"…","maxLength":300}（只对简答题有效）',
    "4. 不许改 section 的题干以外的任何东西；不许给 short/scale/section 写 answer；不许给 survey 加 answer/score；不许编造不存在的 itemId。",
    "5. setMeta 必须两个字段都给，不许只给 bloom 或只给 knowledgePoint。",
    "6. 单题模式下 ops 的 itemId 只能是目标题，不许引用其它题。",
    "7. 如果用户的这句话用这十一种 op 表达不了（比如「把整卷改成英语」），就输出 {\"ops\": []}，不要硬凑。",
    "",
    "样例（把第 2 题分值改成 8 分、并把它的题干换成新说法）：",
    '{"ops":[{"op":"setScore","itemId":"q_2","score":8},{"op":"setStem","itemId":"q_2","title":"下列哪个是质数？"}]}',
  ].join("\n");
}

/** 把当前表单压成「模型够用的最小事实」：id / 题型 / 题干 / 分值 / 选项 id。 */
export function describeForm(schema: FormSchema): string {
  const lines = schema.items.map((item, index) => {
    const parts = [`#${String(index)}`, `id=${item.id}`, `type=${item.type}`, `title=${item.title}`];
    if ("score" in item && item.score !== undefined) parts.push(`score=${String(item.score)}`);
    if ((item.type === "single" || item.type === "multi") && Array.isArray(item.options)) {
      parts.push(`options=${item.options.map((option) => option.id).join(",")}`);
    }
    return parts.join(" ");
  });
  return [`卷名：${schema.meta.title}`, `满分：${String(schema.meta.totalScore)}`, ...lines].join("\n");
}

/** 答案的人话版本，给单题事实块用：显示选项文字，不显示 id。 */
function stateAnswerOf(item: FormItem): string {
  switch (item.type) {
    case "single":
      return item.answer ?? "—";
    case "multi":
      return item.answer === undefined ? "—" : item.answer.join(",");
    case "fill":
      return item.answer === undefined ? "—" : item.answer.join("／");
    case "number":
      return item.answer === undefined
        ? "—"
        : `${String(item.answer.value)}±${String(item.answer.tolerance)}`;
    default:
      return "—";
  }
}

/**
 * 单题模式的事实块：给全目标题的一切，其余题只留一行。
 *
 * 给全目标题是因为模型本来就能拿到整卷；**其余题压成一行**是为了防止模型
 * 顺手撞别的 id 或把别的题的知识点重复引用——作用域在服务端是硬拦，但在提示词里
 * 先缩小它的注意力范围，能少一轮无效建议。
 */
export function describeItem(schema: FormSchema, item: FormItem): string {
  const index = schema.items.findIndex((candidate) => candidate.id === item.id);
  const head = [
    `#${String(index)}`,
    `id=${item.id}`,
    `type=${item.type}`,
  ];
  if ("required" in item) head.push(`required=${String(item.required)}`);
  if ("score" in item && item.score !== undefined) head.push(`score=${String(item.score)}`);
  if ("bloom" in item && item.bloom !== undefined) head.push(`bloom=${item.bloom}`);
  if ("knowledgePoint" in item && item.knowledgePoint !== undefined) head.push(`kp=${item.knowledgePoint}`);

  const details = [`  title=${item.title}`];
  if (item.type === "single" || item.type === "multi") {
    details.push(`  options=${item.options.map((option) => `${option.id}:${option.text}`).join(" | ")}`);
  }
  const explanation = "explanation" in item && item.explanation !== undefined ? item.explanation : "（空）";
  const maxLength = item.type === "short" ? String(item.maxLength) : "—";
  details.push(`  answer=${stateAnswerOf(item)}  explanation=${explanation}  maxLength=${maxLength}`);
  if (item.type === "section" && item.description !== undefined) {
    details.push(`  description=${item.description}`);
  }

  const others = schema.items
    .filter((candidate) => candidate.id !== item.id)
    .map((candidate, at) => {
      const original = schema.items.findIndex((entry) => entry.id === candidate.id);
      return `#${String(original < 0 ? at : original)} ${candidate.type}「${candidate.title}」`;
    })
    .join(" / ");
  const objectives =
    schema.meta.objectives.length === 0
      ? "（无）"
      : schema.meta.objectives.map((objective) => `${objective.id} ${objective.name}`).join(" / ");

  return [
    `目标题（唯一可改）：${head.join(" ")}`,
    ...details,
    `本卷其它题（只读，不可改）：${others === "" ? "（无）" : others}`,
    `可选知识点：${objectives}`,
  ].join("\n");
}

/**
 * 构造 `patch.v2` 的回放键需求原文：与发给模型的用户消息完全同源（表单/单题事实块 +
 * 可选 `SCOPE` + `INSTRUCTION` 定界块），确保表单快照、作用域与指令共同唯一决定 `replayKey`。
 */
export function patchReplayRequirement(
  schema: FormSchema,
  instruction: string,
  targetItemId?: string,
): string {
  const target =
    targetItemId === undefined ? undefined : schema.items.find((item) => item.id === targetItemId);
  const facts =
    target === undefined
      ? describeForm(schema)
      : `${describeItem(schema, target)}\nSCOPE: 只允许修改 id=${target.id}`;
  return `${facts}\n\n${INSTRUCTION_OPEN}\n${instruction}\n${INSTRUCTION_CLOSE}`;
}

export function buildPatchMessages(
  schema: FormSchema,
  instruction: string,
  targetItemId?: string,
): readonly ChatMessage[] {
  return [
    { role: "system", content: buildPatchSystemPrompt() },
    {
      role: "user",
      content: patchReplayRequirement(schema, instruction, targetItemId),
    },
  ];
}

/**
 * 从模型输出里抠出那个 JSON 对象。模型偶尔会包 ```json 围栏或前后加一句客气话，
 * 所以退一步找最外层的 `{...}`——但**只做这一种宽容**，不做"猜它想说什么"。
 */
export function extractOpsJson(text: string): unknown {
  const trimmed = text.trim();
  const withoutFence = trimmed.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "");
  const start = withoutFence.indexOf("{");
  const end = withoutFence.lastIndexOf("}");
  if (start === -1 || end <= start) {
    throw new LlmError("llm_invalid_output", "模型没有输出 JSON 对象", { detail: "no braces" });
  }
  const slice = withoutFence.slice(start, end + 1);
  try {
    return JSON.parse(slice) as unknown;
  } catch (error) {
    throw new LlmError("llm_invalid_output", "模型输出的 JSON 解析失败", {
      detail: error instanceof Error ? error.message : "parse error",
    });
  }
}

/** 离线演示只调整作答提示和分值，不向试卷写入程序标记，也不覆盖教师解析。 */
function demoStem(item: FormItem): PatchOp[] {
  const prefix = item.type === "section" ? "第一部分 · " :
    item.type === "single" ? "选出一个正确答案。" :
    item.type === "multi" ? "选出所有正确答案。" : "请按题意作答。";
  const title = item.title.startsWith(prefix) ? item.title.slice(prefix.length) : prefix + item.title;
  if (!title.trim() || title.length > LIMITS.titleMax) return [];
  return [{ op: "setStem", itemId: item.id, title }];
}

export function mockPatchOps(schema: FormSchema, targetItemId?: string): readonly PatchOp[] {
  if (targetItemId !== undefined) {
    const target = schema.items.find((item) => item.id === targetItemId);
    return target ? demoStem(target) : [];
  }
  const first = schema.items.find(item => item.type !== "section") ?? schema.items[0];
  const ops = first ? demoStem(first) : [];
  const scored = schema.items.find(
    (item) => "score" in item && typeof item.score === "number" && item.score < 10,
  );
  if (scored !== undefined && "score" in scored && typeof scored.score === "number") {
    ops.push({ op: "setScore", itemId: scored.id, score: Math.min(scored.score + 1, 10) });
  }
  return ops;
}

/** 把 ops 落到表单上并算出人话级差异；不合法就抛，不把半成品交给上层。 */
export function applySuggestedOps(
  schema: FormSchema,
  ops: readonly PatchOp[],
  targetItemId?: string,
): readonly PatchChange[] {
  if (ops.length === 0) return [];
  if (targetItemId !== undefined) {
    // 作用域在提示词里说了，但这里必须再验一次：模型不听提示词是常态，
    // 服务端与纯函数两层都拦，才谈得上"不信模型"。
    const stray = ops.find(
      (op) =>
        !("itemId" in op) ||
        op.itemId !== targetItemId ||
        !ITEM_SCOPE_PATCH_OPS_SET.has(op.op),
    );
    if (stray !== undefined) {
      throw new LlmError("llm_invalid_output", "建议改到了目标题之外，已拦下", {
        detail: `stray op=${stray.op}`,
      });
    }
  }
  const applied = applyPatch(schema, ops);
  if (applied.ok === false) {
    const first = applied.errors[0];
    throw new LlmError("llm_invalid_output", `建议的改动没法应用：${first?.message ?? "未知原因"}`, {
      detail: `op#${String(first?.opIndex ?? 0)} ${first?.code ?? ""}`,
    });
  }
  return applied.changes;
}

/** 校验模型给的 ops 形状：判据是 `patchOpsSchema`，与本文件之外的契约同源。 */
export function parseOpsPayload(payload: unknown): readonly PatchOp[] {
  const record = payload as { ops?: unknown } | null;
  const candidate = record !== null && typeof record === "object" ? record.ops : undefined;
  if (candidate === undefined) {
    throw new LlmError("llm_invalid_output", "模型输出里没有 ops 字段", { detail: "missing ops" });
  }
  const parsed = patchOpsSchema.safeParse(candidate);
  if (parsed.success === false) {
    const issue = parsed.error.issues[0];
    throw new LlmError("llm_invalid_output", `ops 结构不合法：${issue?.message ?? "未知"}`, {
      detail: issue?.path.join(".") ?? "",
    });
  }
  if (parsed.data.length > MAX_SUGGESTED_OPS) {
    throw new LlmError("llm_invalid_output", `一次建议超过 ${String(MAX_SUGGESTED_OPS)} 条操作`);
  }
  return parsed.data;
}

function resolvePatchSource(
  config: LlmRuntimeConfig,
  fetchImpl: FetchLike | undefined,
): DeltaSource {
  const liveOptions = fetchImpl === undefined ? {} : { fetchImpl };
  switch (config.mode) {
    case "live":
      return createLiveSource(config, liveOptions);
    case "record":
      return createRecordSource(config, liveOptions);
    case "replay":
      return createReplaySource(config);
    case "mock":
      throw new LlmError("internal", "mock 模式不应进入 DeltaSource 分支");
  }
}

/** 一条建议：模式分派 + 上游聚合 + 三重校验（JSON / ops 结构 / 能否应用）。 */
export async function suggestPatch(input: PatchSuggestInput): Promise<PatchSuggestResult> {
  const { config, schema, instruction } = input;
  // 表单本身必须先是合法的——否则"改进"的基准不存在，报错该指向调用方而不是模型。
  if (formSchema.safeParse(schema).success === false) {
    throw new LlmError("llm_invalid_output", "当前草稿结构不合法，先修好再让模型改");
  }

  if (config.mode === "mock") {
    const ops = mockPatchOps(schema, input.targetItemId);
    return {
      ops,
      changes: applySuggestedOps(schema, ops, input.targetItemId),
      source: "mock",
      promptVersion: PATCH_PROMPT_VERSION,
    };
  }

  const messages = buildPatchMessages(schema, instruction, input.targetItemId);
  const requirement = patchReplayRequirement(schema, instruction, input.targetItemId);
  const source = resolvePatchSource(config, input.fetchImpl);
  let text = "";
  for await (const delta of source.stream({
    requirement,
    startedAt: Date.now(),
    promptVersion: PATCH_PROMPT_VERSION,
    messages,
    ...(input.signal === undefined ? {} : { signal: input.signal }),
  })) {
    if (delta.kind === "content") text += delta.delta;
  }

  const ops = parseOpsPayload(extractOpsJson(text));
  return {
    ops,
    changes: applySuggestedOps(schema, ops, input.targetItemId),
    source: source.label,
    promptVersion: PATCH_PROMPT_VERSION,
  };
}
