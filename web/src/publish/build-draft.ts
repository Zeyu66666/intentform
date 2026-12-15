/**
 * 把「一次生成的内存字段」组装成 `POST /api/forms` 的请求体（纯函数，无 React、无 IO）。
 *
 * 为什么要有这一层而不是在组件里拼对象：
 *   1. 服务端有一道**整表门禁**（`packages/schema` 的 R1–R8），拼错了只会拿回一句
 *      `E_ANSWER_MISSING@items[3]`。这里在本地先跑一遍同一个 `validateForm()`
 *      （schema 层的纯函数，模块边界允许），把同一句话提前说出来，用户不用等一次往返。
 *   2. `quiz` 与 `survey` 的差别是**语义**差别，不是 UI 差别：问卷不许带 `score`/`answer`，
 *      quiz 必须有 `totalScore`。规则只在这里写一遍，组件不碰。
 *   3. 生成流只给字段，不给 `meta.objectives`。而 R8 要求每个 `knowledgePoint` 都能在
 *      `objectives` 里找到，否则每题都过不了门禁——所以草稿自己把知识点登记进去。
 *
 * 本地预检不是"替代"服务端：服务端仍然是事实源，门禁 400 的 `message` 会原样显示到界面上。
 */

import {
  LIMITS,
  SCHEMA_VERSION,
  validateForm,
  resolveBlueprintItemBindings,
  type FormBlueprint,
  type ChoiceOption,
  type CreateFormRequest,
  objectiveLabel,
  type FormItem,
  type FormKind,
  type Objective,
  type SchemaError,
} from "@intentform/schema";

import type { PracticeSource } from "../dashboard/remediation";
import { QUESTION_ISSUE } from "../feedback";

/** 列表中的短标题，最多这么多个字符（码点计，emoji 不会被劈成半个）。 */
export const DRAFT_TITLE_MAX = 40;
/** 优先从首个生成分节提取表单标题时的长度上限（码点计）。 */
export const SECTION_TITLE_MAX = 20;
/** 未提供标题时的默认值。 */
export const DEFAULT_FORM_TITLE = "未命名表单" as const;
/** 保存前检查提示。 */
export const PREFLIGHT_PREFIX = "请先修改以下问题：" as const;
/** 门禁错误里最多列几处（与服务端一致：多的折成"（共 N 处）"）。 */
const MAX_SHOWN_ERRORS = 3;

/** 请求体里 `items` 的元素类型：来自冻结契约，不另写一份。 */
type WireItem = CreateFormRequest["schema"]["items"][number];
/** 能带分值/教学标注的五种题型（简答由人工判分，也在内）。 */
type MetadataField = Extract<FormItem, { type: "single" | "multi" | "fill" | "number" | "short" }>;
/** 判分型字段的公共可选元数据。 */
type Extras = {
  readonly score?: number;
  readonly bloom?: NonNullable<MetadataField["bloom"]>;
  readonly knowledgePoint?: string;
  readonly explanation?: string;
};

export type PublishDraftFailureReason =
  /** 一个字段都没有：明显是"还没生成"，不该去撞服务端门禁。 */
  | "empty-fields"
  /** 组装出来的表单本身过不了 R1–R8（缺答案、缺分值、LaTeX 坏了……）。 */
  | "invalid-schema";

export interface PublishDraftFailure {
  readonly ok: false;
  readonly reason: PublishDraftFailureReason;
  /** 可直接显示给人看的一句话。 */
  readonly message: string;
}

export interface PublishDraftSuccess {
  readonly ok: true;
  /** 交给 `createForm()` 的请求体。 */
  readonly request: CreateFormRequest;
  /** 列表页/头部展示用的短标题（≤40 字）。 */
  readonly title: string;
  /** quiz 的满分合计；survey 没有分值语义，固定 `null`。 */
  readonly totalScore: number | null;
}

export type PublishDraftResult = PublishDraftSuccess | PublishDraftFailure;

/** 取首行（`\r\n` / `\n` / `\r` 都算），不做其他清洗。 */
export function firstLineOf(text: string): string {
  const [first = ""] = text.split(/\r\n?|\n/u);
  return first;
}

/** 按**码点**截断：`slice()` 按 UTF-16 码元切，会把 emoji 切出半个代理对。 */
function sliceCodePoints(text: string, max: number): string {
  const points = Array.from(text);
  return points.length <= max ? text : points.slice(0, max).join("");
}

