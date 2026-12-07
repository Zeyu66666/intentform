/**
 * 两阶段蓝图（省赛 R-06）。
 *
 * 蓝图 = 模型先给出的**结构化承诺**：几章、每章几题、题型怎么分布、总分多少、
 * 覆盖哪些知识点。它先于字段产出，教师确认后才开始生成——这是「意图控制」的
 * 第二层（计划 §2.4），也是「需求 / 蓝图 / 成品」三份可核验材料里的中间那份。
 *
 * 三条硬规则：
 * 1. **自洽**：章节题量之和 = 总题量 = 题型分布之和。对不上账的蓝图不是蓝图，
 *    是又一段散文，必须拒收（重试一次后仍不合法就明确报错）。
 * 2. **问卷没有分**：`kind === "survey"` 时 `totalScore` 必须是 0，
 *    与附录 A「问卷无分值语义」同一条口径。
 * 3. **分节不算题量**：蓝图里的 `totalCount` 是**题目数**（不含 section），
 *    否则「8 题」会被一道分节多算一次，偏差就从这里开始失真。
 */

import { z } from "zod";

import {
  DIFFICULTY_LEVELS,
  FIELD_TYPES,
  FORM_KINDS,
  LIMITS,
  type DifficultyLevel,
  type FieldType,
  type FormKind,
} from "./constants.ts";
import type { FormItem } from "./types.ts";

export interface BlueprintSection {
  readonly title: string;
  readonly count: number;
}

export interface BlueprintKnowledgePoint {
  /** 知识点 id，与题目里的 `knowledgePoint` 同值（`^[a-z0-9_-]{3,32}$`）。 */
  readonly id: string;
  /** 人话名字，界面与 `meta.objectives` 用。 */
  readonly name: string;
}

/**
 * 可配额题型：量表没有 `knowledgePoint` 字段，配额对它永远无法兑现；
 * 分节不是题目。其余五种是唯二能同时表达「知识点」和「题型」的载体。
 */
export const QUOTA_TYPES = ["single", "multi", "fill", "number", "short"] as const;

export type QuotaType = (typeof QUOTA_TYPES)[number];

/**
 * 「某知识点出几道某题型」的部分分配。
 *
 * 它不替代 `typeMix`：`typeMix` 仍是整卷每种题型的总数，配额只是从对应题型里
 * 占位。例如「立体几何 · 简答 · 1」表示 2 道简答里必须有一道是立体几何，
 * 另一道仍可自由分配。
 */
export interface BlueprintQuota {
  /** 必须是 `knowledgePoints[].id` 之一。 */
  readonly knowledgePoint: string;
  readonly type: QuotaType;
  readonly count: number;
}

/** 蓝图自动配图计划项（#5）：记录每个知识点是否启用生成后自动配图。 */
export interface BlueprintFigurePlanItem {
  /** 必须是 `knowledgePoints[].id` 之一。 */
  readonly knowledgePoint: string;
  readonly enabled: boolean;
  readonly templateHint?: string | undefined;
  readonly reason?: string | undefined;
}

export interface FormBlueprint {
  readonly title: string;
  readonly kind: FormKind;
  readonly sections: readonly BlueprintSection[];
  /** 题目数（**不含** section）。 */
  readonly totalCount: number;
  /** 题型分布；和必须等于 `totalCount`。 */
  readonly typeMix: Readonly<Partial<Record<FieldType, number>>>;
  /** 总分；问卷恒为 0。 */
  readonly totalScore: number;
  /**
   * 知识点：**id + 名字**。id 是关键——题目里的 `knowledgePoint` 用的就是它，
   * 不共用一套 id 就没法判断"蓝图承诺的知识点，成品真的覆盖了吗"。
   */
  readonly knowledgePoints: readonly BlueprintKnowledgePoint[];
  /**
   * 可选的部分分配。旧蓝图与旧回放没有这个字段，语义等同「不指定」。
   * 每条都必须落在已声明知识点与题型容量之内。
   */
  readonly quotas?: readonly BlueprintQuota[] | undefined;
  /** 难度分区；旧蓝图没有此字段时，生成器按旧规则兼容。 */
  readonly difficultyMix?: Readonly<Partial<Record<DifficultyLevel, number>>> | undefined;
  /** 参考卷/搜索提炼出的命题风格备注，不保存原始参考文本。 */
  readonly styleNotes?: string | undefined;
  /** 可选自动配图计划（#5）；旧蓝图缺省时按知识点自动判定。 */
  readonly figurePlan?: readonly BlueprintFigurePlanItem[] | undefined;
}

/** 题型的中文说法：摘要与界面共用一份。 */
export const FIELD_TYPE_LABELS: Readonly<Record<FieldType, string>> = {
  single: "单选",
  multi: "多选",
  fill: "填空",
  number: "数值",
  short: "简答",
  scale: "量表",
  section: "分节",
};

