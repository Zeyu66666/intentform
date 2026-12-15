import { LIMITS } from "./constants.ts";
import { compareExplicitFill } from "./fill-comparison.ts";
import type { FormItem } from "./types.ts";
import type { SubjectCheck } from "./subject-check.ts";

interface Stage {readonly start:number; readonly end:number; readonly velocity:number}

// 只处理同一条直线上连续给出的各段。速度允许突变，不能在两个时段之间做线性插值。
function readStages(input:string,positive:string):readonly Stage[] | undefined {
  const result:Stage[] = [];
  const range = /^(?:它?在)?(\d{1,4}(?:\.\d{1,3})?)(?:~|至|—|-)(\d{1,4}(?:\.\d{1,3})?)s内(?:物体|小车|质点)?以([+-]?)(\d{1,4}(?:\.\d{1,3})?)m\/s(?:的速度)?(?:向([东西]))?匀速(?:向([东西]))?(?:直线)?运动$/u;
  const parts = input.split(/[,;。]/u);
  for (const [i,clause] of parts.entries()) {
    const last = result.at(-1)?.end ?? 0;
    const stop = /^(\d+(?:\.\d+)?)s末停止运动$/u.exec(clause);
    if (stop && i === parts.length-1 && Number(stop[1]) === last && result.length) break;
    const match = range.exec(clause);
    if (!match || (match[5] && match[6])) return;
    const [,from,to,sign,value] = match;
    const direction = match[5] ?? match[6];
    if ((!sign && !direction) || (sign && direction && (sign === "+") !== (direction === positive))) return;
    const start = Number(from), end = Number(to);
    const velocity = (sign === "-" || (direction && direction !== positive) ? -1 : 1) * Number(value);
    if (start !== last || end <= start || end > LIMITS.motionTimeMax || Math.abs(velocity) > LIMITS.motionValueMax) return;
    result.push({start,end,velocity});
  }
  return result.length >= 2 ? result : undefined;
}

const signed = (value:number) => (value > 0 ? "+" : "") + String(value);
export function checkUniformMotion(item:FormItem):SubjectCheck | undefined {
  if (item.type !== "fill" || !item.title.includes("匀速") || !item.title.includes("直线")) return;
  const raw = item.title.normalize("NFKC");
  if (/\d[\s$]+\d/u.test(raw)) return;
  const stem = raw.replace(/[\s$]/gu,"").replace(/\\sim/gu,"~").replace(/−/gu,"-")
    .replace(/\\[,;]|\\(?:mathrm|text)\{(m\/s|s)\}/gu,"$1");
  const header = /^(?:一|某)?(?:物体|质点|小车)沿(?:东西方向的?|一条)?直线运动,规定向([东西])为正方向(?:,速度单位(?:均?为)?m\/s)?(?:,时间单位为?s)?(?:,位移与路程的单位均为m)?[。,](?:已知:|物体的运动分[二三四五六七八]段进行:)?/u.exec(stem);
  if (!header?.[1]) return;
  const question = /。((?:则|求)(?:物体在)?前(\d+(?:\.\d+)?)s内(?:物体)?的位移.*)$/u.exec(stem);
  if (!question?.[1]) return;
  const stages = readStages(stem.slice(header[0].length,question.index),header[1]);
  if (!stages || stages.at(-1)?.end !== Number(question[2])) return;
  // 输入最多三位小数，先按毫秒和毫米每秒计算，再统一还原成米。
  let displacement = 0, distance = 0;
  const facts = stages.map(({start,end,velocity})=>{
    const area = (Math.round(end*1000)-Math.round(start*1000))*Math.round(velocity*1000);
    displacement += area;
    distance += Math.abs(area);
    return start+"–"+end+" s，速度 "+signed(velocity)+" m/s，位移 "+signed(area/1e6)+" m";
  });
  const values = [signed(displacement/1e6)+" m",distance/1e6+" m"];
  facts.push("全程位移 "+values[0]+"，路程 "+values[1]);
  const direct = /的位移为_{2,},(?:通过的)?路程为_{2,}。?$/u.test(question[1].replace(
    /\(两空均(?:须写出单位m|填写数值并带上单位),位移必须带正负号(?:,只填数值与单位,不写文字说明)?\)$/,
    "",
  ));
  const mismatches:string[] = [];
  if (direct && item.answer?.length === 2) {
    for (const [i,value] of values.entries()) {
      const answer = item.answer[i] ?? "";
      if (compareExplicitFill(answer,answer,"quantity") && !compareExplicitFill(answer,value,"quantity")) {
        mismatches.push("第 "+(i+1)+" 空按分段计算得 "+value);
      }
    }
  }
  return {source:"motion",title:"分段匀速运动验算",facts,...(mismatches.length > 0 && {discrepancy:mismatches.join("，")})};
}
