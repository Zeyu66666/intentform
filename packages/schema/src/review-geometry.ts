import type { DifficultyLevel } from "./constants.ts";

/** 从题面推出的结论。没有可靠入口时不输出档位，也不从标准答案反推该怎么做。 */
export interface DerivedPath {
  readonly solution: string;
  readonly basis: string;
  readonly level?: DifficultyLevel;
  readonly problem?: string;
  readonly shortcut?: string;
  readonly method?: string;
  readonly answer?: number;
}

function geometryText(title: string): string {
  return title.normalize("NFKC").replace(/\\angle/gu,"∠").replace(/(?:\^)?(?:\{\\circ\}|\\circ|°)/gu,"°")
    .replace(/\\(?:mathrm|text)\{([^{}]*)\}/gu,"$1").replace(/\\(?:[,;! ]|quad)|[$\s]/gu,"")
    .replace(/[、，]/gu,",");
}

const edge = (a:string,b:string) => a < b ? a+b : b+a;
const fmt = (n:number) => String(Number(n.toPrecision(9)));

interface Angle { readonly vertex:string; readonly arms:string; readonly value:number }

function triangleAngles(input:string): Angle[] {
  const result: Angle[] = [];
  for (const m of input.matchAll(/∠([A-Z](?:[A-Z]{2})?)=(\d+(?:\.\d+)?)°(?![+\-′'分秒])/gu)) {
    const name = m[1] ?? "";
    if (new Set(name).size !== name.length) continue;
    result.push({
      vertex:name.length === 1 ? name : name.charAt(1),
      arms:name.length === 1 ? "" : edge(name.charAt(0),name.charAt(2)),
      value:Number(m[2]),
    });
  }
  return result;
}

/** 只接受完整、同一单位的数值，不从 6x、6/7 或 6√2 里截取 6。 */
function triangleSides(input:string): Map<string,number> {
  const lengths = new Map<string,number>();
  const units = new Set<string>();
  for (const m of input.matchAll(/(?<![A-Za-z∠])([A-Z])([A-Z])=(\d+(?:\.\d+)?)(cm|mm|m|厘米|毫米|米)?(?=$|[,;。:()或且则求的和])/gu)) {
    const key = edge(m[1]!, m[2]!);
    const n = Number(m[3]);
    if (m[1] === m[2] || n <= 0 || !Number.isFinite(n*n) || n*n === 0) continue;
    if (lengths.has(key) && lengths.get(key) !== n) return new Map();
    units.add(m[4] ?? "");
    lengths.set(key,n);
  }
  return units.size > 1 ? new Map() : lengths;
}

function tangentPath(input:string, right:string, hyp:string, sides:ReadonlyMap<string,number>): DerivedPath | undefined {
  const point = /点([A-Z])在(?:边|线段)([A-Z])([A-Z])上/u.exec(input);
  const circle = /过([A-Z]),?([A-Z]),?([A-Z])(?:三点)?的圆与(?:直线)?([A-Z])([A-Z])相切/u.exec(input);
  if (!point || !circle || edge(point[2]!,point[3]!) !== hyp) return undefined;
  const p = point[1]!;
  const line = edge(circle[4]!,circle[5]!);
  if (!line.includes(right) || hyp.includes(p) || p === right) return undefined;
  const far = line.replace(right,"");
  if (!hyp.includes(far)) return undefined;
  const a = hyp.replace(far,"");
  if ([...circle.slice(1,4)].sort().join("") !== [a,p,right].sort().join("")) return undefined;
  const ask = input.split("求").at(-1) ?? "";
  if ((!ask.includes(a+p) && !ask.includes(p+a)) || /另求|再求|面积|轨迹|范围|不存在|延长线/u.test(ask)) return undefined;
  const triangles = [...input.matchAll(/(?:\\triangle|△|三角形)([A-Z]{3})/gu)]
    .map(m => [...m[1]!].sort().join(""));
  if (!triangles.includes([a,p,right].sort().join("")) || !triangles.includes([a,far,right].sort().join(""))) return undefined;
  const leg = sides.get(edge(a,right)), base = sides.get(hyp);
  if (!leg || !base || leg >= base) return undefined;
  const result = leg*leg/base;
  const solution = `切点只能是 ${right}，半径垂直于 ${line}，圆心在 ${a}${right} 上，故 ${a}${right} 为直径。${right}${p} 垂直于 ${hyp}，垂足唯一。由相似得 ${a}${p} = ${fmt(result)}（${leg}² ÷ ${base}），在斜边内部。反过来该垂足也满足相切与相似。`;
  return {
    level:"comprehensive", solution, method:"切线确定直径，再由垂足相似求投影",
    basis:"需要把切线和直径联系起来，再用相似求长度。垂足已唯一确定。",
    shortcut:"从切线可直接确定唯一垂足，无需按相似顶点的对应关系分类",
  };
}

export function reviewGeometry(title:string): DerivedPath | undefined {
  const input = geometryText(title);
  if (!input.includes("∠") || /近似|约为|误差|精确到|四舍五入|保留|是否存在|能否构成|能否成立|判断正误|找错|辨错|反例|哪个条件|错误之处|条件矛盾|是否矛盾/u.test(input)) return;
  const sides = triangleSides(input);
  const angles = triangleAngles(input);
  const defects = new Set<string>();
  let shortcut: DerivedPath | undefined;
  for (const {vertex:c, arms, value} of angles) {
    if (value !== 90) continue;
    const neighbors = [...sides.keys()].filter(k=>k.includes(c)).map(k=>k.replace(c,""));
    const hypotenuses = arms ? [arms] : [...sides.keys()].filter(k=>!k.includes(c) && [...k].some(v=>neighbors.includes(v)));
    if (!arms && hypotenuses.length === 0 && neighbors.length === 2) hypotenuses.push(edge(neighbors[0]!,neighbors[1]!));
    // 多条斜边共用同一个角标时，不能擅自为简写角补全边。
    if (hypotenuses.length !== 1) continue;
    const hyp = hypotenuses[0]!;
    const a=hyp.charAt(0), b=hyp.charAt(1);
    const x=sides.get(edge(a,c)), y=sides.get(edge(b,c)), h=sides.get(hyp);
    if (h && ((x && x>=h) || (y && y>=h) || (x && y && Math.abs(Math.hypot(x,y)-h)>1e-8*h))) {
      defects.add(`∠${c} 为直角，${hyp} 与已知直角边不满足勾股定理`);
      continue;
    }
    for (const {vertex:v, arms:adj, value:given} of angles) {
      if (!hyp.includes(v) || (adj && adj !== edge(c,hyp.replace(v,"")))) continue;
      const near = v===a ? x : y, opposite = v===a ? y : x;
      const radians = near && h ? Math.acos(near/h) : opposite && h ? Math.asin(opposite/h)
        : near && opposite ? Math.atan2(opposite,near) : undefined;
      if (radians === undefined) continue;
      const degree = radians*180/Math.PI;
      if (Math.abs(degree-given)>1e-6) {
        const test = near && h ? `cos ∠${v} = ${near}/${h}` : opposite && h ? `sin ∠${v} = ${opposite}/${h}` : `tan ∠${v} = ${opposite}/${near}`;
        defects.add(`${test}，得 ${Number(degree.toFixed(2))}°，与题设 ${given}° 冲突`);
      }
    }
    if (input.includes("相似") && input.includes("求")) shortcut ??= tangentPath(input,c,hyp,sides);
  }
  if (defects.size) {
    const problem = [...defects].slice(0,2).join("。");
    return {problem, solution:problem, basis:"边与角不能同时成立，先修正条件再判断难度。"};
  }
  return shortcut;
}
