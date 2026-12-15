import { compareExplicitFill } from "./fill-comparison.ts";
import { analyzeMotion } from "./motion.ts";
import { explicitMotionType, motionPlot, parseMotion, parseQuadratic, type Quadratic } from "./plot-data.ts";
import { checkUniformMotion } from "./uniform-motion.ts";
import { checkVariance } from "./variance.ts";
import { checkWeightedScore } from "./weighted-score.ts";
import type { FormItem } from "./types.ts";

/** 仅供教师查看。计算从题干取数，不使用解析，不推断没有写出的条件。 */
export interface SubjectCheck {
  readonly source: "quadratic" | "motion" | "weightedScore" | "variance";
  readonly title: string;
  readonly facts: readonly string[];
  /** 仅在设问可严格定位时比对，不据此自动修改标准答案。 */
  readonly discrepancy?: string;
}

export interface QuadraticInterval {
  readonly low: number;
  readonly high: number;
  readonly samples: readonly (readonly [number, number])[];
  readonly minimum: number;
  readonly maximum: number;
}

const fmt = (n: number): string => String(Number(n.toPrecision(10)));
const evaluate = ({ a,b,c }: Quadratic, x: number): number => (a*x + b)*x + c;

/** 只处理实数闭区间，端点外的顶点不可参与比较。 */
export function quadraticInterval(q: Quadratic, low: number, high: number): QuadraticInterval | undefined {
  if (!(q.a && low <= high) || ![q.a,q.b,q.c,low,high].every(Number.isFinite)) return undefined;
  const vx = -q.b / (2*q.a);
  const candidates = [low];
  if (low < vx && vx < high) candidates.push(vx);
  if (high !== low) candidates.push(high);
  const samples = candidates.map(x => [x, evaluate(q,x)] as const);
  const values = samples.map(([,y]) => y);
  if (!values.every(Number.isFinite)) return undefined;
  return { low, high, samples, minimum: Math.min(...values), maximum: Math.max(...values) };
}

function explicitInterval(stem: string): readonly [number, number] | undefined {
  const text = stem.replace(/[$\s]/gu, "").replace(/−/gu, "-")
    .replace(/\\(?:leqslant|leq|le)|<=/gu, "≤").replace(/\\(?:left|right)/gu, "")
    .replace(/\\in/gu, "∈").replace(/，/gu, ",");
  const matches = [...text.matchAll(/(?<![\d./+-])([+-]?\d*\.?\d+)≤x≤([+-]?\d*\.?\d+)(?![\d./a-z+^-])|(?:x∈|定义域为?|取值范围为?|区间)\[([+-]?\d*\.?\d+),([+-]?\d*\.?\d+)\]/gu)];
  const first = matches[0];
  if (!first || matches.length !== 1 || /正整数|整数|自然数|有理数|离散|分段|参数|另有|且|除外|≠|\\ne/u.test(text)) return undefined;
  return [Number(first[1] ?? first[3]), Number(first[2] ?? first[4])];
}

function compareInterval(item: FormItem, bounds: QuadraticInterval): string | undefined {
  if (item.type !== "fill" || item.answer?.length !== 1) return undefined;
  const text = item.title.replace(/[$\s]/gu, "");
  if (/精确|保留|近似|绝对值|之比|相反数|倒数|最值点|整数部分|取整|四舍五入/u.test(text)) return undefined;
  const target = /最大值(?:与|和)最小值(?:之差|的差)(?:为|是|等于)?[：:]?[_＿]{2,}/u.test(text)
    ? bounds.maximum-bounds.minimum
    : /最大值(?:为|是|等于)?[：:]?[_＿]{2,}/u.test(text) && !/最小值/u.test(text)
      ? bounds.maximum
      : /最小值(?:为|是|等于)?[：:]?[_＿]{2,}/u.test(text) && !/最大值/u.test(text)
        ? bounds.minimum : undefined;
  const value = item.answer[0] ?? "";
  if (target === undefined || !Number.isSafeInteger(target) ||
    !compareExplicitFill(value, value, "rational") || compareExplicitFill(String(target), value, "rational")) return undefined;
  return "按闭区间端点和区间内顶点计算得 " + fmt(target) + "，与填空答案不一致";
}

