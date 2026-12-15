/**
 * 蓝图就地编辑的纯函数（发布前的结构承诺）。
 *
 * 三条不变量必须由编辑动作自己维持，而不是等确认时再报错：
 * 1. 各节题量之和 = `totalCount`；
 * 2. 题型分布之和 = `totalCount`；
 * 3. 问卷 `totalScore = 0`，判分卷才允许改总分。
 *
 * 因此任何改动都走 `rebalance`：改章节 → 题型按比例重分；改题型 → 章节按比例重分。
 * 比例分配用最大余数法，保证整数之和精确等于目标值。
 */

import {
  AUTO_GRADED_TYPES,
  DIFFICULTY_LEVELS,
  FIELD_TYPES,
  LIMITS,
  QUOTA_TYPES,
  defaultItemSpecs,
  requestedItemScore,
  type RequestedStructure,
  expectedTypesOfSection,
  isAutoGradedType,
  type BlueprintItemSpec,
  type BlueprintQuota,
  type Clarification,
  type DifficultyLevel,
  type FieldType,
  type FormBlueprint,
  type FormKind,
  type QuotaType,
} from "@intentform/schema";

const NON_SECTION_TYPES = FIELD_TYPES.filter((type) => type !== "section");

function clampCount(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(Math.floor(value), LIMITS.fieldsMax));
}

/** 把 `total` 按 `weights` 比例分成整数，和精确等于 `total`。 */
function distribute(total: number, weights: readonly number[]): number[] {
  if (weights.length === 0) return [];
  const sum = weights.reduce((acc, value) => acc + Math.max(0, value), 0);
  if (sum === 0) {
    const result = weights.map(() => 0);
    result[0] = total;
    return result;
  }
  const raw = weights.map((value) => (Math.max(0, value) / sum) * total);
  const floors = raw.map((value) => Math.floor(value));
  let remainder = total - floors.reduce((acc, value) => acc + value, 0);
  const order = raw
    .map((value, index) => ({ index, fraction: value - Math.floor(value) }))
    .sort((a, b) => b.fraction - a.fraction || a.index - b.index);
  for (const entry of order) {
    if (remainder <= 0) break;
    floors[entry.index] = (floors[entry.index] ?? 0) + 1;
    remainder -= 1;
  }
  return floors;
}

/**
 * 把配额裁到新题型容量的范围里：按原顺序保留，超出的条目先减题量再丢弃。
 * 题型总数被调小时，蓝图必须仍然合法，而不是把确认按钮变灰。
 */
function fitQuotas(
  quotas: readonly BlueprintQuota[],
  typeMix: Readonly<Partial<Record<FieldType, number>>>,
): BlueprintQuota[] {
  const used = new Map<QuotaType, number>();
  const fitted: BlueprintQuota[] = [];
  for (const quota of quotas) {
    const capacity = typeMix[quota.type] ?? 0;
    const already = used.get(quota.type) ?? 0;
    const count = Math.min(quota.count, Math.max(0, capacity - already));
    if (count <= 0) continue;
    fitted.push({ ...quota, count });
    used.set(quota.type, already + count);
  }
  return fitted;
}

/** 难度四档按原比例重分到新的总题量；原分布全 0 时整卷落到第一档。 */
function redistributeDifficulty(
  mix: Readonly<Partial<Record<DifficultyLevel, number>>>,
  totalCount: number,
): Readonly<Partial<Record<DifficultyLevel, number>>> {
  const counts = distribute(totalCount, DIFFICULTY_LEVELS.map((level) => mix[level] ?? 0));
  return Object.fromEntries(
    DIFFICULTY_LEVELS.map((level, index) => [level, counts[index] ?? 0]),
  ) as Partial<Record<DifficultyLevel, number>>;
}

function withSectionsAndMix(
  blueprint: FormBlueprint,
  sections: readonly { readonly title: string; readonly count: number }[],
  typeCounts: Readonly<Partial<Record<FieldType, number>>>,
  difficultyCounts?: Readonly<Partial<Record<DifficultyLevel, number>>>,
): FormBlueprint {
  const sum = sections.reduce((acc, section) => acc + clampCount(section.count), 0);
  const totalCount = Math.max(1, sum);
  const adjusted = sections.map((section) => ({ ...section, count: clampCount(section.count) }));
  if (sum === 0 && adjusted[0] !== undefined) {
    adjusted[0] = { ...adjusted[0], count: 1 };
  }
  const difficulty =
    difficultyCounts !== undefined
      ? difficultyCounts
      : blueprint.difficultyMix === undefined
        ? undefined
        : redistributeDifficulty(blueprint.difficultyMix, totalCount);
  return {
    ...blueprint,
    sections: adjusted,
    totalCount,
    typeMix: typeCounts,
    totalScore: blueprint.kind === "survey" ? 0 : blueprint.totalScore,
    ...(blueprint.quotas === undefined
      ? {}
      : { quotas: fitQuotas(blueprint.quotas, typeCounts) }),
    ...(difficulty === undefined ? {} : { difficultyMix: difficulty }),
  };
}

