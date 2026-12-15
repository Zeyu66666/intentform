/**
 * 薄弱点巩固卷蓝图路由：`POST /api/forms/:id/remedial-blueprint`（P46）。
 *
 * 安全红线（AGENTS.md §5）：
 * - 路由层只读取聚合后的 `masteryMatrix` 与题干级高频干扰项 `distractorStems`
 *   （`itemTitle` / `topOptionLabel` / `wrongRate`），**绝不**把 `answers_json` 或任何
 *   学生作答原文传入 `buildRemedialPlan`。
 * - 严格按 `resolved.versionId` 聚合提交，不跨版本合并。
 * - 只读规划，不写库；教师确认并走既有生成流程保存新表单时才写入 `form_derivations`。
 */

import {
  buildRemedialPlan,
  demoTitleForDisplay,
  formForDisplay,
  formSchema,
  remedialBlueprintRequestSchema,
  type ItemStat,
  type RemedialAggregateInput,
  type RemedialBlueprintResponse,
  type RemedialDistractorStem,
} from "@intentform/schema";
import { itemStatsOf, loadGradesBySubmission, masteryMatrixOf } from "./analytics-route.ts";
import { findVersion } from "./db/forms.ts";
import { submissionsForAnalysis } from "./submission-selection.ts";
import { requireOwnedForm } from "./forms-route.ts";
import {
  describeZodError,
  readJsonBody,
  sendApiError,
  sendJson,
  type RouteContext,
} from "./http.ts";

const REMEDIAL_BODY_MAX_BYTES = 32 * 1024;

/**
 * 从逐题聚合统计提取高频误选线索（只含题目题干、选项文字与错误选择率，
 * 与学生作答原文物理隔离）。
 */
function distractorStemsOf(itemStats: readonly ItemStat[]): readonly RemedialDistractorStem[] {
  const stems: RemedialDistractorStem[] = [];
  for (const stat of itemStats) {
    if (stat.total <= 0) continue;
    if (stat.knowledgePoint === undefined) continue;
    if (stat.options === undefined) continue;
    const topOpt = stat.options.find((opt) => opt.isTopDistractor && opt.rate !== null);
    if (topOpt === undefined || topOpt.rate === null) continue;
    stems.push({
      objectiveId: stat.knowledgePoint,
      ...(stat.bloom === undefined ? {} : { bloom: stat.bloom }),
      itemTitle: stat.title,
      topOptionLabel: topOpt.label,
      wrongRate: topOpt.rate,
    });
  }
  return stems;
}

export async function handleRemedialBlueprint(ctx: RouteContext): Promise<void> {
  const formId = ctx.params["id"];
  if (formId === undefined) {
    sendApiError(ctx.res, "not_found", "表单不存在");
    return;
  }
  const form = requireOwnedForm(ctx, formId);
  if (form === undefined) return;

  const body = await readJsonBody(ctx, REMEDIAL_BODY_MAX_BYTES, "巩固卷请求体过大");
  if (!body.ok) return;
  const parsed = remedialBlueprintRequestSchema.safeParse(body.value);
  if (!parsed.success) {
    sendApiError(ctx.res, "bad_request", describeZodError(parsed.error));
    return;
  }

  const versionId = parsed.data.versionId ?? form.published_version_id;
  if (versionId === null) {
    sendApiError(ctx.res, "not_found", "表单尚未发布，暂无可诊断版本");
    return;
  }
  const version = findVersion(ctx.db, form.id, versionId);
  if (version === undefined) {
    sendApiError(ctx.res, "not_found", "该版本不属于这份表单");
    return;
  }

  let raw: unknown;
  try {
    raw = JSON.parse(version.schema_json);
  } catch {
    sendApiError(ctx.res, "internal", "版本快照损坏");
    return;
  }
  const schemaResult = formSchema.safeParse(raw);
  if (!schemaResult.success) {
    sendApiError(ctx.res, "internal", "版本快照损坏");
    return;
  }
  const schema = formForDisplay(schemaResult.data);
  if (schema.meta.kind !== "quiz") {
    sendApiError(ctx.res, "unprocessable", "问卷类表单不支持生成薄弱点巩固卷");
    return;
  }

  // 严格只聚合目标版本的提交，禁止跨版本合并。
  const { effectiveRows: rows } = submissionsForAnalysis(ctx.db, form.id, version.id);
  const gradesBySubmission = loadGradesBySubmission(ctx.db, rows);
  const itemStats = itemStatsOf(schema, rows);
  const masteryMatrix = masteryMatrixOf(schema, rows, gradesBySubmission, itemStats);
  const points = new Set(masteryMatrix.rows.map(row => row.objectiveId));
  if (parsed.data.targets.some(target => !points.has(target.objectiveId))) {
    sendApiError(ctx.res, "unprocessable", "这版测验中找不到所选知识点，请刷新看板后重新选择。");
    return;
  }
  const distractorStems = distractorStemsOf(itemStats);

  const planInput: RemedialAggregateInput = {
    sourceTitle: demoTitleForDisplay(form.title, schemaResult.data),
    objectives: schema.meta.objectives.map((obj) => ({ id: obj.id, name: obj.name })),
    masteryMatrix,
    targets: parsed.data.targets,
    distractorStems,
    totalCount: parsed.data.totalCount,
  };
  const plan = buildRemedialPlan(planInput);

  const response: RemedialBlueprintResponse = {
    ok: true,
    versionId: version.id,
    blueprint: plan.blueprint,
    requirement: plan.requirement,
    weakSummary: plan.weakSummary,
  };
  sendJson(ctx.res, 200, response);
}
