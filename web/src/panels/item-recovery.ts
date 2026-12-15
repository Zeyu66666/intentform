/**
 * 残卷缺题识别、真槽位归位与结构错误结清纯函数（A2，无 React，便于单测）。
 *
 * 三个核心能力：
 * 1. **B1 真槽位识别（P1-2）**：直接利用 `FieldEntry.index` 对应蓝图确定性槽位映射
 *    （与 `planBlueprintBatches` 同口径），即使题目使用非数字 ID、分批中间缺题或分多轮
 *    补齐（>12 题），也能零猜测准确识别缺失题号，并把补齐题放回真实 `slotIndex`；
 * 2. **单流分节兼容**：未走 B1 槽位布局时，按分节对齐识别缺题；若单流合并了分节
 *    （如「客观题 + 解答题」），仅在连续前缀可判定时补尾并显式标记 `collapsedSections: true`；
 * 3. **结构错误结清（P1-4）**：补齐题落回真实槽位后，结清该槽位的结构类 `field_error`
 *    （如 `E_SCHEMA_SHAPE`），同时保留原有 `E_ANSWER_DISPUTED` 争议与 SSE 历史。
 */

import type {
  BlueprintItemSpec,
  FormBlueprint,
  FormItem,
  RegeneratedItemEntry,
} from "@intentform/schema";

import type { FieldEntry, FieldErrorEntry } from "../stream/generate-machine";

type SectionNode = Extract<FormItem, { readonly type: "section" }>;

interface SectionBucket<T> {
  readonly header: T | null;
  readonly items: T[];
}

interface CanonicalSlotMap {
  readonly sectionSlotByNumber: ReadonlyMap<number, number>;
  readonly sectionNumberBySlot: ReadonlyMap<number, number>;
  readonly itemSlotByNumber: ReadonlyMap<number, number>;
  readonly numberByItemSlot: ReadonlyMap<number, number>;
}

export interface MissingBlueprintAnalysis {
  readonly missingNumbers: readonly number[];
  /** 当前预览分节被合并或偏离蓝图分节结构；为 true 时补齐题将追加到卷尾。 */
  readonly collapsedSections: boolean;
}

export interface MergeBackfillResult {
  readonly entries: readonly FieldEntry[];
  /** 本次由补齐题实际占领/修复的真实槽位索引，供结清对应结构 `field_error`。 */
  readonly resolvedSlotIndices: ReadonlySet<number>;
}

function buildCanonicalSlotMap(blueprint: FormBlueprint): CanonicalSlotMap | null {
  if (blueprint.sections.length === 0 || blueprint.totalCount <= 0) return null;
  const sectionSlotByNumber = new Map<number, number>();
  const sectionNumberBySlot = new Map<number, number>();
  const itemSlotByNumber = new Map<number, number>();
  const numberByItemSlot = new Map<number, number>();

  const sortedSpecs =
    blueprint.items !== undefined && blueprint.items.length === blueprint.totalCount
      ? [...blueprint.items].sort((left, right) => left.number - right.number)
      : null;

  let cursor = 0;
  let runningNumber = 1;
  for (let secIdx = 0; secIdx < blueprint.sections.length; secIdx += 1) {
    const planned = blueprint.sections[secIdx];
    if (planned === undefined) continue;
    const sectionNumber = secIdx + 1;
    sectionSlotByNumber.set(sectionNumber, cursor);
    sectionNumberBySlot.set(cursor, sectionNumber);
    cursor += 1;

    if (sortedSpecs !== null) {
      const specsInSection = sortedSpecs.filter((spec) => spec.section === sectionNumber);
      if (specsInSection.length !== planned.count) return null;
      for (const spec of specsInSection) {
        itemSlotByNumber.set(spec.number, cursor);
        numberByItemSlot.set(cursor, spec.number);
        cursor += 1;
      }
    } else {
      for (let k = 0; k < planned.count; k += 1) {
        itemSlotByNumber.set(runningNumber, cursor);
        numberByItemSlot.set(cursor, runningNumber);
        runningNumber += 1;
        cursor += 1;
      }
    }
  }

  return {
    sectionSlotByNumber,
    sectionNumberBySlot,
    itemSlotByNumber,
    numberByItemSlot,
  };
}