function sectionWeights(blueprint: FormBlueprint): number[] {
  return blueprint.sections.map((section) => section.count);
}

function mixWeights(blueprint: FormBlueprint): number[] {
  return NON_SECTION_TYPES.map((type) => blueprint.typeMix[type] ?? 0);
}

/** 改难度题量：总题量跟着变，章节与题型按原比例重分。 */
export function withDifficultyCount(
  blueprint: FormBlueprint,
  level: DifficultyLevel,
  value: number,
): FormBlueprint {
  if (!DIFFICULTY_LEVELS.includes(level) || blueprint.difficultyMix === undefined) return blueprint;
  const next = { ...blueprint.difficultyMix, [level]: Math.max(0, clampCount(value)) } as Partial<
    Record<DifficultyLevel, number>
  >;
  const total = Math.max(1, DIFFICULTY_LEVELS.reduce((sum, entry) => sum + (next[entry] ?? 0), 0));
  const sectionCounts = distribute(total, sectionWeights(blueprint));
  const sections = blueprint.sections.map((section, index) => ({
    ...section,
    count: sectionCounts[index] ?? 0,
  }));
  const typeCounts = distribute(total, mixWeights(blueprint));
  const typeMix = Object.fromEntries(
    NON_SECTION_TYPES.map((type, index) => [type, typeCounts[index] ?? 0]),
  ) as Partial<Record<FieldType, number>>;
  return withSectionsAndMix(blueprint, sections, typeMix, next);
}

/** 改章节题量：总和变新的 `totalCount`，题型按原比例重分。 */
export function withSectionCount(blueprint: FormBlueprint, index: number, value: number): FormBlueprint {
  const sections = blueprint.sections.map((section, at) =>
    at === index ? { ...section, count: Math.max(0, clampCount(value)) } : section,
  );
  const total = Math.max(1, sections.reduce((sum, section) => sum + section.count, 0));
  const counts = distribute(total, mixWeights(blueprint));
  const typeMix = Object.fromEntries(
    NON_SECTION_TYPES.map((type, at) => [type, counts[at] ?? 0]),
  ) as Partial<Record<FieldType, number>>;
  return withSectionsAndMix(blueprint, sections, typeMix);
}

/** 改题型数量：题型和成为新的 `totalCount`，章节按原比例重分。 */
export function withTypeCount(blueprint: FormBlueprint, type: FieldType, value: number): FormBlueprint {
  if (type === "section") return blueprint;
  const next = { ...blueprint.typeMix, [type]: Math.max(0, clampCount(value)) };
  const total = Math.max(
    1,
    NON_SECTION_TYPES.reduce((sum, entry) => sum + (next[entry] ?? 0), 0),
  );
  const counts = distribute(total, sectionWeights(blueprint));
  const sections = blueprint.sections.map((section, at) => ({
    ...section,
    count: counts[at] ?? 0,
  }));
  // 若原章节数为 0（或全 0），把差额落到第一节，保证和仍等于 total。
  const adjusted = [...sections];
  const first = adjusted[0];
  if (first !== undefined) {
    const current = adjusted.reduce((sum, section) => sum + section.count, 0);
    adjusted[0] = { ...first, count: first.count + (total - current) };
  }
  return withSectionsAndMix(blueprint, adjusted, next);
}

export function withSectionTitle(blueprint: FormBlueprint, index: number, title: string): FormBlueprint {
  return {
    ...blueprint,
    sections: blueprint.sections.map((section, at) => (at === index ? { ...section, title } : section)),
  };
}

export function addSection(blueprint: FormBlueprint): FormBlueprint {
  return {
    ...blueprint,
    sections: [...blueprint.sections, { title: "新章节", count: 0 }],
  };
}

