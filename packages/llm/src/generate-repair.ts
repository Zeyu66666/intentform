import { LIMITS, type ErrorCode, type SseEventBody } from "@intentform/schema";
import { LlmError } from "./errors.ts";
import type { PlannedBatchItem } from "./generate-batches.ts";
import type { FailedLine, RepairHook } from "./repair.ts";
import type { Clock } from "./sources.ts";
import { isStrictSubset, normalizeCodes, validateLine } from "./validate-line.ts";
import { reconcileGeneratedItemConsistency } from "./generate-consistency.ts";
import {
  type AcceptedField,
  checkBatchSpecCompliance,
  validateGeneratedLine,
  type GenerationLineContext,
} from "./generate-lines.ts";
import type { GenerationUsage } from "./generate-usage.ts";

interface RepairGenerationContext {
  readonly repair: RepairHook;
  readonly usage: GenerationUsage;
  readonly lineContext: GenerationLineContext;
  readonly failures: FailedLine[];
  readonly parallelEntryBySlot: ReadonlyMap<number, PlannedBatchItem>;
  readonly effectiveVersion: string;
  readonly requirement: string;
  readonly signal: AbortSignal | undefined;
  readonly clock: Clock;
  readonly startedAt: number;
}

/** 只重试错误集合严格收缩的原槽位。共享整卷预算，返回最终修复计数。 */
export async function* repairGeneration({
  repair, usage, lineContext, failures, parallelEntryBySlot, effectiveVersion,
  requirement, signal, clock, startedAt,
}: RepairGenerationContext): AsyncGenerator<SseEventBody, number, undefined> {
  const { fields, seenIds, kind, logger } = lineContext;
  const { paid, outOfBudget } = usage;
  let repairs = 0;
  let pending = failures.slice();
  for (const round of [1, 2] as const) {
    if (pending.length === 0 || outOfBudget()) break;
    let replacements: readonly string[];
    try {
      signal?.throwIfAborted();
      const onUsage = paid ? usage.reserve() : undefined;
      replacements = await repair({
        ...(onUsage ? { onUsage } : {}),
        requirement, round, lines: pending,
        ...(signal === undefined ? {} : { signal }),
      });
      signal?.throwIfAborted();
    } catch (error) {
      if (signal?.aborted || (error instanceof LlmError && error.code === "llm_cancelled")) {
        throw new LlmError("llm_cancelled", "生成已被取消");
      }
      logger("warn", "repair hook failed", error instanceof Error ? error.message : String(error));
      break;
    }
    if (replacements.length === 0) break;

    // 只重试本轮错误集合严格收缩的行。按原槽位记账，不用重复或空 id 删除其他行。
    const retry: FailedLine[] = [];
    const candidates = new Map<string, string>();
    for (const line of replacements) {
      const { id } = validateLine(line);
      if (id && !candidates.has(id)) candidates.set(id, line);
    }
    for (const failure of pending) {
      const replacement = fields.length < LIMITS.fieldsMax ? candidates.get(failure.id) : undefined;
      candidates.delete(failure.id);
      const replacementOutcome =
        replacement === undefined ? undefined : validateGeneratedLine(replacement, seenIds, kind, effectiveVersion);
      const replacementReconciled =
        replacementOutcome !== undefined && replacementOutcome.ok
          ? reconcileGeneratedItemConsistency(replacementOutcome.node, kind, effectiveVersion)
          : undefined;
      const parallelTarget = parallelEntryBySlot.get(failure.index);
      const replacementSpecCompliance =
        parallelTarget !== undefined &&
        replacementOutcome !== undefined &&
        replacementOutcome.ok &&
        replacementReconciled !== undefined &&
        replacementReconciled.status !== "conflict"
          ? checkBatchSpecCompliance(replacementReconciled.node, parallelTarget.spec)
          : undefined;
      const afterCodes: readonly ErrorCode[] =
        replacementOutcome === undefined
          ? failure.codes
          : !replacementOutcome.ok
            ? replacementOutcome.codes
            : replacementReconciled?.status === "conflict"
              ? normalizeCodes(["E_ANSWER_NOT_IN_OPTIONS"])
              : replacementSpecCompliance !== undefined && replacementSpecCompliance.codes.length > 0
                ? replacementSpecCompliance.codes
                : [];
      const reduced = isStrictSubset(afterCodes, failure.codes);
      const fixed = reduced && afterCodes.length === 0;
      const slotIndex = failures.indexOf(failure);
      if (fixed && replacementOutcome?.ok && replacementReconciled && replacementReconciled.status !== "conflict") {
        seenIds.add(replacementOutcome.id);
        const field: AcceptedField = { index: failure.index, node: replacementReconciled.node };
        fields.push(field);
        repairs += 1;
        failures.splice(slotIndex, 1);
        yield { type: "field", index: field.index, node: field.node, tMs: clock() - startedAt };
      } else if (reduced && replacement && replacementOutcome) {
        const partial: FailedLine = {
          ...failure, codes: normalizeCodes(afterCodes), raw: replacement.slice(0, LIMITS.rawLineMax),
          detail: !replacementOutcome.ok ? replacementOutcome.detail
            : replacementReconciled?.status === "conflict" ? replacementReconciled.note
            : (replacementSpecCompliance?.details ?? []).join("；"),
        };
        failures[slotIndex] = partial;
        retry.push(partial);
      }
      yield {
        type: "repair",
        id: failure.id === "" ? `line_${String(failure.index)}` : failure.id,
        round,
        codesBefore: [...failure.codes],
        codesAfter: [...normalizeCodes(afterCodes)],
        status: fixed ? "fixed" : "failed",
      };
    }
    pending = retry;
  }
  return repairs;
}
