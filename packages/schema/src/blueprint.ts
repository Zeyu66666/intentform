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
import { canonicalQuestionNumbers } from "./blueprint-slots.ts";

import {
  AUTO_GRADED_TYPES,
  DIFFICULTY_LABELS,
  DIFFICULTY_LEVELS,
  FIELD_TYPES,
  FORM_KINDS,
  LIMITS,
  isAutoGradedType,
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

/**
 * 逐题规格（可选）：教师确认前就把「每道题考什么、学生要做什么」写清楚。
 *
 * 它是**可选**的：旧蓝图、旧回放都没有这个字段，缺省时按原有流程生成。
 * 一旦给出就必须**完整覆盖**全部题目（题号 1..totalCount 连续），并与章节题量、
 * 题型分布、总分、难度分布、配额逐项对上——半份规格比没有规格更容易误导生成。
 *
 * `action` 写的是**考生必须完成的关键动作**（动词开头），不是「这题考什么」：
 * 例如「给定区间内数出抛物线与水平线的交点，必须检查端点是否计入」。
 * 生成阶段的硬要求是这一步由学生独立完成，题干不能代做。
 */
export interface BlueprintItemSpec {
  /** 题号，1 起，按全卷顺序连续编号（不含分节）。 */
  readonly number: number;
  /** 所属分节序号，1 起，对应 `sections[number - 1]`。 */
  readonly section: number;
  readonly score: number;
  /** 现有题型（量表没有考点，用它写不出逐题规格）。 */
  readonly type: QuotaType;
  /** 主考点，必须是 `knowledgePoints[].id`。 */
  readonly knowledgePoint: string;
  readonly difficulty: DifficultyLevel;
  /** 考生必须完成的关键动作（动词开头，一句话）。 */
  readonly action: string;
  /** 材料要求：需要哪些图表、数据表、实验记录，才足以作答。 */
  readonly material?: string | undefined;
  /** 常见错因：干扰项与易错点从哪来。 */
  readonly pitfall?: string | undefined;
  /** 分步给分点（简答用，一句话描述各小问的得分点）。 */
  readonly rubric?: string | undefined;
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
  /**
   * 可选逐题规格。缺省（旧蓝图 / 旧回放）时生成器按原有流程走；
   * 给出时必须是**全卷完整覆盖**，并与本蓝图的题量、题型、总分、难度与配额自洽。
   */
  readonly items?: readonly BlueprintItemSpec[] | undefined;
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

/** 逐题规格的字段清单（人话），校验消息与界面共用一份说法。 */
export const BLUEPRINT_ITEM_FIELDS = [
  "number",
  "section",
  "score",
  "type",
  "knowledgePoint",
  "difficulty",
  "action",
  "material",
  "pitfall",
  "rubric",
] as const;

function formatItemNumbers(items: readonly { readonly number: number }[], limit = 6): string {
  if (items.length === 0) return "";
  const sorted = [...items].map((item) => item.number).sort((left, right) => left - right);
  const shown = sorted.slice(0, limit).join("、");
  const rest = sorted.length > limit ? ` 等 ${String(sorted.length)} 题` : "";
  return `（第 ${shown} 题${rest}）`;
}

export const blueprintItemSpecSchema = z
  .object({
    number: z.number().int().min(1, "题号从 1 开始").max(LIMITS.fieldsMax),
    section: z.number().int().min(1, "所属分节已删除，请重新选择").max(20),
    score: z.number().int().min(0, "分值不能为负").max(LIMITS.scoreMax),
    type: quotaTypeSchema,
    knowledgePoint: z.string().regex(LIMITS.idPattern, "主考点 id 需匹配 ^[a-z0-9_-]{3,32}$"),
    difficulty: z.enum(DIFFICULTY_LEVELS),
    action: z.string().trim().min(2, "关键动作至少要写清楚学生要做什么").max(120),
    material: z.string().trim().max(200).optional(),
    pitfall: z.string().trim().max(120).optional(),
    rubric: z.string().trim().max(200).optional(),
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
    items: z
      .array(blueprintItemSpecSchema)
      .min(1, "逐题规格至少要有 1 题；不写就整份省略")
      .max(LIMITS.fieldsMax)
      .optional(),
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
    const scoredCount = Math.max(0, blueprint.totalCount - (blueprint.typeMix.scale ?? 0));
    if (blueprint.kind === "quiz" && blueprint.totalScore > scoredCount * LIMITS.scoreMax) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["totalScore"],
        message: `每道题最多 ${LIMITS.scoreMax} 分，当前 ${scoredCount} 道计分题最多 ${scoredCount * LIMITS.scoreMax} 分。请降低总分或增加计分题。`,
      });
    }
    if (blueprint.kind === "survey" && blueprint.totalScore !== 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["totalScore"],
        message: "问卷没有分值语义，totalScore 必须是 0",
      });
    }
    const autoGradedPlanned =
      blueprint.kind === "quiz"
        ? AUTO_GRADED_TYPES.reduce((sum, type) => sum + (blueprint.typeMix[type] ?? 0), 0)
        : 0;
    if (blueprint.kind === "quiz" && autoGradedPlanned === 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["typeMix"],
        message: "测验至少要包含 1 道可自动判分题（单选、多选、填空或数值），仅含简答或量表无法通过发布门禁",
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

    const specItems = blueprint.items ?? [];
    if (specItems.length > 0 && blueprint.kind === "survey") {
      // 问卷没有分值语义，逐题规格里的分值/难度/题型一律无从谈起：要么是模型照抄了
      // 测验字段，要么是教师选错了品类。两种情况都该明说，而不是硬凑一套自洽校验。
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["items"],
        message: "问卷没有分值语义，逐题规格请整份省略 items",
      });
    } else if (specItems.length > 0) {
      const sectionSumValid =
        blueprint.sections.reduce((sum, section) => sum + section.count, 0) === blueprint.totalCount;
      const sectionRanges: {
        readonly section: number;
        readonly title: string;
        readonly start: number;
        readonly end: number;
      }[] = [];
      let numberCursor = 1;
      blueprint.sections.forEach((section, index) => {
        const start = numberCursor;
        const end = numberCursor + section.count - 1;
        sectionRanges.push({ section: index + 1, title: section.title, start, end });
        numberCursor += section.count;
      });

      const pointNames = new Map(
        blueprint.knowledgePoints.map((point) => [point.id, point.name] as const),
      );
      const seenNumbers = new Set<number>();
      specItems.forEach((item, index) => {
        if (seenNumbers.has(item.number)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["items", index, "number"],
            message: `第 ${String(item.number)} 题写了两次逐题规格`,
          });
        }
        seenNumbers.add(item.number);
        if (item.number > blueprint.totalCount) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["items", index, "number"],
            message: `第 ${String(item.number)} 题超出总题量 ${String(blueprint.totalCount)}`,
          });
        }
        if (item.section > blueprint.sections.length) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["items", index, "section"],
            message: `第 ${String(item.number)} 题指向第 ${String(item.section)} 节，但蓝图只有 ${String(blueprint.sections.length)} 节`,
          });
        } else if (
          sectionSumValid &&
          item.number >= 1 &&
          item.number <= blueprint.totalCount &&
          item.section >= 1
        ) {
          const expectedRange = sectionRanges.find(
            (range) => range.start <= range.end && item.number >= range.start && item.number <= range.end,
          );
          if (expectedRange !== undefined && item.section !== expectedRange.section) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              path: ["items", index, "section"],
              message: `第 ${String(item.number)} 题应落在第 ${String(expectedRange.section)} 节「${expectedRange.title}」（题号 ${String(expectedRange.start)}–${String(expectedRange.end)}），不能指向第 ${String(item.section)} 节`,
            });
          }
        }
        if (!knownPoints.has(item.knowledgePoint)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["items", index, "knowledgePoint"],
            message: `第 ${String(item.number)} 题的主考点已删除，请重新选择`,
          });
        }
      });

      const missingNumbers: number[] = [];
      for (let number = 1; number <= blueprint.totalCount; number += 1) {
        if (!seenNumbers.has(number)) missingNumbers.push(number);
      }
      if (missingNumbers.length > 0) {
        const rest = missingNumbers.length > 5 ? ` 等 ${String(missingNumbers.length)} 题` : "";
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["items"],
          message: `逐题规格缺少第 ${missingNumbers.slice(0, 5).join("、")}${rest} 题；必须连续覆盖 1–${String(blueprint.totalCount)}`,
        });
      }

      blueprint.sections.forEach((section, index) => {
        const matching = specItems.filter((item) => item.section === index + 1);
        if (matching.length !== section.count) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["items"],
            message: `第 ${String(index + 1)} 节「${section.title}」承诺 ${String(section.count)} 题，逐题规格写了 ${String(matching.length)} 题${formatItemNumbers(matching)}`,
          });
        }
      });

      // 量表题没有 knowledgePoint，逐题规格表达不了它；两者同时出现就是自相矛盾。
      const scaleCount = blueprint.typeMix.scale ?? 0;
      if (scaleCount > 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["items"],
          message: `题型分布里有 ${String(scaleCount)} 道量表题，量表没有考点，写不了逐题规格；请去掉量表或整份省略逐题规格`,
        });
      }
      for (const type of QUOTA_TYPES) {
        const matching = specItems.filter((item) => item.type === type);
        const planned = blueprint.typeMix[type] ?? 0;
        if (matching.length !== planned) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["items"],
            message: `逐题规格里${FIELD_TYPE_LABELS[type]} ${String(matching.length)} 道 ≠ 题型分布 ${String(planned)} 道${formatItemNumbers(matching)}`,
          });
        }
      }
      if (
        blueprint.kind === "quiz" &&
        autoGradedPlanned > 0 &&
        !specItems.some((item) => isAutoGradedType(item.type))
      ) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["items"],
          message: "测验逐题规格至少要包含 1 道可自动判分题（单选、多选、填空或数值），仅含简答题无法通过发布门禁",
        });
      }

      const specScoreSum = specItems.reduce((sum, item) => sum + item.score, 0);
      if (specScoreSum !== blueprint.totalScore) {
        const scoreSummary =
          specItems
            .slice(0, 6)
            .map((item) => `第 ${String(item.number)} 题 ${String(item.score)} 分`)
            .join("、") + (specItems.length > 6 ? "…" : "");
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["items"],
          message: `逐题规格分值合计 ${String(specScoreSum)} ≠ 总分 ${String(blueprint.totalScore)}（${scoreSummary}）；对不上的题请逐题核对`,
        });
      }

      if (blueprint.difficultyMix !== undefined) {
        for (const level of DIFFICULTY_LEVELS) {
          const matching = specItems.filter((item) => item.difficulty === level);
          const planned = blueprint.difficultyMix[level] ?? 0;
          if (matching.length !== planned) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              path: ["items"],
              message: `逐题规格里「${DIFFICULTY_LABELS[level]}」${String(matching.length)} 道 ≠ 难度分布 ${String(planned)} 道${formatItemNumbers(matching)}`,
            });
          }
        }
      }

      for (const quota of blueprint.quotas ?? []) {
        const matching = specItems.filter(
          (item) => item.knowledgePoint === quota.knowledgePoint && item.type === quota.type,
        );
        if (matching.length === quota.count) continue;
        const pointName = pointNames.get(quota.knowledgePoint) ?? quota.knowledgePoint;
        const verb = matching.length < quota.count ? "只写了" : "写了";
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["items"],
          message: `配额要求「${pointName} · ${FIELD_TYPE_LABELS[quota.type]}」${String(quota.count)} 道，逐题规格${verb} ${String(matching.length)} 道${formatItemNumbers(matching)}`,
        });
      }

      // 分节标题已经写明题型（单选题/填空题/解答题）时，逐题规格不许把别的题型排进该节。
      specItems.forEach((item, index) => {
        const section = blueprint.sections[item.section - 1];
        if (section === undefined) return;
        const expected = expectedTypesOfSection(section.title);
        if (expected === undefined || expected.includes(item.type)) return;
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["items", index, "type"],
          message: `第 ${String(item.number)} 题是${FIELD_TYPE_LABELS[item.type]}，但第 ${String(item.section)} 节「${section.title}」只能放${expected
            .map((type) => FIELD_TYPE_LABELS[type])
            .join("/")}`,
        });
      });
    }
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

