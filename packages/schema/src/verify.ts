/**
 * P45 答案独立核对契约与客观题答案比较器（唯一事实源）。
 *
 * 两件事收敛在同一份纯函数契约里，避免服务端判分、LLM 独立核对与前端复核各抄一套：
 * 1. **客观题答案比较器**：从 `server/src/grading.ts` 抽离的 `single`/`multi`/`fill`/`number`
 *    等价判定口径，判分与独立核对共用同一份实现，绝不漂移。
 * 2. **核对争议载荷与阶段摘要**：复用既有 SSE `field_error`（`codes: ["E_ANSWER_DISPUTED"]`）
 *    与 `thinking`（`kind: "summary"`）通道，不扩展 7 类 SSE 事件类别。
 */

import { z } from "zod";

import { compareExplicitFill, withinDecimalTolerance, type FillMode } from "./fill-comparison.ts";
import { LIMITS } from "./constants.ts";
import type { DeepReadonly } from "./types.ts";

/** 独立核对的三态判定：一致 / 存疑 / 不确定。 */
export const VERIFY_VERDICTS = ["agree", "disagree", "unsure"] as const;

export type VerifyVerdict = (typeof VERIFY_VERDICTS)[number];

/** 阶段摘要固定前缀：用于 `thinking(kind="summary")` 的识别与反解析。 */
export const VERIFY_SUMMARY_PREFIX = "答案核对完成：";

export interface VerifySummaryCounts {
  readonly total: number;
  readonly agree: number;
  readonly disagree: number;
  readonly unsure: number;
}

/** 仅供普通文本比较使用。单位、化学式和数学记号不能直接转小写。 */
export function normalizeFillText(value: string): string {
  return value.trim().toLowerCase();
}

// 文本、单位和公式共用默认模式。数字、公式记号、单位缩写、元素符号都区分大小写。
// 保留旧版单独 x/X 的输入习惯和普通英文单词、句子的大小写兼容。
function mayFoldEnglish(value: string, candidate: string): boolean {
  if (/^[xX]$/u.test(value)) return true;
  if (!/^[A-Za-z]+(?:[ '\u2019-][A-Za-z]+)*[.!?]?$/u.test(value)) return false;
  if (value.length <= 2) return false;
  // mPa、NaCl、MPa 等大小写组合不能作为英文单词互换。
  if (/[a-z][A-Z]|[A-Z]{2}[a-z]/u.test(value + " " + candidate)) return false;
  if (value.includes(" ")) return true;
  // 连写的单字母元素（如 KOH、HClO 中的片段）或普通全大写英文不能混用。
  const elements = /^[BCFHIKNOPSUVWY]+$/u;
  return !elements.test(value) && !elements.test(candidate);
}

const LITERAL_LBRACE = "\uE000";
const LITERAL_RBRACE = "\uE001";

interface ReadGroupResult {
  readonly content: string;
  readonly nextIndex: number;
}

/** 读取紧随 LaTeX 命令后的参数组：`{...}`（支持嵌套）或单个简写 token（如 `\sqrt 6`、`\frac12`）。 */
function readLatexGroup(text: string, start: number): ReadGroupResult | null {
  let cursor = start;
  while (cursor < text.length && /\s/u.test(text[cursor] ?? "")) cursor += 1;
  if (cursor >= text.length) return null;
  if (text[cursor] === "{") {
    let depth = 0;
    for (let i = cursor; i < text.length; i += 1) {
      const ch = text[i];
      if (ch === "{") depth += 1;
      else if (ch === "}") {
        depth -= 1;
        if (depth === 0) {
          return { content: text.slice(cursor + 1, i), nextIndex: i + 1 };
        }
      }
    }
    return null;
  }
  const rest = text.slice(cursor);
  const cmd = /^\\[a-z]+/u.exec(rest);
  if (cmd !== null) {
    return { content: cmd[0], nextIndex: cursor + cmd[0].length };
  }
  const ch = text[cursor];
  if (ch === undefined || /[)\]},;]/u.test(ch)) return null;
  return { content: ch, nextIndex: cursor + 1 };
}

function readBalancedParens(text: string, openIndex: number): ReadGroupResult | null {
  if (text[openIndex] !== "(") return null;
  let depth = 0;
  for (let i = openIndex; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === "(") depth += 1;
    else if (ch === ")") {
      depth -= 1;
      if (depth === 0) {
        return { content: text.slice(openIndex + 1, i), nextIndex: i + 1 };
      }
    }
  }
  return null;
}

