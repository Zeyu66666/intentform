import { DIFFICULTY_LEVELS, LIMITS, type DifficultyLevel } from "./constants.ts";
import { QUOTA_TYPES, type QuotaType, expectedTypesOfSection } from "./blueprint-fields.ts";
import type { BlueprintItemSpec, FormBlueprint } from "./blueprint.ts";

/** 按权重把 `total` 分成整数，和精确等于 `total`（最大余数法）。 */
function distributeIntegers(total: number, weights: readonly number[]): readonly number[] {
  if (weights.length === 0) return [];
  const sum = weights.reduce((acc, weight) => acc + Math.max(0, weight), 0);
  if (sum === 0) {
    const zero = weights.map(() => 0);
    if (zero.length > 0) zero[0] = total;
    return zero;
  }
  const raw = weights.map((weight) => (Math.max(0, weight) / sum) * total);
  const floors = raw.map((value) => Math.floor(value));
  let remainder = total - floors.reduce((acc, value) => acc + value, 0);
  const order = raw
    .map((value, index) => ({ index, fraction: value - Math.floor(value) }))
    .sort((left, right) => right.fraction - left.fraction || left.index - right.index);
  for (const entry of order) {
    if (remainder <= 0) break;
    floors[entry.index] = (floors[entry.index] ?? 0) + 1;
    remainder -= 1;
  }
  return floors;
}

/** 难度序列：按 difficultyMix 的分档依次排开（基础 → 压轴），缺省按 4:3:2:1 递进。 */
function difficultySequence(
  totalCount: number,
  mix: Readonly<Partial<Record<DifficultyLevel, number>>> | undefined,
): readonly DifficultyLevel[] {
  const sequence: DifficultyLevel[] = [];
  if (mix !== undefined) {
    for (const level of DIFFICULTY_LEVELS) {
      for (let count = 0; count < (mix[level] ?? 0); count += 1) sequence.push(level);
    }
    if (sequence.length === totalCount) return sequence;
  }
  const weights = [4, 3, 2, 1];
  const counts = distributeIntegers(totalCount, weights);
  return DIFFICULTY_LEVELS.flatMap((level, index) =>
    Array.from({ length: counts[index] ?? 0 }, () => level),
  );
}

type ScoreTotals = Readonly<Partial<Record<QuotaType | "choices", number>>>;

/** 先分具体题型，再扣除已经指定分数的单选、多选。矛盾或超限的小计交由计划页提示。 */
function assignSubtotals(
  scores: (number | undefined)[],
  types: readonly QuotaType[],
  totals: ScoreTotals,
  min: number,
): void {
  for (const group of [...QUOTA_TYPES, "choices"] as const) {
    const target = totals[group];
    if (target === undefined || !Number.isSafeInteger(target)) continue;
    let remaining = target;
    const open: number[] = [];
    for (const [index, type] of types.entries()) {
      if (group === "choices" ? type !== "single" && type !== "multi" : type !== group) continue;
      const score = scores[index];
      if (score === undefined) open.push(index);
      else remaining -= score;
    }
    if (open.length === 0 || remaining < min * open.length || remaining > LIMITS.scoreMax * open.length) continue;
    const base = Math.floor(remaining / open.length);
    const extra = remaining % open.length;
    open.forEach((index,i) => { scores[index] = base + (i < extra ? 1 : 0); });
  }
}

/** 先保留能与当前总分同时满足的原要求。其余分数按题型分配，遇到上限时重新分摊。 */
function distributeItemScores(
  total: number,
  types: readonly QuotaType[],
  requested?: (type: QuotaType) => number | undefined,
  totals?: ScoreTotals,
): readonly number[] {
  const scores = types.map(type => requested?.(type));
  const min = total >= types.length ? 1 : 0;
  if (totals) assignSubtotals(scores, types, totals, min);
  const available = scores.filter(score => score === undefined).length;
  const balance = total - scores.reduce<number>((sum, score) => sum + (score ?? 0), 0);
  if (balance < min * available || balance > available * LIMITS.scoreMax ||
      scores.some(score => score !== undefined && (!Number.isSafeInteger(score) || score < min || score > LIMITS.scoreMax))) {
    // 教师调过总分或题量时，以当前计划为准。与原要求的差异仍由计划页列出。
    if (totals) return distributeItemScores(total, types, requested);
    scores.fill(undefined);
  }

  let remaining = total - scores.reduce<number>((sum, score) => sum + (score ?? 0), 0);
  let free = types.map((type,index) => ({ index, weight:type === "short" ? 2 : 1 }))
    .filter(({index}) => scores[index] === undefined);
  while (free.length > 0) {
    const proposed = distributeIntegers(remaining, free.map(slot => slot.weight));
    const capped = free.filter((_,index) => (proposed[index] ?? 0) > LIMITS.scoreMax);
    if (capped.length === 0) {
      free.forEach((slot,index) => { scores[slot.index] = proposed[index]; });
      break;
    }
    for (const slot of capped) {
      scores[slot.index] = LIMITS.scoreMax;
      remaining -= LIMITS.scoreMax;
    }
    free = free.filter(slot => scores[slot.index] === undefined);
  }
  return scores.map(score => score ?? 0);
}

