import {
  m01FigureSpecSchema, p07FigureSpecSchema, validateFigureSpec,
  type FigureSpec, type M01FigureSpec, type P07FigureSpec,
} from "./figure.ts";

import { LIMITS } from "./constants.ts";
import { opticalConditions } from "./optical-conditions.ts";
import { opticalDifference } from "./optics.ts";
import { piecewisePlot, samePieces } from "./piecewise.ts";

export interface Quadratic {
  readonly a: number;
  readonly b: number;
  readonly c: number;
}

export interface PlotMismatch {
  readonly code: "E_FIG_DATA_MISMATCH";
  readonly path: string;
  readonly message: string;
  readonly repair: string;
}

function plain(input: string): string {
  return input.replace(/[−－–]/gu, "-").replace(/＋/gu, "+").replace(/＝/gu, "=")
    .replace(/（/gu, "(").replace(/）/gu, ")").replace(/，/gu, ",")
    .replace(/\\(?:left|right|cdot|times)|\\[,;! ]|\s|\$/gu, "")
    .replace(/\\(?:mathrm|text)\{([^{}]+)\}/gu, "$1")
    .replace(/²|\^\{2\}/gu, "^2")
    .replace(/\\(?:quad|qquad)|\\[()[\]]/gu, "");
}

function coefficient(value: string | undefined): number {
  if (value === undefined || value === "" || value === "+") return 1;
  return value === "-" ? -1 : Number(value);
}

/** 只接受完整数字系数的标准式或顶点式，拒绝把 x²+mx 的前缀误读为 x²。 */
function parseSingleQuadratic(text: string): Quadratic | undefined {
  const input = plain(text)
    .replace(/\\(?:d|t)?frac(\d)(\d)/gu, "\\frac{$1}{$2}")
    .replace(/\\(?:d|t)?frac\{([+-]?\d+(?:\.\d+)?)\}\{([+-]?\d+(?:\.\d+)?)\}/gu,
      (_whole, n: string, d: string) => String(Number(n) / Number(d)))
    .replace(/(?<![.\d^])(\d+)\/(\d+)(?![.\d])/gu,
      (_whole, n: string, d: string) => String(Number(n) / Number(d)));
  const equation = /(?:^|[^a-zA-Z0-9_])(?:y|f\(x\))=([^,。；;：:？！?\n\u4e00-\u9fff]+)/iu.exec(input)?.[1];
  const expr = (equation ?? input).replace(/[.。]$/u, "")
    .replace(/^\{([^{}]+)\}$/u, "$1")
    .replace(/^([+-]?(?:\d*\.?\d+)?)\*(?=[x(])/iu, "$1");
  const standard = /^([+-]?(?:\d*\.?\d+)?)x\^2([+-](?:\d*\.?\d+)?\*?x)?([+-]\d*\.?\d+)?$/iu.exec(expr);
  if (standard) {
    const b = standard[2]?.replace(/\*?x$/iu, "");
    return { a: coefficient(standard[1]), b: b === undefined ? 0 : coefficient(b), c: Number(standard[3] ?? 0) };
  }
  const vertex = /^([+-]?(?:\d*\.?\d+)?)\(x([+-]\d*\.?\d+)?\)\^2([+-]\d*\.?\d+)?$/iu.exec(expr);
  if (!vertex) return undefined;
  const a = coefficient(vertex[1]);
  const offset = Number(vertex[2] ?? 0);
  return { a, b: 2 * a * offset, c: a * offset * offset + Number(vertex[3] ?? 0) };
}

function sameFunction(x: Quadratic, y: Quadratic): boolean {
  return Math.abs(x.a-y.a) < 1e-9 && Math.abs(x.b-y.b) < 1e-9 && Math.abs(x.c-y.c) < 1e-9;
}

/** 多个互相矛盾的方程不能凭第一个方程自动决定配图。 */
export function parseQuadratic(text: string): Quadratic | undefined {
  const input = plain(text);
  const pieces = input.split(/(?=(?:y|f\(x\))=)/iu).filter(p => /^(?:y|f\(x\))=/iu.test(p));
  const equations = pieces.length ? pieces.filter(p => /x\^2|\)\^2/iu.test(p)) : [input];
  let first: Quadratic | undefined;
  for (const expr of equations) {
    const q = parseSingleQuadratic(expr);
    if (!q || !Number.isFinite(q.a + q.b + q.c) || !q.a || (first && !sameFunction(q, first))) return undefined;
    first = q;
  }
  return first;
}

