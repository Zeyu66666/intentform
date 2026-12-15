/**
 * 教师端看板：数字表与 CSV 导出。
 *
 * 三条硬约束：
 * 1. **默认当前发布版**，`?versionId=` 可切历史版；**跨版本不合并**——不同版本的
 *    题目集合与满分都可能不同，混在一起算平均分是错的（《计划 v3.0》§3.5 规则 2）。
 * 2. `count === 0` 时 `avgScore` 是 `null` 而不是 `0`：0 分和「还没人交」不是一回事。
 * 3. CSV 表头 = `CSV_BASE_COLUMNS` 四列 + 每个字段 id 一列；**绝不出现 `answer` 列**，
 *    单元格按 RFC 4180 转义（含 `,` `"` 换行时加引号、内部 `"` 变 `""`）。
 *    多选答案用 `|` 连接，因为逗号已经是列分隔符了。
 */

import {
  BLOOM_LEVELS,
  CSV_BASE_COLUMNS,
  CSV_CONTENT_TYPE,
  compareMasteryMatrices,
  coverageMatrixOf,
  objectiveLabel,
  formForDisplay,
  formSchema,
  redactRosterLabel,
  type BloomLevel,
  type CollectionOptionStat,
  type CollectionStat,
  type DerivedFromComparison,
  type FormItem,
  type FormSchema,
  type ItemStat,
  type MasteryCell,
  type MasteryDistractorRef,
  type MasteryMatrix,
  type MasteryMatrixRow,
  type QuizOptionStat,
  type RosterEntry,
  type RosterMemberStatus,
  type RosterStatusSummary,
  type SubmissionRow as SubmissionRowDto,
  type SubmissionSummary,
  type SubmissionsResponse,
} from "@intentform/schema";
import {
  getCollectionControl,
  listRosterEntries,
  listSubmissionIdentities,
  type SubmissionIdentityRecord,
} from "./db/classroom.ts";
import { findForm, findFormDerivation, findVersion } from "./db/forms.ts";
import type { Db } from "./db/index.ts";
import { listManualGrades, listSubmissionsByVersion, type SubmissionRow } from "./db/submissions.ts";
import { requireOwnedForm } from "./forms-route.ts";
import { parseAnswers } from "./grade-route.ts";
import {
  answerableFieldIds,
  applyManualGrades,
  correctnessItemsOf,
  isAnswered,
  isJudgeableItem,
  judgeItem,
  maxScoreOf,
  shortItemsOf,
  type AnswerValue,
  type JudgeableItem,
} from "./grading.ts";
import type { RouteContext } from "./http.ts";
import { sendApiError, sendJson } from "./http.ts";

interface ResolvedVersion {
  readonly versionId: string;
  readonly versionN: number;
  readonly schema: FormSchema;
}

/**
 * 解析「要看哪个版本」：缺省当前发布版。
 * 未发布的表单没有可看的版本——`SubmissionSummary.versionId` 不可空，塞不了 null，
 * 所以直接 404，而不是编一个空版本出来。
 */
function resolveAnalyticsVersion(
  ctx: RouteContext,
  formId: string,
  publishedVersionId: string | null,
): ResolvedVersion | undefined {
  const requested = ctx.url.searchParams.get("versionId");
  const versionId =
    requested === null || requested === "" ? publishedVersionId : requested;
  if (versionId === null) {
    sendApiError(ctx.res, "not_found", "表单尚未发布，暂无看板数据");
    return undefined;
  }
  const version = findVersion(ctx.db, formId, versionId);
  if (version === undefined) {
    sendApiError(ctx.res, "not_found", "该版本不属于这份表单");
    return undefined;
  }
  let raw: unknown;
  try {
    raw = JSON.parse(version.schema_json);
  } catch {
    sendApiError(ctx.res, "internal", "版本快照损坏");
    return undefined;
  }
  const schema = formSchema.safeParse(raw);
  if (!schema.success) {
    sendApiError(ctx.res, "internal", "版本快照损坏");
    return undefined;
  }
  return { versionId: version.id, versionN: version.n, schema: formForDisplay(schema.data) };
}

