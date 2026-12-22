import {
  LIMITS,
  type BlueprintItemSpec,
  type ErrorCode,
  type FormKind,
  type SseEventBody,
} from "@intentform/schema";
import type { FailedLine } from "./repair.ts";
import { promptMajor } from "./prompt.ts";
import { normalizeCodes, validateLine, type GeneratedNode } from "./validate-line.ts";

export interface AcceptedField {
  readonly index: number;
  readonly node: GeneratedNode;
}

/** 一行校验后的归类结果。 */
export type LineOutcome =
  | { readonly kind: "accepted"; readonly field: AcceptedField }
  | { readonly kind: "rejected"; readonly failure: FailedLine };

export function fieldErrorEvent(failure: FailedLine): SseEventBody {
  return {
    type: "field_error",
    index: failure.index,
    id: failure.id,
    codes: [...failure.codes],
    raw: failure.raw.slice(0, LIMITS.rawLineMax),
  };
}

export function checkBatchSpecCompliance(
  node: GeneratedNode,
  spec: BlueprintItemSpec,
): { readonly codes: readonly ErrorCode[]; readonly details: readonly string[] } {
  const codes: ErrorCode[] = [];
  const details: string[] = [];
  if (node.type !== spec.type) {
    codes.push("E_SCHEMA_SHAPE");
    details.push(`题型应为 ${spec.type}，实际返回 ${node.type}`);
  }
  if (node.type !== "section" && node.type !== "scale") {
    if (node.score !== spec.score) {
      codes.push("E_SCORE_SUM");
      details.push(`分值应为 ${String(spec.score)}，实际返回 ${String(node.score ?? 0)}`);
    }
    if (node.knowledgePoint !== spec.knowledgePoint) {
      codes.push("E_KP_UNKNOWN");
      details.push(
        `主考点 knowledgePoint 应为 "${spec.knowledgePoint}"，实际返回 "${node.knowledgePoint ?? "(空)"}"`,
      );
    }
  }
  return { codes: normalizeCodes(codes), details };
}

export function validateGeneratedLine(raw: string, seenIds: ReadonlySet<string>, kind: FormKind, version: string) {
  const major = promptMajor(version);
  return validateLine(raw, { seenIds, kind, compactExplanation: major >= 14, compactTitle: major >= 16 });
}