export function removeSection(blueprint: FormBlueprint, index: number): FormBlueprint {
  if (blueprint.sections.length <= 1) return blueprint;
  const removed = blueprint.sections[index]?.count ?? 0;
  const kept = blueprint.sections.filter((_, at) => at !== index);
  const first = kept[0];
  // 删掉一章不等于少出题：把这一章的题量并进第一章，保持
  // 「章节和 = totalCount」这条不变量，确认按钮不会因为一次删除突然变灰。
  if (first !== undefined && removed > 0) {
    kept[0] = { ...first, count: first.count + removed };
  }
  // 指向被删分节的逐题规格显式标为 0（「已删分节（请重选）」），避免静默落进顺位下一节；
  // 后续未删分节的序号前移 1，保证它们原本归属不变。
  const deletedSection = index + 1;
  const nextItems = blueprint.items?.map((item) => {
    if (item.section === deletedSection) return { ...item, section: 0 };
    if (item.section > deletedSection) return { ...item, section: item.section - 1 };
    return item;
  });
  return {
    ...blueprint,
    sections: kept,
    ...(nextItems === undefined ? {} : { items: nextItems }),
  };
}

export function withTitle(blueprint: FormBlueprint, title: string): FormBlueprint {
  return { ...blueprint, title };
}

export function withTotalScore(blueprint: FormBlueprint, totalScore: number): FormBlueprint {
  if (blueprint.kind === "survey") return { ...blueprint, totalScore: 0 };
  const safe = Number.isFinite(totalScore) ? totalScore : 0;
  return { ...blueprint, totalScore: Math.max(0, Math.min(LIMITS.scoreMax * LIMITS.fieldsMax, Math.floor(safe))) };
}

export interface BlueprintKindTransition {
  readonly blueprint: FormBlueprint | null;
  readonly quizDraft: FormBlueprint | null;
}

export interface GenerationRetryRecord {
  readonly requirement: string;
  readonly clarifications: readonly Clarification[];
  /** 上一次实际确认并发起生成时的品类。 */
  readonly confirmedKind: FormKind;
  readonly blueprint?: FormBlueprint | undefined;
  /** 确认生成前暂存的测验蓝图：切问卷确认失败后再切回测验时用于恢复，而非裸发无蓝图测验。 */
  readonly savedQuizBlueprint?: FormBlueprint | undefined;
}

export type RetryGenerationDecision =
  | {
      readonly action: "rerun";
      readonly requirement: string;
      readonly clarifications: readonly Clarification[];
      readonly blueprint?: FormBlueprint | undefined;
      readonly savedQuizBlueprint?: FormBlueprint | undefined;
    }
  | {
      readonly action: "restore_plan";
      readonly requirement: string;
      readonly clarifications: readonly Clarification[];
      readonly blueprint: FormBlueprint;
      readonly savedQuizBlueprint?: FormBlueprint | undefined;
    }
  | {
      readonly action: "replan";
      readonly requirement: string;
      readonly clarifications: readonly Clarification[];
    };

/**
 * 决策时间线「重试」动作，显式区分「复跑已确认请求」「恢复跨品类蓝图确认」与「按当前品类重新规划」：
 * - 当前品类与上次确认品类一致：原样复跑上次已确认请求；
 * - 切到另一品类时优先恢复暂存/转换后的蓝图回确认卡，禁止绕过蓝图直发未确认请求；
 * - 无可恢复蓝图且开启 `planFirst` 时触发重新规划，只有主动关闭 `planFirst` 才直接重跑。
 */
export function resolveRetryAction(
  record: GenerationRetryRecord,
  currentKind: FormKind,
  planFirst: boolean,
): RetryGenerationDecision {
  if (currentKind === record.confirmedKind) {
    return {
      action: "rerun",
      requirement: record.requirement,
      clarifications: record.clarifications,
      ...(record.blueprint === undefined ? {} : { blueprint: record.blueprint }),
      ...(record.savedQuizBlueprint === undefined
        ? {}
        : { savedQuizBlueprint: record.savedQuizBlueprint }),
    };
  }
  if (currentKind === "quiz") {
    if (record.savedQuizBlueprint?.kind === "quiz") {
      return {
        action: "restore_plan",
        requirement: record.requirement,
        clarifications: record.clarifications,
        blueprint: record.savedQuizBlueprint,
        savedQuizBlueprint: record.savedQuizBlueprint,
      };
    }
    if (planFirst) {
      return {
        action: "replan",
        requirement: record.requirement,
        clarifications: record.clarifications,
      };
    }
    return {
      action: "rerun",
      requirement: record.requirement,
      clarifications: record.clarifications,
    };
  }
  if (record.blueprint !== undefined) {
    const converted = withKind(record.blueprint, "survey");
    const preservedQuiz =
      record.blueprint.kind === "quiz" ? record.blueprint : record.savedQuizBlueprint;
    return {
      action: "restore_plan",
      requirement: record.requirement,
      clarifications: record.clarifications,
      blueprint: converted,
      ...(preservedQuiz === undefined ? {} : { savedQuizBlueprint: preservedQuiz }),
    };
  }
  if (planFirst) {
    return {
      action: "replan",
      requirement: record.requirement,
      clarifications: record.clarifications,
    };
  }
  return {
    action: "rerun",
    requirement: record.requirement,
    clarifications: record.clarifications,
  };
}