/**
 * 一条提交的对外形状：自动分 + 人工分 + 待批改额度 + 学生答案。
 *
 * `applyManualGrades` 是**唯一**的合并口径，看板、批改响应、CSV 都调它；
 * 三处各算一遍迟早会出现"看板 28 分、CSV 30 分"这种对不上的账。
 */
function toDto(
  row: SubmissionRow,
  gradeMap: Readonly<Record<string, number>>,
  schema: FormSchema,
): SubmissionRowDto {
  const effect = applyManualGrades(schema, gradeMap);
  return {
    submissionId: row.id,
    createdAt: row.created_at,
    score: row.score + effect.manualScore,
    maxScore: row.max_score,
    pendingScore: effect.pendingScore,
    manualScores: gradeMap,
    answers: parseAnswers(row.answers_json),
  };
}

/**
 * 平均分保留两位小数；**没有提交时是 `null`**。
 *
 * 口径要写死在这里，免得后来人误判：`null` 只表示「这个版本一条提交都没有」。
 * survey 的提交 `max_score` 是 0（没有判分题），`score` 也是 0，所以 survey 有提交时
 * `avgScore` 是 `0` 而不是 `null`——看起来一样，语义完全不同：
 * 「没人交」看 `summary.count === 0`，「交了的都是 0 分」看 `avgScore === 0 && count > 0`。
 * 想区分这两件事只靠 `avgScore` 是做不到的，这也是 `count` 必须在 `summary` 里的原因。
 *
 * 省赛 R-02 之后**平均分用合并后的分数**（自动分 + 人工分）：教师看到的均分
 * 应当随批改进度上升，否则"批了 20 份还是一条平线"会让人以为批改没生效。
 * 未批完的卷子按"人工分已录部分"计入，`pendingCount` 同时给出还有几条没批完。
 */
function round4(value: number): number {
  return Math.round(value * 10000) / 10000;
}

/** 一次查完某批次提交的人工评分，避免 N+1 查询。 */
export function loadGradesBySubmission(
  db: Db,
  rows: readonly SubmissionRow[],
): ReadonlyMap<string, Readonly<Record<string, number>>> {
  const gradeRows = listManualGrades(
    db,
    rows.map((row) => row.id),
  );
  const gradesBySubmission = new Map<string, Record<string, number>>();
  for (const grade of gradeRows) {
    const bucket = gradesBySubmission.get(grade.submission_id) ?? {};
    bucket[grade.item_id] = grade.score;
    gradesBySubmission.set(grade.submission_id, bucket);
  }
  return gradesBySubmission;
}

/**
 * 测验选择题的逐选项分布与高频干扰项标记（P46）。
 * 分母统一为该版本提交份数；`isTopDistractor` 标记非正确项里选择次数最高且 > 0 的选项。
 */
function quizOptionStatsOf(
  item: Extract<FormItem, { type: "single" | "multi" }>,
  answersByRow: readonly Readonly<Record<string, AnswerValue>>[],
): readonly QuizOptionStat[] {
  const correctIds = new Set<string>(
    item.answer === undefined
      ? []
      : typeof item.answer === "string"
        ? [item.answer]
        : item.answer,
  );
  const counted = item.options.map((option) => {
    let count = 0;
    for (const answers of answersByRow) {
      const value = answers[item.id];
      if (value === undefined) continue;
      const segments = typeof value === "string" ? [value] : value;
      if (segments.includes(option.id)) count += 1;
    }
    return {
      optionId: option.id,
      label: option.text,
      count,
      rate: rateOf(count, answersByRow.length),
      isCorrect: correctIds.has(option.id),
    };
  });
  let maxWrongCount = 0;
  for (const opt of counted) {
    if (!opt.isCorrect && opt.count > maxWrongCount) {
      maxWrongCount = opt.count;
    }
  }
  return counted.map((opt) => ({
    ...opt,
    isTopDistractor: !opt.isCorrect && opt.count > 0 && opt.count === maxWrongCount,
  }));
}

