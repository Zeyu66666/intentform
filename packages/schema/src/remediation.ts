/**
 * 班级薄弱点诊断与巩固卷蓝图规划（P46）。
 *
 * 硬约束：
 * 1. 只依赖 `zod` 与同包纯模块，不接触任何 Node / 浏览器 API。
 * 2. `RemedialAggregateInput` 从类型上禁止接收任何学生作答原文（`answers_json` /
 *    `SubmissionRow`），只接收聚合统计（得分率、掌握率矩阵、高频误选项题干），
 *    从结构上守住 AGENTS.md §5「学生答案永不进入生成链路」红线。
 * 3. `buildRemedialPlan` 返回的蓝图必须经过 `blueprintSchema.parse`，保证自洽可生成。
 */

import { z } from "zod";
import { remedialItems, REVIEW_ITEM_SCORE } from "./remedial-items.ts";
import { objectiveLabel } from "./coverage.ts";
import {
  BLOOM_LEVELS,
  LIMITS,
  type BloomLevel,
  type DifficultyLevel,
} from "./constants.ts";
import {
  FIELD_TYPE_LABELS,
  blueprintSchema,
  type BlueprintKnowledgePoint,
  type BlueprintQuota,
  type BlueprintSection,
  type FormBlueprint,
  type QuotaType,
} from "./blueprint.ts";

/* ------------------------------- 选项与掌握率矩阵 ------------------------------- */

/** 单题各选项的作答分布（用于定位高频干扰项 / 典型错因）。 */
export interface QuizOptionStat {
  readonly optionId: string;
  readonly label: string;
  readonly count: number;
  readonly rate: number | null;
  readonly isCorrect: boolean;
  readonly isTopDistractor: boolean;
}

/** 单元格内最具代表性的高频错选题干与误选项引用（只含题干与聚合频次）。 */
export interface MasteryDistractorRef {
  readonly itemId: string;
  readonly itemTitle: string;
  readonly optionLabel: string;
  readonly count: number;
  readonly rate: number;
}

/** 掌握率矩阵单元格：某一「知识点 × 布鲁姆层级」的班级聚合得分率。 */
export interface MasteryCell {
  readonly objectiveId: string;
  readonly bloom: BloomLevel;
  readonly itemCount: number;
  readonly earnedScore: number;
  /** 已有成绩的题目满分之和。待批简答暂不计入，已判零分仍计入。 */
  readonly possibleScore: number;
  /** 本格尚待批改的作答数，每份答卷中的每道简答各计一次。 */
  readonly pendingCount?: number;
  readonly rate: number | null;
  readonly topDistractor?: MasteryDistractorRef;
}

/** 掌握率矩阵单行：对应一个知识点及六个布鲁姆层级的聚合单元格。 */
export interface MasteryMatrixRow {
  readonly objectiveId: string;
  readonly objectiveName: string;
  readonly overallRate: number | null;
  readonly cells: Readonly<Record<BloomLevel, MasteryCell>>;
}

/** 知识点 × 布鲁姆层级掌握率矩阵。 */
export interface MasteryMatrix {
  readonly blooms: readonly BloomLevel[];
  readonly rows: readonly MasteryMatrixRow[];
}

/* ------------------------------- 前后测对比契约 ------------------------------- */

/** 单个知识点的前测/后测掌握率变化。 */
export interface KnowledgePointDelta {
  readonly objectiveId: string;
  readonly objectiveName: string;
  readonly beforeRate: number | null;
  readonly afterRate: number | null;
  readonly delta: number | null;
}

/** 巩固卷与原测验的前后测掌握率对比摘要。 */
export interface DerivedFromComparison {
  readonly sourceFormId: string;
  readonly sourceFormTitle: string;
  readonly sourceVersionN: number;
  /** 没有原版记录的早期巩固卷仅能与当前发布版本比较。 */
  readonly sourceVersionUnspecified?: boolean;
  readonly sourceRepublished?: boolean;
  readonly hasPendingGrades?: boolean;
  readonly sourceSubmissionCount: number;
  readonly currentSubmissionCount: number;
  readonly comparisons: readonly KnowledgePointDelta[];
}

/* ------------------------------- 巩固卷请求与输入 ------------------------------- */