const nonSectionTypes = FIELD_TYPES.filter((type) => type !== "section");

/**
 * 题型分布：显式列出六种非分节题型、缺省补 0、**严格模式**。
 * 缺省补 0 而不是留空：`exactOptionalPropertyTypes` 下「可选且可能 undefined」
 * 与「可选」不是一个类型，补 0 让契约两侧一致，也让求和天然成立。
 * 模型多写一个不存在的题型（"essay"）时必须报错，而不是静默丢掉再把差额
 * 算成"少出题"——那是把模型的错记成产品的偏差。
 */
const difficultyMixSchema = z
  .object({
    basic: z.number().int().min(0).max(LIMITS.fieldsMax).default(0),
    standard: z.number().int().min(0).max(LIMITS.fieldsMax).default(0),
    comprehensive: z.number().int().min(0).max(LIMITS.fieldsMax).default(0),
    advanced: z.number().int().min(0).max(LIMITS.fieldsMax).default(0),
  })
  .strict();

const typeMixSchema = z
  .object({
    single: z.number().int().min(0).max(LIMITS.fieldsMax).default(0),
    multi: z.number().int().min(0).max(LIMITS.fieldsMax).default(0),
    fill: z.number().int().min(0).max(LIMITS.fieldsMax).default(0),
    number: z.number().int().min(0).max(LIMITS.fieldsMax).default(0),
    short: z.number().int().min(0).max(LIMITS.fieldsMax).default(0),
    scale: z.number().int().min(0).max(LIMITS.fieldsMax).default(0),
  })
  .strict();

const quotaTypeSchema = z.enum(QUOTA_TYPES);

const quotaSchema = z
  .object({
    knowledgePoint: z.string().regex(LIMITS.idPattern, "配额的知识点 id 需匹配 ^[a-z0-9_-]{3,32}$"),
    type: quotaTypeSchema,
    count: z.number().int().min(1, "配额题量至少为 1").max(LIMITS.fieldsMax),
  })
  .strict();

export const blueprintFigurePlanItemSchema = z
  .object({
    knowledgePoint: z
      .string()
      .regex(LIMITS.idPattern, "配图计划的知识点 id 需匹配 ^[a-z0-9_-]{3,32}$"),
    enabled: z.boolean(),
    templateHint: z.string().trim().min(1).max(32).optional(),
    reason: z.string().trim().min(1).max(120).optional(),
  })
  .strict();

/**
 * 契约本体。跨字段自洽性用 `superRefine` 表达——它不是"额外的业务校验"，
 * 而是蓝图这个概念的定义：对不上账的蓝图根本不算蓝图。
 */