/**
 * 按现有蓝图摊开一份**逐题规格骨架**：题型、分节、分值、考点、难度都能算出来，
 * **关键动作留空**——那是命题意图，只能由人（或模型）写。
 *
 * 因此返回值不一定能通过 `blueprintSchema`：动作没写的规格本来就不该确认生成。
 * 返回空数组表示这份蓝图摊不出规格（没有知识点、含量表题、题型/章节自相矛盾等）。
 */
export function defaultItemSpecs(
  blueprint: FormBlueprint,
  requested?: (type: QuotaType) => number | undefined,
  totals?: ScoreTotals,
): readonly BlueprintItemSpec[] {
  if (blueprint.kind !== "quiz" || blueprint.totalScore > blueprint.totalCount * LIMITS.scoreMax) return [];
  if (blueprint.knowledgePoints.length === 0) return [];
  if ((blueprint.typeMix.scale ?? 0) > 0) return [];

  const sectionOfItem: number[] = [];
  blueprint.sections.forEach((section, index) => {
    for (let count = 0; count < section.count; count += 1) sectionOfItem.push(index + 1);
  });
  if (sectionOfItem.length !== blueprint.totalCount) return [];

  const remaining = new Map<QuotaType, number>(
    QUOTA_TYPES.map((type) => [type, blueprint.typeMix[type] ?? 0] as const),
  );
  const slottedTypes: (QuotaType | undefined)[] = Array.from(
    { length: sectionOfItem.length },
    () => undefined,
  );
  const constrainedSlots: {
    readonly itemIndex: number;
    readonly allowed: readonly QuotaType[];
  }[] = [];
  const freeSlotIndices: number[] = [];

  sectionOfItem.forEach((sectionIndex, itemIndex) => {
    const title = blueprint.sections[sectionIndex - 1]?.title ?? "";
    const expected = expectedTypesOfSection(title);
    if (expected === undefined) {
      freeSlotIndices.push(itemIndex);
      return;
    }
    const allowed = expected.filter((type): type is QuotaType =>
      (QUOTA_TYPES as readonly string[]).includes(type),
    );
    constrainedSlots.push({ itemIndex, allowed });
  });

  // 先为题型受限的分节（按可选范围最窄优先）分配容量，再填自由分节，避免自由分节抢走稀缺题型。
  constrainedSlots.sort(
    (left, right) => left.allowed.length - right.allowed.length || left.itemIndex - right.itemIndex,
  );
  for (const slot of constrainedSlots) {
    const chosen = slot.allowed.find((type) => (remaining.get(type) ?? 0) > 0);
    if (chosen === undefined) return [];
    slottedTypes[slot.itemIndex] = chosen;
    remaining.set(chosen, (remaining.get(chosen) ?? 0) - 1);
  }
  for (const itemIndex of freeSlotIndices) {
    const chosen = QUOTA_TYPES.find((type) => (remaining.get(type) ?? 0) > 0);
    if (chosen === undefined) return [];
    slottedTypes[itemIndex] = chosen;
    remaining.set(chosen, (remaining.get(chosen) ?? 0) - 1);
  }

  const types: QuotaType[] = [];
  for (const chosen of slottedTypes) {
    if (chosen === undefined) return [];
    types.push(chosen);
  }

  const pointIds = blueprint.knowledgePoints.map((point) => point.id);
  const quotaLeft = new Map<string, number>();
  const quotaKeys = new Set<string>();
  for (const quota of blueprint.quotas ?? []) {
    const key = `${quota.knowledgePoint}\u0000${quota.type}`;
    quotaLeft.set(key, quota.count);
    quotaKeys.add(key);
  }
  const points: string[] = [];
  let cursor = 0;
  for (const type of types) {
    const quota = (blueprint.quotas ?? []).find(
      (entry) => entry.type === type && (quotaLeft.get(`${entry.knowledgePoint}\u0000${type}`) ?? 0) > 0,
    );
    if (quota !== undefined) {
      points.push(quota.knowledgePoint);
      const key = `${quota.knowledgePoint}\u0000${type}`;
      quotaLeft.set(key, (quotaLeft.get(key) ?? 0) - 1);
      continue;
    }
    // 非配额槽位必须避开已有该题型配额的考点；若无可用非配额考点（例如仅 1 个考点且配额已满），
    // 返回空数组交由教师决定，绝不硬塞导致配额被顶超从而生成无法确认的骨架。
    const unquotedPoints = pointIds.filter((id) => !quotaKeys.has(`${id}\u0000${type}`));
    if (unquotedPoints.length === 0) return [];
    points.push(unquotedPoints[cursor % unquotedPoints.length] ?? unquotedPoints[0] ?? "");
    cursor += 1;
  }

  const scores = distributeItemScores(blueprint.totalScore, types, requested, totals);
  const levels = difficultySequence(blueprint.totalCount, blueprint.difficultyMix);

  return types.map((type, index) => ({
    number: index + 1,
    section: sectionOfItem[index] ?? 1,
    score: scores[index] ?? 0,
    type,
    knowledgePoint: points[index] ?? pointIds[0] ?? "",
    difficulty: levels[index] ?? "basic",
    action: "",
  }));
}
