import { compareExplicitFill } from "./fill-comparison.ts";
import type { SubjectCheck } from "./subject-check.ts";
import type { FormItem } from "./types.ts";

interface ScoreRow {
  readonly group: string;
  readonly score: string;
  readonly weight: string;
}

// 只处理题干中逐组明确给出的分数和百分比，不从答案、选项或表格片段反推。
function rowsFrom(text: string): readonly ScoreRow[] | undefined {
  const row = /([A-Z甲乙丙丁戊己庚辛壬癸])组(?:得分为?|为|是)?(\d{1,6}(?:\.\d{1,4})?)分,?权重(?:为|是|占|:)?(\d{1,3}(?:\.\d{1,4})?)%(?=[,;。]|$)/gu;
  const rows:ScoreRow[] = [];
  for (const [,group,score,weight] of text.matchAll(row)) {
    if (!group || !score || !weight || Number(weight)>100 || rows.some(r => r.group === group)) return;
    rows.push({group,score,weight});
  }
  if (rows.length < 2 || rows.length !== text.split("%").length-1) return;
  const extra = text.replace(row,"");
  if (/[A-Z甲乙丙丁戊己庚辛壬癸]组|权重(?:为|是|占|:)?\d|其余|其他组|其它组|另一组|剩余|部分数据/u.test(extra)) return;
  const declared = /(\d+|[一二三四五六七八九十])个?(?:小)?组/u.exec(extra)?.[1];
  if (declared && (Number(declared) || "一二三四五六七八九十".indexOf(declared)+1) !== rows.length) return;
  return rows;
}

// 上面的输入最多四位小数，乘积再除以 100 后最多十位。按十进制整数求和避免舍入误报。
function scaled(text:string):bigint {
  const [whole, fraction=""] = text.split(".");
  return BigInt((whole ?? "0") + fraction.padEnd(4,"0"));
}
function formatted(value:bigint, places:number):string {
  const digits = String(value).padStart(places+1,"0");
  const rest = digits.slice(-places).replace(/0+$/u,"");
  return digits.slice(0,-places) + (rest ? "."+rest : "");
}

export function checkWeightedScore(item: FormItem): SubjectCheck | undefined {
  if (item.type !== "fill" || !item.title.includes("加权平均")) return;
  const stem = item.title.normalize("NFKC").replace(/[\s$]/gu,"").replace(/\\%/gu,"%");
  if (!/加权平均(?:数|值|分)(?:是|为|等于|=|:)?_{2,}(?:分)?(?:[。,;(]|$)/u.test(stem) ||
      /调整|变为|提高|降低|增加|减少|估算/u.test(stem) ||
      stem.match(/_{2,}/gu)?.length !== 1 || item.answer?.length !== 1) return;
  const rows = rowsFrom(stem);
  if (!rows) return;
  const title = "加权平均数验算";
  const weights = rows.reduce((sum,r) => sum + scaled(r.weight),0n);
  const total = formatted(weights,4);
  const facts = [rows.map(r => r.weight+"%").join(" + ") + " = " + total + "%"];
  if (weights !== scaled("100")) {
    return {source:"weightedScore",title,facts,discrepancy:"题中列出的权重合计为 "+total+"%，请确认是否列全各组及其权重"};
  }
  const value = formatted(rows.reduce((sum,r) => sum + scaled(r.score)*scaled(r.weight),0n),10);
  facts.push(rows.map(r => r.score+" × "+r.weight+"%").join(" + ")+" = "+value);
  const answer = item.answer[0] ?? "";
  const rounded = /约为|精确|保留|取整|四舍五入|近似|舍去|有效数字/u.test(stem);
  if (rounded) facts.push("以上为未舍入的结果，请按题目要求核对精度。");
  const different = !rounded && compareExplicitFill(answer,answer,"rational") &&
    !compareExplicitFill(answer,value,"rational");
  return {source:"weightedScore",title,facts,...(different ? {discrepancy:"按题中权重计算得 "+value+"，与填空答案不一致"} : {})};
}