export function withKind(blueprint: FormBlueprint, kind: FormKind): FormBlueprint {
  if (kind === "survey") {
    const { items: _dropped, ...rest } = blueprint;
    return { ...rest, kind: "survey", totalScore: 0 };
  }
  const fallbackScore = Math.min(LIMITS.scoreMax * LIMITS.fieldsMax, blueprint.totalCount * 5);
  return {
    ...blueprint,
    kind,
    totalScore: blueprint.totalScore > 0 ? blueprint.totalScore : fallbackScore,
  };
}

/**
 * 在测验与问卷之间切换蓝图品类：
 * - `quiz → survey`：剥离 `items` 并将总分归零，同时暂存原测验蓝图以便立即切回；
 * - `survey → quiz`：若有暂存测验蓝图则完整恢复分值与逐题规格，否则返回 `null` 触发重规划，避免生成零分测验。
 */
export function transitionBlueprintKind(
  blueprint: FormBlueprint,
  nextKind: FormKind,
  quizDraft: FormBlueprint | null,
): BlueprintKindTransition {
  if (blueprint.kind === nextKind) {
    return {
      blueprint,
      quizDraft: nextKind === "quiz" ? null : quizDraft,
    };
  }
  if (nextKind === "survey") {
    return {
      blueprint: withKind(blueprint, "survey"),
      quizDraft: blueprint.kind === "quiz" ? blueprint : quizDraft,
    };
  }
  if (quizDraft !== null && quizDraft.kind === "quiz") {
    return { blueprint: quizDraft, quizDraft: null };
  }
  return { blueprint: null, quizDraft: null };
}

export function withKnowledgeName(blueprint: FormBlueprint, index: number, name: string): FormBlueprint {
  const previous = blueprint.knowledgePoints[index];
  if (!previous || previous.name === name) return blueprint;
  return {
    ...blueprint,
    ...(blueprint.figurePlan && {
      figurePlan: blueprint.figurePlan.map(entry => entry.knowledgePoint === previous.id
        ? {knowledgePoint:entry.knowledgePoint, enabled:entry.enabled} : entry),
    }),
    knowledgePoints: blueprint.knowledgePoints.map((point, at) => (at === index ? { ...point, name } : point)),
  };
}

export function withKnowledgeId(blueprint: FormBlueprint, index: number, id: string): FormBlueprint {
  const previous = blueprint.knowledgePoints[index]?.id;
  const knowledgePoints = blueprint.knowledgePoints.map((point, at) =>
    at === index ? { ...point, id } : point,
  );
  if (previous === undefined || previous === id) {
    return { ...blueprint, knowledgePoints };
  }
  return {
    ...blueprint,
    knowledgePoints,
    ...(blueprint.quotas === undefined
      ? {}
      : {
          quotas: blueprint.quotas.map((quota) =>
            quota.knowledgePoint === previous ? { ...quota, knowledgePoint: id } : quota,
          ),
        }),
    ...(blueprint.figurePlan === undefined
      ? {}
      : {
          figurePlan: blueprint.figurePlan.map((entry) =>
            entry.knowledgePoint === previous ? { ...entry, knowledgePoint: id } : entry,
          ),
        }),
    ...(blueprint.items === undefined
      ? {}
      : {
          items: blueprint.items.map((item) =>
            item.knowledgePoint === previous ? { ...item, knowledgePoint: id } : item,
          ),
        }),
  };
}

export function addKnowledgePoint(blueprint: FormBlueprint): FormBlueprint {
  const used = new Set(blueprint.knowledgePoints.map((point) => point.id));
  let index = blueprint.knowledgePoints.length + 1;
  let id = `kp_${String(index)}`;
  while (used.has(id)) {
    index += 1;
    id = `kp_${String(index)}`;
  }
  return { ...blueprint, knowledgePoints: [...blueprint.knowledgePoints, { id, name: "新知识点" }] };
}

