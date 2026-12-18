import type { ReviewFinding, ReviewTask } from "./independent-review.ts";

const NUM = String.raw`[+-]?(?:\d+(?:\.\d+)?|\.\d+)`;
const MAX_ENUMERATED_PRICES = 3;

function compact(title: string): string {
  return title.replace(/²/gu, "^2").normalize("NFKC")
    .replace(/[−﹣–]/gu, "-").replace(/，/gu, ",")
    .replace(/\\left|\\right|\\[,;! ]|\\q?quad|\$/gu, "")
    .replace(/\s+/gu, "").replace(/\^\{2\}/gu, "^2");
}

function fmt(value: number): string {
  return String(Number(value.toPrecision(12)));
}

function linearShortcut(s: string): ReviewFinding | undefined {
  if (!/(?:一次函数|线性)/u.test(s) || !/(?:销量|销售量|售出)/u.test(s) || !/利润/u.test(s)) return;
  const pairRe = new RegExp(String.raw`售价(?:为|是)?(?:每件)?(${NUM})元(?:\/件|每件)?[^。；;\d]{0,16}?(?:日|每日|每天)?(?:销售量|销量|售出量|可售出|售出)(?:为|是|达到|达)?(${NUM})件`, "gu");
  const pairs = [...s.matchAll(pairRe)].map(m => [Number(m[1]), Number(m[2])] as const);
  if (pairs.length !== 2) return;
  const [p1, q1] = pairs[0]!;
  const [p2, q2] = pairs[1]!;
  if (![p1, q1, p2, q2].every(Number.isFinite) || p1 === p2) return;
  const m = (q2 - q1) / (p2 - p1);
  const d = q1 - m * p1;
  if (!Number.isFinite(m) || !Number.isFinite(d) || m === 0) return;
  if (!/(?:售价|单价)(?:只能|只可|必须|需|须)?(?:取|为|是)?整数(?:元)?|(?<!非)整数(?:售价|单价)/u.test(s)) return;

  const costA = new RegExp(String.raw`每件(?:的)?(?:成本价|成本|进价|进货价|进货成本)(?:为|是)?(${NUM})元`, "gu");
  const costB = new RegExp(String.raw`(?<![总日])(?:成本价|成本|进价|进货价|进货成本)(?:为|是)?(${NUM})元(?:\/件|每件)`, "gu");
  const costs = [...new Set([...s.matchAll(costA), ...s.matchAll(costB)].map(match => Number(match[1])))];
  if (costs.length !== 1) return;
  const cost = costs[0]!;
  if (!Number.isFinite(cost) || cost < 0) return;

  const fixedRe = new RegExp(String.raw`固定(?:支出|费用|成本)(?:为|是)?(${NUM})元(?:\/天|每天)?`, "gu");
  const fixedValues = [...new Set([...s.matchAll(fixedRe)].map(match => Number(match[1])))];
  if (/固定(?:支出|费用|成本)/u.test(s) && fixedValues.length !== 1) return;
  if (fixedValues.length > 1) return;
  const fixed = fixedValues[0] ?? 0;
  if (!Number.isFinite(fixed) || fixed < 0) return;

  const stockLinked = /进货量[^。；;]{0,10}(?:等于|与)[^。；;]{0,10}销量/u.test(s);
  const lowerQ = new RegExp(String.raw`(?:不低于|不少于|不小于|至少(?:为|有|售出)?|大于等于|≥|>=)(${NUM})件`, "gu");
  const upperQ = new RegExp(String.raw`(?:不超过|不高于|不多于|至多(?:为|售出)?|最多(?:为|售出)?|不大于|小于等于|≤|<=)(${NUM})件`, "gu");
  const lowerP = new RegExp(String.raw`(?:不低于|不少于|不小于|至少(?:为|是)?|大于等于|≥|>=)(${NUM})元`, "gu");
  const upperP = new RegExp(String.raw`(?:不超过|不高于|不多于|至多(?:为|是)?|最多(?:为|是)?|不大于|小于等于|≤|<=)(${NUM})元`, "gu");
  const lowQ: number[] = [], highQ: number[] = [], lowP: number[] = [], highP: number[] = [];
  for (const clause of s.split(/[。；;]/u)) {
    const lp = [...clause.matchAll(lowerP)].map(match => Number(match[1]));
    const up = [...clause.matchAll(upperP)].map(match => Number(match[1]));
    const lq = [...clause.matchAll(lowerQ)].map(match => Number(match[1]));
    const uq = [...clause.matchAll(upperQ)].map(match => Number(match[1]));
    const hasP = lp.length + up.length > 0;
    const hasQ = lq.length + uq.length > 0;
    if (hasP && (!/(?:售价|单价)/u.test(clause) || /利润|支出|预算|营业额|销售额/u.test(clause))) return;
    if (hasQ && !/(?:销量|销售量|售出|进货量)/u.test(clause)) return;
    if (hasQ && /进货量/u.test(clause) && !stockLinked) return;
    if (!hasP && !hasQ && /[元件]/u.test(clause) &&
      /(?:低于|高于|超过|以上|以下|不足|少于|多于|大于|小于|之间|以内|至少|最多|至多|不低于|不少于|不超过|不高于)/u.test(clause)) return;
    lowP.push(...lp);
    highP.push(...up);
    lowQ.push(...lq);
    highQ.push(...uq);
  }

  let lo = -Infinity;
  let hi = Infinity;
  if (lowP.length) lo = Math.max(lo, ...lowP);
  if (highP.length) hi = Math.min(hi, ...highP);
  if (lowQ.length) {
    const bound = (Math.max(...lowQ) - d) / m;
    if (m > 0) lo = Math.max(lo, bound); else hi = Math.min(hi, bound);
  }
  if (highQ.length) {
    const bound = (Math.min(...highQ) - d) / m;
    if (m > 0) hi = Math.min(hi, bound); else lo = Math.max(lo, bound);
  }
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) return;
  const first = Math.ceil(lo - 1e-9);
  const last = Math.floor(hi + 1e-9);
  const count = last - first + 1;
  if (count < 1 || count > MAX_ENUMERATED_PRICES) return;
  const prices = Array.from({ length: count }, (_, index) => first + index);
  if (prices.some(price => {
    const sales = m * price + d;
    return price < 0 || !Number.isSafeInteger(price) || sales < 0 || !Number.isSafeInteger(sales) ||
      !Number.isFinite((price - cost) * sales - fixed);
  })) return;
  const details = prices.map(price => {
    const sales = m * price + d;
    const profit = (price - cost) * sales - fixed;
    return `${fmt(price)}元（销量${fmt(sales)}件、利润${fmt(profit)}元）`;
  }).join("、");
  return {
    kind: "bypass",
    evidence: `由两组售价、销量数据得日销量 y=${fmt(m)}x${d >= 0 ? "+" : ""}${fmt(d)}；整数约束下可行售价仅 ${count} 个：${details}。逐一代入比较即可确定最优，跳过利润函数的顶点或单调性论证。`,
    correction: `若保留综合/压轴目标，可放宽销量或进货约束，使逐一枚举不再简便，并要求证明整数最优及边界可行性；若仍只在 ${fmt(first)} 至 ${fmt(last)} 元间枚举，应把目标降为提升。`,
  };
}

export function hasSharedConditions(task: ReviewTask): boolean {
  const text = task.material?.trim();
  return !!text && !/^本节共\s*\d+\s*题[，,]\s*共\s*\d+\s*分[。.]?$/u.test(text);
}

export function shortcutFindings(task: ReviewTask): readonly ReviewFinding[] {
  const level = task.target?.difficulty;
  if (level !== "comprehensive" && level !== "advanced") return [];
  if (hasSharedConditions(task) || task.hasFigure || task.item.image) return [];
  const s = compact(task.item.title);
  if (/折扣|阶梯|分段|优惠|补贴|提成|税|运费|不得枚举|禁止枚举|不能枚举|非整数|必须用|要求用|不等于/u.test(s)) return [];
  const finding = linearShortcut(s);
  return finding ? [finding] : [];
}