export const blueprintSchema = z
  .object({
    title: z.string().trim().min(1, "蓝图标题不能为空").max(LIMITS.formTitleMax),
    kind: z.enum(FORM_KINDS),
    sections: z
      .array(
        z.object({
          title: z.string().trim().min(1, "章节标题不能为空").max(LIMITS.titleMax),
          count: z.number().int().min(0).max(LIMITS.fieldsMax),
        }),
      )
      .min(1, "至少要有一个章节")
      .max(20, "章节最多 20 个"),
    totalCount: z.number().int().min(1, "至少出 1 题").max(LIMITS.fieldsMax),
    typeMix: typeMixSchema,
    totalScore: z.number().int().min(0).max(LIMITS.scoreMax * LIMITS.fieldsMax),
    knowledgePoints: z
      .array(
        z.object({
          id: z.string().regex(LIMITS.idPattern, "知识点 id 需匹配 ^[a-z0-9_-]{3,32}$"),
          name: z.string().trim().min(1, "知识点名字不能为空").max(64),
        }),
      )
      .max(20),
    quotas: z.array(quotaSchema).max(LIMITS.fieldsMax).optional(),
    difficultyMix: difficultyMixSchema.optional(),
    styleNotes: z.string().trim().max(500).optional(),
    figurePlan: z.array(blueprintFigurePlanItemSchema).max(20).optional(),
  })
  .superRefine((blueprint, ctx) => {
    const sectionSum = blueprint.sections.reduce((sum, section) => sum + section.count, 0);
    if (sectionSum !== blueprint.totalCount) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["sections"],
        message: `章节题量之和 ${String(sectionSum)} ≠ 总题量 ${String(blueprint.totalCount)}`,
      });
    }
    let typeSum = 0;
    for (const count of Object.values(blueprint.typeMix)) typeSum += count ?? 0;
    if (typeSum !== blueprint.totalCount) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["typeMix"],
        message: `题型分布之和 ${String(typeSum)} ≠ 总题量 ${String(blueprint.totalCount)}`,
      });
    }
    if (blueprint.kind === "survey" && blueprint.totalScore !== 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["totalScore"],
        message: "问卷没有分值语义，totalScore 必须是 0",
      });
    }

    const quotas = blueprint.quotas ?? [];
    const knownPoints = new Set(blueprint.knowledgePoints.map((point) => point.id));
    const seenQuotas = new Set<string>();
    const typeSums = new Map<QuotaType, number>();
    let quotaSum = 0;
    quotas.forEach((quota, index) => {
      if (!knownPoints.has(quota.knowledgePoint)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["quotas", index, "knowledgePoint"],
          message: `配额引用了不存在的知识点 ${quota.knowledgePoint}`,
        });
      }
      const key = `${quota.knowledgePoint}\u0000${quota.type}`;
      if (seenQuotas.has(key)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["quotas", index],
          message: `同一个知识点与题型只能有一条配额：${quota.knowledgePoint} · ${FIELD_TYPE_LABELS[quota.type]}`,
        });
      }
      seenQuotas.add(key);
      typeSums.set(quota.type, (typeSums.get(quota.type) ?? 0) + quota.count);
      quotaSum += quota.count;
    });

    for (const [type, sum] of typeSums) {
      const capacity = blueprint.typeMix[type] ?? 0;
      if (sum > capacity) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["quotas"],
          message: `配额里${FIELD_TYPE_LABELS[type]}共 ${String(sum)} 道，超过题型分布 ${String(capacity)} 道`,
        });
      }
    }
    if (quotaSum > blueprint.totalCount) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["quotas"],
        message: `配额总题量 ${String(quotaSum)} 超过总题量 ${String(blueprint.totalCount)}`,
      });
    }

    if (blueprint.difficultyMix !== undefined) {
      let difficultySum = 0;
      for (const level of DIFFICULTY_LEVELS) difficultySum += blueprint.difficultyMix[level] ?? 0;
      if (difficultySum !== blueprint.totalCount) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["difficultyMix"],
          message: `难度分布之和 ${String(difficultySum)} ≠ 总题量 ${String(blueprint.totalCount)}`,
        });
      }
    }

    const figurePlan = blueprint.figurePlan ?? [];
    const seenFigureKps = new Set<string>();
    figurePlan.forEach((entry, index) => {
      if (!knownPoints.has(entry.knowledgePoint)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["figurePlan", index, "knowledgePoint"],
          message: `配图计划引用了不存在的知识点 ${entry.knowledgePoint}`,
        });
      }
      if (seenFigureKps.has(entry.knowledgePoint)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["figurePlan", index],
          message: `同一个知识点只能有一条配图计划：${entry.knowledgePoint}`,
        });
      }
      seenFigureKps.add(entry.knowledgePoint);
    });
  });

export type BlueprintParseResult =
  | { readonly ok: true; readonly blueprint: FormBlueprint }
  | { readonly ok: false; readonly message: string };

/** 从任意 JSON 值解析蓝图；失败给一句人话（含首条原因），不抛异常。 */
export function parseBlueprint(value: unknown): BlueprintParseResult {
  const parsed = blueprintSchema.safeParse(value);
  if (parsed.success) return { ok: true, blueprint: parsed.data };
  const first = parsed.error.issues[0];
  return { ok: false, message: first === undefined ? "蓝图不合法" : first.message };
}

/** 蓝图的一句话摘要：`8 题 / 单选 4 · 填空 2 · 简答 2 / 共 40 分 / 2 个知识点`。 */
export function summarizeBlueprint(blueprint: FormBlueprint): string {
  const mix = nonSectionTypes
    .filter((type) => (blueprint.typeMix[type] ?? 0) > 0)
    .map((type) => `${FIELD_TYPE_LABELS[type]} ${String(blueprint.typeMix[type] ?? 0)}`)
    .join(" · ");
  const score = blueprint.kind === "survey" ? "" : ` / 共 ${String(blueprint.totalScore)} 分`;
  const names = blueprint.knowledgePoints.map((point) => point.name).join("、");
  const points = blueprint.knowledgePoints.length === 0 ? "未指定知识点" : `知识点 ${names}`;
  return `${String(blueprint.totalCount)} 题 / ${mix}${score} / ${points}`;
}

export interface BlueprintQuotaMismatch {
  readonly knowledgePoint: string;
  readonly type: QuotaType;
  readonly planned: number;
  readonly actual: number;
}

/** 某个分节的题量与蓝图对不上。`actualTitle` 是成品里实际的章节标题（可能被模型改写）。 */
export interface BlueprintSectionMismatch {
  readonly title: string;
  readonly planned: number;
  readonly actual: number;
  readonly actualTitle?: string;
}

/** 分节标题已经写明题型，却混进了别的题型（例如「解答题」里出现一道填空题）。 */
export interface BlueprintSectionTypeMismatch {
  readonly section: string;
  readonly itemId: string;
  readonly type: FieldType;
  readonly expected: readonly FieldType[];
}