export function removeKnowledgePoint(blueprint: FormBlueprint, index: number): FormBlueprint {
  const removed = blueprint.knowledgePoints[index];
  const knowledgePoints = blueprint.knowledgePoints.filter((_, at) => at !== index);
  if (removed === undefined) {
    return { ...blueprint, knowledgePoints };
  }
  return {
    ...blueprint,
    knowledgePoints,
    ...(blueprint.quotas === undefined
      ? {}
      : { quotas: blueprint.quotas.filter((quota) => quota.knowledgePoint !== removed.id) }),
    ...(blueprint.figurePlan === undefined
      ? {}
      : {
          figurePlan: blueprint.figurePlan.filter((entry) => entry.knowledgePoint !== removed.id),
        }),
    // 逐题规格不静默改挂到别的考点：保留对已删考点的引用，由 `blueprintIssues` 逐题点名，
    // 改到哪个考点是命题决定，必须由教师来做（否则就是替教师伪造意图）。
    // 引用被删考点的规格会让蓝图暂时不合法——这正是要展示给教师看的。
  };
}

/** 切换蓝图里某个考点的生成后自动配图开关（写入 `blueprint.figurePlan`）。 */
export function withFigurePlanEnabled(
  blueprint: FormBlueprint,
  knowledgePoint: string,
  enabled: boolean,
): FormBlueprint {
  if (blueprint.kind === "survey") return blueprint;
  if (blueprint.knowledgePoints.every((point) => point.id !== knowledgePoint)) {
    return blueprint;
  }
  // 默认不建议配图仍允许具体题目的“如图所示”触发绘图。只有点过的考点才写入手动选择。
  const plan = blueprint.figurePlan ?? [];
  const nextPlan = plan.some(entry => entry.knowledgePoint === knowledgePoint)
    ? plan.map(entry => entry.knowledgePoint === knowledgePoint ? { ...entry, enabled } : entry)
    : [...plan, { knowledgePoint, enabled }];
  return {
    ...blueprint,
    figurePlan: nextPlan,
  };
}

/** 这个「知识点 + 题型」组合是否还没被别的条目占用。 */
export function quotaPairFree(
  blueprint: FormBlueprint,
  knowledgePoint: string,
  type: FieldType,
  exceptIndex = -1,
): boolean {
  return !(blueprint.quotas ?? []).some(
    (quota, index) =>
      index !== exceptIndex && quota.knowledgePoint === knowledgePoint && quota.type === type,
  );
}

/** 某题型还能再指定几道；`exceptIndex` 用于编辑单条配额时排除它自己。 */
export function quotaRemaining(
  blueprint: FormBlueprint,
  type: FieldType,
  exceptIndex = -1,
): number {
  if (type === "section" || type === "scale") return 0;
  const used = (blueprint.quotas ?? []).reduce(
    (sum, quota, index) =>
      index !== exceptIndex && quota.type === type ? sum + quota.count : sum,
    0,
  );
  return Math.max(0, (blueprint.typeMix[type] ?? 0) - used);
}

/** 加一条指定：优先第一个知识点、第一个还有余量且未被占用的题型，初始 1 道。 */
export function addQuota(blueprint: FormBlueprint): FormBlueprint {
  for (const point of blueprint.knowledgePoints) {
    for (const type of QUOTA_TYPES) {
      if (quotaRemaining(blueprint, type) === 0) continue;
      if (!quotaPairFree(blueprint, point.id, type)) continue;
      return {
        ...blueprint,
        quotas: [...(blueprint.quotas ?? []), { knowledgePoint: point.id, type, count: 1 }],
      };
    }
  }
  return blueprint;
}

export function removeQuota(blueprint: FormBlueprint, index: number): FormBlueprint {
  if (blueprint.quotas === undefined) return blueprint;
  return { ...blueprint, quotas: blueprint.quotas.filter((_, at) => at !== index) };
}

export function withQuotaKnowledgePoint(
  blueprint: FormBlueprint,
  index: number,
  knowledgePoint: string,
): FormBlueprint {
  const quota = blueprint.quotas?.[index];
  if (
    quota === undefined ||
    blueprint.knowledgePoints.every((point) => point.id !== knowledgePoint) ||
    !quotaPairFree(blueprint, knowledgePoint, quota.type, index)
  ) {
    return blueprint;
  }
  return {
    ...blueprint,
    quotas: (blueprint.quotas ?? []).map((entry, at) =>
      at === index ? { ...entry, knowledgePoint } : entry,
    ),
  };
}

export function withQuotaType(
  blueprint: FormBlueprint,
  index: number,
  type: FieldType,
): FormBlueprint {
  const quota = blueprint.quotas?.[index];
  if (quota === undefined || type === "section" || type === "scale" || type === quota.type) {
    return blueprint;
  }
  if (!quotaPairFree(blueprint, quota.knowledgePoint, type, index)) return blueprint;
  const remaining = quotaRemaining(blueprint, type, index);
  if (remaining === 0) return blueprint;
  const count = Math.min(quota.count, remaining);
  return {
    ...blueprint,
    quotas: (blueprint.quotas ?? []).map((entry, at) =>
      at === index ? { ...entry, type, count } : entry,
    ),
  };
}

