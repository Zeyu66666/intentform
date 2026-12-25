import type { FormBlueprint } from "./blueprint.ts";
import type { FormItem } from "./types.ts";

interface IndexedField {
  readonly index: number;
  readonly node: FormItem;
}

export interface CanonicalSlotMap {
  readonly sectionSlotByNumber: ReadonlyMap<number, number>;
  readonly sectionNumberBySlot: ReadonlyMap<number, number>;
  readonly itemSlotByNumber: ReadonlyMap<number, number>;
  readonly numberByItemSlot: ReadonlyMap<number, number>;
}

export function buildCanonicalSlotMap(blueprint: FormBlueprint): CanonicalSlotMap | null {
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

export function isCanonicalSlotLayout(
  entries: readonly IndexedField[],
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

/**
 * 只接受来自原始字段流、分节头齐全且按槽位排序的题位。用题位标记缺口，
 * 不推测题目 ID 的含义，也不赋予继承教师规格的权限。
 */
export function canonicalQuestionNumbers(
  blueprint: FormBlueprint | undefined | null,
  items: readonly FormItem[],
  indices?: readonly number[],
): ReadonlyMap<string, number> | undefined {
  if (!blueprint || !indices || indices.length !== items.length) return;
  const slots = buildCanonicalSlotMap(blueprint);
  if (!slots || slots.itemSlotByNumber.size !== blueprint.totalCount) return;
  const entries = items.map((node, i) => ({node, index:indices[i] ?? -1}));
  if (!isCanonicalSlotLayout(entries, slots)) return;
  const byId = new Map<string, number>();
  const ids = new Set<string>();
  let previous = -1;
  let section = 0;
  for (const {node, index} of entries) {
    if (index <= previous || ids.has(node.id)) return;
    ids.add(node.id);
    previous = index;
    if (node.type === "section") {
      if (slots.sectionNumberBySlot.get(index) !== ++section) return;
    } else {
      const number = slots.numberByItemSlot.get(index);
      if (number === undefined || section === 0 || number < 1 || number > blueprint.totalCount) return;
      byId.set(node.id, number);
    }
  }
  return section === blueprint.sections.length ? byId : undefined;
}