export interface BlueprintDeviation {
  /** 实际题量 − 蓝图题量（分节不算）。负数是少出了题。 */
  readonly countDelta: number;
  /** 实际总分 − 蓝图总分。 */
  readonly scoreDelta: number;
  /** 每种题型的「实际 − 蓝图」；只列有差值的题型。 */
  readonly typeMixDelta: Readonly<Record<string, number>>;
  /** 蓝图承诺了、成品里没有任何题覆盖的知识点。 */
  readonly missingKnowledgePoints: readonly string[];
  /** 成品里出现、蓝图没提的知识点。 */
  readonly extraKnowledgePoints: readonly string[];
  /** 指定了配额但实际题数对不上的组合；只列有差值的条目。 */
  readonly quotaMismatches: readonly BlueprintQuotaMismatch[];
  /** 按顺序比较每个分节的题量；只列对不上的分节。 */
  readonly sectionMismatches: readonly BlueprintSectionMismatch[];
  /** 分节标题写明题型但混入其它题型的条目；只列有问题的题。 */
  readonly sectionTypeMismatches: readonly BlueprintSectionTypeMismatch[];
  /** 七项全对（题量、总分、题型、知识点、配额、分节题量、分节题型）。 */
  readonly isExact: boolean;
}

/**
 * 比较蓝图与成品时只依赖这三样东西，不要求一个校验通过的 `FormSchema`：
 * 偏差恰恰要在"成品不合格"时也算得出来，塞一个 `formSchema.parse` 进去会把
 * 最需要度量的那一类情况变成异常。
 */
export interface BlueprintSubject {
  readonly items: readonly FormItem[];
  readonly totalScore: number;
  readonly objectives: readonly { readonly id: string; readonly name: string }[];
}

/** 成品里按 section 节点切出来的分组；第一个 section 之前的题目归入「（未分节）」。 */
interface ActualSection {
  readonly title: string;
  readonly items: readonly FormItem[];
}

function groupBySection(items: readonly FormItem[]): readonly ActualSection[] {
  const groups: { title: string; items: FormItem[] }[] = [];
  for (const item of items) {
    if (item.type === "section") {
      groups.push({ title: item.title, items: [] });
      continue;
    }
    const current = groups[groups.length - 1];
    if (current === undefined) {
      groups.push({ title: "（未分节）", items: [item] });
    } else {
      current.items.push(item);
    }
  }
  return groups;
}

/**
 * 从分节标题读出它承诺的题型。只认**明确写了**的标题：
 * 「选择题」这种单/多不分的标题不猜，避免把合法结构误报成偏差。
 * 「填空题」允许数值题（数值填空）；「解答题」只放简答。
 */
const SECTION_TYPE_PATTERNS: ReadonlyArray<readonly [RegExp, readonly FieldType[]]> = [
  [/单项选择|单选/u, ["single"]],
  [/多项选择|多选/u, ["multi"]],
  [/填空/u, ["fill", "number"]],
  [/解答|简答|计算|证明|论述/u, ["short"]],
  [/数值/u, ["number"]],
  [/量表/u, ["scale"]],
];

function expectedTypesOfSection(title: string): readonly FieldType[] | undefined {
  const hits = SECTION_TYPE_PATTERNS.filter(([pattern]) => pattern.test(title)).map(
    ([, types]) => types,
  );
  if (hits.length !== 1) return undefined;
  return hits[0];
}

/**
 * 比较蓝图与成品。纯函数：服务端的 `thinking` 摘要与 eval 报告都用它，
 * 两处口径不可能漂移。
 */
