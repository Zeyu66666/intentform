import { reviewGeometry, type DerivedPath } from "./review-geometry.ts";
import { parseQuadratic } from "./plot-data.ts";
import { quadraticInterval } from "./subject-check.ts";
import { directCalculation } from "./direct-calculation.ts";

/** 识别可复算的最短路径，输入只能是学生题面。命题用词、题号和目标档位不参与判档。 */
export function deriveSolutionPath(title: string): DerivedPath | undefined {
  const geometry = reviewGeometry(title);
  if (geometry) return geometry;
  const s = title.replace(/²/gu,"^2").normalize("NFKC").replace(/[−﹣]/gu,"-").replace(/[$\s]/gu,"")
    .replace(/\\(?:left|right|,|;|!)/gu,"").replace(/\\(?:text|mathrm)\{([^{}]+)\}/gu,"$1")
    .replace(/\^\{2\}/gu,"^2");
  if (/判断正误|指出错误|找错|条件是否|是否充分|反例/u.test(s)) return;
  return substitution(s) ?? extrema(s) ?? induction(s) ?? projection(s) ?? directCalculation(s);
}

function substitution(s:string): DerivedPath | undefined {
  const expression = /(?:y|f\(x\))=([+-]?\d*)x\^2\+([a-z])x\+([a-z])(?=[,。;经过图的])/u.exec(s);
  const point = /(?:经过|通过|过)点?[A-Z]?\(1,([+-]?\d+)\)/u.exec(s);
  if (!expression || !point || /另求|分别求|再求|证明|求证|若有|是否|舍入|取整|不经|不过|不通过/u.test(s)) return;
  const [,a,b,c] = expression;
  if (!b || !c || b===c || b==="x" || c==="x") return;
  const tail = s.split(/[求则]/u).at(-1) ?? "";
  if (!(tail.startsWith(b+"+"+c) || tail.startsWith(c+"+"+b)) ||
    !/^(?:[a-z]\+[a-z])(?:的值)?(?:=|为|是|等于)?(?:_{2,}|\(\)|多少)?[。?]?$/u.test(tail)) return;
  const coef = a==="-" ? -1 : Number(a || "1");
  const y = Number(point[1]);
  if (!coef || !Number.isSafeInteger(y-coef) || !Number.isSafeInteger(coef) || !Number.isSafeInteger(y)) return;
  const sum = b+"+"+c;
  const redundant = /距离|两个交点|两根|另一个|对称轴|顶点/u.test(s);
  return {level:"basic", method:"代入横坐标 1 得两项系数之和", answer:y-coef,
    solution:`把 (1, ${y}) 代入，得到 ${coef}+${sum} = ${y}，所以 ${sum} = ${y-coef}。`,
    basis:"只需代入一个已知点，不需要解方程组。",
    ...(redundant ? {shortcut:"只代入横坐标 1 就能求和，题中的其他几何条件未必需要"} : {})};
}