function stripOuterParens(expr: string): string {
  let current = expr.trim();
  while (current.startsWith("(") && current.endsWith(")")) {
    const matched = readBalancedParens(current, 0);
    if (matched === null || matched.nextIndex !== current.length) break;
    current = matched.content.trim();
  }
  return current;
}

function hasTopLevelChar(expr: string, chars: string, fromIndex = 0): boolean {
  let depth = 0;
  for (let i = fromIndex; i < expr.length; i += 1) {
    const ch = expr[i] ?? "";
    if (ch === "(" || ch === "[" || ch === "{") depth += 1;
    else if (ch === ")" || ch === "]" || ch === "}") depth = Math.max(0, depth - 1);
    else if (depth === 0 && chars.includes(ch)) return true;
  }
  return false;
}

function isSimpleAtomicToken(expr: string): boolean {
  if (expr === "") return false;
  if (/^(?:\d+(?:\.\d+)?|[a-zA-Z]|pi|infty)$/u.test(expr)) return true;
  if (expr.startsWith("sqrt(") && expr.endsWith(")")) {
    const group = readBalancedParens(expr, 4);
    return group !== null && group.nextIndex === expr.length;
  }
  return false;
}

function unwrapNamedCommands(text: string, commands: readonly string[]): string {
  let current = text;
  for (let pass = 0; pass < 8; pass += 1) {
    let changed = false;
    for (const command of commands) {
      const needle = `\\${command}`;
      let searchFrom = 0;
      let out = "";
      while (searchFrom < current.length) {
        const idx = current.indexOf(needle, searchFrom);
        if (idx === -1) {
          out += current.slice(searchFrom);
          break;
        }
        const afterName = idx + needle.length;
        if (/[a-z]/u.test(current[afterName] ?? "")) {
          out += current.slice(searchFrom, afterName);
          searchFrom = afterName;
          continue;
        }
        const group = readLatexGroup(current, afterName);
        if (group === null) {
          out += current.slice(searchFrom, afterName);
          searchFrom = afterName;
          continue;
        }
        out += current.slice(searchFrom, idx) + group.content;
        searchFrom = group.nextIndex;
        changed = true;
      }
      current = out;
    }
    if (!changed) break;
  }
  return current;
}

function expandLatexSqrt(text: string): string {
  let current = text;
  for (let pass = 0; pass < 12; pass += 1) {
    let changed = false;
    let searchFrom = 0;
    let out = "";
    while (searchFrom < current.length) {
      const idx = current.indexOf("\\sqrt", searchFrom);
      if (idx === -1) {
        out += current.slice(searchFrom);
        break;
      }
      const afterName = idx + 5;
      if (/[a-z]/u.test(current[afterName] ?? "")) {
        out += current.slice(searchFrom, afterName);
        searchFrom = afterName;
        continue;
      }
      let cursor = afterName;
      while (cursor < current.length && /\s/u.test(current[cursor] ?? "")) cursor += 1;
      let indexExpr: string | null = null;
      if (current[cursor] === "[") {
        const closeBracket = current.indexOf("]", cursor + 1);
        if (closeBracket !== -1) {
          indexExpr = current.slice(cursor + 1, closeBracket).trim();
          cursor = closeBracket + 1;
        }
      }
      const group = readLatexGroup(current, cursor);
      if (group === null) {
        out += current.slice(searchFrom, afterName);
        searchFrom = afterName;
        continue;
      }
      const inner = stripOuterParens(group.content);
      const rendered =
        indexExpr !== null && indexExpr !== "" && indexExpr !== "2"
          ? `root(${indexExpr},${inner})`
          : `sqrt(${inner})`;
      out += current.slice(searchFrom, idx) + rendered;
      searchFrom = group.nextIndex;
      changed = true;
    }
    current = out;
    if (!changed) break;
  }
  return current;
}

