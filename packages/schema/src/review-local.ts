import { assumptionFindings } from "./review-assumptions.ts";
import { challengeFindings } from "./review-challenge.ts";
import { advancedHintFindings } from "./review-hints.ts";
import { shortcutFindings } from "./review-shortcuts.ts";
import { circuitShortcutFindings } from "./review-circuit-shortcut.ts";
import { DIFFICULTY_LABELS, DIFFICULTY_LEVELS, assertNever, type DifficultyLevel } from "./constants.ts";
import { compareExplicitFill } from "./fill-comparison.ts";
import { stemReferencesFigure } from "./blueprint.ts";
import { deriveSolutionPath } from "./solution-paths.ts";
import { reviewClues } from "./review-clues.ts";
import { reviewRepeats } from "./review-repeats.ts";
import { compareFillAnswer, compareMultiAnswer, compareNumberAnswer, compareSingleAnswer } from "./verify.ts";
import type { IndependentReviewRow, ReviewFinding, ReviewTask } from "./independent-review.ts";

export function difficultyFinding(
  target: DifficultyLevel | null, level: DifficultyLevel | null, basis: string,
): ReviewFinding | undefined {
  if (!target || !level || level === target) return;
  const easier = DIFFICULTY_LEVELS.indexOf(level) < DIFFICULTY_LEVELS.indexOf(target);
  return {kind:"difficulty",evidence:`原定${DIFFICULTY_LABELS[target]}，按解法估计为${DIFFICULTY_LABELS[level]}。${basis}`,
    correction:easier ? "保留题型和分值，改成由学生自己选择策略或辨别边界" : "减少非目标步骤，核对学生是否学过所需方法"};
}

/** 选择题的解题者只拿到顺序字母，映回选项 id 后再走与学生判分相同的比较器。 */
export function checkIndependentAnswer(
  item: ReviewTask["item"], answers: readonly string[],
): "agree" | "disagree" | "invalid" | "manual" {
  if (!answers.length) return "invalid";
  if (item.type === "short") return answers.length===1 ? "manual" : "invalid";
  if (item.answer === undefined) return "invalid";
  let matches: boolean;
  switch (item.type) {
    case "single": case "multi": {
      const ids: string[] = [];
      for (const letter of answers) {
        if (!/^[a-h]$/iu.test(letter)) return "invalid";
        const option = item.options[letter.toUpperCase().charCodeAt(0)-65];
        if (!option || ids.includes(option.id)) return "invalid";
        ids.push(option.id);
      }
      if (item.type === "single" && ids.length !== 1) return "invalid";
      matches = item.type==="single" ? compareSingleAnswer(item.answer,ids) : compareMultiAnswer(item.answer,ids);
      break;
    }
    case "number":
      if (answers.length!==1 || !/^[-+−]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/iu.test(answers[0] ?? "")) return "invalid";
      matches = compareNumberAnswer(item.answer,answers);
      break;
    case "fill":
      if (answers.length !== item.answer.length) return "invalid";
      matches = compareFillAnswer(item.answer,answers,item.fillModes);
      break;
    default: return assertNever(item);
  }
  return matches ? "agree" : "disagree";
}

function numericCheck(item:ReviewTask["item"],answer:number): ReviewFinding | undefined {
  if (item.type==="short" || item.type==="multi" || !item.answer) return;
  let candidate = String(answer);
  if (item.type === "single") {
    const values = item.options.map(o => o.text.replace(/[$\s]/gu,""));
    if (values.some(v => !compareExplicitFill(v,v,"rational"))) return;
    const hits = values.flatMap((v,i)=>compareExplicitFill(v,candidate,"rational") ? [i] : []);
    if (hits.length!==1) return {kind:"options",evidence:`独立计算得到 ${answer}，有 ${hits.length} 个选项与它等值`,
      correction:"重算选项，确保单选只有一个正确选项"};
    candidate = String.fromCharCode(65+hits[0]!);
  }
  if (item.type==="fill" && (item.answer.length!==1 ||
    !compareExplicitFill(item.answer[0]??"",item.answer[0]??"","rational"))) return;
  if (checkIndependentAnswer(item,[candidate])==="disagree") {
    return {kind:"answer", evidence:`独立解得 ${answer}，按当前判分规则不能得分`, correction:"核对标准答案、容差和允许的写法"};
  }
  return;
}