export const MOTION_GRAPH_PATTERN = /运动图[像象]|\b[vxs]\s*[-—–−]\s*t\b|(?:位移|位置|速度)\s*[-—–−]?\s*时间/iu;
type MotionType = "x-t" | "v-t";
export function explicitMotionType(text: string): MotionType | undefined {
  const position = /\b[xs]\s*[-—–−]\s*t\b|(?:位移|位置)\s*[-—–−]?\s*时间/iu.test(text);
  const speed = /\bv\s*[-—–−]\s*t\b|(?<!加)速度\s*[-—–−]?\s*时间/iu.test(text);
  return position === speed ? undefined : position ? "x-t" : "v-t";
}

const TIME_UNITS = new Map([
  ["毫秒", "ms"], ["秒", "s"], ["分钟", "min"], ["小时", "h"],
  ["ms", "ms"], ["s", "s"], ["h", "h"], ["min", "min"],
]);
const DISTANCE_UNITS = new Map([
  ["米", "m"], ["千米", "km"], ["厘米", "cm"], ["毫米", "mm"],
  ["km", "km"], ["m", "m"], ["cm", "cm"], ["mm", "mm"],
]);
function motionUnit(raw: string, type: MotionType): string | undefined {
  if (type === "x-t") return DISTANCE_UNITS.get(raw);
  const parts = raw.replace(/每/gu, "/").split("/");
  const length = DISTANCE_UNITS.get(parts[0] ?? "");
  const time = TIME_UNITS.get(parts[1] ?? "");
  return length && time && parts.length === 2 ? length + "/" + time : undefined;
}

export interface MotionData {
  readonly points: [number, number][];
  readonly timeUnit?: string;
  readonly valueUnit?: string;
}

/**
 * 只接受连续、给出速度边界的匀变速或匀速叙述。缺段、速度跳变和未知单位均不能补猜。
 * null 表示没有此种描述，undefined 表示发现了描述但不足以唯一作图。
 */
function velocityStages(input: string): MotionData | null | undefined {
  const periods = [...input.matchAll(/(?<![\d.+-])(\d+(?:\.\d+)?)(?:-|—|~|～|至)(\d+(?:\.\d+)?)(毫秒|秒|分钟|小时|ms|min|s|h)([^,。；;？！?]*)/gu)];
  if (!periods.some(m => /匀(?:加|减|变)?速|保持.{1,12}不变/u.test(m[4] ?? ""))) return null;
  let timeUnit: string | undefined;
  let valueUnit: string | undefined;
  const points: [number, number][] = [];
  for (const m of periods) {
    const start = Number(m[1]), end = Number(m[2]);
    const unit = TIME_UNITS.get(m[3] ?? "");
    if (!unit || (timeUnit && unit !== timeUnit) || !(start < end) || !Number.isFinite(end)) return undefined;
    timeUnit = unit;
    const clause = (m[4] ?? "").replace(/^(?:内|时|期间)?(?:物体|质点|小车)?(?:做|作)?/u,"");
    const last = points.at(-1);
    if (last && last[0] !== start) return undefined;
    const parseSpeed = (s: string): number | undefined => {
      if (/^(静止|0)$/u.test(s)) return 0;
      const v = /^([+-]?\d*\.?\d+)(.+)$/u.exec(s);
      if (!v) return undefined;
      const u = motionUnit(v[2] ?? "", "v-t");
      if (!u || (valueUnit && valueUnit !== u) || !Number.isFinite(Number(v[1]))) return undefined;
      valueUnit = u;
      return Number(v[1]);
    };
    const constant = /^(?:保持|以)(.+?)(?:匀速(?:直线)?(?:运动)?|不变)$/u.exec(clause);
    const change = /^(?:(?:从|由)(.+?)(?:开始)?)?匀(加|减)速(?:直线运动)?(?:至|到)(.+)$/u.exec(clause);
    const initial = constant ? parseSpeed(constant[1] ?? "") :
      change?.[1] ? parseSpeed(change[1]) : last?.[1];
    const final = change ? parseSpeed(change[3] ?? "") : initial;
    if (initial === undefined || final === undefined || (last && last[1] !== initial)) return undefined;
    if (!change && !constant && !/^(?:保持)?匀速(?:直线)?(?:运动)?$/u.test(clause)) return undefined;
    if (change && (initial * final < 0 || (change[2] === "加" ? Math.abs(final) <= Math.abs(initial)
        : Math.abs(final) >= Math.abs(initial)))) return undefined;
    if (!last) points.push([start,initial]);
    points.push([end,final]);
  }
  return timeUnit && valueUnit ? { points, timeUnit, valueUnit } : undefined;
}