export function compareWithBlueprint(
  blueprint: FormBlueprint,
  form: BlueprintSubject,
): BlueprintDeviation {
  const items = form.items.filter((item) => item.type !== "section");

  const actualMix = new Map<FieldType, number>();
  for (const item of items) {
    actualMix.set(item.type, (actualMix.get(item.type) ?? 0) + 1);
  }
  const typeMixDelta: Record<string, number> = {};
  for (const type of nonSectionTypes) {
    const delta = (actualMix.get(type) ?? 0) - (blueprint.typeMix[type] ?? 0);
    if (delta !== 0) typeMixDelta[type] = delta;
  }

  // 两边都按 **id** 比：蓝图的知识点自带 id，题目里的 `knowledgePoint` 用的也是它。
  // 名字只给人看，不参与对账（"顶点坐标" 与 "顶点" 是同一个考点，比名字必错）。
  const actualPoints = new Set<string>();
  for (const item of items) {
    const id = knowledgePointOf(item);
    if (id !== undefined) actualPoints.add(id);
  }
  const plannedPoints = new Set(blueprint.knowledgePoints.map((point) => point.id));
  const missingKnowledgePoints = [...plannedPoints].filter((point) => !actualPoints.has(point));
  const extraKnowledgePoints = [...actualPoints].filter((point) => !plannedPoints.has(point));

  const actualQuotas = new Map<string, number>();
  for (const item of items) {
    const id = knowledgePointOf(item);
    if (id === undefined) continue;
    const key = `${id}\u0000${item.type}`;
    actualQuotas.set(key, (actualQuotas.get(key) ?? 0) + 1);
  }
  const quotaMismatches: BlueprintQuotaMismatch[] = [];
  for (const quota of blueprint.quotas ?? []) {
    const actual = actualQuotas.get(`${quota.knowledgePoint}\u0000${quota.type}`) ?? 0;
    if (actual !== quota.count) {
      quotaMismatches.push({
        knowledgePoint: quota.knowledgePoint,
        type: quota.type,
        planned: quota.count,
        actual,
      });
    }
  }

  // 分节题量按位置对账：模型即使把章节标题改写了，顺序与每节题量仍应兑现蓝图。
  const sections = groupBySection(form.items);
  const sectionMismatches: BlueprintSectionMismatch[] = [];
  blueprint.sections.forEach((planned, index) => {
    const actual = sections[index];
    const actualCount = actual?.items.length ?? 0;
    if (actualCount === planned.count) return;
    sectionMismatches.push({
      title: planned.title,
      planned: planned.count,
      actual: actualCount,
      ...(actual === undefined ? {} : { actualTitle: actual.title }),
    });
  });

  // 标题写了题型的（单选题/填空题/解答题），节内不允许混入其它题型。
  // 2026-11-05 的真实缺陷：一道解析几何填空题落进了「四、解答题」。
  const sectionTypeMismatches: BlueprintSectionTypeMismatch[] = [];
  for (const section of sections) {
    const expected = expectedTypesOfSection(section.title);
    if (expected === undefined) continue;
    for (const item of section.items) {
      if (expected.includes(item.type)) continue;
      sectionTypeMismatches.push({
        section: section.title,
        itemId: item.id,
        type: item.type,
        expected,
      });
    }
  }

  const countDelta = items.length - blueprint.totalCount;
  const scoreDelta = form.totalScore - blueprint.totalScore;
  const isExact =
    countDelta === 0 &&
    scoreDelta === 0 &&
    Object.keys(typeMixDelta).length === 0 &&
    missingKnowledgePoints.length === 0 &&
    extraKnowledgePoints.length === 0 &&
    quotaMismatches.length === 0 &&
    sectionMismatches.length === 0 &&
    sectionTypeMismatches.length === 0;

  return {
    countDelta,
    scoreDelta,
    typeMixDelta,
    missingKnowledgePoints,
    extraKnowledgePoints,
    quotaMismatches,
    sectionMismatches,
    sectionTypeMismatches,
    isExact,
  };
}

/** `knowledgePoint` 只有部分题型有；用窄属性读，避免为它写一套类型守卫。 */
function knowledgePointOf(item: FormItem): string | undefined {
  return "knowledgePoint" in item ? item.knowledgePoint : undefined;
}

/* --------------------------- 蓝图与单题可配图判定（#5） --------------------------- */

export interface BlueprintFigureEligibilityItem {
  readonly knowledgePoint: string;
  readonly name: string;
  /** 按知识点语义是否推荐自动配图（不受教师手动勾选影响）。 */
  readonly recommended: boolean;
  /** 最终是否启用自动配图（优先采纳 blueprint.figurePlan，否则默认等于 recommended）。 */
  readonly enabled: boolean;
  readonly templateHint?: string | undefined;
  readonly reason: string;
}

export interface BlueprintFigureEligibility {
  readonly items: readonly BlueprintFigureEligibilityItem[];
  readonly eligibleCount: number;
  readonly enabledCount: number;
}

export interface ItemFigureEligibility {
  readonly eligible: boolean;
  readonly templateHint?: string | undefined;
  readonly reason: string;
}

interface FigureRule {
  readonly pattern: RegExp;
  readonly templateHint?: string;
  readonly reason: string;
}

/** 题干明确要求配图、作图或看图的强正向信号（优先级高于负向代数排除）。 */
const EXPLICIT_FIGURE_CUE_PATTERN =
  /如图所示|如图|见图|下图|右图|左图|图中|示意图|几何图|电路图|光路图|装置图|实验图|受力分析|受力图|函数图[像象]|图[像象]|草图|画出|绘制|作图|平面直角坐标系/u;

/**
 * 强学科视觉/几何/图像/实验正向规则（按专有度排序，规避关键字碰撞）。
 * 不匹配纯代数计算（复数、二项式、集合、数列、纯分段求值等）。
 */
