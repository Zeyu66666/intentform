import { materialRequiresFigure, stemReferencesFigure, type BlueprintItemBinding } from "./blueprint.ts";
import { assertNever, LIMITS } from "./constants.ts";
import { compareExplicitFill } from "./fill-comparison.ts";
import type { FormItem, FormSchema } from "./types.ts";

/** 审题只向教师提供可核查的证据，不代替独立解题或更改已有发布门禁。 */
export type QuizIssueKind =
  | "duplicateStem" | "repeatedFunction" | "duplicateChoice" | "multiCredit"
  | "multiCount" | "blankCount" | "answerExample" | "longFill" | "fillMode"
  | "strictNumeric" | "missingFigure" | "missingTable" | "rubricTotal"
  | "missingRubric" | "guidedChallenge" | "missingExplanation";

export interface QuizIssue {
  readonly kind: QuizIssueKind;
  readonly evidence: string;
  /** 发送给重生成的修订要求不含参考答案。 */
  readonly correction: string;
}
export interface QuizReviewOptions {
  readonly bindings?: ReadonlyMap<string, BlueprintItemBinding>;
  readonly figures?: ReadonlySet<string>;
}

type Report = (kind: QuizIssueKind, evidence: string, correction: string) => void;
type Choice = Extract<FormItem, { type: "single" | "multi" }>;
type Fill = Extract<FormItem, { type: "fill" }>;

function compact(value: string): string {
  return value.trim().replace(/[\s$]+/gu, "").replace(/−/gu, "-");
}

function checkChoices(item: Choice, report: Report): void {
  const choices = item.options.map((o) =>
    o.text.trim().replace(/^[A-H][、.．]\s*/u, "").replace(/[。；]$/u, "").trim(),
  );
  for (const [i, text] of choices.entries()) {
    const duplicate = choices.findIndex((other, j) => j < i && (
      other.replaceAll("$", "").replace(/\s+/gu, " ") === text.replaceAll("$", "").replace(/\s+/gu, " ") ||
      compareExplicitFill(text, other, "decimal")
    ));
    if (duplicate >= 0) {
      report("duplicateChoice", "第 " + (duplicate + 1) + "、" + (i + 1) + " 项文字或数值相同",
        "逐项验算并换掉重复选项，用不同错因设计干扰项");
      break;
    }
  }
  if (item.type !== "multi") return;
  if (/(?:少选|漏选|选不全|部分选对|未选全)[^，。；]{0,10}(?:得部分分|得半分|得分|得\s*\d+(?:\.\d+)?\s*分|给分)/u.test(item.title.replace(/不得分|不给分/gu, ""))) {
    report("multiCredit", "题干承诺部分给分，系统要求全部选对", "删除部分给分承诺，说明全部选对才得分");
  }
  if (item.answer && (item.answer.length < 2 || item.answer.length === choices.length)) {
    report("multiCount", "多选题只有一个正确项或没有干扰项", "保留至少两个正确项和一个可辨析的错误项");
  }
}

function checkFill(item: Fill, report: Report): void {
  if (!item.answer) return;
  const blanks = item.title.match(/[_＿]{2,}|\\(?:underline|boxed)\{\s*(?:\\(?:quad|qquad|,)\s*)*\}/gu);
  if (blanks && blanks.length !== item.answer.length) {
    report("blankCount", "题干可见 " + blanks.length + " 个空，答案有 " + item.answer.length + " 项", "每空用一个 ____，答案逐空按顺序对应");
  }
  const examples = [...item.title.matchAll(/(?:格式(?:示例|如)|示例|例如|比如)[：:「“（(\s]*([^」”）)，。；;]{1,50})/gu)];
  if (examples.some((m) => item.answer?.some((a) => compact(a) !== "" && compact(a) === compact(m[1] ?? "")))) {
    report("answerExample", "格式示例与标准答案相同，可能泄题", "移除示例中的答案，只指定单位和输入格式");
  }
  if (item.answer.join("／").length > LIMITS.fillInputMax || item.answer.some((a) =>
    /分情况|当.{1,30}时.{1,40}当|(?:时|则).{1,60}[；;].{1,40}(?:时|则)|\\begin\{cases\}/u.test(a))) {
    report("longFill", "分段或长文本答案难以逐字匹配", "保留分类推理，最终只问确定的数值、比或区间");
  }
  const invalid = item.fillModes?.some((mode, i) =>
    mode !== "text" && !compareExplicitFill(item.answer?.[i] ?? "", item.answer?.[i] ?? "", mode));
  if (invalid || (item.fillModes && item.fillModes.length !== item.answer.length)) {
    report("fillMode", "答案与逐空判分方式不符", "检查每空的格式和判分方式");
  }
  if (!/保留|小数点后|精确到|有效数字|最简|带[正负符]|必须写|按.{0,4}格式/u.test(item.title)) {
    const strict = item.answer.findIndex((a, i) =>
      (item.fillModes?.[i] ?? "text") === "text" &&
      (compareExplicitFill(a, a, "ratio") || (/[.a-zA-Z]/u.test(a) && compareExplicitFill(a, a, "decimal"))));
    if (strict >= 0) {
      report("strictNumeric", "第 " + (strict + 1) + " 空按文本匹配，等值写法可能失分", "指明精度与单位，允许等值时选用数值或比值判分");
    }
  }
}