export function reviewLocally(tasks: readonly ReviewTask[]): readonly IndependentReviewRow[] {
  const seen = new Map<string, number>();
  const clues = reviewClues(tasks);
  const repeats = reviewRepeats(tasks);
  return tasks.map(task => {
    const {item,number,target,material,hasFigure} = task;
    const path = deriveSolutionPath(item.title);
    const findings: ReviewFinding[] = [...shortcutFindings(task), ...circuitShortcutFindings(task)];
    findings.push(...advancedHintFindings(task, Boolean(path?.shortcut)));
    if (!path?.shortcut && !findings.some(f=>f.kind==="bypass")) findings.push(...challengeFindings(task));
    findings.push(...assumptionFindings(task));
    const clue=clues.get(number);
    if(clue) findings.push(clue);
    const shared = Boolean(hasFigure || item.image || (material && /闭合|接有|连有|接入|连接|开路|断开|导轨|电路/u.test(material)));
    const goal = target?.difficulty ?? null;
    if (path?.problem && !(shared && path.problem.includes("未说明"))) {
      findings.push({kind:"condition",evidence:path.problem,
        correction:path.problem.includes("导轨") ? "写清导轨的连接方式和回路总电阻" : "去掉多余条件或统一角度和长度，再复核所有选项"});
    }
    if (path?.shortcut) {
      findings.push({kind:"bypass",evidence:path.shortcut,correction:"核对原定步骤是否必要，必要时更换设问"});
      const rubric = item.explanation?.split(/评分[要点标准细则]+/u).at(-1) ?? "";
      if (item.type==="short" && /分类|两种对应|分别讨论|分情况|逐一讨论|分类依据/u.test(rubric) &&
        !/其他正确|等价|另解|其他解法/u.test(rubric)) {
        findings.push({kind:"rubric",evidence:"评分点要求分情况，但直接证明也可能得到完整结论",
          correction:"允许等价证明按关键结论得分，或调整条件使分类确有必要"});
      }
    }
    if (path?.answer!==undefined) {
      const result = numericCheck(item,path.answer);
      if (result) findings.push(result);
    }
    const repeat = repeats.get(number);
    if (repeat) findings.push(repeat);
    if (path?.method) {
      const earlier = seen.get(path.method);
      if (earlier === undefined) seen.set(path.method,number);
      else if (!repeat) findings.push({kind:"repeat",
        evidence:`与第 ${earlier} 题解法相近，都要${path.method}`,
        correction:"检查是否刻意递进，否则换一个决定性步骤"});
    }
    const needsFigure = stemReferencesFigure(item.title) || stemReferencesFigure(material ?? "");
    if (hasFigure || item.image) findings.push({kind:"figure",evidence:"本次只审阅了文字，未核对图片内容",
      correction:"请对照图中的标注、比例和边界"});
    const basis = needsFigure ? "题目引用图片，需结合原图确认解法。"
      : findings.some(f=>f.kind==="options") ? "先确保单选题恰有一个正确选项。"
      : path?.basis ?? "仅凭本地检查还不能判断解题难度。";
    const level = needsFigure || findings.some(f=>f.kind==="options" || f.kind==="condition") ? null : path?.level ?? null;
    const gap = difficultyFinding(goal,level,basis);
    if (gap) findings.push(gap);
    return {itemId:item.id,number,source:"local",target:goal,level,basis,
      solution:path?.solution ?? "",findings};
  });
}