function expandUnicodeRadicals(text: string): string {
  let current = text;
  for (const [symbol, fnName] of [
    ["√", "sqrt"],
    ["∛", "root3"],
  ] as const) {
    let searchFrom = 0;
    let out = "";
    while (searchFrom < current.length) {
      const idx = current.indexOf(symbol, searchFrom);
      if (idx === -1) {
        out += current.slice(searchFrom);
        break;
      }
      let cursor = idx + symbol.length;
      while (cursor < current.length && /\s/u.test(current[cursor] ?? "")) cursor += 1;
      if (current[cursor] === "(") {
        const group = readBalancedParens(current, cursor);
        if (group !== null) {
          const inner = stripOuterParens(group.content);
          const rendered = fnName === "root3" ? `root(3,${inner})` : `sqrt(${inner})`;
          out += current.slice(searchFrom, idx) + rendered;
          searchFrom = group.nextIndex;
          continue;
        }
      }
      const rest = current.slice(cursor);
      const token = /^(?:\d+(?:\.\d+)?|pi|infty|[a-zA-Z])/u.exec(rest);
      if (token !== null) {
        const rendered = fnName === "root3" ? `root(3,${token[0]})` : `sqrt(${token[0]})`;
        out += current.slice(searchFrom, idx) + rendered;
        searchFrom = cursor + token[0].length;
        continue;
      }
      out += current.slice(searchFrom, idx + symbol.length);
      searchFrom = idx + symbol.length;
    }
    current = out;
  }
  return current;
}

function expandLatexFractions(text: string): string {
  let current = text;
  const commands = ["\\dfrac", "\\tfrac", "\\cfrac", "\\frac"] as const;
  for (let pass = 0; pass < 12; pass += 1) {
    let changed = false;
    for (const command of commands) {
      let searchFrom = 0;
      let out = "";
      while (searchFrom < current.length) {
        const idx = current.indexOf(command, searchFrom);
        if (idx === -1) {
          out += current.slice(searchFrom);
          break;
        }
        const afterName = idx + command.length;
        if (/[a-z]/u.test(current[afterName] ?? "")) {
          out += current.slice(searchFrom, afterName);
          searchFrom = afterName;
          continue;
        }
        const num = readLatexGroup(current, afterName);
        if (num === null) {
          out += current.slice(searchFrom, afterName);
          searchFrom = afterName;
          continue;
        }
        const den = readLatexGroup(current, num.nextIndex);
        if (den === null) {
          out += current.slice(searchFrom, afterName);
          searchFrom = afterName;
          continue;
        }
        const numClean = num.content.trim();
        const denClean = den.content.trim();
        const numNeedsParens =
          hasTopLevelChar(numClean, "+/", 0) || hasTopLevelChar(numClean, "-", 1);
        const denNeedsParens = !isSimpleAtomicToken(denClean);
        const numPart = numNeedsParens ? `(${numClean})` : numClean;
        const denPart = denNeedsParens ? `(${denClean})` : denClean;
        // 分式本身是一个整体。系数、相邻分式、除数及上下标会改变无括号除法的结合顺序。
        const before = current.slice(0, idx).trimEnd();
        const after = current.slice(den.nextIndex).trimStart();
        const grouped = /[A-Za-z0-9.)}\]/^_]$/u.test(before) || /^[A-Za-z0-9.(\\^_]/u.test(after);
        const fraction = numPart + "/" + denPart;
        out += current.slice(searchFrom, idx) + (grouped ? "(" + fraction + ")" : fraction);
        searchFrom = den.nextIndex;
        changed = true;
      }
      current = out;
    }
    if (!changed) break;
  }
  return current;
}

/**
 * 填空题数学记法等价归一化（严格记法层，不做代数化简或浮点近似）：
 * 消除 `$\\sqrt{6}$` / `\\sqrt{6}` / `√6`、`$\\frac{1}{2}$` / `1/2`、`\\pi` / `π`、
 * `(-\\infty, 1]` / `(-∞,1]` 等纯记法差异，避免答案核对误报争议或判分误杀等价手输。
 */
