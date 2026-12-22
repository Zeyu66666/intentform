import { splitFillInput } from "@intentform/schema";
import { asRecord, readString, tryParseJson } from "./json.ts";

export interface ParsedSolverEntry {
  readonly id: string;
  readonly verdict: "solved" | "unsure";
  readonly answer: unknown;
  readonly reason?: string;
}

export function parseSolverLine(raw: string): ParsedSolverEntry | undefined {
  const trimmed = raw.trim();
  if (trimmed === "" || trimmed.startsWith("```")) return undefined;

  const parsed = tryParseJson(trimmed);
  if (!parsed.ok) return undefined;

  const record = asRecord(parsed.value);
  if (record === undefined) return undefined;

  const id = readString(record, "id")?.trim();
  if (id === undefined || id === "") return undefined;

  const rawReason = readString(record, "reason")?.trim();
  const reasonPart = rawReason !== undefined && rawReason !== "" ? { reason: rawReason } : {};

  const rawVerdict = readString(record, "verdict")?.trim();
  if (rawVerdict === "solved") {
    return {
      id,
      verdict: "solved",
      answer: record["answer"],
      ...reasonPart,
    };
  }
  if (rawVerdict === "unsure") {
    return {
      id,
      verdict: "unsure",
      answer: undefined,
      ...reasonPart,
    };
  }
  return {
    id,
    verdict: "unsure",
    answer: undefined,
    ...reasonPart,
  };
}

export function parseMultiCandidate(
  rawAnswer: unknown,
  optionIds: ReadonlySet<string>,
): readonly string[] | undefined {
  if (!Array.isArray(rawAnswer) || rawAnswer.length === 0) return undefined;
  const candidate: string[] = [];
  const seen = new Set<string>();
  for (const entry of rawAnswer) {
    if (typeof entry !== "string") return undefined;
    const id = entry.trim();
    if (id === "" || !optionIds.has(id) || seen.has(id)) return undefined;
    seen.add(id);
    candidate.push(id);
  }
  return candidate;
}

export function parseFillCandidate(rawAnswer: unknown, expectedBlanks: number): readonly string[] | undefined {
  if (typeof rawAnswer === "string") {
    if (rawAnswer.trim() === "") return undefined;
    const segments = splitFillInput(rawAnswer, expectedBlanks).map((segment) => segment.trim());
    if (segments.length !== expectedBlanks || segments.some((segment) => segment === "")) {
      return undefined;
    }
    return segments;
  }
  if (Array.isArray(rawAnswer)) {
    if (rawAnswer.length !== expectedBlanks) return undefined;
    const segments: string[] = [];
    for (const entry of rawAnswer) {
      if (typeof entry !== "string") return undefined;
      const trimmed = entry.trim();
      if (trimmed === "") return undefined;
      segments.push(trimmed);
    }
    return segments;
  }
  return undefined;
}

export function parseNumberCandidate(rawAnswer: unknown): number | undefined {
  if (typeof rawAnswer === "number") {
    return Number.isFinite(rawAnswer) ? rawAnswer : undefined;
  }
  if (typeof rawAnswer === "string") {
    const trimmed = rawAnswer.trim();
    if (trimmed === "") return undefined;
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}
