import { checkLatex, LIMITS, normalizeDisplayText } from "@intentform/schema";

import { asRecord, tryParseJson } from "./json.ts";

const EXPLAINED_QUESTION_TYPES: ReadonlySet<string> = new Set([
  "single",
  "multi",
  "fill",
  "number",
  "short",
]);

const CJK_EDGE = /[\p{Script=Han}\u3000-\u303f\uff00-\uffef]/u;
const UNIT_SPACE = /(?<=[\d})])\\ (?=\\mathrm\{)/gu;

interface DisplaySpan {
  readonly start: number;
  readonly end: number;
}

function compactBoundary(segment: string, afterMath: boolean, beforeMath: boolean): string {
  let result = segment;
  if (afterMath) {
    const leading = /^ +/u.exec(result)?.[0] ?? "";
    if (CJK_EDGE.test(result.charAt(leading.length))) result = result.slice(leading.length);
  }
  if (beforeMath) {
    const trailing = / +$/u.exec(result)?.[0] ?? "";
    if (CJK_EDGE.test(result.charAt(result.length - trailing.length - 1))) {
      result = result.slice(0, result.length - trailing.length);
    }
  }
  return result;
}

function compactLayout(text: string, title = false): string {
  const prose = (s: string) => title ? s.replace(/(?<=[。：；！？])\n{2,}(?=[\p{Script=Han}$]|$)/gu, "\n") : s;
  const formula = /(?<!\\)\$\$([\s\S]+?)(?<!\\)\$\$|(?<!\\)\$([^$\n]+?)(?<!\\)\$/gu;
  let output = "";
  let last = 0;
  for (let match = formula.exec(text); match !== null; match = formula.exec(text)) {
    const displayBody = match[1];
    const delimiter = displayBody === undefined ? "$" : "$$";
    const body = displayBody ?? match[2] ?? "";
    output += compactBoundary(prose(text.slice(last, match.index)), last > 0, true);
    output += delimiter + (title ? body : body.replace(UNIT_SPACE, "")) + delimiter;
    last = match.index + match[0].length;
  }
  return output + compactBoundary(prose(text.slice(last)), last > 0, false);
}

function skipJsonString(raw: string, start: number): number {
  let index = start + 1;
  while (index < raw.length) {
    const char = raw.charAt(index);
    if (char === "\\") index += 2;
    else if (char === '"') return index + 1;
    else index += 1;
  }
  return index;
}

function skipJsonWhitespace(raw: string, start: number): number {
  let index = start;
  while (/\s/u.test(raw.charAt(index))) index += 1;
  return index;
}

function findDisplaySpan(raw: string, field: "title" | "explanation"): DisplaySpan | undefined {
  let depth = 0;
  let found: DisplaySpan | undefined;
  for (let index = 0; index < raw.length; ) {
    const char = raw.charAt(index);
    if (char === '"') {
      const end = skipJsonString(raw, index);
      if (depth === 1) {
        const colon = skipJsonWhitespace(raw, end);
        if (raw.charAt(colon) === ":" && JSON.parse(raw.slice(index, end)) === field) {
          if (found !== undefined) return undefined;
          const valueStart = skipJsonWhitespace(raw, colon + 1);
          if (raw.charAt(valueStart) !== '"') return undefined;
          const valueEnd = skipJsonString(raw, valueStart);
          found = { start: valueStart, end: valueEnd };
          index = valueEnd;
          continue;
        }
      }
      index = end;
      continue;
    }
    if (char === "{" || char === "[") depth += 1;
    else if (char === "}" || char === "]") depth -= 1;
    index += 1;
  }
  return found;
}

export function compactExplanationLine(raw: string): string {
  const parsed = tryParseJson(raw);
  if (!parsed.ok) return raw;
  const record = asRecord(parsed.value);
  if (record === undefined) return raw;
  const type = record["type"];
  if (typeof type !== "string" || !EXPLAINED_QUESTION_TYPES.has(type)) return raw;
  const explanation = record["explanation"];
  if (typeof explanation !== "string") return raw;
  if (normalizeDisplayText(explanation).length <= LIMITS.explanationMax) return raw;
  if (checkLatex(explanation) !== null) return raw;
  const compacted = compactLayout(explanation);
  if (compacted === explanation || checkLatex(compacted) !== null) return raw;
  if (normalizeDisplayText(compacted).length > LIMITS.explanationMax) return raw;
  const span = findDisplaySpan(raw, "explanation");
  if (span === undefined || JSON.parse(raw.slice(span.start, span.end)) !== explanation) return raw;
  return raw.slice(0, span.start) + JSON.stringify(compacted) + raw.slice(span.end);
}

// 超长中文简答题只清理正文与公式间的空白及段间多余空行。公式、数字、换行分隔的表格均保留。
export function compactQuizTitleLine(raw: string): string {
  const parsed = tryParseJson(raw);
  const record = parsed.ok ? asRecord(parsed.value) : undefined;
  if (record?.["type"] !== "short") return raw;
  const title = record["title"];
  if (typeof title !== "string" || normalizeDisplayText(title).length <= LIMITS.titleMax ||
    !/\p{Script=Han}/u.test(title) || !title.includes("$") ||
    /代码|空格|空行|缩进|排版|格式化|诗歌|\x60|____|\t/u.test(title) || checkLatex(title) !== null) return raw;
  const compacted = compactLayout(title, true);
  if (compacted === title || normalizeDisplayText(compacted).length > LIMITS.titleMax ||
    checkLatex(compacted) !== null) return raw;
  const span = findDisplaySpan(raw, "title");
  if (!span || JSON.parse(raw.slice(span.start, span.end)) !== title) return raw;
  return raw.slice(0, span.start) + JSON.stringify(compacted) + raw.slice(span.end);
}