export function withQuotaCount(
  blueprint: FormBlueprint,
  index: number,
  value: number,
): FormBlueprint {
  const quota = blueprint.quotas?.[index];
  if (quota === undefined) return blueprint;
  const remaining = quotaRemaining(blueprint, quota.type, index);
  if (remaining === 0) return blueprint;
  const count = Math.min(remaining, Math.max(1, clampCount(value)));
  return {
    ...blueprint,
    quotas: (blueprint.quotas ?? []).map((entry, at) =>
      at === index ? { ...entry, count } : entry,
    ),
  };
}

/* --------------------------- 逐题规格（第一阶段） --------------------------- */

function replaceItem(
  blueprint: FormBlueprint,
  index: number,
  patch: (item: BlueprintItemSpec) => BlueprintItemSpec,
): FormBlueprint {
  const current = blueprint.items?.[index];
  if (current === undefined) return blueprint;
  return {
    ...blueprint,
    items: (blueprint.items ?? []).map((item, at) => (at === index ? patch(current) : item)),
  };
}

function isQuotaType(value: FieldType): value is QuotaType {
  return (QUOTA_TYPES as readonly string[]).includes(value);
}

export function withItemAction(
  blueprint: FormBlueprint,
  index: number,
  action: string,
): FormBlueprint {
  return replaceItem(blueprint, index, (item) => ({ ...item, action }));
}

export function withItemScore(
  blueprint: FormBlueprint,
  index: number,
  score: number,
): FormBlueprint {
  return replaceItem(blueprint, index, (item) => ({
    ...item,
    score: Math.max(0, Math.min(LIMITS.scoreMax, clampCount(score))),
  }));
}

export function withItemSection(
  blueprint: FormBlueprint,
  index: number,
  section: number,
): FormBlueprint {
  const max = Math.max(1, blueprint.sections.length);
  const next = Math.max(1, Math.min(max, clampCount(section)));
  return replaceItem(blueprint, index, (item) => ({ ...item, section: next }));
}

export function withItemType(
  blueprint: FormBlueprint,
  index: number,
  type: FieldType,
): FormBlueprint {
  if (!isQuotaType(type)) return blueprint;
  return replaceItem(blueprint, index, (item) => ({ ...item, type }));
}

export function withItemKnowledgePoint(
  blueprint: FormBlueprint,
  index: number,
  knowledgePoint: string,
): FormBlueprint {
  if (blueprint.knowledgePoints.every((point) => point.id !== knowledgePoint)) return blueprint;
  return replaceItem(blueprint, index, (item) => ({ ...item, knowledgePoint }));
}

function syncDifficultyMixFromItems(
  blueprint: FormBlueprint,
  nextItems: readonly BlueprintItemSpec[],
  previousDifficulty: DifficultyLevel,
  nextDifficulty: DifficultyLevel,
): Readonly<Partial<Record<DifficultyLevel, number>>> | undefined {
  if (blueprint.difficultyMix === undefined) return undefined;
  if (nextItems.length === blueprint.totalCount) {
    const counts: Record<DifficultyLevel, number> = {
      basic: 0,
      standard: 0,
      comprehensive: 0,
      advanced: 0,
    };
    for (const item of nextItems) counts[item.difficulty] += 1;
    return counts;
  }
  if (previousDifficulty === nextDifficulty) return blueprint.difficultyMix;
  const current: Record<DifficultyLevel, number> = {
    basic: blueprint.difficultyMix.basic ?? 0,
    standard: blueprint.difficultyMix.standard ?? 0,
    comprehensive: blueprint.difficultyMix.comprehensive ?? 0,
    advanced: blueprint.difficultyMix.advanced ?? 0,
  };
  if (current[previousDifficulty] > 0) {
    current[previousDifficulty] -= 1;
    current[nextDifficulty] += 1;
  }
  return current;
}

export function withItemDifficulty(
  blueprint: FormBlueprint,
  index: number,
  difficulty: DifficultyLevel,
): FormBlueprint {
  if (!DIFFICULTY_LEVELS.includes(difficulty)) return blueprint;
  const current = blueprint.items?.[index];
  if (current === undefined) return blueprint;
  const nextItems = (blueprint.items ?? []).map((item, at) =>
    at === index ? { ...item, difficulty } : item,
  );
  const syncedMix = syncDifficultyMixFromItems(
    blueprint,
    nextItems,
    current.difficulty,
    difficulty,
  );
  return {
    ...blueprint,
    items: nextItems,
    ...(syncedMix === undefined ? {} : { difficultyMix: syncedMix }),
  };
}