/**
 * 逐题正确率（省赛 R-04）与选择题选项分布（P46）。
 *
 * 三个口径钉在这里，看板不再自己算：
 * 1. **分母是提交份数**，未作答按未答对计——把没做的题从分母里剔掉，会让
 *    「一半人跳过这题」看起来像「所有人都会」；
 * 2. **判定调 `judgeItem`**，与 `gradeSubmission` 同一个函数，不存在第二套口径；
 * 3. `total === 0` 时 `rate` 是 `null`。`0` 会被读成「全班全错」。
 *
 * 只遍历 `correctnessItemsOf`：分节、简答、量表与 survey 字段都不进来。
 */
export function itemStatsOf(
  schema: FormSchema,
  rows: readonly SubmissionRow[],
): readonly ItemStat[] {
  const answersByRow = rows.map((row) => parseAnswers(row.answers_json));
  const isQuiz = schema.meta.kind === "quiz";
  return correctnessItemsOf(schema).map((item) => {
    let answered = 0;
    let correct = 0;
    for (const answers of answersByRow) {
      const value = answers[item.id];
      if (value === undefined || !isAnswered(value)) continue;
      answered += 1;
      if (judgeItem(item, value)) correct += 1;
    }
    const options =
      isQuiz && (item.type === "single" || item.type === "multi")
        ? quizOptionStatsOf(item, answersByRow)
        : undefined;
    return {
      itemId: item.id,
      title: item.title,
      score: item.score ?? 0,
      total: rows.length,
      answered,
      correct,
      rate: rateOf(correct, rows.length),
      ...(options === undefined ? {} : { options }),
      ...(item.knowledgePoint === undefined ? {} : { knowledgePoint: item.knowledgePoint }),
      ...(item.bloom === undefined ? {} : { bloom: item.bloom }),
    };
  });
}

function buildMasteryCells(
  buildFor: (bloom: BloomLevel) => MasteryCell,
): Readonly<Record<BloomLevel, MasteryCell>> {
  return {
    remember: buildFor("remember"),
    understand: buildFor("understand"),
    apply: buildFor("apply"),
    analyze: buildFor("analyze"),
    evaluate: buildFor("evaluate"),
    create: buildFor("create"),
  };
}

/**
 * 班级知识点 × 布鲁姆掌握率矩阵（P46）。
 *
 * 严格只聚合入参 `rows`（同一版本提交），跨版本绝不合并；
 * 客观题沿用 `judgeItem`，简答题沿用 `gradesBySubmission`（按题面分值夹住）；
 * `survey` 无得分语义，恒返回空行矩阵。
 */