const POSITIVE_FIGURE_RULES: readonly FigureRule[] = [
  {
    pattern:
      /立体几何|三棱锥|四棱锥|正棱锥|棱锥|三棱柱|四棱柱|正棱柱|棱柱|正方体|长方体|四面体|圆锥(?!曲线)|圆柱|外接球|内切球|空间几何体|异面直线|二面角|线面角|线面垂直|面面垂直|线面平行|三视图/u,
    templateHint: "M08",
    reason: "立体几何适合自动生成空间线框图",
  },
  {
    pattern:
      /圆锥曲线|椭圆|双曲线|抛物线.{0,24}(?:焦点|准线|离心率)|(?:焦点|准线).{0,24}抛物线|双曲线.{0,12}渐近线/u,
    templateHint: "M05",
    reason: "圆锥曲线适合自动生成曲线与焦点图",
  },
  {
    pattern: /二次函数|抛物线|(?:顶点坐标|对称轴).{0,12}开口|开口方向.{0,12}(?:顶点|对称轴)/u,
    templateHint: "M01",
    reason: "二次函数适合自动生成抛物线图像",
  },
  {
    pattern:
      /圆的切线|切线长|圆周角|圆心角|垂径定理|内切圆|外接圆|同心圆|弦心距|弦长.{0,12}圆|圆.{0,12}相切|扇形|⊙|\\odot/u,
    templateHint: "M07",
    reason: "圆与切线适合自动生成平面圆示意图",
  },
  {
    pattern:
      /三角形|\\triangle|△|直角三角|等腰三角|等边三角|全等|相似三角|中位线|角平分线|垂直平分线|平行四边形|矩形|菱形|正方形|梯形|平面几何|几何证明/u,
    templateHint: "M06",
    reason: "平面几何适合自动生成三角形/多边形示意图",
  },
  {
    pattern:
      /匀强磁场|磁场|带电粒子|洛伦兹力|安培力|电磁感应|导体棒|通电螺线管|左手定则|右手定则|电场线|等势面/u,
    templateHint: "P08",
    reason: "电磁场模型适合自动生成磁场/粒子示意图",
  },
  {
    pattern: /凸透镜|凹透镜|薄透镜|透镜成像|光路|焦距.{0,12}成像/u,
    templateHint: "P05",
    reason: "光学透镜适合自动生成光路示意图",
  },
  {
    pattern: /平面镜|光的反射|光的折射|全反射|三棱镜|折射角|入射角/u,
    templateHint: "P06",
    reason: "反射与折射适合自动生成光路示意图",
  },
  {
    pattern: /滑动变阻器|伏安法|混联|测量电路|闭合电路|电桥/u,
    templateHint: "P02",
    reason: "测量与混联电路适合自动生成电路图",
  },
  {
    pattern: /串联|并联|电路|电流表|电压表|欧姆定律.{0,10}电路/u,
    templateHint: "P01",
    reason: "基础电路适合自动生成电路示意图",
  },
  {
    pattern: /杠杆|定滑轮|动滑轮|滑轮组|力臂/u,
    templateHint: "P04",
    reason: "杠杆与滑轮适合自动生成力学装置图",
  },
  {
    pattern: /\b[vxsat]-[t]\b|运动图[像象]|速度-时间|位移-时间|加速度-时间/iu,
    templateHint: "P07",
    reason: "运动图像题适合自动生成坐标系运动图",
  },
  {
    pattern: /浮力|液体压强|阿基米德|连通器|U形管/u,
    templateHint: "P09",
    reason: "液体压强与浮力适合自动生成液面受力示意图",
  },
  {
    pattern: /斜面|滑块|受力分析|木块.{0,10}摩擦|轻绳|弹簧.{0,10}(?:物块|小球)|平抛|斜抛|传送带/u,
    templateHint: "P03",
    reason: "物理力学模型适合自动生成受力分析图",
  },
  {
    pattern: /过滤装置|漏斗.{0,10}烧杯|玻璃棒.{0,10}过滤|过滤操作/u,
    templateHint: "C01",
    reason: "化学过滤实验适合自动生成实验装置图",
  },
  {
    pattern: /蒸馏|分馏|冷凝管|蒸馏烧瓶/u,
    templateHint: "C02",
    reason: "化学蒸馏实验适合自动生成蒸馏装置图",
  },
  {
    pattern: /滴定管|中和滴定|酸碱滴定|滴定装置/u,
    templateHint: "C03",
    reason: "化学滴定实验适合自动生成滴定装置图",
  },
  {
    pattern: /气体收集|排水法|排空气法|制取.{0,10}装置|发生装置|收集装置|尾气吸收|洗气瓶|实验装置/u,
    templateHint: "C04",
    reason: "化学气体与实验装置适合自动生成装置图",
  },
  {
    pattern: /分液漏斗|萃取|分液装置|蒸发皿|浓缩结晶/u,
    templateHint: "C05",
    reason: "分离与浓缩实验适合自动生成实验装置图",
  },
  {
    pattern: /有机结构式|键线式|球棍模型|比例模型/u,
    templateHint: "C06",
    reason: "有机结构适合自动生成结构示意图",
  },
  {
    pattern: /原子结构示意图|离子结构示意图|电子层结构示意图/u,
    templateHint: "C07",
    reason: "微观粒子结构适合自动生成粒子示意图",
  },
  {
    pattern: /(?:正弦|余弦|三角函数).{0,16}(?:图[像象]|曲线|波形|五点|周期图)|(?:\\sin|\\cos).{0,16}图[像象]/u,
    templateHint: "M04",
    reason: "三角函数图像适合自动生成正余弦曲线图",
  },
  {
    pattern: /(?:指数|对数).{0,16}(?:图[像象]|曲线|渐近线)/u,
    templateHint: "M03",
    reason: "指对数函数图像适合自动生成函数曲线图",
  },
  {
    pattern:
      /(?:一次函数|反比例函数|分段函数|函数).{0,16}(?:图[像象]|草图|交点个数|零点个数|画出)|平面直角坐标系|曲线\s*\$?y\s*=/u,
    templateHint: "M02",
    reason: "函数图像题适合自动生成坐标系曲线图",
  },
];

