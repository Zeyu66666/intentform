import type { BlueprintItemSpec, BlueprintQuota, BlueprintSection, QuotaType } from "./blueprint.ts";
import { DIFFICULTY_LEVELS, type BloomLevel, type DifficultyLevel } from "./constants.ts";
import type { RemedialDistractorStem } from "./remediation.ts";

export const REVIEW_ITEM_SCORE = 5;

interface ReviewPoint {
  readonly rawId: string;
  readonly blueprintId: string;
  readonly name: string;
  readonly blooms: readonly BloomLevel[];
}

interface ReviewStructure {
  readonly points: readonly ReviewPoint[];
  readonly quotas: readonly BlueprintQuota[];
  readonly sections: readonly BlueprintSection[];
  readonly difficultyMix: Readonly<Record<DifficultyLevel, number>>;
  readonly mistakes: readonly RemedialDistractorStem[];
}

// 每一条写的是学生要作出的判断。知识点名和原题选项仅作教学材料。
const FOCUS: Readonly<Record<BloomLevel, (name: string) => string>> = {
  remember: name => `辨认「${name}」的定义或基本条件`,
  understand: name => `分清「${name}」与相近概念的区别`,
  apply: name => `在新情境中运用「${name}」`,
  analyze: name => `分析哪些条件会影响「${name}」的结论`,
  evaluate: name => `判断关于「${name}」的推理是否成立`,
  create: name => `构造符合「${name}」要求的例子或方案`,
};

const TASKS: Readonly<Record<QuotaType, readonly string[]>> = {
  single: [
    "选出符合全部条件的一项", "找出一个容易忽略的限制", "从几个相近的说法中选出最准确的一项",
    "判断改变一个条件后哪个结论仍成立", "找到推理中最先出错的一步", "选出能反驳错误判断的例子",
    "依据给出的结果推断必要条件", "在多余信息中找出决定结论的依据", "判断哪种方法可以独立核实结论",
    "选择能使结论成立的补充条件",
  ],
  multi: ["逐项判断哪些结论同时成立", "选出所有满足限制的例子", "找出所有缺少依据的推断"],
  fill: ["补全推理中唯一缺少的条件", "根据已知信息填出唯一结果", "更正错误步骤中的数值或术语",
    "从给定结论反推唯一未知量", "用指定术语补全两种情况的区别"],
  number: ["算出结果并按题目要求取值"],
  short: ["给出结论并解释依据", "比较两种做法并说明适用条件", "给出反例并修正表述", "提出检验方法并说明预期结果"],
};

/** 先按考点和题型排题，再按实际题号分配分节与难度。只引用相应考点的误选选项，不推断学生错因。 */
export function remedialItems(input: ReviewStructure): readonly BlueprintItemSpec[] {
  const sections = input.sections.flatMap((section, i) => Array.from({ length: section.count }, () => i + 1));
  const levels = DIFFICULTY_LEVELS.flatMap(level => Array.from({ length: input.difficultyMix[level] }, () => level));
  const points = new Map(input.points.map(point => [point.blueprintId, point]));
  const attempts = new Map<string, number>();
  const used = new Set<RemedialDistractorStem>();
  const items: BlueprintItemSpec[] = [];
  for (const quota of input.quotas) {
    const point = points.get(quota.knowledgePoint);
    if (!point) throw new Error("出题计划中缺少所选知识点");
    for (let n = 0; n < quota.count; n++) {
      const index = items.length;
      const section = sections[index];
      const difficulty = levels[index];
      const task = TASKS[quota.type][n];
      if (!section || !difficulty || !task) throw new Error("请检查巩固练习的题量和难度设置");
      const count = attempts.get(point.blueprintId) ?? 0;
      attempts.set(point.blueprintId, count + 1);
      const bloom = point.blooms.length ? point.blooms[count % point.blooms.length] : undefined;
      const focus = bloom ? FOCUS[bloom](point.name) : `联系「${point.name}」的已知条件`;
      const mistake = input.mistakes.find(stem => !used.has(stem) && stem.objectiveId === point.rawId &&
        (bloom === undefined || stem.bloom === bloom));
      if (mistake) used.add(mistake);
      const option = mistake?.topOptionLabel.trim();
      items.push({
        number: index + 1, section, difficulty, type: quota.type, knowledgePoint: point.blueprintId,
        score: REVIEW_ITEM_SCORE, action: `${focus}，${task}。`,
        ...(option && { pitfall: option.length <= 64
          ? `原题有人误选「${option}」。换用新例子考查这个区别，解析中说明判断依据。`
          : "参考原题的错选情况，换用新例子，在解析中指出缺少的条件。" }),
        ...(quota.type === "short" && { rubric: "指出关键条件 2 分，说明推理过程 2 分，结论正确 1 分。" }),
      });
    }
  }
  return items;
}