export const remedialTargetSchema = z.object({
  objectiveId: z.string().trim().min(1).max(64),
  bloom: z.enum(BLOOM_LEVELS).optional(),
});

export interface RemedialTarget {
  readonly objectiveId: string;
  readonly bloom?: BloomLevel | undefined;
}

export const remedialBlueprintRequestSchema = z.object({
  versionId: z.string().trim().min(1).optional(),
  targets: z.array(remedialTargetSchema).min(1).max(LIMITS.remedialTargetsMax),
  totalCount: z.number().int().min(LIMITS.remedialQuestionsMin).max(LIMITS.remedialQuestionsMax)
    .default(LIMITS.remedialQuestionsDefault),
});

/** 高频错选的题干级聚合线索（无学生身份、无学生作答原文）。 */
export interface RemedialDistractorStem {
  readonly objectiveId: string;
  readonly bloom?: BloomLevel | undefined;
  readonly itemTitle: string;
  readonly topOptionLabel: string;
  readonly wrongRate: number;
}

/**
 * 纯聚合规划输入：仅包含原卷标题、知识点目录、聚合掌握率矩阵、目标薄弱点与
 * 高频干扰项题干，按类型彻底隔离学生答卷（`answers_json` / `SubmissionRow`）。
 */
export interface RemedialAggregateInput {
  readonly sourceTitle: string;
  readonly objectives: readonly { readonly id: string; readonly name: string }[];
  readonly masteryMatrix: MasteryMatrix;
  readonly targets: readonly RemedialTarget[];
  readonly distractorStems: readonly RemedialDistractorStem[];
  readonly totalCount?: number | undefined;
}

export interface RemedialPlanResult {
  readonly blueprint: FormBlueprint;
  readonly requirement: string;
  readonly weakSummary: string;
}

/* ---------------------------------- 内部工具 ---------------------------------- */

const BLOOM_LABELS: Readonly<Record<BloomLevel, string>> = {
  remember: "记忆",
  understand: "理解",
  apply: "应用",
  analyze: "分析",
  evaluate: "评价",
  create: "创造",
};

const TARGET_MIN_RATIO = 0.7;
const STYLE_NOTES_MAX = 500;
const KP_NAME_MAX = 64;

function clampTotalCount(raw: number | undefined): number {
  if (raw === undefined || !Number.isFinite(raw)) return LIMITS.remedialQuestionsDefault;
  return Math.min(LIMITS.remedialQuestionsMax, Math.max(LIMITS.remedialQuestionsMin, Math.round(raw)));
}

function truncateText(text: string, maxLength: number): string {
  const cleaned = text.trim().replace(/\s+/g, " ");
  if (cleaned.length <= maxLength) return cleaned;
  if (maxLength <= 1) return cleaned.slice(0, maxLength);
  return `${cleaned.slice(0, maxLength - 1)}…`;
}

function formatPercent(rate: number | null): string {
  if (rate === null || !Number.isFinite(rate)) return "暂无数据";
  return `${String(Math.round(Math.max(0, Math.min(1, rate)) * 1000) / 10)}%`;
}

function normalizeObjectiveName(name: string): string {
  return name.trim().replace(/\s+/g, " ").toLowerCase();
}

/**
 * 将任意知识点 id 归一化为符合 `LIMITS.idPattern` (`^[a-z0-9_-]{3,32}$`) 的合法 id。
 * 已合法且未冲突的 id 原样保留，保证派生卷与原卷能按 id 精确对账。
 */
function toValidBlueprintKpId(
  rawId: string,
  usedIds: Set<string>,
  fallbackIndex: number,
): string {
  const trimmed = rawId.trim();
  if (LIMITS.idPattern.test(trimmed) && !usedIds.has(trimmed)) {
    usedIds.add(trimmed);
    return trimmed;
  }

  let base = trimmed
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "_")
    .replace(/^_+|_+$/g, "");

  if (base.length === 0) {
    base = `kp_${String(fallbackIndex + 1)}`;
  } else if (base.length < 3) {
    base = `kp_${base}`;
  }
  if (base.length < 3) {
    base = `${base}_00`.slice(0, 3);
  }
  base = base.slice(0, 32);

  let candidate = base;
  let suffix = 2;
  while (usedIds.has(candidate) || !LIMITS.idPattern.test(candidate)) {
    const tag = `_${String(suffix)}`;
    candidate = `${base.slice(0, Math.max(1, 32 - tag.length))}${tag}`;
    if (candidate.length < 3) {
      candidate = `kp${tag}`;
    }
    suffix += 1;
  }
  usedIds.add(candidate);
  return candidate;
}