function checkParabola(item: FormItem, q: Quadratic): SubjectCheck | undefined {
  const x = -q.b / (2*q.a);
  const y = evaluate(q, x);
  const d = q.b*q.b - 4*q.a*q.c;
  if (![x,y,d].every(Number.isFinite)) return undefined;
  const facts = ["抛物线顶点 (" + fmt(x) + ", " + fmt(y) + ")，对称轴 x = " + fmt(x)];
  if (Number.isSafeInteger(d)) {
    const roots = d < 0 ? "无实根" : d === 0 ? "一个二重根" : "两个不同实根";
    facts.push("对应方程判别式 " + fmt(d) + "，" + roots);
  }
  const interval = explicitInterval(item.title);
  const bounds = interval && quadraticInterval(q, interval[0], interval[1]);
  if (bounds) {
    facts.push(bounds.samples.map(([u,v]) => "f(" + fmt(u) + ") = " + fmt(v)).join("，"));
    facts.push("闭区间 [" + fmt(bounds.low) + ", " + fmt(bounds.high) + "] 上最小值 " +
      fmt(bounds.minimum) + "，最大值 " + fmt(bounds.maximum) + "，差 " + fmt(bounds.maximum-bounds.minimum));
  }
  const discrepancy = bounds && compareInterval(item, bounds);
  return { source: "quadratic", title: "二次函数验算", facts, ...(discrepancy ? { discrepancy } : {}) };
}

function checkMotion(stem: string): SubjectCheck | undefined {
  const type = explicitMotionType(stem);
  if (!type || !/折线|直线段|分段直线|段直线|线性|直线连接|匀[加减]速/u.test(stem) ||
    /曲线|非线性|示例|错误图|甲.*乙/u.test(stem)) return undefined;
  const data = parseMotion(stem, type);
  // 不用配图的默认单位替题干补充条件。
  if (!data?.timeUnit || !data.valueUnit) return undefined;
  const plot = motionPlot(stem,"");
  if (!plot) return undefined;
  const result = analyzeMotion(plot);
  if (!result) return undefined;
  const t = plot.timeUnit ?? "s";
  const facts = result.segments.map(s =>
    fmt(s.start) + "–" + fmt(s.end) + " " + t + "，" + (type === "v-t" ? "加速度 " : "速度 ") +
    fmt(s.slope) + " " + result.slopeUnit + "，位移 " + fmt(s.displacement) + " " + result.unit +
    (s.reversal === undefined ? "" : "，在 " + fmt(s.reversal) + " " + t + " 反向"));
  if (type === "v-t") {
    const text = stem.normalize("NFKC").replace(/[\s$]/gu,"");
    const targets = [...text.matchAll(/(?:\bt=|(?<![\d.+=\-*/a-z]))(\d+(?:\.\d+)?)(ms|min|s|h)(?:时|末)(?:物体|小车|质点)?的?速度(?!大小)/gu)];
    const when = targets[0];
    if (targets.length === 1 && when?.[2] === t) {
      const at = Number(when[1]);
      const index = result.segments.findIndex(s=>s.start <= at && at <= s.end);
      const origin = plot.points[index], segment = result.segments[index];
      if (origin && segment) {
        const velocity = origin[1]+(at-origin[0])*segment.slope;
        facts.push(fmt(at)+" "+t+" 时速度为 "+fmt(velocity)+" "+data.valueUnit);
      }
    }
  }
  facts.push("图示全程位移 " + fmt(result.displacement) + " " + result.unit +
    "，路程 " + fmt(result.distance) + " " + result.unit);
  return { source: "motion", title: "按折点直线连接验算", facts };
}

export function checkSubjectData(item: FormItem): SubjectCheck | undefined {
  if (item.type === "section" || item.type === "scale") return undefined;
  const q = parseQuadratic(item.title);
  if (q) return checkParabola(item, q);
  return checkWeightedScore(item) ?? checkVariance(item) ?? checkUniformMotion(item) ?? checkMotion(item.title);
}