export function canonicalizeFillMath(value: string): string {
  let s = value.trim();
  if (s === "") return "";

  s = s
    .replace(/\$\$([^$]+)\$\$/gu, "$1")
    .replace(/\$([^$]+)\$/gu, "$1")
    .replace(/\\\(([\s\S]*?)\\\)/gu, "$1")
    .replace(/\\\[([\s\S]*?)\\\]/gu, "$1")
    .replace(/\\\{/gu, LITERAL_LBRACE)
    .replace(/\\\}/gu, LITERAL_RBRACE)
    .replace(
      /\\(?:displaystyle|textstyle|scriptstyle|scriptscriptstyle|left|right|biggl|biggr|bigl|bigr|bigg|big)(?![a-z])/gu,
      " ",
    )
    .replace(/\\(?:qquad|quad)(?![a-z])/gu, " ")
    .replace(/\\[,;:! ]/gu, " ");

  s = unwrapNamedCommands(s, ["mathrm", "text", "textbf", "mathit", "mathbf", "operatorname", "rm"]);

  s = s
    .replace(/\^\s*\{\s*\\circ\s*\}/gu, "°")
    .replace(/\^\s*\\circ(?![a-z])/gu, "°")
    .replace(/\\degree(?![a-z])/gu, "°")
    .replace(/\u2212/gu, "-")
    .replace(/\\pi(?![a-z])/gu, "pi")
    .replace(/π/gu, "pi")
    .replace(/\\infty(?![a-z])/gu, "infty")
    .replace(/∞/gu, "infty")
    .replace(/\\pm(?![a-z])/gu, "±")
    .replace(/\\mp(?![a-z])/gu, "∓")
    .replace(/\\(?:leqslant|leq|le)(?![a-z])/gu, "<=")
    .replace(/≤/gu, "<=")
    .replace(/\\(?:geqslant|geq|ge)(?![a-z])/gu, ">=")
    .replace(/≥/gu, ">=")
    .replace(/\\(?:neq|ne)(?![a-z])/gu, "!=")
    .replace(/≠/gu, "!=")
    .replace(/\\approx(?![a-z])/gu, "≈")
    .replace(/\\cup(?![a-z])/gu, "∪")
    .replace(/\\cap(?![a-z])/gu, "∩")
    .replace(/\\(?:emptyset|varnothing)(?![a-z])/gu, "∅")
    .replace(/\\notin(?![a-z])/gu, "∉")
    .replace(/\\in(?![a-z])/gu, "∈")
    .replace(/\\subseteq(?![a-z])/gu, "⊆")
    .replace(/\\subset(?![a-z])/gu, "⊂")
    .replace(/\\times(?![a-z])/gu, "×")
    .replace(/\\cdot(?![a-z])/gu, "·")
    .replace(/\\div(?![a-z])/gu, "÷")
    .replace(/\\(?:rightarrow|to)(?![a-z])/gu, "→")
    .replace(
      /\\(sin|cos|tan|cot|sec|csc|arcsin|arccos|arctan|ln|lg|log|exp|lim|max|min)(?![a-z])/gu,
      "$1",
    );

  s = expandLatexSqrt(s);
  s = expandUnicodeRadicals(s);
  s = expandLatexFractions(s);

  s = s
    .replace(/\^\{([A-Za-z0-9]+)\}(?![A-Za-z0-9.])/gu, "^$1")
    .replace(/_\{([A-Za-z0-9]+)\}(?![A-Za-z0-9.])/gu, "_$1")
    .replace(/\^\{([^{}]+)\}/gu, "^($1)")
    .replace(/_\{([^{}]+)\}/gu, "_($1)");

  s = s
    .replace(/\s+/gu, " ")
    .replace(/\s*([+\-=,;()[\]/^_<>∪∩±∓×·÷≈°\uE000\uE001]|<=|>=|!=)\s*/gu, "$1")
    .replace(/(\d|\))\s+(sqrt\(|pi\b)/gu, "$1$2")
    .replace(/\((sqrt\([^()]+\))\)/gu, "$1")
    .replaceAll(LITERAL_LBRACE, "{")
    .replaceAll(LITERAL_RBRACE, "}")
    .trim();

  return s;
}

/**
 * 把 `string` 形态的填空输入按空数拆段。
 *
 * 分隔符同时接受全角「／」与半角 `/`；当题目只有一个空（`blanks <= 1`）时不拆，
 * 避免把 `1/2`、`(a+b)/2` 里的斜杠误判为多空分隔符。
 */
export function splitFillInput(text: string, blanks: number): readonly string[] {
  if (blanks <= 1) return [text];
  const fullWidth = text.split("／");
  if (fullWidth.length === blanks) return fullWidth;
  return text.split(/[／/]/);
}

function toSegments(value: string | readonly string[]): readonly string[] {
  return typeof value === "string" ? [value] : value;
}

/** 单选题答案比较：去首尾空白后精确比选项 id；多段或空数组判错。 */
export function compareSingleAnswer(
  expected: string,
  candidate: string | readonly string[],
): boolean {
  const wanted = expected.trim();
  if (wanted === "") return false;
  const segments = toSegments(candidate);
  if (segments.length !== 1) return false;
  const given = segments[0];
  if (given === undefined) return false;
  return given.trim() === wanted;
}