interface ResolvedObjective {
  readonly rawId: string;
  readonly blueprintId: string;
  readonly name: string;
  readonly rate: number | null;
  readonly blooms: readonly BloomLevel[];
  readonly order: number;
}

function effectiveRateFor(
  row: MasteryMatrixRow | undefined,
  blooms: readonly BloomLevel[],
): number | null {
  if (row === undefined) return null;
  if (blooms.length === 0) return row.overallRate;
  // 教师选择了具体能力时，只汇总这些格子的实得分和满分。
  let possible = 0;
  let earned = 0;
  for (const bloom of blooms) {
    const cell = row.cells[bloom];
    if (cell.rate === null || cell.possibleScore <= 0) continue;
    possible += cell.possibleScore;
    earned += cell.earnedScore;
  }
  return possible === 0 ? null : earned / possible;
}

function compareByWeakness(a: ResolvedObjective, b: ResolvedObjective): number {
  if (a.rate !== null && b.rate !== null) {
    if (a.rate !== b.rate) return a.rate - b.rate;
    return a.order - b.order;
  }
  if (a.rate !== null) return -1;
  if (b.rate !== null) return 1;
  return a.order - b.order;
}

function buildTypeMix(totalCount: number): Readonly<Record<QuotaType, number>> {
  if (totalCount === 3) {
    return { single: 2, multi: 0, fill: 1, number: 0, short: 0 };
  }
  const shortCount = Math.max(1, Math.floor(totalCount * 0.2));
  const fillCount = Math.max(1, Math.floor(totalCount * 0.25));
  const multiCount = totalCount >= 8 ? Math.floor(totalCount * 0.15) : 0;
  const singleCount = totalCount - shortCount - fillCount - multiCount;
  return {
    single: singleCount,
    multi: multiCount,
    fill: fillCount,
    number: 0,
    short: shortCount,
  };
}

function buildDifficultyMix(totalCount: number): Readonly<Record<DifficultyLevel, number>> {
  const basic = Math.ceil(totalCount * 0.45);
  const standard = Math.ceil((totalCount - basic) * 0.65);
  const comprehensive = totalCount - basic - standard;
  return {
    basic,
    standard,
    comprehensive,
    advanced: 0,
  };
}

function allocateCounts(
  items: readonly ResolvedObjective[],
  budget: number,
): ReadonlyMap<string, number> {
  const counts = new Map<string, number>();
  if (items.length === 0 || budget <= 0) return counts;

  for (const item of items) {
    counts.set(item.blueprintId, 1);
  }
  let remaining = budget - items.length;
  const prioritized = [...items].sort(compareByWeakness);
  // 同一知识点下选了几种能力，尽量给每种能力至少一道题。
  for (const point of prioritized) {
    const extra = Math.min(remaining, Math.max(0, point.blooms.length - 1));
    counts.set(point.blueprintId, 1 + extra);
    remaining -= extra;
  }
  let cursor = 0;
  while (remaining > 0) {
    const pick = prioritized[cursor % prioritized.length];
    if (pick === undefined) break;
    counts.set(pick.blueprintId, (counts.get(pick.blueprintId) ?? 0) + 1);
    remaining -= 1;
    cursor += 1;
  }
  return counts;
}