/** 只计算明确列出的分步分数，排除总分、小计、扣分和上限说明。 */
export function rubricPoints(explanation: string): readonly number[] {
  const tail = explanation.split(/(?:评分(?:要点|细则|标准)?|给分点|赋分)[：:]/u).at(-1) ?? "";
  const points: number[] = [];
  for (const match of tail.matchAll(/(\d+(?:\.\d+)?)\s*分(?!钟|之|米|贝|段|类|析|别|子|母|解|布)/gu)) {
    const prefix = tail.slice(Math.max(0, (match.index ?? 0) - 12), match.index).replace(/\s+/gu, "");
    if (/(?:共|总分|合计|小计|满分|本题|总计|最多|最高|至多|至少|扣|每[个项步问点]|各|其余|累计|上限)(?:为|给|得|可得|[：:(（])?$/u.test(prefix)) continue;
    points.push(Number(match[1]));
  }
  return points;
}

export function storedReviewBindings(schema: FormSchema): ReadonlyMap<string, BlueprintItemBinding> {
  const specs = new Map(schema.meta.reviewPlan?.map(row => [row.itemId, row.spec]));
  const bindings = new Map<string, BlueprintItemBinding>();
  for (const item of schema.items) {
    const spec = specs.get(item.id);
    if (!spec || item.type === "section" || item.type === "scale" ||
      item.type !== spec.type || item.knowledgePoint !== spec.knowledgePoint) continue;
    bindings.set(item.id, { spec, matched: true, conflicts: [] });
  }
  return bindings;
}

export function reviewQuizSchema(schema: FormSchema): ReadonlyMap<string, readonly QuizIssue[]> {
  return schema.meta.kind === "quiz" ? reviewQuizItems(schema.items, { bindings: storedReviewBindings(schema) }) : new Map();
}

export function reviewQuizItems(
  items: readonly FormItem[], options: QuizReviewOptions = {},
): ReadonlyMap<string, readonly QuizIssue[]> {
  const results = new Map<string, readonly QuizIssue[]>();
  const titles = new Map<string, number>();
  const functions = new Map<string, number>();
  let ordinal = 0;
  for (const item of items) {
    if (item.type === "section") continue;
    ordinal++;
    if (item.type === "scale") continue;
    const binding = options.bindings?.get(item.id);
    const spec = binding?.matched ? binding.spec : undefined;
    const issues: QuizIssue[] = [];
    const report: Report = (kind, evidence, correction) => issues.push({ kind, evidence, correction });
    const stem = compact(item.title).replace(/^(?:第\d+题[.、：:]?|\d+[.、．](?!\d))/u, "");
    const prior = titles.get(stem);
    const formula = /(?:y|f\(x\))=([+-]?(?:\d+(?:\.\d+)?)?x(?:\^2|\^\{2\}|²)(?:[+-](?:\d+(?:\.\d+)?)?x)?(?:[+-]\d+(?:\.\d+)?)?)(?![+*/^a-z0-9.-])/u.exec(stem)?.[1];
    if (prior !== undefined && stem.length > 6) {
      report("duplicateStem", "与第 " + prior + " 题题干相同", "更换情境和关键设问，避免同卷重复");
    } else if (formula && functions.has(formula)) {
      report("repeatedFunction", "与第 " + String(functions.get(formula)) + " 题使用相同二次函数", "若非共用材料，请更换函数并重算所有选项和答案");
    }
    if (formula && !functions.has(formula)) functions.set(formula, ordinal);
    if (prior === undefined) titles.set(stem, ordinal);
    const hasFigure = Boolean(item.image) || options.figures?.has(item.id);
    if (!hasFigure && (stemReferencesFigure(item.title) || materialRequiresFigure(spec?.material))) {
      report("missingFigure", "题干或蓝图需要配图，当前未附图", "写清所有作图条件，配图前题干也能独立求解");
    }
    if (!hasFigure && /(?:如下表|下表|表中数据|见表|根据表格)/u.test(item.title) &&
      !/[|｜\t]|\d\s*(?:[,，、;；]\s*|\s+)[+-]?\d/u.test(item.title)) {
      report("missingTable", "题干引用了表格，未识别到数据行", "把完整表格数据和单位写入题干");
    }
    if (spec?.difficulty === "advanced" && (
      item.bloom === "remember" || item.bloom === "understand" ||
      /(?:选择|选用|确定).{0,12}(?:模型|方法|思路|路径).{0,6}(?:如|例如)|先.{1,28}再.{1,28}最后/u.test(item.title))) {
      report("guidedChallenge", "压轴题可能已提示关键路径，请检查最短解", "把策略选择或分类标准留给学生，去掉方法提示并保留必要条件");
    }
    const explanation = item.explanation?.trim() ?? "";
    if (!explanation && (item.score ?? 0) > 0) {
      report("missingExplanation", "有分值但缺少解析", "补充可复核的解法和评分依据");
    }
    switch (item.type) {
      case "single":
      case "multi": checkChoices(item, report); break;
      case "fill": checkFill(item, report); break;
      case "number": break;
      case "short": {
        if (!explanation || !item.score) break;
        const points = rubricPoints(explanation);
        const sum = points.reduce((a, b) => a + b, 0);
        if (!points.length) {
          report("missingRubric", "未识别到分步给分点", "列出每个得分点及分值");
        } else if (Math.abs(sum - item.score) > 1e-8 && !/另解|解法二|方法二|每[个项步问点]|各\s*\d+\s*分/u.test(explanation)) {
          report("rubricTotal", "识别到的评分点合计 " + Number(sum.toFixed(2)) + " 分，本题 " + item.score + " 分", "按本题分值重新分配评分点，避免重复计分");
        }
        break;
      }
      default: assertNever(item);
    }
    if (issues.length) results.set(item.id, issues);
  }
  return results;
}