/** 纯代数/求值/集合/逻辑/文字计算题负向意图规则（无显式作图指令时优先排除，避免关键词误触发）。 */
const NEGATIVE_NON_VISUAL_RULES: readonly { readonly pattern: RegExp; readonly reason: string }[] = [
  {
    pattern:
      /(?:求|计算|则|那么)\s*\$?[fghFGH]\s*\([^)]*\)\s*(?:\$?\s*(?:=|等于|的值)|\$?(?=$|[。，,；;！？?\s]))|求.{0,8}函数值/u,
    reason: "纯函数代入求值题，无需自动配图",
  },
  {
    pattern:
      /集合|元素个数|真子集|子集|交集|并集|补集|充要条件|充分条件|必要条件|全称量词|存在量词|命题的否定/u,
    reason: "集合与常用逻辑题，无需自动配图",
  },
  { pattern: /复数|虚数|共轭复数/u, reason: "纯代数计算（复数），无需自动配图" },
  {
    pattern: /二项式|二项展开|排列组合|古典概型|条件概率|二项分布|正态分布|独立性检验/u,
    reason: "纯代数/概率计算，无需自动配图",
  },
  {
    pattern: /数列|等差|等比|通项公式|前\s*\$?n\$?\s*项和|递推数列|错位相减|裂项相消/u,
    reason: "纯数列代数计算，无需自动配图",
  },
  {
    pattern: /分段函数/u,
    reason: "纯分段函数求值，无需自动配图",
  },
  {
    pattern:
      /定义域|值域|因式分解|解方程|解不等式|不等式的解集|基本不等式|对数运算|指数运算|幂运算|恒等变换|化简求值|矩阵|行列式/u,
    reason: "纯代数/方程不等式/定义域值域题，无需自动配图",
  },
];

interface TextAssessment {
  readonly eligible: boolean;
  readonly explicitCue?: boolean;
  readonly negativeReason?: string;
  readonly templateHint?: string;
  readonly reason: string;
}

function matchPositiveFigureRule(text: string): FigureRule | undefined {
  for (const rule of POSITIVE_FIGURE_RULES) {
    if (rule.pattern.test(text)) return rule;
  }
  return undefined;
}

function assessTextFigureEligibility(text: string): TextAssessment {
  const normalized = text.trim();
  if (normalized.length === 0) {
    return { eligible: false, reason: "内容为空，无需自动配图" };
  }

  // (1) 显式作图/看图/图像/光路/电路/受力分析指令最优先
  if (EXPLICIT_FIGURE_CUE_PATTERN.test(normalized)) {
    const matched = matchPositiveFigureRule(normalized);
    return {
      eligible: true,
      explicitCue: true,
      ...(matched?.templateHint === undefined ? {} : { templateHint: matched.templateHint }),
      reason: matched?.reason ?? "包含显式图示或图像表达，适合自动配图",
    };
  }

  // (2) 无显式作图指令时，先按题干任务意图排除纯求值、集合运算、纯方程不等式与代数计算
  for (const rule of NEGATIVE_NON_VISUAL_RULES) {
    if (rule.pattern.test(normalized)) {
      return {
        eligible: false,
        negativeReason: rule.reason,
        reason: rule.reason,
      };
    }
  }

  // (3) 最后匹配强几何/物理/化学图形场景
  const positive = matchPositiveFigureRule(normalized);
  if (positive !== undefined) {
    return {
      eligible: true,
      ...(positive.templateHint === undefined ? {} : { templateHint: positive.templateHint }),
      reason: positive.reason,
    };
  }

  return {
    eligible: false,
    reason: "纯文字或代数计算类内容，无需自动配图",
  };
}

/**
 * 评估蓝图中各知识点是否适合生成后自动配图（#5）。
 *
 * 纯函数，前后端共用：
 * - 问卷类（`kind === "survey"`）一律不推荐也不启用自动配图。
 * - 若蓝图已有 `figurePlan` 覆盖项，则保留教师的 `enabled` 开关状态。
 */
