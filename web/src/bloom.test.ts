import { describe, expect, it } from "vitest";

import { BLOOM_LEVELS, type BloomLevel } from "@intentform/schema";

import {
  BLOOM_LABELS,
  BLOOM_TIERS,
  bloomLabel,
  bloomToAdd,
  missingBloomLabels,
  tierCount,
  tierIsMissing,
  tierOf,
} from "./bloom";

/** 六层全 0，再按需盖某几层的题量。 */
function countsOf(overrides: Partial<Record<BloomLevel, number>> = {}): Record<BloomLevel, number> {
  const counts = {
    remember: 0,
    understand: 0,
    apply: 0,
    analyze: 0,
    evaluate: 0,
    create: 0,
  } satisfies Record<BloomLevel, number>;
  for (const bloom of BLOOM_LEVELS) {
    counts[bloom] = overrides[bloom] ?? 0;
  }
  return counts;
}

describe("BLOOM_LABELS", () => {
  it("六层各有一个两字短词，且不是英文 id", () => {
    expect(Object.keys(BLOOM_LABELS)).toEqual([...BLOOM_LEVELS]);
    for (const bloom of BLOOM_LEVELS) {
      const label = bloomLabel(bloom);
      expect(label).toHaveLength(2);
      expect(label).not.toBe(bloom);
      expect(label).toMatch(/^[^A-Za-z]+$/u);
    }
  });

  it("同一个词不会出现在两层（否则教师分不清两个下拉项）", () => {
    const labels = BLOOM_LEVELS.map((bloom) => bloomLabel(bloom));
    expect(new Set(labels).size).toBe(BLOOM_LEVELS.length);
  });
});

describe("BLOOM_TIERS", () => {
  it("五档的措辞逐字是教师说的那五句话", () => {
    expect(BLOOM_TIERS.map((tier) => tier.title)).toEqual([
      "基础识记与直接套用",
      "理解与单一知识点变式",
      "综合应用与多知识点整合",
      "迁移探究与开放性题",
      "竞赛/拔尖与深度洞察",
    ]);
  });

  it("六层被五档恰好覆盖一次，不重不漏", () => {
    const covered = BLOOM_TIERS.flatMap((tier) => tier.blooms);
    expect(covered).toHaveLength(BLOOM_LEVELS.length);
    expect([...covered].sort()).toEqual([...BLOOM_LEVELS].sort());
  });

  it("每个层级都能查到所属档位", () => {
    for (const bloom of BLOOM_LEVELS) {
      expect(tierOf(bloom).blooms).toContain(bloom);
    }
  });
});

describe("bloomToAdd", () => {
  const basic = tierOf("remember");
  const variant = tierOf("understand");

  it("两层档：先补还缺的第一层", () => {
    expect(bloomToAdd(basic, countsOf())).toBe("remember");
    expect(bloomToAdd(basic, countsOf({ apply: 1 }))).toBe("remember");
    expect(bloomToAdd(basic, countsOf({ remember: 2 }))).toBe("apply");
  });

  it("两层都有题时仍给第一层（调用方用 tierIsMissing 判断要不要展示入口）", () => {
    expect(bloomToAdd(basic, countsOf({ remember: 1, apply: 1 }))).toBe("remember");
  });

  it("单层档固定给那一层", () => {
    expect(bloomToAdd(variant, countsOf())).toBe("understand");
  });
});

describe("tierIsMissing / tierCount / missingBloomLabels", () => {
  it("档内缺任一层就算还缺", () => {
    expect(tierIsMissing(tierOf("apply"), countsOf())).toBe(true);
    expect(tierIsMissing(tierOf("apply"), countsOf({ remember: 1 }))).toBe(true);
    expect(tierIsMissing(tierOf("apply"), countsOf({ remember: 1, apply: 2 }))).toBe(false);
  });

  it("档内题量是两层之和", () => {
    expect(tierCount(tierOf("remember"), countsOf({ remember: 1, apply: 3 }))).toBe(4);
  });

  it("行内短词按六层顺序给出，全缺给六个词", () => {
    expect(missingBloomLabels(countsOf())).toEqual(["背诵", "解释", "套用", "拆解", "判断", "设计"]);
    expect(missingBloomLabels(countsOf({ remember: 1, apply: 1 }))).toEqual([
      "解释",
      "拆解",
      "判断",
      "设计",
    ]);
  });
});