/** 材料要求 / 常见错因 / 分步给分点：清空即删掉该键，蓝图里不留空串或悬空键。 */
export function withItemNote(
  blueprint: FormBlueprint,
  index: number,
  field: "material" | "pitfall" | "rubric",
  value: string,
  options?: { readonly trim?: boolean },
): FormBlueprint {
  const shouldTrim = options?.trim !== false;
  const nextValue = shouldTrim ? value.trim() : value;
  const shouldDelete = shouldTrim ? nextValue === "" : value === "";
  return replaceItem(blueprint, index, (item) => {
    switch (field) {
      case "material": {
        const { material: _removed, ...rest } = item;
        return shouldDelete ? rest : { ...rest, material: nextValue };
      }
      case "pitfall": {
        const { pitfall: _removed, ...rest } = item;
        return shouldDelete ? rest : { ...rest, pitfall: nextValue };
      }
      case "rubric": {
        const { rubric: _removed, ...rest } = item;
        return shouldDelete ? rest : { ...rest, rubric: nextValue };
      }
    }
  });
}

/**
 * 按现有章节/题型/难度摊开逐题规格骨架。关键动作留空——那是命题意图，由教师补。
 * 摊不出（没有知识点、含量表题、章节与题型矛盾）时原样返回。
 */
export function addItemSpecs(blueprint: FormBlueprint, request?: RequestedStructure): FormBlueprint {
  if ((blueprint.items?.length ?? 0) > 0) return blueprint;
  const items = defaultItemSpecs(blueprint, request && (type => requestedItemScore(request, type)), request?.typeTotals);
  if (items.length === 0) return blueprint;
  return { ...blueprint, items };
}

export function canAddItemSpecs(blueprint: FormBlueprint): boolean {
  return (blueprint.items?.length ?? 0) === 0 && defaultItemSpecs(blueprint).length > 0;
}

export function clearItemSpecs(blueprint: FormBlueprint): FormBlueprint {
  if (blueprint.items === undefined) return blueprint;
  const { items: _removed, ...rest } = blueprint;
  return rest;
}

/**
 * 判断当前是否允许点击「新增一题」逐题规格，不允许时返回可读原因。
 */
export function appendItemSpecBlockReason(blueprint: FormBlueprint): string | null {
  if (blueprint.kind === "survey") return "问卷不需要逐题设置";
  const existing = blueprint.items ?? [];
  if (existing.length === 0) return "请先点击「生成逐题设置」";
  if ((blueprint.typeMix.scale ?? 0) > 0) {
    return "有量表题时不能逐题设置。请先移除量表题，或点击「清空」";
  }
  if (blueprint.knowledgePoints.length === 0) {
    return "请先在上方添加至少 1 个知识点";
  }
  const sectionSum = blueprint.sections.reduce((sum, section) => sum + section.count, 0);
  if (sectionSum !== blueprint.totalCount) {
    return `各节题量之和（${String(sectionSum)}）与总题量（${String(blueprint.totalCount)}）不一致，请先修正分节题量`;
  }
  const cap = Math.min(blueprint.totalCount, LIMITS.fieldsMax);
  if (existing.length >= cap) {
    return `已设置 ${String(cap)} 题。如需加题，请先增加分节题量`;
  }
  const sectionCounts = new Map<number, number>();
  for (const item of existing) {
    sectionCounts.set(item.section, (sectionCounts.get(item.section) ?? 0) + 1);
  }
  const hasDeficitSection = blueprint.sections.some(
    (section, index) => (sectionCounts.get(index + 1) ?? 0) < section.count,
  );
  if (!hasDeficitSection) {
    return "各节题目已安排完，请先增加分节题量";
  }
  return null;
}

export function canAppendItemSpec(blueprint: FormBlueprint): boolean {
  return appendItemSpecBlockReason(blueprint) === null;
}

/**
 * 在保留已有逐题规格（含关键动作、材料、错因、给分点）的前提下，向第一个存在缺口的分节插入一题并连续重排题号；
 * 新题 `action` 刻意留空，仍受 `blueprintSchema` 门禁约束，交由教师补写。
 */