export function masteryMatrixOf(
  schema: FormSchema,
  rows: readonly SubmissionRow[],
  gradesBySubmission: ReadonlyMap<string, Readonly<Record<string, number>>> = new Map(),
  precomputedItemStats?: readonly ItemStat[],
): MasteryMatrix {
  if (schema.meta.kind === "survey") {
    return { blooms: BLOOM_LEVELS, rows: [] };
  }

  const objectives: { readonly id: string; readonly name: string }[] = [];
  const seenObjectiveIds = new Set<string>();
  for (const obj of schema.meta.objectives) {
    if (!seenObjectiveIds.has(obj.id)) {
      seenObjectiveIds.add(obj.id);
      objectives.push({ id: obj.id, name: obj.name });
    }
  }

  type ScoredItem = JudgeableItem | Extract<FormItem, { type: "short" }>;
  const itemsByCell = new Map<string, ScoredItem[]>();
  for (const item of schema.items) {
    if (!isJudgeableItem(item) && item.type !== "short") continue;
    const kp = item.knowledgePoint;
    if (kp !== undefined && !seenObjectiveIds.has(kp)) {
      seenObjectiveIds.add(kp);
      objectives.push({ id: kp, name: kp });
    }
    const bloom = item.bloom;
    if (kp === undefined || bloom === undefined) continue;
    const key = `${kp}\u0000${bloom}`;
    const bucket = itemsByCell.get(key);
    if (bucket === undefined) {
      itemsByCell.set(key, [item]);
    } else {
      bucket.push(item);
    }
  }

  const itemStats = precomputedItemStats ?? itemStatsOf(schema, rows);
  const statByItemId = new Map<string, ItemStat>(itemStats.map((stat) => [stat.itemId, stat]));
  const parsedSubmissions = rows.map((row) => ({
    id: row.id,
    answers: parseAnswers(row.answers_json),
  }));

  const matrixRows: MasteryMatrixRow[] = objectives.map((obj, index) => {
    let rowEarned = 0;
    let rowPossible = 0;

    const cells = buildMasteryCells((bloom) => {
      const cellItems = itemsByCell.get(`${obj.id}\u0000${bloom}`) ?? [];
      const cellMaxPerSubmission = cellItems.reduce((sum, item) => sum + (item.score ?? 0), 0);
      const possibleScore = rows.length * cellMaxPerSubmission;
      let earnedScore = 0;

      if (rows.length > 0 && cellItems.length > 0) {
        for (const submission of parsedSubmissions) {
          const manualGrades = gradesBySubmission.get(submission.id);
          for (const item of cellItems) {
            const fullScore = item.score ?? 0;
            if (fullScore <= 0) continue;
            if (item.type === "short") {
              const given = manualGrades?.[item.id];
              if (given !== undefined) {
                earnedScore += Math.max(0, Math.min(Math.trunc(given), fullScore));
              }
            } else {
              const raw = submission.answers[item.id];
              if (raw !== undefined && judgeItem(item, raw)) {
                earnedScore += fullScore;
              }
            }
          }
        }
      }

      let topDistractor: MasteryDistractorRef | undefined;
      for (const item of cellItems) {
        const stat = statByItemId.get(item.id);
        if (stat === undefined || stat.total <= 0 || stat.options === undefined) continue;
        const topOpt = stat.options.find((opt) => opt.isTopDistractor && opt.rate !== null);
        if (topOpt === undefined || topOpt.rate === null) continue;
        if (topDistractor === undefined || topOpt.rate > topDistractor.rate) {
          topDistractor = {
            itemId: stat.itemId,
            itemTitle: stat.title,
            optionLabel: topOpt.label,
            count: topOpt.count,
            rate: topOpt.rate,
          };
        }
      }

      rowEarned += earnedScore;
      rowPossible += possibleScore;

      return {
        objectiveId: obj.id,
        bloom,
        itemCount: cellItems.length,
        earnedScore,
        possibleScore,
        rate: possibleScore === 0 ? null : round4(earnedScore / possibleScore),
        ...(topDistractor === undefined ? {} : { topDistractor }),
      };
    });

    return {
      objectiveId: obj.id,
      objectiveName: objectiveLabel(obj, index),
      overallRate: rowPossible === 0 ? null : round4(rowEarned / rowPossible),
      cells,
    };
  });

  return {
    blooms: BLOOM_LEVELS,
    rows: matrixRows,
  };
}

/**
 * 若当前表单由某原测验派生，且原测验仍归当前教师所有、未删除且已发布，
 * 则按原测验当前发布版聚合掌握率矩阵并返回前后测对比摘要（P46）。
 */
function resolveDerivedFromComparison(
  db: Db,
  teacherId: string,
  formId: string,
  currentSubmissionCount: number,
  currentMatrix: MasteryMatrix,
): DerivedFromComparison | undefined {
  const sourceFormId = findFormDerivation(db, formId);
  if (sourceFormId === undefined) return undefined;
  const sourceForm = findForm(db, teacherId, sourceFormId);
  if (sourceForm === undefined || sourceForm.published_version_id === null) return undefined;
  const sourceVersion = findVersion(db, sourceForm.id, sourceForm.published_version_id);
  if (sourceVersion === undefined) return undefined;
  let raw: unknown;
  try {
    raw = JSON.parse(sourceVersion.schema_json);
  } catch {
    return undefined;
  }
  const parsed = formSchema.safeParse(raw);
  if (!parsed.success) return undefined;
  const rawSourceRows = listSubmissionsByVersion(db, sourceForm.id, sourceVersion.id);
  const sourceIdentities = listSubmissionIdentities(db, sourceForm.id, sourceVersion.id);
  const sourceRows =
    sourceIdentities.length > 0
      ? selectLatestRows(rawSourceRows, mapIdentitiesBySubmission(sourceIdentities))
      : rawSourceRows;
  const sourceGrades = loadGradesBySubmission(db, sourceRows);
  const sourceMatrix = masteryMatrixOf(parsed.data, sourceRows, sourceGrades);
  return {
    sourceFormId: sourceForm.id,
    sourceFormTitle: sourceForm.title,
    sourceVersionN: sourceVersion.n,
    sourceSubmissionCount: sourceRows.length,
    currentSubmissionCount,
    comparisons: compareMasteryMatrices(sourceMatrix, currentMatrix),
  };
}