function buildQuotas(
  orderedObjectives: readonly ResolvedObjective[],
  countsByKp: ReadonlyMap<string, number>,
  typeMix: Readonly<Record<QuotaType, number>>,
  reviewCount: number,
): readonly BlueprintQuota[] {
  const typeOrder: readonly QuotaType[] = ["single", "multi", "fill", "number", "short"];
  const slots: QuotaType[] = [];
  for (const type of typeOrder) {
    const n = typeMix[type];
    for (let i = 0; i < n; i += 1) {
      slots.push(type);
    }
  }

  // 把关联复习的名额留给单选，简答留给教师选中的重点。
  slots.push(...slots.splice(0, Math.min(typeMix.single, reviewCount)));
  let slotIndex = 0;
  const quotas: BlueprintQuota[] = [];
  for (const obj of orderedObjectives) {
    const needed = countsByKp.get(obj.blueprintId) ?? 0;
    if (needed <= 0) continue;
    const perType = new Map<QuotaType, number>();
    for (let i = 0; i < needed; i += 1) {
      const slot = slots[slotIndex];
      if (slot === undefined) break;
      perType.set(slot, (perType.get(slot) ?? 0) + 1);
      slotIndex += 1;
    }
    for (const type of typeOrder) {
      const count = perType.get(type);
      if (count !== undefined && count > 0) {
        quotas.push({
          knowledgePoint: obj.blueprintId,
          type,
          count,
        });
      }
    }
  }
  return quotas;
}

function buildStyleNotes(
  activeTargets: readonly ResolvedObjective[],
  usedStems: readonly RemedialDistractorStem[],
): string {
  const rateParts = activeTargets.map((target) => {
    const bloomNote =
      target.blooms.length > 0
        ? `(${target.blooms.map((b) => BLOOM_LABELS[b]).join("/")})`
        : "";
    return `${truncateText(target.name, 20)}${bloomNote} ${formatPercent(target.rate)}`;
  });

  const segments: string[] = [`所选考点的得分率：${rateParts.join("；")}。`];

  if (usedStems.length > 0) {
    const stemParts = usedStems.slice(0, 3).map((stem) => {
      const title = truncateText(stem.itemTitle, 32);
      const option = truncateText(stem.topOptionLabel, 20);
      return `「${title}」有 ${formatPercent(stem.wrongRate)} 的答卷误选了「${option}」`;
    });
    segments.push(`原题错选情况：${stemParts.join("；")}。`);
  }

  segments.push("请更换情境与数据，考查学生能否区分容易混淆的概念。");
  return truncateText(segments.join(""), STYLE_NOTES_MAX);
}

/* ---------------------------------- 公共纯函数 ---------------------------------- */

/**
 * 基于班级聚合诊断数据生成自洽的薄弱点巩固蓝图。
 *
 * 保证：
 * - 目标薄弱知识点配额之和 >= 70% 总题量；
 * - 蓝图严格通过 `blueprintSchema.parse`；
 * - 仅引用聚合掌握率与高频误选题干，不接触任何学生答卷内容。
 */
