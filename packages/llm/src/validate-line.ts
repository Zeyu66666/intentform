/**
 * 逐行校验：把上游吐出来的一行文本判成「可用节点」或「带错误码的坏行」。
 *
 * 为什么不在整表单层面用 `validateForm()` 一把梭：流式输出时表单还不存在，
 * 一行坏掉不应该牵连其它行（前端要把坏行标红、其余照常渲染）。所以这里的判定
 * 只依赖「这一行 + 已出现过的 id 集合」，整表单规则（分值合计、知识点引用）
 * 留到 I4 落库前再做。
 *
 * 错误码只能取自 `ERROR_CODES`。Zod 的 issue 到这里被归并成少数几个语义码，
 * 因为前端与 repairer 都按码分支，发散成几十个码等于没有码。
 */

import { compactExplanationLine, compactQuizTitleLine } from "./compact-explanation.ts";
import { ERROR_CODES, formItemSchema, LIMITS } from "@intentform/schema";

import type { ErrorCode } from "@intentform/schema";
import { asRecord, readString, tryParseJson } from "./json.ts";

/** `formItemSchema.parse()` 的产物：事件 `field.node` 要的就是这个可变形态。 */
export type GeneratedNode = ReturnType<typeof formItemSchema.parse>;

export interface LineAccepted {
  readonly ok: true;
  readonly node: GeneratedNode;
  readonly id: string;
}

export interface LineRejected {
  readonly ok: false;
  /** 能从坏行里抠出 id 就填，否则空串（契约不允许 null）。 */
  readonly id: string;
  readonly codes: readonly ErrorCode[];
  /** 截断到 `LIMITS.rawLineMax` 的原文片段。 */
  readonly raw: string;
  /** 只进日志的人话描述。 */
  readonly detail: string;
}

export type LineValidation = LineAccepted | LineRejected;

const ERROR_CODE_SET: ReadonlySet<string> = new Set<string>(ERROR_CODES);

/**
 * 稳定地把 code 列表去重并按 `ERROR_CODES` 的声明顺序排序。
 * 顺序稳定才能比较「错误码集合是否严格变小」——顺序抖动会让两个相同集合判成不同。
 */
export function normalizeCodes(codes: readonly ErrorCode[]): readonly ErrorCode[] {
  const seen = new Set<ErrorCode>();
  for (const code of codes) {
    if (ERROR_CODE_SET.has(code)) seen.add(code);
  }
  return ERROR_CODES.filter((code) => seen.has(code));
}

/** `raw` 截断。用字符切片而不是字节，因为契约里的上限是「字符数」。 */
export function truncateRaw(raw: string): string {
  if (raw.length <= LIMITS.rawLineMax) return raw;
  return raw.slice(0, LIMITS.rawLineMax);
}

/**
 * 从坏行里抠 id。不用正则去「猜半个 JSON」：先用 `JSON.parse`，失败再退化成
 * 抓第一个 `"id":"..."`，两段都失败就返回空串。目的是让前端的占位槽能标红。
 */
export function extractCandidateId(raw: string): string {
  const parsed = tryParseJson(raw);
  if (parsed.ok) {
    const record = asRecord(parsed.value);
    if (record !== undefined) {
      const id = readString(record, "id");
      if (id !== undefined) return id;
    }
  }
  const match = /"id"\s*:\s*"([^"\\]{1,64})"/.exec(raw);
  return match?.[1] ?? "";
}

export interface ValidateLineOptions {
  /** v14 测验生成入口专用。仅在解析超长时清理排版，仍须通过全部校验。 */
  readonly compactExplanation?: boolean;
  /** v16 仅为测验简答题清理题干中的多余排版空白。 */
  readonly compactTitle?: boolean;
  /**
   * 本次生成已经出现过的 id（含分节）。用于在流式阶段就抓重复 id，
   * 而不是等整表单拼完再回炉。
   */
  readonly seenIds?: ReadonlySet<string>;
  /** `survey` 只收集不判分：带 `answer`/`score` 的题要被拒。 */
  readonly kind?: "quiz" | "survey";
}

/** 把 Zod issue 归并成语义码。永远带着 `E_SCHEMA_SHAPE`，再按路径补充具体码。 */
function codesFromIssues(
  issues: readonly { readonly path: readonly (string | number)[]; readonly code: string }[],
): readonly ErrorCode[] {
  const codes = new Set<ErrorCode>(["E_SCHEMA_SHAPE"]);
  for (const issue of issues) {
    const path = issue.path.join(".");
    if (path.includes("bloom")) codes.add("E_BLOOM_INVALID");
    if (path.includes("options")) codes.add("E_OPTIONS_INVALID");
    if (path.includes("answer")) {
      if (issue.code === "invalid_type" || issue.code === "too_small") {
        codes.add("E_ANSWER_MISSING");
      } else {
        codes.add("E_ANSWER_NOT_IN_OPTIONS");
      }
    }
    if (path.includes("knowledgePoint")) codes.add("E_KP_UNKNOWN");
  }
  return normalizeCodes([...codes]);
}

const SCORED_OR_ANSWERED: ReadonlySet<string> = new Set(["single", "multi", "fill", "number"]);

/** 题型是否属于可判分的一类（与"带不带答案"是两件事）。 */
function isScoredNode(
  node: Extract<GeneratedNode, { type: "single" | "multi" | "fill" | "number" }> | GeneratedNode,
): node is Extract<GeneratedNode, { type: "single" | "multi" | "fill" | "number" }> {
  return SCORED_OR_ANSWERED.has(node.type);
}

