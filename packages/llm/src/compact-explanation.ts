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

interface ExplanationSpan {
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

function compactLayout(text: string): string {
  const formula = /(?<!\\)\$\$([\s\S]+?)(?<!\\)\$\$|(?<!\\)\$([^$\n]+?)(?<!\\)\$/gu;
  let output = "";
  let last = 0;
  for (let match = formula.exec(text); match !== null; match = formula.exec(text)) {
    const displayBody = match[1];
    const delimiter = displayBody === undefined ? "$" : "$$";
    const body = displayBody ?? match[2] ?? "";
    output += compactBoundary(text.slice(last, match.index), last > 0, true);
    output += delimiter + body.replace(UNIT_SPACE, "") + delimiter;
    last = match.index + match[0].length;
  }
  return output + compactBoundary(text.slice(last), last > 0, false);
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

function findExplanationSpan(raw: string): ExplanationSpan | undefined {
  let depth = 0;
  let found: ExplanationSpan | undefined;
  for (let index = 0; index < raw.length; ) {
    const char = raw.charAt(index);
    if (char === '"') {
      const end = skipJsonString(raw, index);
      if (depth === 1) {
        const colon = skipJsonWhitespace(raw, end);
        if (raw.charAt(colon) === ":" && JSON.parse(raw.slice(index, end)) === "explanation") {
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
  const span = findExplanationSpan(raw);
  if (span === undefined || JSON.parse(raw.slice(span.start, span.end)) !== explanation) return raw;
  return raw.slice(0, span.start) + JSON.stringify(compacted) + raw.slice(span.end);
}