/** 只认教师明确标出的标题。出题要求可能包含答案、班级信息或命题备注。 */
function namedTitle(text: string): string | null {
  const title = /^(?:标题|卷名|试卷标题|问卷标题|title)\s*[:：]\s*(.+)$/iu.exec(firstLineOf(text).trim())?.[1];
  return normalizePreferredTitle(title, LIMITS.formTitleMax);
}

export function deriveTitle(requirementText: string): string {
  return sliceCodePoints(namedTitle(requirementText) ?? DEFAULT_FORM_TITLE, DRAFT_TITLE_MAX).trim();
}

/** 把多行文本压成单行并去掉首尾空白。 */
function singleLineTrimmed(text: string): string {
  return text
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .filter((line) => line !== "")
    .join(" ");
}

const SECTION_PREFIX_PATTERN =
  /^(?:(?:第[一二三四五六七八九十百零\d]+(?:部分|节|章|大题)|(?:[Pp]art|[Ss]ection)\s*\d+)[\s、.．:：\-—]*|(?:[一二三四五六七八九十]+|[IVX]+|\d+)[\s、.．:：\-—]+)/u;
const TRAILING_PAREN_PATTERN = /(?:\s*(?:（[^）]*）|\([^)]*\)))+$/u;
const GENERIC_SECTION_CORE_PATTERN =
  /^(?:(?:单项?|多项?|不定项)选(?:择)?(?:题)?|选择(?:题)?|判断(?:题)?|填空(?:题)?|数值(?:题)?|计算(?:题)?|简答(?:题)?|解答(?:题)?|问答(?:题)?|论述(?:题)?|主观(?:题)?|客观(?:题)?|应用(?:题)?|实验(?:题)?|作图(?:题)?|材料(?:题)?|阅读(?:理解)?|量表(?:题)?|开放(?:题)?|全部(?:题目)?|正文|题目|基础(?:题|巩固)?|提升(?:题)?|综合(?:题|应用)?|压轴(?:题)?|拓展(?:题)?|附加(?:题)?|选做(?:题)?)$/u;

/**
 * 判断分节标题是否只是题型/难度/序号占位（如「一、单项选择题」「选择题（单选）」「基础题」）。
 * 这类结构分节名不应被当作整份试卷标题。
 */
export function isGenericSectionTitle(raw: string): boolean {
  let core = singleLineTrimmed(raw);
  if (core === "") return true;
  for (let pass = 0; pass < 3; pass += 1) {
    const stripped = core
      .replace(SECTION_PREFIX_PATTERN, "")
      .replace(TRAILING_PAREN_PATTERN, "")
      .trim();
    if (stripped === core) break;
    core = stripped;
  }
  if (core === "") return true;
  return GENERIC_SECTION_CORE_PATTERN.test(core);
}

function normalizePreferredTitle(preferredTitle: string | undefined, max: number): string | null {
  if (preferredTitle === undefined) return null;
  const line = singleLineTrimmed(preferredTitle);
  if (line === "") return null;
  // Zod 的字符串长度按 UTF-16 计。截断时保留完整字符。
  const cut = line.slice(0, max).replace(/[\uD800-\uDBFF]$/u, "").trim();
  return cut === "" ? null : cut;
}

/**
 * 优先取首个非空且有主题含义的 `section` 标题（跳过「一、单项选择题」「选择题（单选）」等纯题型/泛化分节名，
 * 单行 trim 后截断至 ≤20 码点）；没有可用分节时返回 `null`，改用默认标题。
 */
function firstSectionTitle(fields: readonly FormItem[]): string | null {
  for (const item of fields) {
    if (item.type !== "section") continue;
    const line = singleLineTrimmed(item.title);
    if (line === "" || isGenericSectionTitle(line)) continue;
    const cut = sliceCodePoints(line, SECTION_TITLE_MAX).trim();
    if (cut !== "") return cut;
  }
  return null;
}

/** 保存时显示在学生卷首的整行标题。教师手动输入或确认的标题优先。 */
export function studentTitle(
  fields: readonly FormItem[],
  requirementText: string,
  preferredTitle?: string,
  kind?: FormKind,
): string {
  return normalizePreferredTitle(preferredTitle, LIMITS.formTitleMax) ?? namedTitle(requirementText)
    ?? firstSectionTitle(fields) ?? (kind === "survey" ? "课程反馈问卷" : kind === "quiz" ? "课堂练习" : DEFAULT_FORM_TITLE);
}

