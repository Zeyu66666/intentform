import { auditRubric } from "./rubric.ts";
import { makeReviewTasks, type IndependentReviewRow, type ReviewFinding } from "./independent-review.ts";
import { reviewLocally } from "./review-local.ts";
import { materialRequiresFigure, stemReferencesFigure, type BlueprintItemBinding } from "./blueprint.ts";
import { assertNever, LIMITS } from "./constants.ts";
import { compareExplicitFill } from "./fill-comparison.ts";
import { fillInstructionsByBlank, fillModeCorrection, fractionAdvice, missingPositiveSign, suggestFillModes } from "./fill-suggestion.ts";
import { checkSubjectData } from "./subject-check.ts";
import { parseQuadratic } from "./plot-data.ts";
import type { FormItem, FormSchema } from "./types.ts";

/** 审题只向教师提供可核查的证据，不代替独立解题或更改已有发布门禁。 */
export type QuizIssueKind =
  | ReviewFinding["kind"]
  | "duplicateStem" | "repeatedFunction" | "duplicateChoice" | "multiCredit"
  | "multiCount" | "blankCount" | "answerExample" | "longFill" | "fillMode"
  | "formatConflict" | "strictNumeric" | "missingFigure" | "missingTable" | "rubricTotal"
  | "calculationConflict" | "accelerationScope" | "signFormat" | "precisionFormat" | "choicePrefix" | "missingData"
  | "choiceRun" | "physicsCalculus" | "rubricGroup" | "missingRubric" | "guidedChallenge" | "missingExplanation";