export function buildRemedialPlan(input: RemedialAggregateInput): RemedialPlanResult {
  const totalCount = clampTotalCount(input.totalCount);
  const totalScore = totalCount * REVIEW_ITEM_SCORE;

  const objectiveNameMap = new Map<string, string>();
  for (const [index, obj] of input.objectives.entries()) {
    const id = obj.id.trim();
    if (id.length > 0 && !objectiveNameMap.has(id)) {
      objectiveNameMap.set(id, objectiveLabel(obj, index));
    }
  }
  const rowById = new Map<string, MasteryMatrixRow>();
  for (const row of input.masteryMatrix.rows) {
    const id = row.objectiveId.trim();
    if (id.length > 0 && !rowById.has(id)) {
      rowById.set(id, row);
      if (!objectiveNameMap.has(id)) {
        objectiveNameMap.set(id, row.objectiveName.trim());
      }
    }
  }

  // 1. 目标去重并聚合同一知识点下的目标布鲁姆层级
  const targetBloomsMap = new Map<string, BloomLevel[]>();
  const dedupedTargetIds: string[] = [];
  for (const target of input.targets) {
    const id = target.objectiveId.trim();
    if (id.length === 0) continue;
    let blooms = targetBloomsMap.get(id);
    if (blooms === undefined) {
      blooms = [];
      targetBloomsMap.set(id, blooms);
      dedupedTargetIds.push(id);
    }
    if (target.bloom !== undefined && !blooms.includes(target.bloom)) {
      blooms.push(target.bloom);
    }
  }

  // 极端降级：若调用方传入空 targets，则从矩阵最弱知识点或目录兜底
  if (dedupedTargetIds.length === 0) {
    const fallbackRows = [...input.masteryMatrix.rows]
      .filter((row) => row.objectiveId.trim().length > 0)
      .sort((a, b) => {
        if (a.overallRate !== null && b.overallRate !== null) return a.overallRate - b.overallRate;
        if (a.overallRate !== null) return -1;
        if (b.overallRate !== null) return 1;
        return 0;
      });
    for (const row of fallbackRows.slice(0, Math.min(3, totalCount))) {
      const id = row.objectiveId.trim();
      if (!targetBloomsMap.has(id)) {
        targetBloomsMap.set(id, []);
        dedupedTargetIds.push(id);
      }
    }
  }
  if (dedupedTargetIds.length === 0) {
    for (const obj of input.objectives.slice(0, Math.min(3, totalCount))) {
      const id = obj.id.trim();
      if (id.length > 0 && !targetBloomsMap.has(id)) {
        targetBloomsMap.set(id, []);
        dedupedTargetIds.push(id);
      }
    }
  }
  if (dedupedTargetIds.length === 0) {
    dedupedTargetIds.push("kp_review");
    targetBloomsMap.set("kp_review", []);
    objectiveNameMap.set("kp_review", "综合薄弱点巩固");
  }

  const usedKpIds = new Set<string>();
  const allTargetCandidates: ResolvedObjective[] = dedupedTargetIds.map((rawId, idx) => {
    const blooms = targetBloomsMap.get(rawId) ?? [];
    const row = rowById.get(rawId);
    const rawName = objectiveNameMap.get(rawId) ?? row?.objectiveName ?? rawId;
    const blueprintId = toValidBlueprintKpId(rawId, usedKpIds, idx);
    return {
      rawId,
      blueprintId,
      name: truncateText(rawName.length > 0 ? rawName : blueprintId, KP_NAME_MAX),
      rate: effectiveRateFor(row, blooms),
      blooms,
      order: idx,
    };
  });

  // 知识点总数不可超过 totalCount，否则蓝图无法做到每个知识点至少一题
  const activeTargets: readonly ResolvedObjective[] =
    allTargetCandidates.length > totalCount
      ? [...allTargetCandidates]
          .sort(compareByWeakness)
          .slice(0, totalCount)
          .sort((a, b) => a.order - b.order)
      : allTargetCandidates;

  const targetRawIdSet = new Set(dedupedTargetIds);
  const nonTargetIds: string[] = [];
  const seenNonTarget = new Set<string>();
  for (const obj of input.objectives) {
    const id = obj.id.trim();
    if (id.length > 0 && !targetRawIdSet.has(id) && !seenNonTarget.has(id)) {
      seenNonTarget.add(id);
      nonTargetIds.push(id);
    }
  }
  for (const row of input.masteryMatrix.rows) {
    const id = row.objectiveId.trim();
    if (id.length > 0 && !targetRawIdSet.has(id) && !seenNonTarget.has(id)) {
      seenNonTarget.add(id);
      nonTargetIds.push(id);
    }
  }

  // 2. 分配目标薄弱点题量（严格 >= 70%）与关联巩固题量
  const minTargetCount = Math.ceil(totalCount * TARGET_MIN_RATIO);
  const selectedCount = activeTargets.reduce((sum, point) => sum + Math.max(1, point.blooms.length), 0);
  const desiredTargetCount = Math.max(minTargetCount, Math.min(totalCount, selectedCount));
  const canIncludeReview = nonTargetIds.length > 0 && desiredTargetCount < totalCount;
  const targetCount = canIncludeReview ? desiredTargetCount : totalCount;
  const reviewCount = totalCount - targetCount;

  const nonTargetCandidates: ResolvedObjective[] = canIncludeReview
    ? nonTargetIds.map((rawId, idx) => {
        const row = rowById.get(rawId);
        const rawName = objectiveNameMap.get(rawId) ?? row?.objectiveName ?? rawId;
        const blueprintId = toValidBlueprintKpId(rawId, usedKpIds, allTargetCandidates.length + idx);
        return {
          rawId,
          blueprintId,
          name: truncateText(rawName.length > 0 ? rawName : blueprintId, KP_NAME_MAX),
          rate: row?.overallRate ?? null,
          blooms: [],
          order: idx,
        };
      })
    : [];

  const activeReviews: readonly ResolvedObjective[] = canIncludeReview
    ? [...nonTargetCandidates].sort(compareByWeakness).slice(0, reviewCount)
    : [];

  const targetCounts = allocateCounts(activeTargets, targetCount);
  const reviewCounts = allocateCounts(activeReviews, reviewCount);
  const combinedCounts = new Map<string, number>([...targetCounts, ...reviewCounts]);

  const orderedObjectives: readonly ResolvedObjective[] = [...activeTargets, ...activeReviews];
  const knowledgePoints: readonly BlueprintKnowledgePoint[] = orderedObjectives.map((obj) => ({
    id: obj.blueprintId,
    name: obj.name,
  }));

  // 3. 题型、难度、分节与配额
  const typeMix = buildTypeMix(totalCount);
  const difficultyMix = buildDifficultyMix(totalCount);
  const quotas = buildQuotas(orderedObjectives, combinedCounts, typeMix, reviewCount);

  const sections: readonly BlueprintSection[] =
    reviewCount > 0
      ? [
          { title: "一、重点练习", count: targetCount },
          { title: "二、相关知识复习", count: reviewCount },
        ]
      : totalCount >= 4
        ? [
            { title: "一、辨析概念", count: Math.ceil(totalCount / 2) },
            { title: "二、换个情境再练习", count: totalCount - Math.ceil(totalCount / 2) },
          ]
        : [{ title: "一、重点练习", count: totalCount }];

  // 没有相关错选时，不能拿别的考点或能力的错误替代。
  const usedStems = input.distractorStems.filter(stem => activeTargets.some(target =>
    target.rawId === stem.objectiveId.trim() &&
    (target.blooms.length === 0 || (stem.bloom !== undefined && target.blooms.includes(stem.bloom))),
  )).sort((a, b) => b.wrongRate - a.wrongRate).slice(0, 3);

  const styleNotes = buildStyleNotes(activeTargets, usedStems);

  // 5. 标题、摘要与需求文案
  const baseTitle = input.sourceTitle.trim().length > 0 ? input.sourceTitle.trim() : "测验";
  const titleSuffix = " · 巩固练习";
  const maxBaseLen = Math.max(1, LIMITS.formTitleMax - titleSuffix.length);
  const blueprintTitle = `${truncateText(baseTitle, maxBaseLen)}${titleSuffix}`;

  const blueprint = blueprintSchema.parse({
    title: blueprintTitle,
    kind: "quiz",
    sections,
    totalCount,
    typeMix: {
      single: typeMix.single,
      multi: typeMix.multi,
      fill: typeMix.fill,
      number: typeMix.number,
      short: typeMix.short,
      scale: 0,
    },
    totalScore,
    knowledgePoints,
    quotas,
    difficultyMix,
    items: remedialItems({ points: orderedObjectives, quotas, sections, difficultyMix, mistakes: usedStems }),
    styleNotes,
  });

  const targetRatioPct = Math.round((targetCount / totalCount) * 100);
  const targetDesc = activeTargets
    .map((target) => {
      const bloomText =
        target.blooms.length > 0
          ? `[${target.blooms.map((b) => BLOOM_LABELS[b]).join("/")}]`
          : "";
      const allocated = targetCounts.get(target.blueprintId) ?? 0;
      return `${target.name}${bloomText}（得分率 ${formatPercent(target.rate)}，出 ${String(allocated)} 题）`;
    })
    .join("、");

  const typeMixDesc = (["single", "multi", "fill", "number", "short"] as const)
    .filter((type) => typeMix[type] > 0)
    .map((type) => `${FIELD_TYPE_LABELS[type]} ${String(typeMix[type])} 题`)
    .join("、");

  const distractorNote =
    usedStems.length > 0
      ? `请针对这些错选另出新题：${usedStems
          .map(
            (stem) =>
              `「${truncateText(stem.itemTitle, 40)}」易误选「${truncateText(stem.topOptionLabel, 24)}」`,
          )
          .join("；")}。`
      : "";

  const requirement = truncateText(
    `根据《${truncateText(baseTitle, 60)}》的答题情况，出一份巩固练习，共 ${String(totalCount)} 题，满分 ${String(totalScore)} 分。` +
      `重点练习以下知识点（占总题量 ${String(targetRatioPct)}%）：${targetDesc}。` +
      `题型分布：${typeMixDesc}。${distractorNote}` +
      `按出题计划安排题型和题数。更换原题的情境或数据，给出完整条件和解题过程。`,
    LIMITS.requirementMaxChars,
  );

  const weakSummaryNames = activeTargets
    .map((target) => `${target.name}(${formatPercent(target.rate)})`)
    .join("、");
  const weakSummary = `重点练习 ${String(activeTargets.length)} 个知识点：${weakSummaryNames}。共 ${String(totalCount)} 题，其中 ${String(targetCount)} 题练习所选知识点${usedStems.length > 0 ? `，参考了 ${String(usedStems.length)} 道题的错选情况` : ""}。`;

  return {
    blueprint,
    requirement,
    weakSummary,
  };
}

