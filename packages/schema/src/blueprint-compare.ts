import type { FieldType } from "./constants.ts";
import type { FormItem } from "./types.ts";
import {
  type QuotaType,
  knowledgePointOf,
  FIELD_TYPE_LABELS,
  nonSectionTypes,
  expectedTypesOfSection,
} from "./blueprint-fields.ts";
import { canonicalQuestionNumbers } from "./blueprint-slots.ts";
import type { BlueprintItemSpec, FormBlueprint } from "./blueprint.ts";
import { scoreOf } from "./scoring.ts";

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

function compareItemSpecs(
  blueprint: FormBlueprint,
  form: BlueprintSubject,
  sections: readonly ActualSection[],
): readonly BlueprintItemMismatch[] {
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
      const actualScore = scoreOf(actual.item);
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
  return itemMismatches;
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

  const itemMismatches = compareItemSpecs(blueprint, form, sections);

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