export function assessBlueprintFigureEligibility(
  blueprint: FormBlueprint,
): BlueprintFigureEligibility {
  const planByKp = new Map<string, BlueprintFigurePlanItem>();
  for (const entry of blueprint.figurePlan ?? []) {
    planByKp.set(entry.knowledgePoint, entry);
  }

  const items: BlueprintFigureEligibilityItem[] = blueprint.knowledgePoints.map((kp) => {
    if (blueprint.kind === "survey") {
      return {
        knowledgePoint: kp.id,
        name: kp.name,
        recommended: false,
        enabled: false,
        reason: "问卷类表单无需自动学科配图",
      };
    }
    const textResult = assessTextFigureEligibility(`${kp.name} ${kp.id}`);
    const override = planByKp.get(kp.id);
    const recommended = textResult.eligible;
    const enabled = override === undefined ? recommended : override.enabled;
    const templateHint = override?.templateHint ?? textResult.templateHint;
    const reason = override?.reason ?? textResult.reason;
    return {
      knowledgePoint: kp.id,
      name: kp.name,
      recommended,
      enabled,
      ...(templateHint === undefined ? {} : { templateHint }),
      reason,
    };
  });

  const eligibleCount = items.filter((item) => item.recommended).length;
  const enabledCount = items.filter((item) => item.enabled).length;
  return { items, eligibleCount, enabledCount };
}

/**
 * 评估单道题目是否适合自动配图（#5）。
 *
 * 优先级：
 * 1. 分节与量表永不配图。
 * 2. 若 `blueprint.figurePlan` 显式关闭了该题所属考点，直接返回不可配图。
 * 3. 若题干本身命中几何/函数图像/理化实验或显式配图词，判定可配图。
 * 4. 若题干命中纯代数负向特征（复数、二项式、集合、数列、纯分段求值等），判定不可配图
 *    （除非教师在蓝图中对该原本非推荐考点显式强制开启）。
 * 5. 若题干语义中性，但所属考点在蓝图中已启用自动配图，则继承考点建议。
 */
export function assessItemFigureEligibility(
  item: FormItem,
  blueprint?: FormBlueprint,
): ItemFigureEligibility {
  if (item.type === "section" || item.type === "scale") {
    return { eligible: false, reason: "非学科题目无需自动配图" };
  }
  if (blueprint?.kind === "survey") {
    return { eligible: false, reason: "问卷题目无需自动配图" };
  }

  const kpId = knowledgePointOf(item);
  const kpEntry =
    blueprint !== undefined && kpId !== undefined
      ? assessBlueprintFigureEligibility(blueprint).items.find(
          (entry) => entry.knowledgePoint === kpId,
        )
      : undefined;
  const explicitPlan =
    kpId !== undefined
      ? blueprint?.figurePlan?.find((entry) => entry.knowledgePoint === kpId)
      : undefined;

  if (explicitPlan !== undefined && !explicitPlan.enabled) {
    return {
      eligible: false,
      reason: explicitPlan.reason ?? "蓝图已关闭该考点的自动配图",
    };
  }

  const stemResult = assessTextFigureEligibility(item.title);
  // 1) 显式作图/看图/图像指令最优先（前提：蓝图未显式关闭该考点）
  if (stemResult.explicitCue === true) {
    const templateHint = stemResult.templateHint ?? kpEntry?.templateHint;
    return {
      eligible: true,
      ...(templateHint === undefined ? {} : { templateHint }),
      reason: stemResult.reason,
    };
  }

  // 2) 若教师显式把原本非推荐的考点勾选开启，则尊重教师意图
  if (explicitPlan !== undefined && explicitPlan.enabled && kpEntry?.recommended === false) {
    const templateHint = explicitPlan.templateHint ?? kpEntry.templateHint;
    return {
      eligible: true,
      ...(templateHint === undefined ? {} : { templateHint }),
      reason: explicitPlan.reason ?? "蓝图已显式启用该考点的自动配图",
    };
  }

  // 3) 无显式作图指令时，先按题干任务意图排除纯求值、集合运算与代数计算
  if (stemResult.negativeReason !== undefined) {
    return { eligible: false, reason: stemResult.negativeReason };
  }

  // 4) 再匹配强几何/物理/化学图形场景
  if (stemResult.eligible) {
    const templateHint = stemResult.templateHint ?? kpEntry?.templateHint;
    return {
      eligible: true,
      ...(templateHint === undefined ? {} : { templateHint }),
      reason: stemResult.reason,
    };
  }

  // 5) 题干偏中性时，参考蓝图考点是否启用自动配图
  if (kpEntry !== undefined && kpEntry.enabled) {
    return {
      eligible: true,
      ...(kpEntry.templateHint === undefined ? {} : { templateHint: kpEntry.templateHint }),
      reason: kpEntry.reason,
    };
  }

  return { eligible: false, reason: stemResult.reason };
}
