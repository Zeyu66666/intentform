/**
 * Zod 定义与类型导出（计划 v1.1 附录 A.1）。
 *
 * 单一事实源：结构只在 Zod 里写一遍，TS 类型一律从 `z.infer` 派生。
 * 手写 interface + 手写 Zod 的双份定义会漂移，这里刻意不这么做。
 *
 * 运行时只做**结构**校验；跨字段的**语义**规则（R1–R8）在 `rules.ts`，
 * 因为它们需要整体视角（id 全表唯一、分值合计、知识点引用）。
 */

import { z } from "zod";
import { blueprintItemSpecSchema } from "./blueprint.ts";
import { compareExplicitFill, FILL_MODES, FILL_MODE_LABELS } from "./fill-comparison.ts";

import { BLOOM_LEVELS, FORM_KINDS, LIMITS, SCHEMA_VERSION } from "./constants.ts";

/**
 * 深度只读：契约对象出库后不允许调用方改写。
 *
 * 已知取舍：元组（如 `scale.labels`）会被弱化成 `readonly string[]`，
 * 长度信息由 `z.tuple` 在运行时保证。类型层面少一个自由度，换取实现简单。
 */
export type DeepReadonly<T> = T extends string | number | boolean | null | undefined
  ? T
  : T extends readonly (infer U)[]
    ? readonly DeepReadonly<U>[]
    : T extends object
      ? { readonly [K in keyof T]: DeepReadonly<T[K]> }
      : T;

/** 字段 id：Patch 以它寻址，所以比短标识更严（3–32 位）。 */
const fieldIdSchema = z
  .string()
  .regex(LIMITS.idPattern, "id 需匹配 ^[a-z0-9_-]{3,32}$（小写字母/数字/下划线/连字符）");

/** 选项 id 与知识点 id：短标识，允许 1 位。 */
const shortIdSchema = z
  .string()
  .regex(LIMITS.shortIdPattern, "id 需匹配 ^[a-z0-9_-]{1,32}$");

/**
 * 模型偶尔把换行双重转义成**字面** `\n`（反斜杠 + n），而不是真正的换行符。
 *
 * 2026-11-04 实测：DeepSeek 输出的多段简答题干在存储里是「……，\n（1）求证……」，
 * 学生页和编辑器里看到的是一行里夹着反斜杠 n，四道简答全部中招（其余题型都是单行，
 * 所以只有简答看得出来）。换行问题在读入时统一还原，比在每个渲染点各修一遍可靠：
 * 服务端读库时也走 `formSchema.safeParse`，旧表单因此无需迁移。
 *
 * 只还原「反斜杠 + n/r 且**后面不是字母**」的情况。`\nabla`、`\neq`、`\nu`、`\right`
 * 这类 LaTeX 命令必须原样保留，否则公式会被改成「换行 + abla」。
 */
export function normalizeDisplayText(text: string): string {
  return text
    .replace(/(?<!\\)\\r\\n(?![A-Za-z])/gu, "\n")
    .replace(/(?<!\\)\\n(?![A-Za-z])/gu, "\n");
}

/** 显示用字符串：先还原双重转义的换行，再按还原后的长度校验上下限。 */
function displayTextSchema(max: number) {
  return z.string().transform(normalizeDisplayText).pipe(z.string().min(1).max(max));
}

/** 可选的显示用字符串（解析、分节描述）。 */
function optionalDisplayTextSchema(max: number) {
  return z.string().transform(normalizeDisplayText).pipe(z.string().max(max)).optional();
}

export const objectiveSchema = z.object({
  id: shortIdSchema,
  name: displayTextSchema(LIMITS.titleMax),
});

export const choiceOptionSchema = z.object({
  id: shortIdSchema,
  text: displayTextSchema(LIMITS.optionTextMax),
});

/**
 * 题目配图。
 *
 * 只存**资产 id**，不存图片字节：版本快照可以重复引用同一张图，而图片本体由
 * `form_assets` 单独保管、按表单归属鉴权。`assetId` 由服务端生成（`a_` + 16 位
 * 十六进制），模型不会产出它——目前没有文生图能力，配图由教师在编辑器上传。
 *
 * `alt` 是给读屏与图片加载失败时看的说明，不是教学标注，学生端保留。
 */
export const itemImageSchema = z.object({
  assetId: z
    .string()
    .regex(/^a_[0-9a-f]{16}$/u, "配图 id 不合法"),
  alt: displayTextSchema(LIMITS.optionTextMax).optional(),
});