/** 量表的可展示档位数上限：超过这个跨度就不画分布（一屏几十根条不是统计）。 */
const SCALE_DISTRIBUTION_MAX = 10;

function rateOf(count: number, total: number): number | null {
  return total === 0 ? null : round4(count / total);
}

/**
 * 选择型与量表的取值分布（A-09 的「各选项分布」）。
 *
 * 三个口径与字段统计一致：
 * 1. **分母是提交份数**（不是「作答份数」）——把跳过的人从分母里剔掉，会把
 *    「一半人没填」显示成「所有人都选了这个」；
 * 2. **多选按选项分别计数**，各选项占比之和可能超过 100%（一题可选多个）；
 * 3. 零提交时 `rate` 是 `null`，不伪填 0。
 */
function optionStatsOf(
  item: FormItem,
  answersByRow: readonly Readonly<Record<string, AnswerValue>>[],
): readonly CollectionOptionStat[] | undefined {
  if (item.type === "single" || item.type === "multi") {
    return item.options.map((option) => {
      const count = answersByRow.filter((answers) => {
        const value = answers[item.id];
        if (value === undefined) return false;
        const segments = typeof value === "string" ? [value] : value;
        return segments.includes(option.id);
      }).length;
      return {
        optionId: option.id,
        label: option.text,
        count,
        rate: rateOf(count, answersByRow.length),
      };
    });
  }
  if (item.type === "scale") {
    const span = item.max - item.min + 1;
    if (span <= 0 || span > SCALE_DISTRIBUTION_MAX) return undefined;
    return Array.from({ length: span }, (_, index) => String(item.min + index)).map((value) => {
      const count = answersByRow.filter((answers) => {
        const answer = answers[item.id];
        return typeof answer === "string" && answer.trim() === value;
      }).length;
      return { optionId: value, label: value, count, rate: rateOf(count, answersByRow.length) };
    });
  }
  return undefined;
}

function collectionStatsOf(
  schema: FormSchema,
  rows: readonly SubmissionRow[],
): readonly CollectionStat[] {
  if (schema.meta.kind !== "survey") return [];
  const answersByRow = rows.map((row) => parseAnswers(row.answers_json));
  return schema.items.flatMap((item) => {
    if (item.type === "section") return [];
    let answered = 0;
    for (const answers of answersByRow) {
      const value = answers[item.id];
      if (value !== undefined && isAnswered(value)) answered += 1;
    }
    const options = optionStatsOf(item, answersByRow);
    return [{
      itemId: item.id,
      title: item.title,
      type: item.type,
      total: rows.length,
      answered,
      rate: rateOf(answered, rows.length),
      ...(options === undefined ? {} : { options }),
    }];
  });
}

function mapIdentitiesBySubmission(
  identities: readonly SubmissionIdentityRecord[],
): ReadonlyMap<string, SubmissionIdentityRecord> {
  return new Map(identities.map((item) => [item.submissionId, item]));
}

/**
 * `rows` 已按 `created_at ASC, id ASC` 排序，故同一名单成员最后出现的一条即为最新有效提交。
 */
function latestSubmissionByRosterEntry(
  rows: readonly SubmissionRow[],
  identityBySubmission: ReadonlyMap<string, SubmissionIdentityRecord>,
): ReadonlyMap<string, string> {
  const latestByEntry = new Map<string, string>();
  for (const row of rows) {
    const identity = identityBySubmission.get(row.id);
    if (identity !== undefined) {
      latestByEntry.set(identity.rosterEntryId, row.id);
    }
  }
  return latestByEntry;
}

