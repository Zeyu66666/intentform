/**
 * 布鲁姆六层的**界面词表**（全站唯一一份）。
 *
 * 库里、接口上、回放键里都是英文 id（`remember`…`create`）：判分与覆盖率按它聚合，
 * 不能为了好看把存储值换成中文。教师看到的则是六个两字动词——「记忆/理解/应用/
 * 分析/评价/创造」是教研术语，教师得先翻译一遍才知道按钮点下去会发生什么。
 *
 * 五档「考什么」是**看板补题的分组**，不是新的层级：六层原样入库，界面把相邻的层
 * 并成教师能一口气读完的五句话。分组只影响展示与补题入口，不改 schema、不改统计口径
 * （覆盖矩阵仍是六列，见 `packages/schema/src/coverage.ts`）。
 *
 * 为什么集中在一个文件：这六个词与五句话原来有四份副本（编辑页下拉、生成面板、
 * 渲染卡片头部、看板覆盖缺口）。改一个词的措辞要同时改四处，漏一处就出现「记忆」
 * 和「背诵」并存的界面。
 */

import { BLOOM_LEVELS, type BloomLevel } from "@intentform/schema";

/** 六个层级的界面短词。键与 `BLOOM_LEVELS` 一一对应，漏一个键编译不过。 */
export const BLOOM_LABELS: Readonly<Record<BloomLevel, string>> = {
  remember: "背诵",
  understand: "解释",
  apply: "套用",
  analyze: "拆解",
  evaluate: "判断",
  create: "设计",
};

/** 覆盖率里每个层级的题量（`CoverageMatrixRow["counts"]` 的结构）。 */
export type BloomCounts = Readonly<Record<BloomLevel, number>>;

export interface BloomTier {
  /** 稳定 id，只用于 key 与 testid；不显示给教师。 */
  readonly id: string;
  /** 教师读到的整句：说明这一档要学生做到什么程度。 */
  readonly title: string;
  /** 这一档覆盖的层级；至少一层，两层时按 `BLOOM_LEVELS` 顺序排列。 */
  readonly blooms: readonly [BloomLevel, ...BloomLevel[]];
}

/**
 * 五档分组。档内两层（基础识记与直接套用 = 背诵 + 套用）会并成一句，
 * 是因为「能背出定义」和「照公式套一遍」在补题时是同一类入口：教师想加的是
 * 「一道基础的、直接套的题」，而不是先分辨这道题算记忆还是应用。
 */
export const BLOOM_TIERS: readonly BloomTier[] = [
  { id: "basic", title: "基础识记与直接套用", blooms: ["remember", "apply"] },
  { id: "variant", title: "理解与单一知识点变式", blooms: ["understand"] },
  { id: "integrate", title: "综合应用与多知识点整合", blooms: ["analyze"] },
  { id: "transfer", title: "迁移探究与开放性题", blooms: ["evaluate"] },
  { id: "advanced", title: "竞赛/拔尖与深度洞察", blooms: ["create"] },
];

/** 层级 → 所属档位。用 Map 而不是 `find`：每次渲染只做一次查找。 */
const TIER_BY_BLOOM = new Map<BloomLevel, BloomTier>(
  BLOOM_TIERS.flatMap((tier) => tier.blooms.map((bloom) => [bloom, tier] as const)),
);

export function bloomLabel(bloom: BloomLevel): string {
  return BLOOM_LABELS[bloom];
}

export function tierOf(bloom: BloomLevel): BloomTier {
  const tier = TIER_BY_BLOOM.get(bloom);
  if (tier === undefined) throw new Error(`层级 ${bloom} 不属于任何档位`);
  return tier;
}

/**
 * 点这一档时要补哪一层：取档内还没题的第一层。
 *
 * 同一档的两层（背诵/套用）共用一个入口，所以入口必须自己挑一层——挑「还缺的第一层」
 * 比"每层一个按钮"少一次点击，也不会出现连点两次补同一层的情况。
 */
export function bloomToAdd(tier: BloomTier, counts: BloomCounts): BloomLevel {
  for (const bloom of tier.blooms) {
    if (counts[bloom] === 0) return bloom;
  }
  const first = tier.blooms[0];
  return first;
}

/** 该档还能补题吗（档内至少缺一层）。 */
export function tierIsMissing(tier: BloomTier, counts: BloomCounts): boolean {
  return tier.blooms.some((bloom) => counts[bloom] === 0);
}

/** 还缺哪几层，按 `BLOOM_LEVELS` 顺序给出界面短词：`["背诵", "拆解"]`。 */
export function missingBloomLabels(counts: BloomCounts): readonly string[] {
  return BLOOM_LEVELS.filter((bloom) => counts[bloom] === 0).map((bloom) => BLOOM_LABELS[bloom]);
}

/** 这一档现有多少题。 */
export function tierCount(tier: BloomTier, counts: BloomCounts): number {
  return tier.blooms.reduce((sum, bloom) => sum + counts[bloom], 0);
}