/** 所有字段共有的部分。`required` 默认 `true`：题默认必答，例外才显式关掉。 */
const baseFieldSchema = z.object({
  id: fieldIdSchema,
  title: displayTextSchema(LIMITS.titleMax),
  required: z.boolean().default(true),
  /**
   * 配图可选：旧版本与模型生成的题都没有这个键。`null` 表示显式移除，
   * `undefined` 表示「从来没有过」；渲染与比较时统一按 `?? null` 处理。
   */
  image: itemImageSchema.nullable().optional(),
});

/**
 * 带分值字段的公共部分：分值、布鲁姆层级、知识点，外加教师侧解析。
 *
 * 「带分值」不等于「能自动判分」：`short` 也从这里继承分值（省赛 R-01），但它的得分
 * 需要人工批改。自动判分的题型边界只看 `AUTO_GRADED_TYPES`（四种），不看这层。
 *
 * 《计划 v3.0》附录 A：这四项一律**可选**。"quiz 的判分题必须带分值/答案、survey 一律
 * 不许带"是**语义规则**（`rules.ts` 的 R5/R6 与 kind 规则），不是结构约束。
 * 把它们写成必填会让"survey 里不带答案的选择题"根本无法表达，于是
 * `E_ANSWER_MISSING` 与 `E_SURVEY_HAS_ANSWER` 永远不会触发——审查问题 10 的根因。
 */
const scoredFieldSchema = baseFieldSchema.extend({
  score: z.number().int().min(0).max(LIMITS.scoreMax).optional(),
  bloom: z.enum(BLOOM_LEVELS).optional(),
  knowledgePoint: shortIdSchema.optional(),
  /** 教师侧解析，`publicView` 会剥掉。 */
  explanation: optionalDisplayTextSchema(LIMITS.explanationMax),
});

export const singleFieldSchema = scoredFieldSchema.extend({
  type: z.literal("single"),
  options: z.array(choiceOptionSchema).min(LIMITS.optionsMin).max(LIMITS.optionsMax),
  answer: z.string().min(1).optional(),
});

export const multiFieldSchema = scoredFieldSchema.extend({
  type: z.literal("multi"),
  options: z.array(choiceOptionSchema).min(LIMITS.optionsMin).max(LIMITS.optionsMax),
  answer: z.array(z.string().min(1)).min(1).optional(),
});

export const fillFieldSchema = scoredFieldSchema.extend({
  type: z.literal("fill"),
  fillModes: z.array(z.enum(FILL_MODES)).min(1).optional(),
  answer: z.array(z.string().min(1)).min(1).optional(),
});

export const numberFieldSchema = scoredFieldSchema.extend({
  type: z.literal("number"),
  answer: z
    .object({
      value: z.number().finite(),
      tolerance: z.number().min(0),
    })
    .optional(),
});

/**
 * 简答：**可以带分值，但不自动判分**。
 *
 * 省赛迭代（R-01）之前这里是 `baseFieldSchema`——简答结构上就没有 `score`，于是
 * 「8 题共 40 分，含 2 道简答」这种需求在 schema 里根本无法表达：模型只能要么漏掉
 * 分值，要么放弃简答改用填空。现在简答继承 `scoredFieldSchema`，分值进 `totalScore`
 * 核算，但**不进自动判分**（`server/src/grading.ts` 只累加四种可判分题型），
 * 差额以 `pendingScore` 的形式显式交还给人工批改——不假装它自动得了 0 分。
 *
 * 仍然禁止 `answer`：简答没有标准答案，强行给一个会让"自动判分"的边界糊掉。
 */
export const shortFieldSchema = scoredFieldSchema.extend({
  type: z.literal("short"),
  maxLength: z
    .number()
    .int()
    .min(1)
    .max(LIMITS.shortMaxLengthCap)
    .default(LIMITS.shortDefaultMaxLength),
});

export const scaleFieldSchema = baseFieldSchema.extend({
  type: z.literal("scale"),
  min: z.number().int(),
  max: z.number().int(),
  labels: z
    .tuple([
      z.string().min(1).transform(normalizeDisplayText),
      z.string().min(1).transform(normalizeDisplayText),
    ])
    .optional(),
});

/** 分节：结构节点，不带 `required` 与分值，因此不继承 `baseFieldSchema`。 */
export const sectionFieldSchema = z.object({
  type: z.literal("section"),
  id: fieldIdSchema,
  title: displayTextSchema(LIMITS.titleMax),
  description: optionalDisplayTextSchema(LIMITS.explanationMax),
  image: itemImageSchema.nullable().optional(),
});

