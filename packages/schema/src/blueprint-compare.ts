import type { FieldType } from "./constants.ts";
import type { FormItem } from "./types.ts";
import type { QuotaType } from "./blueprint-fields.ts";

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
export interface ActualSection {
  readonly title: string;
  readonly items: readonly FormItem[];
}

export function groupBySection(items: readonly FormItem[]): readonly ActualSection[] {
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