function isCanonicalSlotLayout(
  entries: readonly FieldEntry[],
  slotMap: CanonicalSlotMap,
): boolean {
  if (entries.length === 0) return false;
  let sawSection = false;
  for (const entry of entries) {
    if (entry.node.type === "section") {
      if (!slotMap.sectionNumberBySlot.has(entry.index)) return false;
      sawSection = true;
    } else if (!slotMap.numberByItemSlot.has(entry.index)) {
      return false;
    }
  }
  return sawSection;
}

function splitIntoBuckets<T>(
  entries: readonly T[],
  getNode: (entry: T) => FormItem,
): SectionBucket<T>[] {
  const buckets: SectionBucket<T>[] = [];
  for (const entry of entries) {
    const node = getNode(entry);
    if (node.type === "section") {
      buckets.push({ header: entry, items: [] });
      continue;
    }
    if (buckets.length === 0) {
      buckets.push({ header: null, items: [entry] });
    } else {
      buckets[buckets.length - 1]?.items.push(entry);
    }
  }
  return buckets;
}

function sectionNumberForItem(blueprint: FormBlueprint, number: number): number {
  const fromSpec = blueprint.items?.find((spec) => spec.number === number)?.section;
  if (fromSpec !== undefined) return fromSpec;
  let acc = 0;
  for (let idx = 0; idx < blueprint.sections.length; idx += 1) {
    acc += blueprint.sections[idx]?.count ?? 0;
    if (number <= acc) return idx + 1;
  }
  return Math.max(1, blueprint.sections.length);
}

