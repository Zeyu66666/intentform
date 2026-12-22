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
import type { PlannedBatchItem } from "./generate-batches.ts";
import type { LlmLogger } from "./logger.ts";
import { reconcileGeneratedItemConsistency } from "./generate-consistency.ts";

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

export interface GenerationLineContext {
  readonly fields: AcceptedField[];
  readonly seenIds: Set<string>;
  readonly kind: FormKind;
  readonly logger: LlmLogger;
}

/** 单流和分批共用校验与写入。分批失败由所属批次保留，待重试结束再交给修复环。 */
export function acceptGeneratedLine(
  { fields, seenIds, kind, logger }: GenerationLineContext,
  raw: string,
  index: number,
  version: string,
  target?: PlannedBatchItem,
): LineOutcome {
  const reject = (id: string, codes: readonly ErrorCode[], detail: string, input = raw.slice(0, LIMITS.rawLineMax)): LineOutcome => ({
    kind: "rejected",
    failure: { index, id: target?.recommendedId ?? id, raw: input, codes, detail },
  });
  if (fields.length >= LIMITS.fieldsMax) {
    return reject("", normalizeCodes(["E_SCHEMA_SHAPE"]), `超过单表单节点上限 ${String(LIMITS.fieldsMax)}`);
  }
  const outcome = validateGeneratedLine(raw, seenIds, kind, version);
  if (!outcome.ok) return reject(outcome.id, outcome.codes, outcome.detail, outcome.raw);
  if (target) {
    const spec = checkBatchSpecCompliance(outcome.node, target.spec);
    if (spec.codes.length > 0) return reject(outcome.id, spec.codes, spec.details.join("；"));
  }
  const reconciled = reconcileGeneratedItemConsistency(outcome.node, kind, version);
  if (reconciled.status === "conflict") {
    logger("warn", "rejected self-contradictory generated item", `${outcome.id}: ${reconciled.note}`);
    return reject(outcome.id, normalizeCodes(["E_ANSWER_NOT_IN_OPTIONS"]), reconciled.note);
  }
  if (reconciled.status === "corrected") {
    logger("info", "reconciled generated answer with explanation", `${outcome.id}: ${reconciled.note}`);
  }
  seenIds.add(reconciled.node.id);
  const field = { index, node: reconciled.node };
  fields.push(field);
  return { kind: "accepted", field };
}