/** 同一折点可作为上段终点与下段起点重复。混杂、未知的量纲不可静默转成 SI。 */
export function parseMotion(text: string, type: MotionType): MotionData | undefined {
  const input = plain(text).replace(/\\(?:d|t)?frac\{([a-z]+)\}\{([a-z]+)\}/gu, "$1/$2");
  const points: [number, number][] = [];
  let timeUnit: string | undefined;
  let valueUnit: string | undefined;
  const labels = /(?:时间|横轴|速度|纵轴|位置|位移)(?:坐标)?(?:的)?单位(?:为|是|取|用|[:：])?([a-zA-Z/]+|(?:千米|厘米|毫米|米)(?:[每/]秒)?|毫秒|秒|分钟|小时)/gu;
  for (const match of input.matchAll(labels)) {
    const unit = match[1] ?? "";
    if (/时间|横轴/u.test(match[0])) {
      const normalized = TIME_UNITS.get(unit);
      if (!normalized || (timeUnit && normalized !== timeUnit)) return undefined;
      timeUnit = normalized;
    } else {
      const normalized = motionUnit(unit, type);
      if (!normalized || (valueUnit && normalized !== valueUnit)) return undefined;
      valueUnit = normalized;
    }
  }
  const pattern = /\(([+-]?\d*\.?\d+)([^,()]*),([+-]?\d*\.?\d+)([^,()]*)\)/gu;
  for (const match of input.matchAll(pattern)) {
    const t = Number(match[1]);
    const y = Number(match[3]);
    if (!Number.isFinite(t) || !Number.isFinite(y)) return undefined;
    if (match[2]) {
      const u = TIME_UNITS.get(match[2]);
      if (!u || (timeUnit && timeUnit !== u)) return undefined;
      timeUnit = u;
    }
    if (match[4]) {
      const u = motionUnit(match[4], type);
      if (!u || (valueUnit && valueUnit !== u)) return undefined;
      valueUnit = u;
    }
    const last = points.at(-1);
    if (last && last[0] === t && last[1] === y) continue;
    points.push([t, y]);
  }
  // 整串点在题干和说明中重复出现时只认逐点相同的整段。局部逆序拒绝绘图。
  const repeat = points.findIndex(([t], i) => i > 0 && t === points[0]?.[0]);
  if (repeat >= 2 && points.length % repeat === 0 &&
    points.every(([t,y],i) => points[i % repeat]?.[0] === t && points[i % repeat]?.[1] === y)) {
    points.length = repeat;
  }
  if (points.some(([t], i) => i > 0 && t <= (points[i-1]?.[0] ?? t))) return undefined;
  if (type === "v-t") {
    const stages = velocityStages(input);
    if (stages === undefined) return undefined;
    if (stages) {
      if ((timeUnit && timeUnit !== stages.timeUnit) || (valueUnit && valueUnit !== stages.valueUnit) ||
        (points.length && !samePoints(points, stages.points))) return undefined;
      return stages;
    }
  }
  return { points, ...(timeUnit ? { timeUnit } : {}), ...(valueUnit ? { valueUnit } : {}) };
}

export function samePoints(x: readonly (readonly number[])[], y: readonly (readonly number[])[]): boolean {
  return x.length === y.length && x.every(([t,v],i) => y[i]?.[0] === t && y[i]?.[1] === v);
}

export function quadraticPlot(stem: string, intent: string): M01FigureSpec | undefined {
  const fromStem = parseQuadratic(stem);
  const fromIntent = parseQuadratic(intent);
  if (!fromStem && /(?:y|f\(x\))=.*(?:x\^2|\)\^2)/iu.test(plain(stem))) return undefined;
  if (fromStem && fromIntent && !sameFunction(fromStem, fromIntent)) return undefined;
  const coefficients = fromStem ?? fromIntent;
  if (!coefficients) return undefined;
  const { a, b, c } = coefficients;
  const vx = -b / (2 * a);
  const radius = Math.sqrt(Math.max(0, b * b - 4 * a * c)) / (2 * Math.abs(a));
  const span = Math.max(2, radius);
  const pad = Math.max(1, span * 0.5);
  const text = stem + " " + intent;
  const parsed = m01FigureSpecSchema.safeParse({
    templateId: "M01", a, b, c,
    xMin: Math.max(-LIMITS.plotXMax, Math.floor(vx - span - pad)),
    xMax: Math.min(LIMITS.plotXMax, Math.ceil(vx + span + pad)),
    showAxisOfSymmetry: /对称轴/u.test(text),
    showVertex: /顶点/u.test(text),
    showRoots: /交点|实根|零点/u.test(text),
    showYIntercept: /截距|y轴/iu.test(plain(text)),
  });
  return parsed.success && validateFigureSpec(parsed.data).ok ? parsed.data : undefined;
}