function extrema(s:string): DerivedPath | undefined {
  const clean = s.replace(/\\(?:leqslant|leq|le)|<=/gu,"≤").replace(/\\in/gu,"∈");
  const range = /(?:^|[当,在])(-?\d+)≤x≤(-?\d+)|(?:x∈|区间)\[(-?\d+),(-?\d+)\]/u.exec(clean);
  const goal = /最([大小])值(?:为|是|等于|=)?(?:_{2,}|\(\)|多少)?[。?]?$/u.exec(clean);
  if (!range || !goal || /整数|分段|分类|参数|绝对值|之差|与最|和最|同时|且|另|除|比较|[<>]|证明/u.test(clean)) return;
  const q = parseQuadratic(clean);
  const low=Number(range[1]??range[3]), high=Number(range[2]??range[4]);
  if (!q || low>=high || ![low,high,q.a,q.b,q.c].every(n=>Number.isInteger(n)&&Math.abs(n)<10000)) return;
  if (!/^(?:当|在)?(?:x∈\[[-\d,]+\]|-?\d+≤x≤-?\d+)(?:时|上)?[,。]?(?:求|则)?(?:该)?(?:二次)?(?:函数|抛物线|y|f\(x\))?(?:的)?最/u.test(clean.slice(range.index).replace(/^,/u,""))) return;
  const interval = quadraticInterval(q,low,high);
  if (!interval) return;
  const answer = goal[1]==="大"?interval.maximum:interval.minimum;
  if ((q.a>0)===(goal[1]==="大")) {
    const endpoints=interval.samples.filter(([x])=>x===low || x===high)
      .map(([x,v])=>"f("+x+") = "+v).join("，");
    return {level:"basic",method:"根据开口方向只比较区间两端",
      solution:"开口向"+(q.a>0?"上":"下")+"，"+endpoints+"，最"+goal[1]+"值为 "+answer+"。",
      basis:"根据开口方向，直接比较两个端点的函数值就够了。",answer};
  }
  const checks = interval.samples.map(([x,v])=>"f("+Number(x.toPrecision(7))+") = "+Number(v.toPrecision(7))).join("，");
  return {level:"standard",method:"闭区间内比较端点和有效顶点",
    solution:checks+"，最"+goal[1]+"值为 "+Number(answer.toPrecision(7))+"。",
    basis:"先判定顶点是否落在区间，再比较候选点的函数值。",...(Number.isSafeInteger(answer)?{answer}:{})};
}

function induction(s:string): DerivedPath | undefined {
  if (!/导轨/u.test(s) || !/导体棒|金属棒/u.test(s) || !/磁场/u.test(s)) return;
  const ask = s.split(/求[：:]?|\(1\)/u).slice(1).join("");
  if (!/电流|焦耳热|安培力/u.test(ask)) return;
  if (!/闭合|相连|连接|相接|短接|接有|接入|连有|接电阻|开路|断开|不连|如图|图示|电路图|U形/u.test(s)) {
    return {problem:"求电流或焦耳热时，题面未说明两条导轨如何接通",
      solution:"接触良好只能保证棒与导轨接通。开路可有感应电动势，却没有持续的感应电流。",
      basis:"先确定是否存在闭合回路，才能计算电流和功。"};
  }
  if (!/闭合|短接|接有|连有/u.test(s) || !/匀速|恒定速度/u.test(s) || !/垂直/u.test(s) ||
    !/电动势.*电流.*安培力.*(?:功|热)/u.test(ask) || /变化|推导|证明|设计|比较|分类|反向|边界|电容|电感|断开|开路/u.test(s)) return;
  return {level:"standard",method:"恒速切割依次求电动势、电流、安培力与能量",
    solution:"核对切割方向和回路总电阻。垂直切割时用 E = BLv、I = E/R总，再由安培力与运动方向判断功和热。",
    basis:"每个中间量都由前一小问给出，主要考查公式之间的衔接。",
    shortcut:"小问已经列出从电动势到功和热的解法顺序"};
}

function projection(s:string): DerivedPath | undefined {
  if (!/斜边.*高/u.test(s) || !/垂足/u.test(s) || !/求|则/u.test(s) ||
      !/直角三角形|Rt△|90[°^]/iu.test(s)) return;
  const m = /([A-Z])([A-Z])是斜边([A-Z])([A-Z])上的高/u.exec(s);
  if (!m || new Set(m.slice(1)).size!==4) return;
  const [,c,d,a,b] = m;
  if (!a || !b || !c || !d || !s.includes(c+d+"=")) return;
  const ratio = s.includes(a+d+":"+b+d+"=");
  const length = s.includes(a+b+"=") && s.includes(a+d+"<"+b+d);
  if ((!ratio && !length) || (!s.includes("求"+a+c) && !s.includes("则"+a+c))) return;
  return {level:ratio?"standard":"comprehensive",method:"斜边高的平方等于两段投影的乘积，再求直角边",
    solution:`由两直角三角形相似得 ${c}${d}² = ${a}${d} × ${b}${d}。用${ratio?"两段之比":"两段之和与大小关系"}确定两段长，再用 ${a}${c}² = ${a}${d} × ${a}${b}。`,
    basis:ratio?"用已知比值设元，再利用斜边上的高求解。":"同时用和与积列方程，再按大小关系筛选。"};
}