export function deriveFormTitle(
  fields: readonly FormItem[],
  requirementText: string,
  preferredTitle?: string,
): string {
  return sliceCodePoints(studentTitle(fields, requirementText, preferredTitle), DRAFT_TITLE_MAX).trim();
}

/**
 * 进 `meta.totalScore` 的分值。
 *
 * 省赛 R-01 之前这里对 `short` 返回 0，理由是"简答不判分"。但 `totalScore` 是**全卷满分**，
 * 不是"自动判分部分"——`rules.ts` 的 R6 与 `server/src/grading.ts` 的 `maxScoreOf` 都含简答。
 * 三处口径必须一致，否则前端把 20 分卷子发给服务端、服务端按 25 分判，学生对不上账。
 */
function scoreOf(item: FormItem): number {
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

function knowledgePointOf(item: FormItem): string | undefined {
  switch (item.type) {
    case "single":
    case "multi":
    case "fill":
    case "number":
    case "short":
      return item.knowledgePoint;
    case "scale":
    case "section":
      return undefined;
  }
}

/** 请求体里 `objectives` 的元素类型：同样直接取契约，不另写一份。 */
type WireObjective = CreateFormRequest["schema"]["meta"]["objectives"][number];

/**
 * 把题目引用到的知识点登记成 `objectives`。
 *
 * 生成流没有 objectives 事件，而 R8 要求引用必须能解析——不登记，草稿一定被门禁挡下。
 * 优先使用教师确认的名称，未命名的考点按首次出现顺序编号。
 */
export function collectObjectives(
  fields: readonly FormItem[],
  planned: readonly Objective[],
): WireObjective[] {
  const names = new Map(planned.map((objective) => [objective.id, objective.name]));
  const seen = new Set<string>();
  const objectives: WireObjective[] = [];
  for (const item of fields) {
    const id = knowledgePointOf(item);
    if (id === undefined || seen.has(id)) continue;
    seen.add(id);
    objectives.push({ id, name: objectiveLabel({ id, name: names.get(id) ?? id }, objectives.length) });
  }
  return objectives;
}

/** 问卷剥掉分值；quiz 原样带分。两者都保留 bloom/知识点/解析（门禁只禁 score 与 answer）。 */
function scoredExtras(item: MetadataField, kind: FormKind): Extras {
  const shared: Extras = {
    ...(item.bloom === undefined ? {} : { bloom: item.bloom }),
    ...(item.knowledgePoint === undefined ? {} : { knowledgePoint: item.knowledgePoint }),
    ...(item.explanation === undefined ? {} : { explanation: item.explanation }),
  };
  if (kind !== "quiz") return shared;
  return { ...shared, ...(item.score === undefined ? {} : { score: item.score }) };
}

function toWireOptions(options: readonly ChoiceOption[]): { id: string; text: string }[] {
  return options.map((option) => ({ id: option.id, text: option.text }));
}

/**
 * 单题换算：`FormItem`（深度只读）→ 请求体的可变结构。
 *
 * 逐字段显式重建而不是 `structuredClone`/展开整个对象：
 *   - 展开会把生成侧可能多带的键一起送上去；
 *   - survey 剥 `score`/`answer` 必须是**显式**动作，藏在通用转换里以后没人找得到。
 */
function toWireItem(item: FormItem, kind: FormKind): WireItem {
  const quiz = kind === "quiz";

  switch (item.type) {
    case "section":
      return {
        type: "section",
        id: item.id,
        title: item.title,
        ...(item.description === undefined ? {} : { description: item.description }),
      };
    case "single":
      return {
        type: "single",
        id: item.id,
        title: item.title,
        required: item.required,
        ...scoredExtras(item, kind),
        options: toWireOptions(item.options),
        ...(quiz && item.answer !== undefined ? { answer: item.answer } : {}),
      };
    case "multi":
      return {
        type: "multi",
        id: item.id,
        title: item.title,
        required: item.required,
        ...scoredExtras(item, kind),
        options: toWireOptions(item.options),
        ...(quiz && item.answer !== undefined ? { answer: [...item.answer] } : {}),
      };
    case "fill":
      return {
        type: "fill",
        id: item.id,
        title: item.title,
        required: item.required,
        ...scoredExtras(item, kind),
        ...(quiz && item.answer !== undefined ? { answer: [...item.answer] } : {}),
        ...(quiz && item.fillModes !== undefined ? { fillModes: [...item.fillModes] } : {}),
      };
    case "number":
      return {
        type: "number",
        id: item.id,
        title: item.title,
        required: item.required,
        ...scoredExtras(item, kind),
        ...(quiz && item.answer !== undefined
          ? { answer: { value: item.answer.value, tolerance: item.answer.tolerance } }
          : {}),
      };
    case "short":
      return {
        type: "short",
        id: item.id,
        title: item.title,
        required: item.required,
        ...scoredExtras(item, kind),
        maxLength: item.maxLength,
      };
    case "scale":
      return {
        type: "scale",
        id: item.id,
        title: item.title,
        required: item.required,
        min: item.min,
        max: item.max,
        ...(item.labels === undefined
          ? {}
          : { labels: [item.labels[0] ?? "", item.labels[1] ?? ""] }),
      };
  }
}

/** 按学生看到的题号提示，分节单独标注，不把标题算作一道题。 */
export function formatGateErrors(
  errors: readonly SchemaError[], items?: readonly Pick<FormItem, "type">[],
): string {
  const shown = errors.slice(0, MAX_SHOWN_ERRORS).map(error => {
    const indexText = /^items\[(\d+)\]/u.exec(error.path)?.[1];
    const issue = error.code === "E_SCORE_SUM" && error.path.endsWith(".score")
      ? "请填写有效分值" : QUESTION_ISSUE[error.code];
    if (indexText === undefined) return issue;
    const index = Number(indexText);
    const item = items?.[index];
    if (!item || !items) return `第 ${index + 1} 项 · ${issue}`;
    const section = item.type === "section";
    const ordinal = items.slice(0, index + 1).filter(row => (row.type === "section") === section).length;
    return `第 ${ordinal} ${section ? "节" : "题"} · ${issue}`;
  }).join("；");
  return errors.length > MAX_SHOWN_ERRORS ? `${shown}（共 ${String(errors.length)} 处）` : shown;
}

/**
 * 组装草稿。
 *
 * 失败是**可判定**的两种：没有字段、或过不了本地预检。不返回"半成品"——
 * 半成品只会在服务端换来一句更晚、更难定位的 400。
 */
export function buildPublishDraft(
  fields: readonly FormItem[],
  requirementText: string,
  kind: FormKind,
  plannedObjectives: readonly Objective[] = [],
  derivedFrom?: PracticeSource,
  preferredTitle?: string,
  blueprint?: FormBlueprint | null,
  hasUnresolvedPositionGap = false,
): PublishDraftResult {
  if (fields.length === 0) {
    return {
      ok: false,
      reason: "empty-fields",
      message: "还没有可保存的题目，请先生成表单。",
    };
  }

  const items = fields.map((item) => toWireItem(item, kind));
  const reviewPlan = kind === "quiz" && blueprint?.kind === "quiz"
    ? [...resolveBlueprintItemBindings(fields, blueprint, { hasUnresolvedPositionGap })]
        .flatMap(([itemId, binding]) => binding.matched ? [{ itemId, spec: { ...binding.spec } }] : [])
    : [];
  const scoreSum = fields.reduce((sum, item) => sum + scoreOf(item), 0);
  const title = studentTitle(fields, requirementText, preferredTitle, kind);

  const meta: CreateFormRequest["schema"]["meta"] = {
    version: SCHEMA_VERSION,
    kind,
    title,
    objectives: collectObjectives(fields, plannedObjectives),
    ...(reviewPlan.length ? { reviewPlan } : {}),
    // 问卷绝不能带 totalScore（R6：`E_SCORE_SUM@meta.totalScore`）。
    ...(kind === "quiz" ? { totalScore: scoreSum } : {}),
  };

  const sourceId = kind === "quiz" ? derivedFrom?.sourceFormId.trim() : undefined;
  const versionId = derivedFrom?.sourceVersionId?.trim();
  const request: CreateFormRequest = {
    title: sliceCodePoints(title, DRAFT_TITLE_MAX).trim(),
    kind,
    schema: { meta, items },
    source: "generate",
    ...(sourceId && { derivedFrom: sourceId, ...(versionId && { derivedFromVersionId: versionId }) }),
  };

  // 与服务端同一套规则、同一个实现：这里过不了，服务端一定也过不了。
  const verdict = validateForm(request.schema);
  if (!verdict.ok) {
    return {
      ok: false,
      reason: "invalid-schema",
      message: `${PREFLIGHT_PREFIX}${formatGateErrors(verdict.errors, fields)}`,
    };
  }

  return {
    ok: true,
    request,
    title: request.title,
    totalScore: kind === "quiz" ? scoreSum : null,
  };
}