export interface BlueprintIssue {
  /** 出问题的字段路径，例如 `items[2].score`。 */
  readonly path: string;
  /** 带题号/分节定位的人话消息。 */
  readonly message: string;
}

function formatIssuePath(path: readonly (string | number)[]): string {
  return path
    .map((segment, index) =>
      typeof segment === "number" ? `[${String(segment)}]` : index === 0 ? segment : `.${segment}`,
    )
    .join("");
}

/**
 * 列出蓝图全部不合法之处，供教师逐条对照修改（`parseBlueprint` 只回第一条）。
 *
 * 消息里带上题号：教师改的是某一道题或某一节，不该只看到「分数对不上」。
 */
export function blueprintIssues(value: unknown): readonly BlueprintIssue[] {
  const parsed = blueprintSchema.safeParse(value);
  if (parsed.success) return [];
  const rawItems =
    typeof value === "object" && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)["items"]
      : undefined;
  const items = Array.isArray(rawItems) ? rawItems : [];
  return parsed.error.issues.map((issue) => {
    const path = formatIssuePath(issue.path);
    const [head, index] = issue.path;
    if (head !== "items" || typeof index !== "number") return { path, message: issue.message };
    const raw = items[index];
    const number =
      typeof raw === "object" && raw !== null && !Array.isArray(raw)
        ? (raw as Record<string, unknown>)["number"]
        : undefined;
    const label = typeof number === "number" ? `第 ${String(number)} 题` : `逐题规格第 ${String(index + 1)} 条`;
    return {
      path,
      message: issue.message.startsWith(label) ? issue.message : `${label}：${issue.message}`,
    };
  });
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
  /** 逐题规格对账：题号 → 实际字段，列出分值/题型/考点/分节没兑现的题。 */
  readonly itemMismatches: readonly BlueprintItemMismatch[];
  /** 八项全对（题量、总分、题型、知识点、配额、分节题量、分节题型、逐题规格）。 */
  readonly isExact: boolean;
}