export function motionPlot(stem: string, intent: string): P07FigureSpec | undefined {
  const text = stem + " " + intent;
  const t1 = explicitMotionType(stem);
  const t2 = explicitMotionType(intent);
  if (t1 && t2 && t1 !== t2) return undefined;
  if (/(?:加速度|路程)\s*[-—–−]?\s*时间|\ba\s*[-—–−]\s*t\b/iu.test(text)) return undefined;
  const graphType = t1 ?? t2;
  if (!graphType) return undefined;
  const primary = parseMotion(stem, graphType);
  const secondary = parseMotion(intent, graphType);
  if (!primary || !secondary || (primary.points.length && secondary.points.length &&
    !samePoints(primary.points, secondary.points))) return undefined;
  if ((primary.valueUnit && secondary.valueUnit && primary.valueUnit !== secondary.valueUnit) ||
    (primary.timeUnit && secondary.timeUnit && primary.timeUnit !== secondary.timeUnit)) return undefined;
  const points = primary.points.length ? primary.points : secondary.points;
  const illustrative = points.length === 0 && !/\d/u.test(text) && /画出|绘制|示例/u.test(stem);
  const parsed = p07FigureSpecSchema.safeParse({
    templateId: "P07", graphType, timeUnit: primary.timeUnit ?? secondary.timeUnit ?? "s",
    valueUnit: primary.valueUnit ?? secondary.valueUnit ?? (graphType === "x-t" ? "m" : "m/s"),
    points: illustrative ? [[0, 0], [4, 8]] : points,
    showArea: graphType === "v-t" && /(?:标出|显示|填充|阴影).{0,10}面积/u.test(text),
    annotateSegments: /(?:标出|标注).{0,8}运动阶段/u.test(text),
  });
  return parsed.success && validateFigureSpec(parsed.data).ok ? parsed.data : undefined;
}

/** 仅对题干明确提供且可完整解析的数据做确定性比对。 */
export function plotMismatch(stem: string, spec: Readonly<FigureSpec>): PlotMismatch | undefined {
  const mismatch = (path: string, repair: string): PlotMismatch => ({
    code: "E_FIG_DATA_MISMATCH", path, message: "配图参数与题干不一致", repair,
  });
  if (spec.templateId === "M01") {
    const q = parseQuadratic(stem);
    if (q && (["a", "b", "c"] as const).some((k) => Math.abs(spec[k] - q[k]) > 1e-8)) {
      return mismatch("spec", "重新展开题干里的二次函数，逐项核对系数 a、b、c，不要取用选项中的式子");
    }
  }
  if (spec.templateId === "M02") {
    const plot = piecewisePlot(stem);
    if (plot && !samePieces(plot.segments, spec.segments)) {
      const rays = plot.segments.some(s => s.extendsLeft || s.extendsRight)
        ? `。左右无界端分别设置 extendsLeft=true、xStart=-${LIMITS.plotXMax} 和 extendsRight=true、xEnd=${LIMITS.plotXMax}，无界端不标空心` : "";
      return mismatch("spec.segments", "逐段核对斜率、截距、定义域和空心或实心端点" + rays);
    }
    if (plot && spec.segments.some(seg =>
        (!seg.extendsLeft && seg.xStart < spec.xMin) || (!seg.extendsRight && seg.xEnd > spec.xMax) ||
        [seg.extendsLeft ? spec.xMin : seg.xStart, seg.extendsRight ? spec.xMax : seg.xEnd].some(x => {
          const y = seg.k*x+seg.b;
          return (spec.yMin !== undefined && y < spec.yMin) || (spec.yMax !== undefined && y > spec.yMax);
        }))) {
      return mismatch("spec.xMin", "扩大坐标范围，保证题干中的各段端点完整可见");
    }
  }
  if (spec.templateId === "P06") {
    const issue = opticalDifference(opticalConditions(stem), spec);
    if (issue === "conditions") return mismatch("spec.optics","按题目给出的入射角和两侧折射率绘制，不能改数值或采用选项中的数据");
    if (issue === "media") return mismatch("spec.media","按光传播的先后顺序核对介质名和折射率");
    if (issue === "refraction") return mismatch("spec.refraction","按折射定律核对折射角与题目已知条件");
  }
  if (spec.templateId === "P07" && MOTION_GRAPH_PATTERN.test(stem)) {
    const type = explicitMotionType(stem);
    if (type && type !== spec.graphType) return mismatch("spec.graphType", "核对横轴和纵轴，区分速度时间图和位移时间图");
    const data = parseMotion(stem, spec.graphType);
    if (!data) return mismatch("spec.points", "检查题面坐标顺序、单位和量纲，条件不足时请澄清");
    const { points } = data;
    if ((data.timeUnit && data.timeUnit !== (spec.timeUnit ?? "s")) ||
      (data.valueUnit && data.valueUnit !== (spec.valueUnit ?? (spec.graphType === "x-t" ? "m" : "m/s")))) {
      return mismatch("spec.valueUnit", "图中横轴与纵轴的单位必须和题面一致，不改变题面数值");
    }
    if (points.length >= 2 && !samePoints(points, spec.points)) {
      return mismatch("spec.points", "逐点使用题干所给的全部时刻及对应纵坐标，重复接点只列一次，不要修改数值");
    }
  }
  return undefined;
}