/** 多选题答案比较：顺序无关（排序后逐项精确比对），少选、多选或重复均判错。 */
export function compareMultiAnswer(
  expected: readonly string[],
  candidate: string | readonly string[],
): boolean {
  if (expected.length === 0) return false;
  const segments = toSegments(candidate);
  const given = segments.map((entry) => entry.trim()).sort();
  const wanted = expected.map((entry) => entry.trim()).sort();
  if (given.length !== wanted.length) return false;
  return given.every((entry, index) => entry === wanted[index]);
}

/** 填空题答案比较：按空逐下标比对，先走 `normalizeFillText`，再做严格数学记法等价归一化（不做浮点或代数近似）。 */
export function compareFillAnswer(
  expected: readonly string[],
  candidate: string | readonly string[],
  modes?: readonly FillMode[],
): boolean {
  if (expected.length === 0 || (modes && modes.length !== expected.length)) return false;
  const raw = typeof candidate === "string" ? splitFillInput(candidate, expected.length) : candidate;
  if (raw.length !== expected.length) return false;
  return raw.every((entry, index) => {
    const wanted = expected[index];
    if (wanted === undefined || wanted.trim() === "") return false;
    const mode = modes?.[index] ?? "text";
    if (mode !== "text") return compareExplicitFill(wanted, entry, mode);
    if (entry.trim() === wanted.trim()) return true;
    if (normalizeFillText(entry) === normalizeFillText(wanted) && mayFoldEnglish(wanted.trim(), entry.trim())) return true;
    const mathEntry = canonicalizeFillMath(entry);
    const mathWanted = canonicalizeFillMath(wanted);
    return mathEntry !== "" && mathEntry === mathWanted;
  });
}

/** 数值题答案比较：解析成有限数值后与 `expected.value` 差值 `<= expected.tolerance` 判对。 */
export function compareNumberAnswer(
  expected: { readonly value: number; readonly tolerance: number },
  candidate: string | readonly string[] | number,
): boolean {
  if (
    !Number.isFinite(expected.value) ||
    !Number.isFinite(expected.tolerance) ||
    expected.tolerance < 0
  ) {
    return false;
  }

  const segments = typeof candidate === "number" ? [String(candidate)] : toSegments(candidate);
  const text = segments[0];
  if (segments.length !== 1 || text === undefined || !Number.isFinite(Number(text.trim().replace(/−/gu, "-")))) return false;
  return withinDecimalTolerance(expected.value, text, expected.tolerance);
}

const disputeBaseSchema = z.object({
  verdict: z.literal("disagree"),
  reason: z.string().optional(),
});

export const singleDisputePayloadSchema = disputeBaseSchema.extend({
  itemType: z.literal("single"),
  suggestedAnswer: z.string().min(1),
});

export const multiDisputePayloadSchema = disputeBaseSchema.extend({
  itemType: z.literal("multi"),
  suggestedAnswer: z.array(z.string().min(1)).min(1),
});

export const fillDisputePayloadSchema = disputeBaseSchema.extend({
  itemType: z.literal("fill"),
  suggestedAnswer: z.array(z.string().min(1)).min(1),
});

export const numberDisputePayloadSchema = disputeBaseSchema.extend({
  itemType: z.literal("number"),
  suggestedAnswer: z.number().finite(),
});

/**
 * 写入 `field_error.raw`（当 `codes` 含 `E_ANSWER_DISPUTED` 时）的结构化争议载荷。
 *
 * 按 `itemType` 判别联合，确保 `suggestedAnswer` 的类型与对应客观题型严格匹配。
 */
export const answerDisputePayloadSchema = z.discriminatedUnion("itemType", [
  singleDisputePayloadSchema,
  multiDisputePayloadSchema,
  fillDisputePayloadSchema,
  numberDisputePayloadSchema,
]);

export type SingleDisputePayload = DeepReadonly<z.infer<typeof singleDisputePayloadSchema>>;
export type MultiDisputePayload = DeepReadonly<z.infer<typeof multiDisputePayloadSchema>>;
export type FillDisputePayload = DeepReadonly<z.infer<typeof fillDisputePayloadSchema>>;
export type NumberDisputePayload = DeepReadonly<z.infer<typeof numberDisputePayloadSchema>>;

