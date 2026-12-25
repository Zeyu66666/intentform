import {
  DIFFICULTY_LEVELS,
  type DifficultyLevel,
  type QuizIssue,
} from "@intentform/schema";

export type ShortcutCategory =
  | "cross-question"
  | "method-hint"
  | "skipped-conditions"
  | "special-case"
  | "heat-ratio"
  | "enumeration"
  | "generic";

export interface TargetHardeningInput {
  readonly target: DifficultyLevel | null | undefined;
  readonly estimated: DifficultyLevel | null | undefined;
  readonly issues: readonly Pick<QuizIssue, "kind" | "evidence">[] | undefined;
}

const SPEC: Readonly<Record<DifficultyLevel, string>> = {
  basic: "保留原题型、分值、知识点、作答方式及既定考查规格，保持基础难度。",
  standard: "保留原题型、分值、知识点、作答方式及既定考查规格，保持提升难度。",
  comprehensive: "保留原题型、分值、知识点、作答方式及既定考查规格，保持综合难度。",
  advanced: "保留原题型、分值、知识点、作答方式及既定考查规格，保持压轴难度。",
};
const UNKNOWN_TARGET_SPEC = "保留原题型、分值、知识点、作答方式及既定考查规格，保持原定难度。";
const SHORTCUT: Readonly<Record<ShortcutCategory, string>> = {
  "cross-question": "堵住借其他题目的条件或结论直接作答的捷径，重新设计设问，避免泄露答案。",
  "method-hint": "保留必要条件，移除题干预设的解法、分类位置和中间步骤，让学生自己决定方法顺序。",
  "skipped-conditions": "堵住只代特殊值或套公式跳过条件的捷径，调整设问使关键条件都参与推理。",
  "special-case": "堵住凭特殊图形直接判定而跳过一般论证的捷径，调整条件使分类讨论或证明不可省略。",
  "heat-ratio": "改变所求量，让电路连接和阻值确实影响结果，避免同一电阻的公共因子在比值中全部约去。",
  enumeration: "放宽可行区间，避免只需枚举两三个价格，要求自行确定并证明整数最优方案。",
  generic: "堵住绕过目标过程的捷径，删除思路提示和答案线索，让关键条件都参与推理。",
};
const AUTONOMY = "让学生自主发现关键关系。解析给出必要推理或证明，保持原有作答格式，不额外要求客观题写过程。";

// 只认本地审题器写死的证据；模型给出的 bypass 原文一律归入 generic，绝不进入指令。
function categoryOf(issue: Pick<QuizIssue, "kind" | "evidence">): ShortcutCategory | undefined {
  if (issue.kind !== "bypass") return undefined;
  if (/^第 \d+ 题在相似条件下写出了本题正确选项的内容，可能提示答案$/u.test(issue.evidence) ||
      /^本题题干可能提示第 \d+ 题的答案，请核对是否泄露关键结论$/u.test(issue.evidence)) {
    return "cross-question";
  }
  if (issue.evidence.startsWith("题干以“")) return "method-hint";
  if (issue.evidence.startsWith("固定电阻网络中，")) return "heat-ratio";
  if (issue.evidence.startsWith("由两组售价、销量数据得日销量")) return "enumeration";
  switch (issue.evidence) {
    case "小问已经列出从电动势到功和热的解法顺序": return "method-hint";
    case "只代入横坐标 1 就能求和，题中的其他几何条件未必需要": return "skipped-conditions";
    case "从切线可直接确定唯一垂足，无需按相似顶点的对应关系分类": return "special-case";
    default: return "generic";
  }
}

export function targetHardeningInstruction(input: TargetHardeningInput): string | undefined {
  let category: ShortcutCategory | undefined;
  for (const issue of input.issues ?? []) {
    const next = categoryOf(issue);
    if (next === undefined) continue;
    if (category === undefined || (category === "generic" && next !== "generic")) category = next;
  }
  const target = input.target;
  const estimated = input.estimated;
  const harder = target !== null && target !== undefined &&
    estimated !== null && estimated !== undefined &&
    DIFFICULTY_LEVELS.indexOf(target) > DIFFICULTY_LEVELS.indexOf(estimated);
  if (category === undefined && !harder) return undefined;
  const spec = target === null || target === undefined ? UNKNOWN_TARGET_SPEC : SPEC[target];
  return `${spec}${SHORTCUT[category ?? "generic"]}${AUTONOMY}`;
}