/**
 * 某一道题没有兑现逐题规格。
 *
 * 定位必须落到**题号 + 字段 id**：教师拿到「第 3 题（q03）分值是 4，规格要求 5」
 * 才能直接去改；只报「整卷有偏差」，他只能从头翻一遍。
 */
export interface BlueprintItemMismatch {
  /** 蓝图里的题号（1 起）。 */
  readonly number: number;
  /** 成品里对应的字段 id；该题没生成出来时为空串。 */
  readonly itemId: string;
  /** 这一题没有生成出来（成品题目数少于规格）。 */
  readonly missing: boolean;
  /** 逐项偏差的人话描述。 */
  readonly reasons: readonly string[];
}

/**
 * 比较蓝图与成品时只依赖这三样东西，不要求一个校验通过的 `FormSchema`：
 * 偏差恰恰要在"成品不合格"时也算得出来，塞一个 `formSchema.parse` 进去会把
 * 最需要度量的那一类情况变成异常。
 */
export interface BlueprintSubject {
  /** 原始字段流的槽位，依次对应 items 中每个节点，含分节头。 */
  readonly slotIndices?: readonly number[] | undefined;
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

export function expectedTypesOfSection(title: string): readonly FieldType[] | undefined {
  const hits = SECTION_TYPE_PATTERNS.filter(([pattern]) => pattern.test(title)).map(
    ([, types]) => types,
  );
  if (hits.length !== 1) return undefined;
  return hits[0];
}

export type BlueprintItemBindingConflict = "position" | "section" | "type" | "knowledgePoint";

export interface BlueprintItemBinding {
  readonly spec: BlueprintItemSpec;
  readonly matched: boolean;
  readonly conflicts: readonly BlueprintItemBindingConflict[];
}

export interface ResolveBlueprintItemBindingsOptions {
  readonly slotIndices?: readonly number[] | undefined;
  /** 存在未修复的逐行错误（不含 E_ANSWER_DISPUTED 答案争议）时，全卷题位均视为不可靠。 */
  readonly hasUnresolvedPositionGap?: boolean | undefined;
}

interface PositionedActualItem {
  readonly item: FormItem;
  readonly groupIndex: number;
}

function collectPositionedItems(sections: readonly ActualSection[]): readonly PositionedActualItem[] {
  const actualItems: PositionedActualItem[] = [];
  sections.forEach((section, groupIndex) => {
    for (const item of section.items) actualItems.push({ item, groupIndex });
  });
  return actualItems;
}

function evaluateItemSpecConflicts(
  actual: PositionedActualItem,
  spec: BlueprintItemSpec,
): readonly BlueprintItemBindingConflict[] {
  const conflicts: BlueprintItemBindingConflict[] = [];
  if (actual.groupIndex !== spec.section - 1) conflicts.push("section");
  if (actual.item.type !== spec.type) conflicts.push("type");
  if (knowledgePointOf(actual.item) !== spec.knowledgePoint) conflicts.push("knowledgePoint");
  return conflicts;
}

/**
 * 将成品非分节题按题号绑定回逐题蓝图规格，并判定题位可靠性及分节、题型、主考点是否一致。
 * 当存在未修复的逐行缺口、分节数/总题数不一致或任一分节题量漂移时，全卷题位均不可信（fail-closed），
 * 所有题目一律记入 `position` 冲突并停止继承材料。
 * 分值差异仅记入分数对账，不阻断同题号同考点的材料继承；其余任一错配则视为未绑定。
 */
export function resolveBlueprintItemBindings(
  items: readonly FormItem[],
  blueprint?: FormBlueprint | null,
  options?: ResolveBlueprintItemBindingsOptions,
): ReadonlyMap<string, BlueprintItemBinding> {
  const bindings = new Map<string, BlueprintItemBinding>();
  if (blueprint?.items === undefined || blueprint.items.length === 0) return bindings;
  const sections = groupBySection(items);
  const actualItems = collectPositionedItems(sections);
  const specByNumber = new Map<number, BlueprintItemSpec>();
  for (const spec of blueprint.items) {
    specByNumber.set(spec.number, spec);
  }
  const hasGlobalPositionGap =
    options?.hasUnresolvedPositionGap === true ||
    sections.length !== blueprint.sections.length ||
    actualItems.length !== blueprint.totalCount ||
    blueprint.sections.some(
      (planned, groupIndex) => (sections[groupIndex]?.items.length ?? 0) !== planned.count,
    );

  const numbers = canonicalQuestionNumbers(blueprint, items, options?.slotIndices);
  actualItems.forEach((actual, index) => {
    const spec = specByNumber.get(numbers?.get(actual.item.id) ?? index + 1);
    if (spec === undefined) return;
    const conflicts: BlueprintItemBindingConflict[] = [];
    if (hasGlobalPositionGap) conflicts.push("position");
    conflicts.push(...evaluateItemSpecConflicts(actual, spec));
    bindings.set(actual.item.id, {
      spec,
      matched: conflicts.length === 0,
      conflicts,
    });
  });
  return bindings;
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

  // 逐题规格：按题号对成品里的题目（含所在分节）逐项核分。没有逐题规格时这一项为空，
  // 旧蓝图与旧回放的对照结果与改动前逐字段相同。
  const itemMismatches: BlueprintItemMismatch[] = [];
  const specItems = [...(blueprint.items ?? [])].sort((left, right) => left.number - right.number);
  if (specItems.length > 0) {
    const actualItems = collectPositionedItems(sections);
    const numbers = canonicalQuestionNumbers(blueprint, form.items, form.slotIndices);
    const byNumber = new Map(actualItems.map((actual, i) => [numbers?.get(actual.item.id) ?? i + 1, actual]));
    const pointNames = new Map(
      blueprint.knowledgePoints.map((point) => [point.id, point.name] as const),
    );
    for (const spec of specItems) {
      const actual = byNumber.get(spec.number);
      if (actual === undefined) {
        itemMismatches.push({
          number: spec.number,
          itemId: "",
          missing: true,
          reasons: ["这一题没有生成出来"],
        });
        continue;
      }
      const reasons: string[] = [];
      const conflicts = evaluateItemSpecConflicts(actual, spec);
      if (conflicts.includes("section")) {
        const actualTitle = sections[actual.groupIndex]?.title ?? "（未分节）";
        const plannedTitle = blueprint.sections[spec.section - 1]?.title;
        reasons.push(
          `分节是「${actualTitle}」，规格要求第 ${String(spec.section)} 节${plannedTitle === undefined ? "" : `「${plannedTitle}」`}`,
        );
      }
      if (conflicts.includes("type")) {
        reasons.push(
          `题型是${FIELD_TYPE_LABELS[actual.item.type]}，规格要求${FIELD_TYPE_LABELS[spec.type]}`,
        );
      }
      const actualScore = scoreOfItem(actual.item);
      if (actualScore !== spec.score) {
        reasons.push(`分值是 ${String(actualScore)}，规格要求 ${String(spec.score)}`);
      }
      if (conflicts.includes("knowledgePoint")) {
        const actualPoint = knowledgePointOf(actual.item);
        const actualName =
          actualPoint === undefined ? "未填" : (pointNames.get(actualPoint) ?? actualPoint);
        const plannedName = pointNames.get(spec.knowledgePoint) ?? spec.knowledgePoint;
        reasons.push(`主考点是${actualName}，规格要求${plannedName}`);
      }
      if (reasons.length > 0) {
        itemMismatches.push({
          number: spec.number,
          itemId: actual.item.id,
          missing: false,
          reasons,
        });
      }
    }
  }

  const isExact =
    countDelta === 0 &&
    scoreDelta === 0 &&
    Object.keys(typeMixDelta).length === 0 &&
    missingKnowledgePoints.length === 0 &&
    extraKnowledgePoints.length === 0 &&
    quotaMismatches.length === 0 &&
    sectionMismatches.length === 0 &&
    sectionTypeMismatches.length === 0 &&
    itemMismatches.length === 0;

  return {
    countDelta,
    scoreDelta,
    typeMixDelta,
    missingKnowledgePoints,
    extraKnowledgePoints,
    quotaMismatches,
    sectionMismatches,
    sectionTypeMismatches,
    itemMismatches,
    isExact,
  };
}

/** 该题计入总分的分值（与 `server/src/grading.ts` 的 `maxScoreOf` 同口径：量表/分节不计分）。 */
function scoreOfItem(item: FormItem): number {
  switch (item.type) {
    case "single":
    case "multi":
    case "fill":
    case "number":
    case "short":
      return item.score ?? 0;
    case "scale":
    case "section":
      return 0;
  }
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

/** 蓝图材料要求明确表明禁止或不需要配图的词（区分“纯文字”与明确“不要画电路图/不需要图表”等拒图指令）。 */
const MATERIAL_EXPLICIT_NO_FIGURE_PATTERN =
  /(?:无|无需|不用|不|不要|不需要)(?:额外|任何)?(?:配图|画图|作图|附图|附带图形|图形|图示|图表|图像)|(?:无需|不用|不|不要|不需要)(?:绘制|画出|画|附带|附)[\u4e00-\u9fa5A-Za-z0-9]{0,8}图[表像象形]?|无图/u;
/** 蓝图材料要求需要绘制或展示图形的词。 */
const MATERIAL_FIGURE_PATTERN =
  /配图|图形|函数图|几何图|结构图|线框图|矢量图|曲线图|函数曲线|变化曲线|折线图|柱状图|条形图|饼图|散点图|统计图|直方图|分布图|趋势图|走势图|对比图|图表/u;
/** 题干显式引用图形的词（供教师预览核对材料状态）。 */
const STEM_FIGURE_REFERENCE_PATTERN = /如图|见图|下图|右图|左图|图中|图[像象形]如[下右左]|(?:根据|观察|由|读出)图[一二三四五六七八九十甲乙丙丁\d]|图\s*[一二三四五六七八九十甲乙丙丁\d]\s*(?:中|为|所示)/u;

/** 蓝图材料要求是否明确需要配图（显式拒图指令优先，混合纯文字与图表描述时按图表 cue 识别）。 */
export function materialRequiresFigure(material: string | undefined): boolean {
  const trimmed = material?.trim() ?? "";
  if (trimmed === "") return false;
  if (MATERIAL_EXPLICIT_NO_FIGURE_PATTERN.test(trimmed)) return false;
  return EXPLICIT_FIGURE_CUE_PATTERN.test(trimmed) || MATERIAL_FIGURE_PATTERN.test(trimmed);
}

/** 题干是否显式引用了图形（例如「如图所示」「如图」）。 */
export function stemReferencesFigure(stem: string): boolean {
  // 文字明确给出视角的两个相反方位时，“俯视图中”本身不要求读图。
  const text = stem.replace(/(?<!根据|观察|查看|结合|见)俯视图中(?=[^。；\n]{0,14}(?:在|为|位于)[上下左右]方?[，、,][^。；\n]{0,14}(?:在|为|位于)[上下左右]方?)/gu, "俯视时");
  return STEM_FIGURE_REFERENCE_PATTERN.test(text);
}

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
    pattern: /\b[vxs]\s*[-—–−]\s*t\b|运动图[像象]|(?:速度|位移|位置)\s*[-—–−]\s*时间/iu,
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
    reason: "可画出指数函数或对数函数的曲线",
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
    reason: "这类题通常可以直接列式求解",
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
      reason: matched?.reason ?? "题目要求看图或作图",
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
    reason: "通常只需文字或算式",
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
    const textResult = assessTextFigureEligibility(kp.name);
    const override = planByKp.get(kp.id);
    const recommended = textResult.eligible;
    const enabled = override === undefined ? recommended : override.enabled;
    const templateHint = override?.templateHint ?? textResult.templateHint;
    // 旧计划可能保存着模型给出的编号或过期说明。重新按当前考点解释建议。
    const reason = recommended === enabled ? textResult.reason :
      enabled ? "生成题目后，将尝试为这个考点配图" : "这个考点的题目不会自动配图";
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
 * 3. 若题干本身命中显式配图词，或逐题规格材料要求明确需要配图，判定可配图。
 * 4. 若题干命中几何/函数图像/理化实验，判定可配图；纯代数负向特征判定不可配图
 *    （除非教师在蓝图中对该原本非推荐考点显式强制开启）。
 * 5. 若题干语义中性，但所属考点在蓝图中已启用自动配图，则继承考点建议。
 */
export function assessItemFigureEligibility(
  item: FormItem,
  blueprint?: FormBlueprint,
  itemSpec?: BlueprintItemSpec,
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
      reason: "这个考点已关闭自动配图",
    };
  }

  if (MATERIAL_EXPLICIT_NO_FIGURE_PATTERN.test(itemSpec?.material ?? "") ||
      MATERIAL_EXPLICIT_NO_FIGURE_PATTERN.test(item.title)) {
    return { eligible: false, reason: "本题明确要求不配图" };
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

  // 1.5) 蓝图逐题规格材料要求明确需要配图（前提：蓝图未显式关闭该考点）
  if (materialRequiresFigure(itemSpec?.material)) {
    const materialResult = assessTextFigureEligibility(itemSpec?.material ?? "");
    const templateHint =
      materialResult.templateHint ?? stemResult.templateHint ?? kpEntry?.templateHint;
    return {
      eligible: true,
      ...(templateHint === undefined ? {} : { templateHint }),
      reason: "这道题的材料要求中指定了配图",
    };
  }

  // 2) 若教师显式把原本非推荐的考点勾选开启，则尊重教师意图
  if (explicitPlan !== undefined && explicitPlan.enabled && kpEntry?.recommended === false) {
    const templateHint = explicitPlan.templateHint ?? kpEntry.templateHint;
    return {
      eligible: true,
      ...(templateHint === undefined ? {} : { templateHint }),
      reason: "这个考点已开启自动配图",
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