export function appendItemSpec(blueprint: FormBlueprint): FormBlueprint {
  if (!canAppendItemSpec(blueprint)) return blueprint;
  const sortedExisting = [...(blueprint.items ?? [])].sort((left, right) => left.number - right.number);

  const sectionCounts = new Map<number, number>();
  for (const item of sortedExisting) {
    sectionCounts.set(item.section, (sectionCounts.get(item.section) ?? 0) + 1);
  }
  let targetSection = -1;
  for (let i = 0; i < blueprint.sections.length; i += 1) {
    if ((sectionCounts.get(i + 1) ?? 0) < (blueprint.sections[i]?.count ?? 0)) {
      targetSection = i + 1;
      break;
    }
  }
  if (targetSection < 1) return blueprint;

  let insertAt = sortedExisting.length;
  let lastInTargetSection = -1;
  for (let i = 0; i < sortedExisting.length; i += 1) {
    if (sortedExisting[i]?.section === targetSection) {
      lastInTargetSection = i;
    }
  }
  if (lastInTargetSection >= 0) {
    insertAt = lastInTargetSection + 1;
  } else {
    const firstAfter = sortedExisting.findIndex((item) => item.section > targetSection);
    if (firstAfter >= 0) insertAt = firstAfter;
  }

  const usedTypes = new Map<QuotaType, number>();
  const usedDifficulties = new Map<DifficultyLevel, number>();
  let usedScore = 0;
  for (const item of sortedExisting) {
    usedTypes.set(item.type, (usedTypes.get(item.type) ?? 0) + 1);
    usedDifficulties.set(item.difficulty, (usedDifficulties.get(item.difficulty) ?? 0) + 1);
    usedScore += item.score;
  }

  const remainingSlots = Math.max(1, blueprint.totalCount - sortedExisting.length);
  const needsAutoGraded =
    remainingSlots === 1 && !sortedExisting.some((item) => isAutoGradedType(item.type));
  const sectionTitle = blueprint.sections[targetSection - 1]?.title ?? "";
  const expected = expectedTypesOfSection(sectionTitle);
  const preferredTypes: readonly QuotaType[] =
    expected === undefined
      ? QUOTA_TYPES
      : expected.filter((type): type is QuotaType => (QUOTA_TYPES as readonly string[]).includes(type));
  const autoPreferred = preferredTypes.filter((type) => isAutoGradedType(type));
  const chosenType =
    (needsAutoGraded
      ? (autoPreferred.find((type) => (blueprint.typeMix[type] ?? 0) > (usedTypes.get(type) ?? 0)) ??
        AUTO_GRADED_TYPES.find((type) => (blueprint.typeMix[type] ?? 0) > (usedTypes.get(type) ?? 0)) ??
        autoPreferred[0] ??
        AUTO_GRADED_TYPES.find((type) => (blueprint.typeMix[type] ?? 0) > 0) ??
        "single")
      : undefined) ??
    preferredTypes.find((type) => (blueprint.typeMix[type] ?? 0) > (usedTypes.get(type) ?? 0)) ??
    QUOTA_TYPES.find((type) => (blueprint.typeMix[type] ?? 0) > (usedTypes.get(type) ?? 0)) ??
    preferredTypes[0] ??
    QUOTA_TYPES.find((type) => (blueprint.typeMix[type] ?? 0) > 0) ??
    "single";

  const remainingScore = Math.max(0, blueprint.totalScore - usedScore);
  const score = Math.min(
    LIMITS.scoreMax,
    remainingSlots === 1 ? remainingScore : Math.floor(remainingScore / remainingSlots),
  );

  const chosenDifficulty =
    DIFFICULTY_LEVELS.find(
      (level) => (blueprint.difficultyMix?.[level] ?? 0) > (usedDifficulties.get(level) ?? 0),
    ) ?? "basic";

  const knowledgePoint = blueprint.knowledgePoints[0]?.id;
  if (knowledgePoint === undefined) return blueprint;

  const added: BlueprintItemSpec = {
    number: insertAt + 1,
    section: targetSection,
    score,
    type: chosenType,
    knowledgePoint,
    difficulty: chosenDifficulty,
    action: "",
  };
  const merged = [
    ...sortedExisting.slice(0, insertAt),
    added,
    ...sortedExisting.slice(insertAt),
  ].map((item, at) => ({ ...item, number: at + 1 }));
  return { ...blueprint, items: merged };
}

/** 删除指定行逐题规格并重排其余题号（1..N），完整保留其余题目的动作、材料与给分点。 */
export function removeItemSpec(blueprint: FormBlueprint, index: number): FormBlueprint {
  const existing = blueprint.items;
  if (existing === undefined || index < 0 || index >= existing.length) return blueprint;
  const remaining = existing
    .filter((_, at) => at !== index)
    .map((item, at) => ({ ...item, number: at + 1 }));
  if (remaining.length === 0) return clearItemSpecs(blueprint);
  return { ...blueprint, items: remaining };
}
