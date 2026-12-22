import {
  FIELD_TYPE_LABELS,
  compareWithBlueprint,
  type FormBlueprint,
  type SseEventBody,
  formatVerifySummary,
  serializeDisputePayload,
} from "@intentform/schema";
import type { AcceptedField } from "./generate-lines.ts";
import { LlmError } from "./errors.ts";
import type { LlmLogger } from "./logger.ts";
import type { Clock, DeltaSource } from "./sources.ts";
import {
  createDefaultVerifier,
  stripAnswersForVerify,
  toDisputePayload,
  type VerifyFormResult,
} from "./verify.ts";
import type { GenerationUsage } from "./generate-usage.ts";
import type { GeneratorDeps } from "./generate.ts";

export function blueprintSummaryEvent(blueprint: FormBlueprint, fields: readonly AcceptedField[]): SseEventBody {
  // 蓝图 vs 成品：真实发生的偏差，写进时间线。数与判定都在 schema 的纯函数里，
  // eval 报告用的是同一份口径。
  // 题量按**题目**算（分节不算），与蓝图的 totalCount 同一口径。
  const itemCount = fields.filter((field) => field.node.type !== "section").length;
  const deviation = compareWithBlueprint(blueprint, {
    items: fields.map((field) => field.node),
    totalScore: fields.reduce(
      (sum, field) => sum + ("score" in field.node ? (field.node.score ?? 0) : 0),
      0,
    ),
    objectives: blueprint.knowledgePoints.map((point) => ({ id: point.id, name: point.name })),
  });
  // 偏差不能只说「有偏差」：分节错位（解答题里混进填空题）与配额缺失要指名到题，
  // 否则教师只能从头翻整份卷子。
  const notes: string[] = [];
  if (deviation.sectionMismatches.length > 0) {
    notes.push(
      `分节题量：${deviation.sectionMismatches
        .slice(0, 4)
        .map((item) => `「${item.title}」计划 ${String(item.planned)} 题、实际 ${String(item.actual)} 题`)
        .join("；")}`,
    );
  }
  if (deviation.sectionTypeMismatches.length > 0) {
    notes.push(
      `分节题型：${deviation.sectionTypeMismatches
        .slice(0, 4)
        .map(
          (item) =>
            `「${item.section}」里的 ${item.itemId} 是${FIELD_TYPE_LABELS[item.type]}，该节应为${item.expected
              .map((type) => FIELD_TYPE_LABELS[type])
              .join("/")}`,
        )
        .join("；")}`,
    );
  }
  if (deviation.quotaMismatches.length > 0) {
    notes.push(
      `配额：${deviation.quotaMismatches
        .slice(0, 4)
        .map(
          (item) =>
            `${item.knowledgePoint} · ${FIELD_TYPE_LABELS[item.type]} 计划 ${String(item.planned)} 道、实际 ${String(item.actual)} 道`,
        )
        .join("；")}`,
    );
  }
  // 逐题规格：按题号 + 字段 id 点名，教师据此直接改那一题，而不是通读整卷。
  if (deviation.itemMismatches.length > 0) {
    notes.push(
      `逐题：${deviation.itemMismatches
        .slice(0, 4)
        .map(
          (item) =>
            `第 ${String(item.number)} 题${item.missing ? "（缺）" : `（${item.itemId}）`}${item.reasons.join("、")}`,
        )
        .join("；")}${deviation.itemMismatches.length > 4 ? ` 等 ${String(deviation.itemMismatches.length)} 题` : ""}`,
    );
  }
  return {
    type: "thinking",
    kind: "summary",
    delta: `蓝图对照：题量 ${String(blueprint.totalCount)} → ${String(itemCount)}（差 ${String(deviation.countDelta)}）；总分差 ${String(deviation.scoreDelta)}${notes.length === 0 ? "" : `；${notes.join("；")}`}；${deviation.isExact ? "题型、知识点与分节完全对上" : "结构与蓝图有偏差"}`,
  };
}

interface VerificationInput {
  readonly deps: GeneratorDeps;
  readonly fields: readonly AcceptedField[];
  readonly logger: LlmLogger;
  readonly wallClock: Clock;
  readonly usage: GenerationUsage;
  readonly label: DeltaSource["label"];
  readonly signal: AbortSignal | undefined;
}

export async function* verificationEvents({
  deps, fields, logger, wallClock, usage, label, signal,
}: VerificationInput): AsyncGenerator<SseEventBody, void, undefined> {
  const items = fields.map((field) => field.node);
  const verifier =
    deps.verify ??
    createDefaultVerifier(deps.config, {
      clock: wallClock,
      ...(label === "live" ? { onUsage: usage.verificationReporter() } : {}),
      logger,
    });

  let verification: VerifyFormResult;
  try {
    verification = await verifier(
      items,
      signal === undefined ? undefined : { signal },
    );
  } catch (error) {
    // replay 未命中/配置错误与用户取消必须显式外抛，绝不静默伪造核对通过或回落 mock。
    if (
      (error instanceof LlmError &&
        (error.code === "llm_config" || error.code === "llm_cancelled")) ||
      signal?.aborted === true
    ) {
      throw error;
    }
    logger(
      "warn",
      "answer verification failed",
      error instanceof Error ? error.message : String(error),
    );
    const blindItems = stripAnswersForVerify(items);
    verification = {
      results: blindItems.map((item) => ({
        id: item.id,
        itemType: item.type,
        verdict: "unsure" as const,
      })),
      summary: {
        total: blindItems.length,
        agree: 0,
        disagree: 0,
        unsure: blindItems.length,
      },
    };
  }

  const fieldById = new Map<string, AcceptedField>(
    fields.map((field) => [field.node.id, field]),
  );
  for (const result of verification.results) {
    if (result.verdict !== "disagree") continue;
    const field = fieldById.get(result.id);
    if (field === undefined) continue;
    const payload = toDisputePayload(result);
    yield {
      type: "field_error",
      index: field.index,
      id: field.node.id,
      codes: ["E_ANSWER_DISPUTED"],
      raw: serializeDisputePayload(payload),
    };
  }
  yield {
    type: "thinking",
    kind: "summary",
    delta: formatVerifySummary(verification.summary),
  };
}