/**
 * 比较前测与后测（巩固卷）的掌握率矩阵。
 *
 * 按 `objectiveId` 优先匹配；若派生卷生成了新的知识点 id，则回落到去除多余空白并忽略大小写后的
 * `objectiveName` 匹配。`delta` 保留 4 位小数；任一侧为 `null` 时 `delta` 为 `null`。
 */
export function compareMasteryMatrices(
  before: MasteryMatrix,
  after: MasteryMatrix,
): readonly KnowledgePointDelta[] {
  const beforeById = new Map<string, { readonly index: number; readonly row: MasteryMatrixRow }>();
  before.rows.forEach((row, index) => {
    const id = row.objectiveId.trim();
    if (id.length > 0 && !beforeById.has(id)) {
      beforeById.set(id, { index, row });
    }
  });

  const usedBeforeIndices = new Set<number>();
  const matchedBeforeByAfterIndex = new Map<number, MasteryMatrixRow>();

  // Pass 1: exact objectiveId match
  after.rows.forEach((afterRow, afterIdx) => {
    const id = afterRow.objectiveId.trim();
    const hit = beforeById.get(id);
    if (hit !== undefined && !usedBeforeIndices.has(hit.index)) {
      usedBeforeIndices.add(hit.index);
      matchedBeforeByAfterIndex.set(afterIdx, hit.row);
    }
  });

  // Pass 2: trimmed / normalized objectiveName fallback for unmatched rows
  const beforeByNormalizedName = new Map<
    string,
    { readonly index: number; readonly row: MasteryMatrixRow }[]
  >();
  before.rows.forEach((row, index) => {
    if (usedBeforeIndices.has(index)) return;
    const key = normalizeObjectiveName(row.objectiveName);
    // 自动编号仅在单张卷内有意义，跨卷比较仍须按稳定编号匹配。
    if (key.length === 0 || /^知识点\s*\d+$/u.test(key)) return;
    const bucket = beforeByNormalizedName.get(key);
    if (bucket === undefined) {
      beforeByNormalizedName.set(key, [{ index, row }]);
    } else {
      bucket.push({ index, row });
    }
  });

  after.rows.forEach((afterRow, afterIdx) => {
    if (matchedBeforeByAfterIndex.has(afterIdx)) return;
    const key = normalizeObjectiveName(afterRow.objectiveName);
    const bucket = beforeByNormalizedName.get(key);
    if (bucket === undefined) return;
    const hit = bucket.find((entry) => !usedBeforeIndices.has(entry.index));
    if (hit !== undefined) {
      usedBeforeIndices.add(hit.index);
      matchedBeforeByAfterIndex.set(afterIdx, hit.row);
    }
  });

  return after.rows.map((afterRow, afterIdx) => {
    const matchedBefore = matchedBeforeByAfterIndex.get(afterIdx);
    const beforeRate = matchedBefore?.overallRate ?? null;
    const afterRate = afterRow.overallRate;
    const delta =
      beforeRate !== null && afterRate !== null
        ? Math.round((afterRate - beforeRate) * 10000) / 10000
        : null;
    return {
      objectiveId: afterRow.objectiveId,
      objectiveName: afterRow.objectiveName,
      beforeRate,
      afterRate,
      delta,
    };
  });
}