/** 这一行是否带了答案或分值——survey 里两者都不该出现。 */
function carriesAnswerOrScore(node: GeneratedNode): boolean {
  if (node.type === "section" || node.type === "short" || node.type === "scale") return false;
  return node.answer !== undefined || node.score !== undefined;
}

/**
 * 答案与选项的一致性（附录 A 表第 2、3 行：行级）。
 *
 * 结构与语义的分界：`types.ts` 现在允许 `answer` 缺席，于是"答案指向不存在的选项"
 * 不再由 Zod 顶掉，必须在这里判——否则这种错会一路滑到整表门禁才被发现。
 */
function answerCodeOf(
  node: Extract<GeneratedNode, { type: "single" | "multi" | "fill" | "number" }>,
): readonly ErrorCode[] {
  const codes: ErrorCode[] = [];
  switch (node.type) {
    case "single": {
      const answer = node.answer;
      if (answer !== undefined && !node.options.some((option) => option.id === answer)) {
        codes.push("E_ANSWER_NOT_IN_OPTIONS");
      }
      break;
    }
    case "multi": {
      const answer = node.answer;
      if (answer !== undefined) {
        const optionIds = new Set(node.options.map((option) => option.id));
        const duplicated = answer.filter((candidate, position) => answer.indexOf(candidate) !== position);
        if (duplicated.length > 0 || answer.some((candidate) => !optionIds.has(candidate))) {
          codes.push("E_MULTI_ANSWER_INVALID");
        }
      }
      break;
    }
    case "fill": {
      const answer = node.answer;
      if (answer !== undefined && answer.some((candidate) => candidate.trim().length === 0)) {
        codes.push("E_ANSWER_MISSING");
      }
      break;
    }
    case "number":
      break;
    default:
      break;
  }
  return codes;
}

/** 逐行判定。纯函数，不读时钟、不碰 IO，所以能直接在单测里穷举输入。 */
export function validateLine(raw: string, options: ValidateLineOptions = {}): LineValidation {
  const parsed = tryParseJson(raw);
  if (!parsed.ok) {
    return {
      ok: false,
      id: extractCandidateId(raw),
      codes: normalizeCodes(["E_SCHEMA_SHAPE"]),
      raw: truncateRaw(raw),
      detail: `not JSON: ${parsed.reason}`,
    };
  }

  const result = formItemSchema.safeParse(parsed.value);
  if (!result.success) {
    const longTitle = options.compactTitle && options.kind === "quiz" &&
      result.error.issues.some(issue => issue.path[0] === "title" && issue.code === "too_big");
    if (longTitle) {
      const compacted = compactQuizTitleLine(raw);
      if (compacted !== raw) return validateLine(compacted, { ...options, compactTitle: false });
    }
    const overlong = options.compactExplanation && options.kind === "quiz" &&
      result.error.issues.some(issue => issue.path[0] === "explanation" && issue.code === "too_big");
    if (overlong) {
      const compacted = compactExplanationLine(raw);
      if (compacted !== raw) return validateLine(compacted, { ...options, compactExplanation: false });
    }
    return {
      ok: false,
      id: extractCandidateId(raw),
      codes: codesFromIssues(result.error.issues),
      raw: truncateRaw(raw),
      detail: (longTitle ? "题干超过 " + LIMITS.titleMax + " 字符，请压缩重复叙述，保留全部条件、记录与小问。" : "") +
          (overlong ? "解析超过 " + LIMITS.explanationMax + " 字符，请缩短 explanation，保留全部小问、必要推导、单位和评分点。" : "") + result.error.issues
        .slice(0, 3)
        .map((issue) => `${issue.path.join(".") || "<root>"}: ${issue.message}`)
        .join("; "),
    };
  }

  const node = result.data;
  const extra: ErrorCode[] = [];
  if (options.seenIds?.has(node.id) === true) extra.push("E_DUP_ID");

  // 附录 A 的 kind 约束在行级也要有一条，才能"边流边标红"而不是等整表。
  // 注意判据是「这一行**带了没带**答案/分值」，不是「它是什么题型」：
  // survey 里可以有不带答案的选择题（这正是问题 10 要修的）。
  const kind = options.kind ?? "quiz";
  if (kind === "survey") {
    if (carriesAnswerOrScore(node)) extra.push("E_SURVEY_HAS_ANSWER");
  } else if (isScoredNode(node)) {
    if (node.answer === undefined) {
      extra.push("E_ANSWER_MISSING");
    } else {
      extra.push(...answerCodeOf(node));
    }
    // 判分题没有分值：行级就报，别等整表门禁。否则修复环拿不到这一行的问题，
    // 教师只看到"发布被禁用 + E_SCORE_SUM@items[3]"，而那一行的错从来没被修过。
    if (node.score === undefined) extra.push("E_SCORE_SUM");
  }

  if (extra.length > 0) {
    return {
      ok: false,
      id: node.id,
      codes: normalizeCodes(extra),
      raw: truncateRaw(raw),
      detail: `semantic: ${extra.join(",")}`,
    };
  }

  return { ok: true, node, id: node.id };
}

/**
 * 两个错误码集合是否满足「严格变小」：`after ⊂ before` 且真子集。
 *
 * 单独抽出来是因为它是最容易写错的一行判定：`after.length < before.length` 不够
 * （可能换成了另一个错），`after ⊆ before` 也不够（可能一个没修好）。
 */
export function isStrictSubset(
  after: readonly string[],
  before: readonly string[],
): boolean {
  const beforeSet = new Set(before);
  if (after.length >= before.length) return false;
  return after.every((code) => beforeSet.has(code));
}
