import type { FigureSpec } from "@intentform/schema";
import { FIGURE_PROMPT_VERSION, type ReadyFigurePlanResult } from "./figure-contract.ts";

export function readyMockFigure(spec: FigureSpec, alt: string): ReadyFigurePlanResult {
  return {
    ok: true,
    status: "ready",
    spec,
    alt,
    legend: [],
    source: "mock",
    promptVersion: FIGURE_PROMPT_VERSION,
  };
}

export function roundTo(value: number, digits: number): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function normalizeMathText(raw: string): string {
  return raw
    .replace(/[−－–]/gu, "-")
    .replace(/＋/gu, "+")
    .replace(/＝/gu, "=")
    .replace(/²/gu, "^2")
    .replace(/\\frac\{(-?\d+(?:\.\d+)?)\}\{(-?\d+(?:\.\d+)?)\}/gu, (_match, num: string, den: string) => {
      const denominator = Number(den);
      if (!Number.isFinite(denominator) || denominator === 0) return "1";
      return String(roundTo(Number(num) / denominator, 3));
    })
    .replace(/(?<![\d.])(\d+)\s*\/\s*(\d+)(?![\d.])/gu, (_match, num: string, den: string) => {
      const denominator = Number(den);
      if (!Number.isFinite(denominator) || denominator === 0) return "1";
      return String(roundTo(Number(num) / denominator, 3));
    });
}

export function parseLeadingCoeff(raw: string | undefined): number {
  const trimmed = (raw ?? "").replace(/\s+/gu, "");
  if (trimmed === "" || trimmed === "+") return 1;
  if (trimmed === "-") return -1;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : 1;
}