function extractNumberHintFromId(id: string): number | null {
  const matched = /^q0*([1-9]\d*)(?:_\d+)?$/iu.exec(id);
  if (matched === null) return null;
  const parsed = Number.parseInt(matched[1] ?? "", 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

function matchMissingInSection(
  actualItems: readonly FormItem[],
  expectedSpecs: readonly BlueprintItemSpec[],
  knownNumberById: ReadonlyMap<string, number>,
): readonly number[] {
  if (actualItems.length >= expectedSpecs.length) return [];
  const expectedSet = new Set(expectedSpecs.map((spec) => spec.number));
  const matchedNumbers = new Set<number>();
  let unmatchedActualCount = 0;

  for (const item of actualItems) {
    const known = knownNumberById.get(item.id) ?? extractNumberHintFromId(item.id);
    if (known !== null && expectedSet.has(known) && !matchedNumbers.has(known)) {
      matchedNumbers.add(known);
    } else {
      unmatchedActualCount += 1;
    }
  }

  for (const spec of expectedSpecs) {
    if (unmatchedActualCount <= 0) break;
    if (matchedNumbers.has(spec.number)) continue;
    matchedNumbers.add(spec.number);
    unmatchedActualCount -= 1;
  }

  return expectedSpecs
    .map((spec) => spec.number)
    .filter((number) => !matchedNumbers.has(number));
}

function isAlignedWithBlueprintSections(
  buckets: readonly SectionBucket<unknown>[],
  blueprint: FormBlueprint,
): boolean {
  if (blueprint.sections.length === 0 || buckets.length === 0) return false;
  if (buckets.length > blueprint.sections.length) return false;
  return buckets.every((bucket, idx) => {
    const planned = blueprint.sections[idx];
    return planned !== undefined && bucket.items.length <= planned.count;
  });
}

function buildKnownNumberById(
  backfilled: readonly RegeneratedItemEntry[],
): ReadonlyMap<string, number> {
  const map = new Map<string, number>();
  for (const entry of backfilled) {
    if (entry.number !== undefined) map.set(entry.item.id, entry.number);
  }
  return map;
}

/**
 * 识别当前预览相比蓝图缺失的题号列表（1 起，升序）以及分节是否发生合并。
 * 优先按 `FieldEntry.index` 对应蓝图真槽位判定（支持任意非数字 ID 与多轮分批补齐）。
 */
export function analyzeMissingBlueprint(
  entries: readonly FieldEntry[],
  blueprint: FormBlueprint | null | undefined,
  backfilled: readonly RegeneratedItemEntry[] = [],
): MissingBlueprintAnalysis {
  if (blueprint === null || blueprint === undefined || blueprint.totalCount <= 0) {
    return { missingNumbers: [], collapsedSections: false };
  }
  const actualQuestions = entries.filter((entry) => entry.node.type !== "section");
  if (actualQuestions.length >= blueprint.totalCount) {
    return { missingNumbers: [], collapsedSections: false };
  }

  const slotMap = buildCanonicalSlotMap(blueprint);
  const knownNumberById = buildKnownNumberById(backfilled);

  // 路径 1：B1 确定性槽位布局 —— 直接用 `entry.index` 查真题号，彻底免猜测。
  if (slotMap !== null && isCanonicalSlotLayout(entries, slotMap)) {
    const occupiedNumbers = new Set<number>();
    for (const entry of actualQuestions) {
      const fromSlot = slotMap.numberByItemSlot.get(entry.index);
      const resolved = fromSlot ?? knownNumberById.get(entry.node.id);
      if (resolved !== undefined) occupiedNumbers.add(resolved);
    }
    const missingNumbers: number[] = [];
    for (let number = 1; number <= blueprint.totalCount; number += 1) {
      if (!occupiedNumbers.has(number)) missingNumbers.push(number);
    }
    return { missingNumbers, collapsedSections: false };
  }

  // 路径 2：非 B1 索引但分节与蓝图对齐（如单流截断在某分节中间或末尾分节前）。
  const nodes = entries.map((entry) => entry.node);
  const buckets = splitIntoBuckets(nodes, (node) => node);
  const sortedSpecs =
    blueprint.items !== undefined && blueprint.items.length === blueprint.totalCount
      ? [...blueprint.items].sort((left, right) => left.number - right.number)
      : null;

  if (sortedSpecs !== null && isAlignedWithBlueprintSections(buckets, blueprint)) {
    const missing: number[] = [];
    for (let secIdx = 0; secIdx < blueprint.sections.length; secIdx += 1) {
      const sectionNumber = secIdx + 1;
      const expectedSpecs = sortedSpecs.filter((spec) => spec.section === sectionNumber);
      const actualInSection = buckets[secIdx]?.items ?? [];
      missing.push(...matchMissingInSection(actualInSection, expectedSpecs, knownNumberById));
    }
    return {
      missingNumbers: missing.sort((left, right) => left - right),
      collapsedSections: false,
    };
  }

  // 路径 3：单流合并分节或无逐题规格，识别连续前缀后的尾缺口并显式标注 `collapsedSections`。
  const backfilledNumbers = new Set<number>(
    backfilled
      .map((entry) => entry.number)
      .filter((number): number is number => number !== undefined),
  );
  const baseQuestionCount = actualQuestions.filter(
    (entry) => !knownNumberById.has(entry.node.id),
  ).length;
  const occupied = new Set<number>(backfilledNumbers);
  for (let number = 1; number <= baseQuestionCount; number += 1) {
    occupied.add(number);
  }
  const missingNumbers: number[] = [];
  for (let number = 1; number <= blueprint.totalCount; number += 1) {
    if (!occupied.has(number)) missingNumbers.push(number);
  }
  const collapsedSections =
    blueprint.sections.length > 0 && buckets.length > 0 && !isAlignedWithBlueprintSections(buckets, blueprint);
  return { missingNumbers, collapsedSections };
}

/** 便捷包装：仅返回升序缺失题号。 */
export function findMissingBlueprintNumbers(
  entries: readonly FieldEntry[],
  blueprint: FormBlueprint | null | undefined,
  backfilled: readonly RegeneratedItemEntry[] = [],
): readonly number[] {
  return analyzeMissingBlueprint(entries, blueprint, backfilled).missingNumbers;
}

function allocateSectionId(sectionNumber: number, occupied: ReadonlySet<string>): string {
  const base = `sec_${String(sectionNumber)}`;
  if (!occupied.has(base)) return base;
  for (let suffix = 2; suffix <= 99; suffix += 1) {
    const candidate = `${base}_${String(suffix)}`;
    if (!occupied.has(candidate)) return candidate;
  }
  return `sec_fill_${String(sectionNumber)}`;
}

function buildSectionNode(
  blueprint: FormBlueprint,
  sectionNumber: number,
  sectionId: string,
): SectionNode {
  const planned = blueprint.sections[sectionNumber - 1];
  const sectionSpecs = (blueprint.items ?? []).filter((spec) => spec.section === sectionNumber);
  const sectionScore = sectionSpecs.reduce((sum, spec) => sum + spec.score, 0);
  return {
    type: "section",
    id: sectionId,
    title: planned?.title ?? `第 ${String(sectionNumber)} 部分`,
    ...(planned === undefined
      ? {}
      : {
          description: `本节共 ${String(planned.count)} 题${sectionScore > 0 ? `，共 ${String(sectionScore)} 分` : ""}`,
        }),
  };
}

function makeSyntheticEntry(
  node: FormItem,
  index: number,
  seq: number,
): FieldEntry {
  return { seq, index, node, tMs: 0 };
}

/**
 * 将补齐返回的新题合入既有预览列表，并返回本次结清的真实槽位集合。
 *
 * - 当原预览符合蓝图确定性槽位布局（B1）时，补齐题直接落入真实 `slotIndex` 并按 `index` 排序，
 *   天然结清对应槽位的 `field_error`；
 * - 非 B1 布局时，保持既有 `FieldEntry.index` 不变，避免 `errors.get(entry.index)` 错位。
 */
export function mergeBackfilledEntries(
  baseEntries: readonly FieldEntry[],
  blueprint: FormBlueprint | null | undefined,
  backfilled: readonly RegeneratedItemEntry[],
): MergeBackfillResult {
  if (backfilled.length === 0) {
    return { entries: baseEntries, resolvedSlotIndices: new Set() };
  }

  const occupiedIds = new Set(baseEntries.map((entry) => entry.node.id));
  const incoming: RegeneratedItemEntry[] = [];
  for (const entry of backfilled) {
    if (occupiedIds.has(entry.item.id)) continue;
    occupiedIds.add(entry.item.id);
    incoming.push(entry);
  }
  if (incoming.length === 0) {
    return { entries: baseEntries, resolvedSlotIndices: new Set() };
  }

  let nextSyntheticIndex = Math.max(10_000, ...baseEntries.map((entry) => entry.index + 1));
  let nextSyntheticSeq = Math.max(10_000, ...baseEntries.map((entry) => entry.seq + 1));
  const allocateSeq = (): number => {
    const seq = nextSyntheticSeq;
    nextSyntheticSeq += 1;
    return seq;
  };
  const allocateSyntheticEntry = (node: FormItem): FieldEntry => {
    const created = makeSyntheticEntry(node, nextSyntheticIndex, allocateSeq());
    nextSyntheticIndex += 1;
    return created;
  };

  if (blueprint === null || blueprint === undefined || blueprint.sections.length === 0) {
    return {
      entries: [...baseEntries, ...incoming.map((entry) => allocateSyntheticEntry(entry.item))],
      resolvedSlotIndices: new Set(),
    };
  }

  const slotMap = buildCanonicalSlotMap(blueprint);
  const resolvedSlotIndices = new Set<number>();

  // 路径 1：B1 确定性槽位布局 —— 补齐题与缺失分节头全部落入真实 `slotIndex`。
  if (slotMap !== null && isCanonicalSlotLayout(baseEntries, slotMap)) {
    const usedIndices = new Set(baseEntries.map((entry) => entry.index));
    const merged: FieldEntry[] = [...baseEntries];

    const ensureSectionHeader = (sectionNumber: number): void => {
      const secSlot = slotMap.sectionSlotByNumber.get(sectionNumber);
      if (secSlot === undefined || usedIndices.has(secSlot)) return;
      usedIndices.add(secSlot);
      const secId = allocateSectionId(sectionNumber, occupiedIds);
      occupiedIds.add(secId);
      merged.push(
        makeSyntheticEntry(buildSectionNode(blueprint, sectionNumber, secId), secSlot, allocateSeq()),
      );
    };

    for (const entry of incoming) {
      const canonicalSlot =
        entry.number === undefined ? undefined : slotMap.itemSlotByNumber.get(entry.number);
      const secNum =
        entry.section ??
        (entry.number === undefined ? undefined : sectionNumberForItem(blueprint, entry.number));
      if (secNum !== undefined) ensureSectionHeader(secNum);

      if (canonicalSlot !== undefined && !usedIndices.has(canonicalSlot)) {
        usedIndices.add(canonicalSlot);
        resolvedSlotIndices.add(canonicalSlot);
        merged.push(makeSyntheticEntry(entry.item, canonicalSlot, allocateSeq()));
      } else {
        merged.push(allocateSyntheticEntry(entry.item));
      }
    }

    merged.sort((left, right) => left.index - right.index);
    return { entries: merged, resolvedSlotIndices };
  }

  // 路径 2/3：单流布局（分节对齐则按分节归位；分节合并则按题号有序追加至卷尾）。
  const buckets = splitIntoBuckets(baseEntries, (entry) => entry.node);
  const canUseBlueprintSections =
    buckets.length === 0 || isAlignedWithBlueprintSections(buckets, blueprint);

  if (!canUseBlueprintSections) {
    const ordered = [...incoming].sort(
      (left, right) =>
        (left.number ?? Number.MAX_SAFE_INTEGER) - (right.number ?? Number.MAX_SAFE_INTEGER),
    );
    return {
      entries: [...baseEntries, ...ordered.map((entry) => allocateSyntheticEntry(entry.item))],
      resolvedSlotIndices,
    };
  }

  const targetSectionByEntry = new Map<RegeneratedItemEntry, number>();
  let maxNeededSection = buckets.length;
  for (const entry of incoming) {
    const sec =
      entry.section ??
      (entry.number === undefined
        ? blueprint.sections.length
        : sectionNumberForItem(blueprint, entry.number));
    const clampedSec = Math.max(1, Math.min(sec, blueprint.sections.length));
    targetSectionByEntry.set(entry, clampedSec);
    if (clampedSec > maxNeededSection) maxNeededSection = clampedSec;
  }

  while (buckets.length < maxNeededSection) {
    const secNumber = buckets.length + 1;
    const secId = allocateSectionId(secNumber, occupiedIds);
    occupiedIds.add(secId);
    buckets.push({
      header: allocateSyntheticEntry(buildSectionNode(blueprint, secNumber, secId)),
      items: [],
    });
  }

  const usedIndices = new Set(baseEntries.map((entry) => entry.index));
  const numberByItemId = buildKnownNumberById(incoming);

  for (const entry of incoming) {
    const sec = targetSectionByEntry.get(entry) ?? blueprint.sections.length;
    const bucket = buckets[sec - 1];
    if (bucket === undefined) continue;
    const canonicalSlot =
      entry.number === undefined ? undefined : slotMap?.itemSlotByNumber.get(entry.number);
    if (canonicalSlot !== undefined && !usedIndices.has(canonicalSlot)) {
      usedIndices.add(canonicalSlot);
      resolvedSlotIndices.add(canonicalSlot);
      bucket.items.push(makeSyntheticEntry(entry.item, canonicalSlot, allocateSeq()));
    } else {
      bucket.items.push(allocateSyntheticEntry(entry.item));
    }
  }

  const flattened: FieldEntry[] = [];
  for (let secIdx = 0; secIdx < buckets.length; secIdx += 1) {
    const bucket = buckets[secIdx];
    if (bucket === undefined) continue;
    if (bucket.header !== null) flattened.push(bucket.header);
    const annotated = bucket.items.map((entry, originalOrder) => ({
      entry,
      originalOrder,
      sortKey:
        numberByItemId.get(entry.node.id) ??
        extractNumberHintFromId(entry.node.id) ??
        Number.MAX_SAFE_INTEGER,
    }));
    const allHaveNumericKey = annotated.every((item) => item.sortKey !== Number.MAX_SAFE_INTEGER);
    if (allHaveNumericKey) {
      annotated.sort(
        (left, right) => left.sortKey - right.sortKey || left.originalOrder - right.originalOrder,
      );
    }
    for (const item of annotated) flattened.push(item.entry);
  }
  return { entries: flattened, resolvedSlotIndices };
}

/**
 * 结清已被补齐题占领槽位的结构性校验错误（P1-4），同时原样保留答案争议（`E_ANSWER_DISPUTED`）
 * 与未补齐槽位的错误，不篡改原始 SSE 历史。
 */
export function filterResolvedFieldErrors(
  errors: ReadonlyMap<number, FieldErrorEntry>,
  resolvedSlotIndices: ReadonlySet<number>,
): ReadonlyMap<number, FieldErrorEntry> {
  if (errors.size === 0 || resolvedSlotIndices.size === 0) return errors;
  const next = new Map<number, FieldErrorEntry>();
  for (const [index, entry] of errors.entries()) {
    if (!resolvedSlotIndices.has(index)) {
      next.set(index, entry);
      continue;
    }
    const remainingDisputes = entry.codes.filter((code) => code === "E_ANSWER_DISPUTED");
    if (remainingDisputes.length > 0) {
      next.set(index, { ...entry, codes: remainingDisputes });
    }
  }
  return next;
}