export interface QuizIssue {
  readonly kind: QuizIssueKind;
  readonly evidence: string;
  /** 发送给重生成的修订要求不含参考答案。 */
  readonly correction: string;
}
export interface QuizReviewOptions {
  readonly numbers?: ReadonlyMap<string, number> | undefined;
  readonly independent?: readonly IndependentReviewRow[];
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
  if (item.options.some(o => /^[A-H][、.．]\s*\D/u.test(o.text.trim()))) {
    report("choicePrefix", "选项自带字母，排版后可能出现双重编号", "去掉选项文字开头的编号");
  }
  const allowEquivalent = !/最简|精确到|保留|有效数字|化简|等值|表示法|规范|形式|科学[记计]数/u.test(item.title);
  const choices = item.options.map((o) =>
    o.text.trim().replace(/^[A-H][、.．]\s*/u, "").replace(/[。；]$/u, "").trim(),
  );
  for (const [i, text] of choices.entries()) {
    const duplicate = choices.findIndex((other, j) => j < i && (
      other.replaceAll("$", "").replace(/\s+/gu, " ") === text.replaceAll("$", "").replace(/\s+/gu, " ") ||
      (allowEquivalent && (compareExplicitFill(text, other, "decimal") ||
        compareExplicitFill(text, other, "rational") || compareExplicitFill(text, other, "radical") ||
        compareExplicitFill(text, other, "quantity")))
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
    report("multiCount", "多选题只有一个正确项或没有干扰项", "请设置至少两个正确选项，并保留一个容易混淆的错误选项");
  }
}

function visibleBlanks(title: string): number {
  return title.match(/[_＿]{2,}|\\(?:underline|boxed)\{\s*(?:\\(?:quad|qquad|,)\s*)*\}/gu)?.length ?? 0;
}

/** 仅阻止新发布。已保存的草稿、历史答卷和已有快照仍可读取。 */
export function fillPublicationProblem(schema: FormSchema): string | null {
  if (schema.meta.kind !== "quiz") return null;
  let number = 0;
  for (const item of schema.items) {
    if (item.type === "section") continue;
    number++;
    if (item.type !== "fill" || !item.answer) continue;
    const prefix = "第 " + number + " 题";
    const count = visibleBlanks(item.title);
    if (count && count !== item.answer.length) {
      return prefix + "有 " + count + " 个空、" + item.answer.length +
        " 项答案。请让每空只对应一项答案，不同写法不要拆成多空。";
    }
    for (const [index, part] of item.answer.entries()) {
      const label = prefix + "第 " + (index + 1) + " 空";
      if (!part.trim()) return label + "缺少答案。";
      if (part.length > LIMITS.fillInputMax) {
        return label + "的答案超过学生输入上限 " + LIMITS.fillInputMax + " 字，请缩短答案。";
      }
      if (item.answer.length > 1 && /[\r\n]/u.test(part)) {
        return label + "只能输入一行，请移除换行。";
      }
    }
  }
  return null;
}

function checkFill(item: Fill, report: Report, material:string): void {
  if (!item.answer) return;
  const blanks = visibleBlanks(item.title);
  if (blanks && blanks !== item.answer.length) {
    report("blankCount", "题干可见 " + blanks + " 个空，答案有 " + item.answer.length + " 项", "每空用一个 ____，答案逐空按顺序对应");
  }
  const examples = [...item.title.matchAll(/(?:格式(?:示例|如)|示例|例如|比如)[：:「“（(\s]*([^」”）)，。；;]{1,50})/gu)];
  if (examples.some((m) => item.answer?.some((a) => compact(a) !== "" && compact(a) === compact(m[1] ?? "")))) {
    report("answerExample", "格式示例与标准答案相同，可能泄题", "移除示例中的答案，只指定单位和输入格式");
  }
  if (item.answer.some(part => part.length > LIMITS.fillInputMax) || item.answer.some((a) =>
    /分情况|当.{1,30}时.{1,40}当|(?:时|则).{1,60}[；;].{1,40}(?:时|则)|\\begin\{cases\}/u.test(a))) {
    report("longFill", "分段或长文本答案难以逐字匹配", "保留分类推理，最终只问确定的数值、比或区间");
  }
  const invalid = item.fillModes?.some((mode, i) =>
    mode !== "text" && !compareExplicitFill(item.answer?.[i] ?? "", item.answer?.[i] ?? "", mode));
  if (invalid || (item.fillModes && item.fillModes.length !== item.answer.length)) {
    report("fillMode", "答案与逐空判分方式不符", "检查每空的格式和判分方式");
  }
  const instructions = fillInstructionsByBlank(item.title, item.answer.length);
  const modes = suggestFillModes(item.title, item.answer);
  const unsigned = new Set(item.answer.flatMap((value, i) =>
    missingPositiveSign(instructions[i] ?? item.title, value, instructions.length) ? [i + 1] : []));
  if (unsigned.size) {
    report("signFormat", `题干要求带符号，第 ${[...unsigned].join("、")} 空的标准答案缺少正号`,
      "请核对正方向，在正数前补上 +，再选择必须带正负号的判分方式");
  }
  const advice = item.answer.map((value, i) =>
    fractionAdvice(instructions[i] ?? item.title,value,item.fillModes?.[i] ?? "text"));
  for (const [i,tip] of advice.entries()) {
    if (!tip) continue;
    report("formatConflict", "第 " + (i+1) + " 空，" + tip.reason,
      tip.mode ? "请在这空的判分设置中核对可接受的写法" : "请先统一题干要求，再选择判分方式");
  }
  const reported = new Set<string>();
  for (const [i,mode] of (item.fillModes ?? []).entries()) {
    if (mode==="simplestRatio" || mode==="ratio") {
      const visible=compact(material+"。"+(instructions[i]??item.title));
      const strictRatio=/最简(?:正?整数)?(?:的)?比|(?:整数)?比.{0,6}(?:化|约)(?:到|为|成|至)最简/u.test(visible) &&
        !/(?:不(?:必|要求|需要|用|限)|无需|无须).{0,8}最简/u.test(visible);
      if (mode==="simplestRatio" && !strictRatio) {
        report("formatConflict", "第 "+(i+1)+" 空只接受最简比，题面未明确要求，等值的未约简答案会失分",
          "在对应空格旁注明须填最简整数比，或允许等值整数比");
      } else if (mode==="ratio" && strictRatio) {
        report("formatConflict", "第 "+(i+1)+" 空要求最简比，判分也接受未约简的整数比",
          "核对答案是否已约简，并统一该空的最简比要求和判分方式");
      }
    }
    if (advice[i]) continue;
    const conflict = fillModeCorrection(instructions[i] ?? item.title, item.answer[i] ?? "", mode);
    if (conflict && conflict.mode !== "signedDecimal" && !reported.has(conflict.reason)) {
      report("formatConflict", "第 " + (i+1) + " 空，" + conflict.reason, "按每空书写要求核对判分，或在题干明确允许的等值写法");
      reported.add(conflict.reason);
    }
  }
  const strict = item.answer.findIndex((a, i) =>
    !advice[i] && !unsigned.has(i + 1) && (item.fillModes?.[i] ?? "text") === "text" && (
      modes[i] !== "text" ||
      (!/保留|小数点后|精确到|有效数字|最简|带[正负符]|必须写|按.{0,4}格式|不允许|不得|禁止/u.test(instructions[i] ?? item.title) &&
        (compareExplicitFill(a, a, "ratio") || (/[.a-zA-Z]/u.test(a) && compareExplicitFill(a, a, "decimal"))))));
  if (strict >= 0) {
    report("strictNumeric", "第 " + (strict + 1) + " 空按文本匹配，等值写法可能失分", "指明精度与单位，允许等值时选用相应判分方式");
  }
  if (!unsigned.size && item.fillModes?.some((mode, i) => mode !== "text" && mode !== "signedDecimal" && modes[i] === "signedDecimal" && /^[\s$]*\+/u.test(item.answer?.[i] ?? ""))) {
    report("signFormat", "题干要求正负号，当前判分可能接受缺少正号的答案", "需要显式正负号的空改用带符号数值判分");
  }
  const precision = item.fillModes?.findIndex((mode, i) =>
    !advice[i] && mode !== "text" && /保留.{0,5}位小数|小数点后.{1,4}位|有效数字/u.test(instructions[i] ?? item.title));
  if (precision !== undefined && precision >= 0) {
    report("precisionFormat", `第 ${precision + 1} 空的判分方式不检查小数位数或有效数字`, "若精度也计分，检查标准答案位数并切换为文本判分");
  }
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
  let section: Extract<FormItem,{type:"section"}> | undefined;
  let ordinal = 0;
  let run: { last: number; position: number; count: number } | undefined;
  for (const item of items) {
    if (item.type === "section") { section=item; run=undefined; continue; }
    ordinal++;
    const number = options.numbers?.get(item.id) ?? ordinal;
    if (item.type === "scale") { run=undefined; continue; }
    const binding = options.bindings?.get(item.id);
    const spec = binding?.matched ? binding.spec : undefined;
    const issues: QuizIssue[] = [];
    const report: Report = (kind, evidence, correction) => issues.push({ kind, evidence, correction });
    // 只按教师卷面顺序提醒。自动换位会破坏引用前后选项的文字和已写出的解析。
    const position = item.type === "single" && item.options.length >= 3 && item.answer
      ? item.options.findIndex(option => option.id === item.answer) : -1;
    if (position < 0) run = undefined;
    else {
      run = { last: number, position, count: run?.position === position && run.last === number - 1
        ? run.count + 1 : 1 };
      if (run.count === 4) report("choiceRun", "第 " + (number - 3) + " 至 " + number + " 题正确选项连续同位",
        "可在本地调整选项顺序，同时核对解析中的字母和答案。无需重新出题。");
    }
    const stem = compact(item.title).replace(/^(?:第\d+题[.、：:]?|\d+[.、．](?!\d))/u, "");
    const prior = titles.get(stem);
    const quadratic = parseQuadratic(item.title);
    const check = item.type === "fill" && (quadratic || /加权平均|方差|匀速/u.test(item.title))
      ? checkSubjectData(item) : undefined;
    if (check?.discrepancy) {
      report("calculationConflict", check.discrepancy, check.source === "weightedScore"
        ? "核对各组分数与对应的权重，重新计算答案与解析"
        : check.source === "variance" ? "核对两组数据、方差的计算方法与比的顺序"
          : check.source === "motion" ? "核对各段的时间、速度方向和单位，分别计算位移与路程"
            : "核查定义域、顶点和两端取值，重新计算答案与解析");
    }
    // 展开顶点式。只合并机器舍入噪声，避免把带参数的表达式截断成同一函数。
    const formula = quadratic && [quadratic.a, quadratic.b, quadratic.c].map(n => n.toPrecision(14)).join(",");
    if (prior !== undefined && stem.length > 6) {
      report("duplicateStem", "与第 " + prior + " 题题干相同", "更换情境和关键设问，避免同卷重复");
    } else if (formula && functions.has(formula)) {
      report("repeatedFunction", "与第 " + String(functions.get(formula)) + " 题使用相同二次函数", "若非共用材料，请更换函数并重算所有选项和答案");
    }
    if (formula && !functions.has(formula)) functions.set(formula, number);
    if (prior === undefined) titles.set(stem, number);
    const hasFigure = Boolean(item.image || section?.image) || options.figures?.has(item.id);
    const material = section?.description ?? "";
    if (!hasFigure && (stemReferencesFigure(item.title) || materialRequiresFigure(spec?.material))) {
      report("missingFigure", "题干或出题计划要求配图，当前还没有图", "写清所有作图条件，配图前题干也能独立求解");
    }
    if (!hasFigure && /(?:如下表|下表|表中数据|见表|根据表格)/u.test(item.title) &&
        !/[|｜\t]|\d\s*(?:[,，、;；]\s*|\s+)[+-]?\d/u.test(item.title+"\n"+material)) {
      report("missingTable", "题干引用了表格，未识别到数据行", "把完整表格数据和单位写入题干");
    }
    if (/加速度/u.test(stem) && /速度(?:为|是|从|由|在)|初速度|末速度|v[_₀₁₂0-9]/u.test(stem) &&
        /(?:内|段|过程|此时|物体|物块|汽车|小车|质点|则|求|这时|运动)(?:的)?加速度/u.test(stem) &&
        !/平均加速度|匀(?:加速|减速|变速)|加速度(?:大小)?(?:不变|恒|保持)|恒(?:定)?加速度|直线段|斜率|速度.{0,8}(?:均匀|线性)|能否确定|是否能|无法确定/u.test(stem)) {
      report("accelerationScope", "仅凭两个时刻的速度只能确定平均加速度", "明确求平均加速度，或补充匀变速条件");
    }
    if (!hasFigure && !material.trim() && /(?:下列|以下|如下|根据|阅读|结合)(?:的)?(?:实验记录|材料|数据|统计结果)/u.test(stem) &&
        !/[0-9０-９]|[：:][^。]{8,}/u.test(stem) && !("options" in item)) {
      report("missingData", "题干指向材料，未识别到具体数据或正文", "补上可独立阅读的材料与必要条件");
    }
    if (spec?.difficulty === "advanced" && (
      item.bloom === "remember" || item.bloom === "understand" ||
      /(?:选择|选用|确定).{0,12}(?:模型|方法|思路|路径).{0,6}(?:如|例如)|(?:提示|建议|不妨|可先)[：:，、\s]*(?:利用|使用|考虑|画出|采用|求出|设|从)|先.{1,28}再.{1,28}最后/u.test(item.title))) {
      report("guidedChallenge", "压轴题可能已给出关键解法，请检查是否还需要学生独立思考", "把策略选择或分类标准留给学生，去掉方法提示并保留必要条件");
    }
    const explanation = item.explanation?.trim() ?? "";
    if (!explanation && (item.score ?? 0) > 0) {
      report("missingExplanation", "有分值但缺少解析", "补充可复核的解法和评分依据");
    }
    switch (item.type) {
      case "single":
      case "multi": checkChoices(item, report); break;
      case "fill": checkFill(item, report, material); break;
      case "number": break;
      case "short": {
        if (!explanation || !item.score) break;
        // 学段信息不总能从题目恢复，只提醒教师核对导轨棒题的解法，不认定答案有错。
        const context = [item.title, section?.title, material, spec?.action, spec?.rubric].join(" ");
        const calculusAllowed = /大学物理|高等数学|微分方程|(?:允许|要求|可用|利用|使用|采用)(?:用)?(?:微积分|积分)/u.test(context) &&
          !/(?:禁止|不允许|不要|不可|不能|不得|不必|不准|无需|不)(?:使用|利用|用|借助|采用)?(?:微积分|积分|微分方程)/u.test(context);
        if (/导轨/u.test(item.title) && /磁场|电磁感应|安培力/u.test(item.title) &&
            !calculusAllowed &&
            /\\int(?![a-zA-Z])|\\(?:d?frac)\s*\{\s*(?:\\mathrm\s*\{?d\}?|d)\s*[vxtqI]\s*\}\s*\{\s*(?:\\mathrm\s*\{?d\}?|d)\s*[tx]\s*\}|解微分方程/u.test(explanation)) {
          report("physicsCalculus", "导轨题解析用到微积分，请核对是否符合学生已学范围",
            "若学生尚未学过微积分，可用电荷量与冲量等方法推导，并单独论证临界情形。");
        }
        const { points, conflicts } = auditRubric(explanation);
        const first = conflicts[0];
        const alternatives = /另解|解法二|方法二|每[个项步问点]|各\s*\d+\s*分/u.test(explanation);
        if (first && !alternatives) {
          report("rubricGroup", "分组标为 " + first.subtotal + " 分，识别到的子项合计 " + first.children + " 分",
            "核对该组各小项与小计，明确每项分值或替代给分条件");
        }
        const sum = points.reduce((a, b) => a + b, 0);
        if (!points.length) {
          report("missingRubric", "未识别到分步给分点", "列出每个得分点及分值");
        } else if (Math.abs(sum - item.score) > 1e-8 && !alternatives) {
          report("rubricTotal", "识别到的评分点合计 " + Number(sum.toFixed(2)) + " 分，本题 " + item.score + " 分", "按本题分值重新分配评分点，避免重复计分");
        }
        break;
      }
      default: assertNever(item);
    }
    if (issues.length) results.set(item.id, issues);
  }
  const local = reviewLocally(makeReviewTasks(items,options.bindings,options.figures,options.numbers));
  const online = new Map(options.independent?.map(row=>[row.itemId,row]));
  for (const row of local) {
    const match = online.get(row.itemId);
    const checked = match?.number === row.number && match.target===row.target ? match : undefined;
    const current = [...(results.get(row.itemId) ?? [])];
    // 单题复核没有其他题的上下文，保留整卷本地发现的重复解法。以最终判档为准。
    const findings = checked ? [...row.findings.filter(f=>f.kind!=="difficulty"), ...checked.findings] : row.findings;
    for (const finding of findings) {
      if (finding.kind==="difficulty" && checked?.level===null) continue;
      if (!current.some(issue=>issue.kind===finding.kind && issue.evidence===finding.evidence)) current.push(finding);
    }
    if (current.length) results.set(row.itemId,current);
  }
  return results;
}