function selectLatestRows(
  rows: readonly SubmissionRow[],
  identityBySubmission: ReadonlyMap<string, SubmissionIdentityRecord>,
  latestByEntry: ReadonlyMap<string, string> = latestSubmissionByRosterEntry(
    rows,
    identityBySubmission,
  ),
): readonly SubmissionRow[] {
  return rows.filter((row) => {
    const identity = identityBySubmission.get(row.id);
    return (
      identity === undefined || latestByEntry.get(identity.rosterEntryId) === row.id
    );
  });
}

function buildRosterStatus(
  rosterEntries: readonly RosterEntry[],
  allowResubmit: boolean,
  dtos: readonly SubmissionRowDto[],
): RosterStatusSummary {
  const countByEntry = new Map<string, number>();
  const latestDtoByEntry = new Map<string, SubmissionRowDto>();
  for (const dto of dtos) {
    if (dto.rosterEntryId === undefined) continue;
    countByEntry.set(dto.rosterEntryId, (countByEntry.get(dto.rosterEntryId) ?? 0) + 1);
    latestDtoByEntry.set(dto.rosterEntryId, dto);
  }
  const entries: RosterMemberStatus[] = rosterEntries.map((entry) => {
    const latest = latestDtoByEntry.get(entry.id);
    if (latest === undefined) {
      return {
        entryId: entry.id,
        label: entry.label,
        submitted: false,
        submissionCount: 0,
      };
    }
    return {
      entryId: entry.id,
      label: entry.label,
      submitted: true,
      submissionCount: countByEntry.get(entry.id) ?? 1,
      latestSubmissionId: latest.submissionId,
      latestScore: latest.score,
      latestCreatedAt: latest.createdAt,
    };
  });
  const submittedCount = entries.filter((entry) => entry.submitted).length;
  return {
    enabled: rosterEntries.length > 0,
    allowResubmit,
    total: rosterEntries.length,
    submittedCount,
    missingCount: rosterEntries.length - submittedCount,
    entries,
  };
}

function averageScore(rows: readonly SubmissionRowDto[]): number | null {
  if (rows.length === 0) return null;
  const sum = rows.reduce((acc, row) => acc + row.score, 0);
  return Math.round((sum / rows.length) * 100) / 100;
}

export async function handleSubmissions(ctx: RouteContext): Promise<void> {
  const formId = ctx.params["id"];
  if (formId === undefined) {
    sendApiError(ctx.res, "not_found", "表单不存在");
    return;
  }
  const form = requireOwnedForm(ctx, formId);
  if (form === undefined) return;
  const resolved = resolveAnalyticsVersion(ctx, form.id, form.published_version_id);
  if (resolved === undefined) return;
  const rows = listSubmissionsByVersion(ctx.db, form.id, resolved.versionId);
  const gradesBySubmission = loadGradesBySubmission(ctx.db, rows);
  const rosterEntries = listRosterEntries(ctx.db, form.id);
  const control = getCollectionControl(ctx.db, form.id);
  const identities = listSubmissionIdentities(ctx.db, form.id, resolved.versionId);
  const hasRosterContext = rosterEntries.length > 0 || identities.length > 0;

  let dtos: readonly SubmissionRowDto[];
  let effectiveRows: readonly SubmissionRow[];
  let effectiveDtos: readonly SubmissionRowDto[];
  let rosterStatus: RosterStatusSummary | undefined;

  if (!hasRosterContext) {
    // 纯匿名表单：严格维持既有 7 键与省略 rosterStatus 的向后兼容契约。
    dtos = rows.map((row) => toDto(row, gradesBySubmission.get(row.id) ?? {}, resolved.schema));
    effectiveRows = rows;
    effectiveDtos = dtos;
  } else {
    const identityBySubmission = mapIdentitiesBySubmission(identities);
    const latestByEntry = latestSubmissionByRosterEntry(rows, identityBySubmission);
    dtos = rows.map((row) => {
      const base = toDto(row, gradesBySubmission.get(row.id) ?? {}, resolved.schema);
      const identity = identityBySubmission.get(row.id);
      const isLatest =
        identity === undefined || latestByEntry.get(identity.rosterEntryId) === row.id;
      return {
        ...base,
        ...(identity === undefined
          ? {}
          : {
              rosterEntryId: identity.rosterEntryId,
              rosterLabel: identity.labelSnapshot,
            }),
        isLatest,
      };
    });
    effectiveRows = selectLatestRows(rows, identityBySubmission, latestByEntry);
    effectiveDtos = dtos.filter((dto) => dto.isLatest !== false);
    rosterStatus = buildRosterStatus(rosterEntries, control.rosterAllowResubmit, dtos);
  }

  const summary: SubmissionSummary = {
    versionId: resolved.versionId,
    versionN: resolved.versionN,
    kind: resolved.schema.meta.kind,
    count: effectiveDtos.length,
    avgScore: averageScore(effectiveDtos),
    maxScore: maxScoreOf(resolved.schema),
    pendingCount: effectiveDtos.filter((row) => row.pendingScore > 0).length,
  };
  const itemStats = itemStatsOf(resolved.schema, effectiveRows);
  const masteryMatrix = masteryMatrixOf(
    resolved.schema,
    effectiveRows,
    gradesBySubmission,
    itemStats,
  );
  const derivedFrom = resolveDerivedFromComparison(
    ctx.db,
    form.teacher_id,
    form.id,
    effectiveRows.length,
    masteryMatrix,
  );
  const response: SubmissionsResponse = {
    ok: true,
    summary,
    rows: dtos,
    shortItems: shortItemsOf(resolved.schema),
    itemStats,
    collectionStats: collectionStatsOf(resolved.schema, effectiveRows),
    coverageMatrix: coverageMatrixOf(resolved.schema),
    masteryMatrix,
    ...(derivedFrom === undefined ? {} : { derivedFrom }),
    ...(rosterStatus === undefined ? {} : { rosterStatus }),
  };
  sendJson(ctx.res, 200, response);
}

