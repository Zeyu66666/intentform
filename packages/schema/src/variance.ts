import { compareExplicitFill } from "./fill-comparison.ts";
import type { SubjectCheck } from "./subject-check.ts";
import type { FormItem } from "./types.ts";

interface Fraction { readonly n: bigint; readonly d: bigint }
interface Group { readonly mean: string; readonly variance: Fraction }
interface Target { readonly value:string; readonly mode:"rational"|"ratio" }

function reduce(n:bigint,d:bigint):Fraction {
  let a = n < 0n ? -n : n;
  let b = d;
  while (b) [a,b] = [b,a%b];
  return { n:n/a, d:d/a };
}
function show(x:Fraction):string {
  return x.d === 1n ? String(x.n) : x.n+"/"+x.d;
}

// 总体方差 = (n Σx² − (Σx)²) / n²。先放大成整数，避免小数舍入和大数相消。
function group(row:string):Group | undefined {
  const parts = row.split(/[,、]/u);
  if (parts.length < 2 || !parts.every(p=>/^[+-]?\d{1,9}(?:\.\d{1,4})?$/u.test(p))) return;
  const count = BigInt(parts.length);
  let sum = 0n, squares = 0n;
  for (const part of parts) {
    const [whole,frac=""] = part.split(".");
    const value = BigInt(whole+frac.padEnd(4,"0"));
    sum += value;
    squares += value*value;
  }
  const divisor = count*10000n;
  return {
    mean:show(reduce(sum,divisor)),
    variance:reduce(count*squares-sum*sum,divisor*divisor),
  };
}

// 未标清顺序或有额外运算就跳过。只认明确给出的总体方差公式，不能把样本方差当总体方差。
function tasks(input:string):readonly string[] | undefined {
  const parts = input.replace(/\\(?:left|right)/gu,"").replace(/\^\{2\}/gu,"²")
    .replace(/s²=\\frac\{1\}\{n\}\[\(x_1-\\barx\)²\+\(x_2-\\barx\)²\+\\cdots\+\(x_n-\\barx\)²\]/gu,"总体方差公式")
    .replace(/^(?:请)?(?:分别|先)?求出?两组(?:数据)?的平均数(?:与方差|,再按总体方差公式求方差)(?:,最后求甲组方差与乙组方差之比的最简整数比)?[。,](?:则)?/u,"")
    .replace(/\((?:只填数值|(?:用|写成)(?:a:b的)?最简整数比(?:表示)?(?:,如a:b)?)\)/gu,"")
    .replace(/。$/u,"").split(/[,;。]/u);
  const names:string[] = [];
  for (const clause of parts) {
    const name = clause.replace(/(?:为|是|=)?_{2,}$/u,"").replace(/(?:数据)?的/gu,"");
    if (!clause.endsWith("__") || !/^(?:[甲乙]组(?:平均数|方差)|甲、乙两组方差之比|甲组方差与乙组方差之比)$/u.test(name)) return;
    names.push(name);
  }
  return names;
}

export function checkVariance(item:FormItem):SubjectCheck | undefined {
  if (item.type !== "fill" || !item.answer || !item.title.includes("方差")) return;
  const raw = item.title.normalize("NFKC").replace(/−/gu,"-");
  if (/\d[\s$]+\d/u.test(raw)) return;
  const stem = raw.replace(/[\s$]/gu,"");
  const rows = /^(?:已知)?(?:甲、乙两组数据(?:\(单位:[\u4e00-\u9fff]{1,4}\))?分别为:?)?甲组(?:数据)?(?:为|:)?([^;。]+)[;。]乙组(?:数据)?(?:为|:)?([^;。]+)。(.*)$/u.exec(stem);
  if (!rows?.[1] || !rows[2] || !rows[3]) return;
  const a = group(rows[1]), b = group(rows[2]);
  const names = tasks(rows[3]);
  if (!a || !b || !names || names.length !== item.answer.length) return;
  const title = "平均数与方差验算";
  const facts = ["按总体方差计算。每个数减去本组平均数，差的平方相加，再除以本组数据个数。",
    "甲组平均数 "+a.mean+"，方差 "+show(a.variance),
    "乙组平均数 "+b.mean+"，方差 "+show(b.variance)];
  let ratio = "";
  if (names.some(name=>name.endsWith("之比"))) {
    if (b.variance.n === 0n) return {source:"variance",title,facts,discrepancy:"乙组方差为 0，不能作为比的后项"};
    const value = reduce(a.variance.n*b.variance.d,b.variance.n*a.variance.d);
    ratio = value.n+":"+value.d;
    facts.push("甲组与乙组的方差之比为 "+ratio);
  }
  const differences:string[] = [];
  for (const [i,name] of names.entries()) {
    const row = name.startsWith("甲") ? a : b;
    const target:Target = name.endsWith("之比") ? {value:ratio,mode:"ratio"} :
      {value:name.endsWith("方差") ? show(row.variance) : row.mean,mode:"rational"};
    const answer = item.answer[i] ?? "";
    if (compareExplicitFill(answer,answer,target.mode) && !compareExplicitFill(answer,target.value,target.mode)) {
      differences.push("第 "+(i+1)+" 空应为 "+target.value);
    }
  }
  return {source:"variance",title,facts,...(differences.length > 0 && {discrepancy:differences.join("，")})};
}
