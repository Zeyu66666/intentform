import { z } from "zod";
import { DIFFICULTY_LEVELS, LIMITS } from "./constants.ts";
import { formItemSchema, type DeepReadonly, type FormItem } from "./types.ts";
import { blueprintItemSpecSchema, type BlueprintItemBinding } from "./blueprint.ts";

type Question = Exclude<FormItem, { type: "section" | "scale" }>;

const ordinal = z.number().int().min(1).max(LIMITS.fieldsMax);
const text = z.string().trim().min(1).max(LIMITS.reviewTextMax);
const level = z.enum(DIFFICULTY_LEVELS).nullable();

// 通用表单读入会移除未知字段。审题请求对嵌套的额外信息（尤其是答卷）也明确拒绝。
function hasExtraKeys(raw: unknown, parsed: unknown): boolean {
  if (!raw || !parsed || typeof raw!=="object" || typeof parsed!=="object") return false;
  return Object.entries(raw).some(([key,value])=> !Object.hasOwn(parsed,key) ||
    hasExtraKeys(value,Reflect.get(parsed,key)));
}
const reviewItem = z.unknown().transform((raw,ctx)=>{
  const parsed=formItemSchema.safeParse(raw);
  if (!parsed.success || hasExtraKeys(raw,parsed.data)) {
    ctx.addIssue({code:"custom",message:"请仅提供题目内容"});
    return z.NEVER;
  }
  return parsed.data;
});

const reviewTaskSchema = z.object({
  number: ordinal,
  item: reviewItem.refine((i): i is Extract<z.infer<typeof formItemSchema>, { type: Question["type"] }> =>
    i.type !== "section" && i.type !== "scale", "只复核测验题"),
  // 学生能看到的分节正文。蓝图里的命题要求永远不能充当正文。
  material: z.string().max(LIMITS.explanationMax).optional(),
  hasFigure: z.boolean().optional(),
  target: blueprintItemSpecSchema.pick({ difficulty: true, action: true, rubric: true }).strict().optional(),
}).strict();

export const independentReviewRequestSchema = z.object({
  kind: z.literal("quiz"),
  mode: z.enum(["local", "model"]),
  tasks: z.array(reviewTaskSchema).min(1).max(LIMITS.fieldsMax),
}).strict().superRefine(({tasks}, ctx) => {
  const ids = new Set<string>();
  const numbers = new Set<number>();
  for (const {item, number} of tasks) {
    if (ids.has(item.id) || numbers.has(number)) {
      ctx.addIssue({code:"custom", message:"审题列表里有重复的题号或题目标识"});
    }
    ids.add(item.id);
    numbers.add(number);
    if ((item.type === "multi" || item.type === "single") &&
        new Set(item.options.map(o => o.id)).size !== item.options.length) {
      ctx.addIssue({code:"custom", message:"请先修复重复的选项标识"});
    }
    if (item.type !== "short" && item.answer !== undefined) {
      const answers = typeof item.answer === "string" ? [item.answer] : Array.isArray(item.answer) ? item.answer : [];
      if (answers.length > LIMITS.reviewAnswersMax || answers.some(a => a.length > LIMITS.titleMax)) {
        ctx.addIssue({code:"custom", message:"答案过长，请分题复核"});
      }
    }
  }
});

export type IndependentReviewRequest = DeepReadonly<z.infer<typeof independentReviewRequestSchema>>;
export type ReviewTask = IndependentReviewRequest["tasks"][number];

