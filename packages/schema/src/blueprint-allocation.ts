import { DIFFICULTY_LEVELS, LIMITS, type DifficultyLevel } from "./constants.ts";
import { QUOTA_TYPES, type QuotaType } from "./blueprint-fields.ts";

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
export function difficultySequence(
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

export type ScoreTotals = Readonly<Partial<Record<QuotaType | "choices", number>>>;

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
export function distributeItemScores(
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