export const formItemSchema = z.discriminatedUnion("type", [
  singleFieldSchema,
  multiFieldSchema,
  fillFieldSchema,
  numberFieldSchema,
  shortFieldSchema,
  scaleFieldSchema,
  sectionFieldSchema,
]).superRefine((item, ctx) => {
  if (item.type !== "fill" || !item.fillModes) return;
  const { answer, fillModes } = item;
  if (!answer || answer.length !== fillModes.length) {
    ctx.addIssue({ code: "custom", path: ["fillModes"], message: "判分方式必须与填空答案逐空对应" });
    return;
  }
  fillModes.forEach((mode, i) => {
    const value = answer[i] ?? "";
    if (mode !== "text" && !compareExplicitFill(value, value, mode)) {
      ctx.addIssue({
        code: "custom", path: ["answer", i],
        message: "第 " + String(i + 1) + " 空答案不符合判分方式「" + FILL_MODE_LABELS[mode] + "」",
      });
    }
  });
});

/** 随教师快照保存可靠的逐题约束。只用字段 id 重新关联，禁止按编辑后的序号猜题位。 */
const reviewPlanSchema = z.array(z.object({
  itemId: z.string().regex(LIMITS.idPattern),
  spec: blueprintItemSpecSchema,
})).max(LIMITS.fieldsMax).refine(entries => new Set(entries.map(e => e.itemId)).size === entries.length,
  "审题规格中的题目标识不能重复");

export const formMetaSchema = z.object({
  reviewPlan: reviewPlanSchema.optional(),
  version: z.literal(SCHEMA_VERSION),
  kind: z.enum(FORM_KINDS),
  title: z.string().min(1).max(LIMITS.formTitleMax),
  objectives: z.array(objectiveSchema),
  /** 自动判分题分值之和。`quiz` 必须有（R6 校验一致性），`survey` 不带。 */
  totalScore: z.number().int().min(0).optional(),
});

/**
 * 顶层结构。`items` 上限 100 在这里挡住，避免超大表单进后续链路。
 *
 * `superRefine` 只放**两个字段之间的关系**（`scale` 的 `min < max`），
 * 因为它不属于附录 A.2 的任何一条语义规则，而是结构自洽性；
 * 放在这里可以让 `discriminatedUnion` 的成员保持纯 `ZodObject`。
 */
export const formSchema = z
  .object({
    meta: formMetaSchema,
    items: z.array(formItemSchema).max(LIMITS.fieldsMax),
  })
  .superRefine((value, ctx) => {
    value.items.forEach((item, index) => {
      if (item.type !== "scale") return;
      if (item.min >= item.max) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["items", index, "max"],
          message: `scale 的 max(${item.max}) 必须大于 min(${item.min})`,
        });
      }
    });
  });

export type Objective = DeepReadonly<z.infer<typeof objectiveSchema>>;
export type ChoiceOption = DeepReadonly<z.infer<typeof choiceOptionSchema>>;
export type ItemImage = DeepReadonly<z.infer<typeof itemImageSchema>>;
export type SingleField = DeepReadonly<z.infer<typeof singleFieldSchema>>;
export type MultiField = DeepReadonly<z.infer<typeof multiFieldSchema>>;
export type FillField = DeepReadonly<z.infer<typeof fillFieldSchema>>;
export type NumberField = DeepReadonly<z.infer<typeof numberFieldSchema>>;
export type ShortField = DeepReadonly<z.infer<typeof shortFieldSchema>>;
export type ScaleField = DeepReadonly<z.infer<typeof scaleFieldSchema>>;
export type SectionField = DeepReadonly<z.infer<typeof sectionFieldSchema>>;

/** 可**自动**判分的四种题型（`AUTO_GRADED_TYPES`）。简答不在这里——它要人工批改。 */
export type ScoredField = SingleField | MultiField | FillField | NumberField;
/** 结构上带 `score` 的题型：自动判分四种 + 简答（人工批改）。核算总分用它，判分不用。 */
export type ScorableField = ScoredField | ShortField;
export type CollectField = ShortField | ScaleField;
export type ChoiceField = SingleField | MultiField;
export type FormItem = DeepReadonly<z.infer<typeof formItemSchema>>;
export type FormMeta = DeepReadonly<z.infer<typeof formMetaSchema>>;
export type FormSchema = DeepReadonly<z.infer<typeof formSchema>>;