export type AnswerDisputePayload =
  | SingleDisputePayload
  | MultiDisputePayload
  | FillDisputePayload
  | NumberDisputePayload;

/** 截断字符串且不劈开 UTF-16 代理对，避免产生非法孤立代理码元。 */
function sliceCodeUnitSafe(text: string, maxLength: number): string {
  if (maxLength <= 0) return "";
  if (maxLength >= text.length) return text;
  const lastCode = text.charCodeAt(maxLength - 1);
  if (lastCode >= 0xd800 && lastCode <= 0xdbff) {
    return text.slice(0, maxLength - 1);
  }
  return text.slice(0, maxLength);
}

/**
 * 将争议载荷序列化为 JSON，严格保证长度 `<= LIMITS.rawLineMax`。
 *
 * 超长时优先二分截断 `reason`（末尾补 `…`），以保持合法 JSON 与完整 `suggestedAnswer`；
 * 若省略 `reason` 后仍超限（极端长答案），按上限截断以防止 SSE 帧契约校验失败。
 */
export function serializeDisputePayload(payload: AnswerDisputePayload): string {
  const full = JSON.stringify(payload);
  if (full.length <= LIMITS.rawLineMax) {
    return full;
  }

  const { reason, ...withoutReason } = payload;
  const baseJson = JSON.stringify(withoutReason);

  if (reason !== undefined && baseJson.length < LIMITS.rawLineMax) {
    let low = 1;
    let high = reason.length;
    let best: string | null = null;

    while (low <= high) {
      const mid = Math.floor((low + high) / 2);
      const prefix = sliceCodeUnitSafe(reason, mid);
      const candidateReason = prefix.length < reason.length ? `${prefix}…` : prefix;
      const encoded = JSON.stringify({ ...withoutReason, reason: candidateReason });
      if (encoded.length <= LIMITS.rawLineMax) {
        best = encoded;
        low = mid + 1;
      } else {
        high = mid - 1;
      }
    }

    if (best !== null) {
      return best;
    }
  }

  if (baseJson.length <= LIMITS.rawLineMax) {
    return baseJson;
  }

  return sliceCodeUnitSafe(baseJson, LIMITS.rawLineMax);
}

/** 安全解析 `field_error.raw` 中的争议载荷；非 JSON 或不满足 schema 时返回 `null`。 */
export function parseDisputePayload(raw: string): AnswerDisputePayload | null {
  const trimmed = raw.trim();
  if (trimmed === "") return null;

  let value: unknown;
  try {
    value = JSON.parse(trimmed);
  } catch {
    return null;
  }

  const parsed = answerDisputePayloadSchema.safeParse(value);
  if (!parsed.success) return null;
  return parsed.data;
}

/** 生成 `verify` 阶段的 `thinking(kind="summary")` 摘要文案。 */
export function formatVerifySummary(counts: VerifySummaryCounts): string {
  const total = Math.max(0, Math.trunc(counts.total));
  const agree = Math.max(0, Math.trunc(counts.agree));
  const disagree = Math.max(0, Math.trunc(counts.disagree));
  const unsure = Math.max(0, Math.trunc(counts.unsure));
  return `${VERIFY_SUMMARY_PREFIX}共 ${total} 题，一致 ${agree}、存疑 ${disagree}、不确定 ${unsure}`;
}

const VERIFY_SUMMARY_RE = new RegExp(
  `^${VERIFY_SUMMARY_PREFIX}共\\s*(\\d+)\\s*题[，,]\\s*一致\\s*(\\d+)\\s*[、，,]\\s*存疑\\s*(\\d+)\\s*[、，,]\\s*不确定\\s*(\\d+)\\s*$`,
);

/** 从 `thinking(kind="summary")` 的 `delta` 解析核对统计；不匹配时返回 `null`。 */
export function parseVerifySummary(delta: string): VerifySummaryCounts | null {
  const match = VERIFY_SUMMARY_RE.exec(delta.trim());
  if (match === null) return null;

  const total = Number(match[1]);
  const agree = Number(match[2]);
  const disagree = Number(match[3]);
  const unsure = Number(match[4]);

  if (
    !Number.isSafeInteger(total) ||
    !Number.isSafeInteger(agree) ||
    !Number.isSafeInteger(disagree) ||
    !Number.isSafeInteger(unsure)
  ) {
    return null;
  }

  return { total, agree, disagree, unsure };
}