/** RFC 4180 单元格转义。注意先判引号再判逗号——顺序不影响结果，但少一次判断。 */
export function csvEscape(cell: string): string {
  if (/[",\r\n]/.test(cell)) {
    return `"${cell.replaceAll('"', '""')}"`;
  }
  return cell;
}

function cellOf(value: AnswerValue | readonly string[] | undefined): string {
  if (value === undefined) return "";
  // `Array.isArray` 收窄不到 `readonly string[]`（TS 的已知局限），用一次显式分支代替强转。
  return typeof value === "string" ? value : value.join("|");
}

/** 从学生实际填写的内容生成表格，不读取标准答案或解析。 */
function teacherCell(item: FormItem, value: AnswerValue | undefined): string {
  if (value === undefined) return "";
  const values = typeof value === "string" ? [value] : value;
  if (item.type === "single" || item.type === "multi") {
    return values.map(id => {
      const index = item.options.findIndex(option => option.id === id);
      const option = item.options[index];
      return option ? `${String.fromCharCode(65 + index)}. ${option.text}` : "选项已不存在";
    }).join("、");
  }
  return values.join(" ／ ");
}

/** 保留负数成绩和小数。公式形式的文本由表格软件按文字打开。 */
function teacherCsvEscape(cell: string): string {
  const literal = /^\s*[=+@-]/u.test(cell) && !/^[+-]?\d+(?:\.\d+)?$/u.test(cell);
  return csvEscape(literal ? `'${cell}` : cell);
}

function beijingTime(iso: string): string {
  const epoch = Date.parse(iso);
  if (!Number.isFinite(epoch)) return "";
  return new Date(epoch + 8 * 3600_000).toISOString().slice(0, 19).replace("T", " ");
}

export async function handleSubmissionsCsv(ctx: RouteContext): Promise<void> {
  const formId = ctx.params["id"];
  if (formId === undefined) {
    sendApiError(ctx.res, "not_found", "表单不存在");
    return;
  }
  const form = requireOwnedForm(ctx, formId);
  if (form === undefined) return;
  const resolved = resolveAnalyticsVersion(ctx, form.id, form.published_version_id);
  if (resolved === undefined) return;
  const rows = listSubmissionsByVersion(ctx.db, form.id, resolved.versionId);
  const rosterEntries = listRosterEntries(ctx.db, form.id);
  const identities = listSubmissionIdentities(ctx.db, form.id, resolved.versionId);
  const hasRosterContext = rosterEntries.length > 0 || identities.length > 0;
  const identityBySubmission = mapIdentitiesBySubmission(identities);
  const exportRows = hasRosterContext ? selectLatestRows(rows, identityBySubmission) : rows;
  const redact = ctx.url.searchParams.get("redact") === "1";

  // CSV 的 score 列与看板同口径（自动分 + 人工分）：同一份数据两处不同数字，
  // 教师第一反应是"导出坏了"，而不是"看板没刷新"。
  const gradesBySubmission = loadGradesBySubmission(ctx.db, exportRows);

  const fieldIds = answerableFieldIds(resolved.schema);
  // 旧下载地址保留不带 BOM 的固定协议，网页下载使用中文表头和 Excel 能识别的 UTF-8。
  const readable = ctx.url.searchParams.get("format") === "teacher";
  const isQuiz = resolved.schema.meta.kind === "quiz";
  const questions = resolved.schema.items.filter(item => item.type !== "section");
  const headerColumns = readable ? [
    "序号", "提交时间（北京时间）",
    ...(isQuiz ? ["已得分", "满分", "待批改分值"] : []),
    ...(hasRosterContext ? [redact ? "学生代号" : "姓名或学号"] : []),
    ...questions.map((item, index) => `第 ${index + 1} 题 · ${item.title.replace(/\s+/gu, " ")}`),
  ] : [...CSV_BASE_COLUMNS, ...(hasRosterContext ? ["student_label"] : []), ...fieldIds];
  const escape = readable ? teacherCsvEscape : csvEscape;
  const lines: string[] = [headerColumns.map(escape).join(",")];

  const redactIndexByEntryId = new Map<string, number>(
    rosterEntries.map((entry, index) => [entry.id, index]),
  );
  let nextFallbackIndex = rosterEntries.length;

  for (const [index, row] of exportRows.entries()) {
    const answers = parseAnswers(row.answers_json);
    const manual = applyManualGrades(resolved.schema, gradesBySubmission.get(row.id) ?? {});
    const merged = row.score + manual.manualScore;

    let studentLabelCell: string | undefined;
    if (hasRosterContext) {
      const identity = identityBySubmission.get(row.id);
      if (identity === undefined) {
        studentLabelCell = "";
      } else if (redact) {
        let index = redactIndexByEntryId.get(identity.rosterEntryId);
        if (index === undefined) {
          index = nextFallbackIndex;
          nextFallbackIndex += 1;
          redactIndexByEntryId.set(identity.rosterEntryId, index);
        }
        studentLabelCell = redactRosterLabel(index);
      } else {
        studentLabelCell = identity.labelSnapshot;
      }
    }

    const cells = readable ? [
      String(index + 1), beijingTime(row.created_at),
      ...(isQuiz ? [String(merged), String(row.max_score), String(manual.pendingScore)] : []),
      ...(hasRosterContext ? [studentLabelCell ?? ""] : []),
      ...questions.map(item => teacherCell(item, answers[item.id])),
    ] : [
      row.id, row.created_at, String(merged), String(row.max_score),
      ...(hasRosterContext ? [studentLabelCell ?? ""] : []),
      ...fieldIds.map(fieldId => cellOf(answers[fieldId])),
    ];
    lines.push(cells.map(escape).join(","));
  }
  const csv = `${readable ? "\uFEFF" : ""}${lines.join("\r\n")}\r\n`;
  ctx.res.statusCode = 200;
  ctx.res.setHeader("content-type", CSV_CONTENT_TYPE);
  ctx.res.setHeader("cache-control", "no-store");
  ctx.res.setHeader(
    "content-disposition",
    readable
      ? `attachment; filename="responses.csv"; filename*=UTF-8''${encodeURIComponent(`${isQuiz ? "测验作答" : "问卷回收"}-第${resolved.versionN}版${redact && hasRosterContext ? "-已隐藏姓名" : ""}.csv`)}`
      : `attachment; filename="submissions-${resolved.versionId}.csv"`,
  );
  ctx.res.end(csv);
}