export function makeReviewTasks(
  items: readonly FormItem[],
  bindings: ReadonlyMap<string, BlueprintItemBinding> = new Map(),
  figures: ReadonlySet<string> = new Set(),
  numbers?: ReadonlyMap<string, number>,
): readonly ReviewTask[] {
  const tasks: ReviewTask[] = [];
  let number = 0;
  let section: Extract<FormItem,{type:"section"}> | undefined;
  for (const item of items) {
    if (item.type === "section") { section = item; continue; }
    number++;
    if (item.type === "scale") continue;
    const binding = bindings.get(item.id);
    const spec = binding?.matched && binding.spec.type === item.type &&
      binding.spec.knowledgePoint === item.knowledgePoint ? binding.spec : undefined;
    tasks.push({
      number:numbers?.get(item.id) ?? number, item,
      ...(section?.description?.trim() ? {material:section.description} : {}),
      ...(figures.has(item.id) || item.image || section?.image ? {hasFigure:true} : {}),
      ...(spec ? {target:{difficulty:spec.difficulty, action:spec.action, rubric:spec.rubric}} : {}),
    });
  }
  return tasks;
}

/** 先封存解题结论，再给下一次独立请求看参考答案。公开的简短解法和必要条件均可复算。 */
export const blindSolutionSchema = z.object({
  number: ordinal,
  state: z.enum(["solved", "conflict", "missing", "ambiguous", "uncertain"]),
  answers: z.array(z.string().trim().min(1).max(LIMITS.titleMax)).max(LIMITS.reviewAnswersMax),
  method: z.string().trim().min(1).max(LIMITS.reviewRouteMax),
  solution: text,
  level,
  basis: text,
}).strict().superRefine((v,ctx) => {
  if (v.state === "solved" ? !v.answers.length || v.level === null : v.level !== null || v.answers.length > 0) {
    ctx.addIssue({code:"custom",message:"无确定解时不能填写确定答案和难度"});
  }
});

export type BlindSolution = DeepReadonly<z.infer<typeof blindSolutionSchema>>;
const concern = z.object({
  kind: z.enum(["condition", "options", "answer", "rubric", "bypass", "action", "uncertain"]),
  evidence: text, correction: text,
}).strict();
export const comparisonSchema = z.object({
  number: ordinal,
  check: text,
  concerns: z.array(concern).max(LIMITS.reviewConcernsMax),
  repeat: z.object({number: ordinal, evidence: text}).strict().nullable(),
}).strict();
export type SolutionComparison = DeepReadonly<z.infer<typeof comparisonSchema>>;

const findingSchema = z.object({
  kind: z.union([concern.shape.kind,z.enum(["difficulty","repeat","figure"])]),
  evidence: z.string().min(1),
  correction: z.string().min(1),
}).strict();
export type ReviewFinding = DeepReadonly<z.infer<typeof findingSchema>>;

export const onlineReviewRowSchema = z.object({
  itemId: z.string().regex(LIMITS.idPattern),
  number: ordinal,
  source: z.enum(["model","incomplete"]),
  level, target:level,
  basis: z.string().min(1),
  solution: z.string(),
  comparison: text.optional(),
  answers: z.array(z.string().max(LIMITS.titleMax)).max(LIMITS.reviewAnswersMax).optional(),
  findings: z.array(findingSchema),
}).strict().refine(row=>row.source!=="model" || (!!row.solution.trim() && !!row.comparison && !!row.answers &&
  (row.level===null || row.answers.length>0)), "独立解答和对照依据不完整");

export interface IndependentReviewRow {
  readonly itemId: string;
  readonly number: number;
  readonly source: "local" | "model" | "incomplete";
  readonly level: BlindSolution["level"];
  readonly target: BlindSolution["level"];
  readonly basis: string;
  readonly solution: string;
  readonly comparison?: string;
  readonly answers?: readonly string[];
  readonly findings: readonly ReviewFinding[];
}

export interface IndependentReviewResponse {
  readonly rows: readonly IndependentReviewRow[];
  readonly mode: IndependentReviewRequest["mode"];
  readonly promptVersion: string;
  readonly calls: number;
  readonly usage?: {
    readonly promptTokens: number; readonly completionTokens: number;
    readonly reportedCalls?: number; readonly reasoningTokens?: number; readonly cachedTokens?: number;
  };
}
