import { CHALLENGE_ACTIONS } from "./review-challenge-actions.ts";

const fixedAxis = "按固定对称轴两侧的端点和切点判断唯一交点";
const directFlux = "从两个已记录时刻的磁通量求平均感应电动势";
const oneSide = "用线框单边切割时的功率和速度区分恒阻力与电磁阻尼";

// 仅识别数值区间夹住固定对称轴、两端到轴距离不等的竖直平移题。
function verticalShift(s:string): boolean {
  if (!/抛物线|二次函数/u.test(s) || !/与x轴/u.test(s) || !/恰有一个(?:不同的?)?交点|不同的?交点恰有一个/u.test(s) ||
      /整数|自然数|再求|另求|面积|线段|不等式|动点|绝对值|最[大小]|反例|分段|至少|至多/u.test(s)) return false;
  const formula=/y=([+-]?(?:\d+(?:\.\d+)?)?)x\^2([+-](?:\d+(?:\.\d+)?)?)x[+-]([a-wz])(?=与|的|[,。])/u.exec(s);
  const span=/区间[[(](-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)[)\]]/u.exec(s) ??
    /区间(-?\d+(?:\.\d+)?)[<≤]x[<≤](-?\d+(?:\.\d+)?)(?=内|中|上|,)/u.exec(s.replace(/\\leq?(?:slant)?|<=/gu,"≤"));
  if (!formula || !span || s.match(/y=/gu)?.length!==1 || s.match(/区间/gu)?.length!==1) return false;
  const goal=/求(?:出)?(?:实数|参数)?([a-wz])的(?:全部|所有|可能|取值|范围|值)+/u.exec(s);
  if (!goal || goal[1]!==formula[3]) return false;
  const coefficient=(n:string)=>Number(/^[+-]?$/u.test(n)?n+"1":n);
  const axis=-coefficient(formula[2]!)/(2*coefficient(formula[1]!));
  const left=Number(span[1]),right=Number(span[2]);
  return [left,right,axis].every(Number.isFinite) && left<axis && axis<right &&
    Math.abs((axis-left)-(right-axis))>1e-10*(right-left);
}

// 从所求时段之前读取时刻，防止把问题本身的两个数误当成已有记录。
function measuredEndpoints(input:string): boolean {
  // 正方向约定中的时刻并非测量行，也不表示要求另答电流方向。
  const s=input.replace(/(?:取向)?以t=\d+(?:\.\d+)?s?时磁场穿过线圈的方向为正/gu,"");
  if (!/平均感应电动势/u.test(s) || !/磁通量/u.test(s) || !/线圈|线框/u.test(s) ||
      !/Wb|韦伯/u.test(s) || /毫秒|ms|μs|电流|热量|电荷|方向|最大|最小|绝对值|误差|补测|分别求|反求|次数/u.test(s)) return false;
  const text=s.replace(/\\sim|\\to|[~～至到]/gu,"~").replace(/\\(?=s)/gu,"");
  const ranges=[...text.matchAll(/(?:t=)?(\d+(?:\.\d+)?)s?~(?:t=)?(\d+(?:\.\d+)?)s(?:内|这段时间|时间段|这段|期间)/gu)];
  if (!ranges.length || ranges.length!==text.match(/~/gu)?.length ||
      ranges.length!==text.match(/平均感应电动势/gu)?.length) return false;
  const before=text.slice(0,ranges[0]!.index);
  const records=[...before.matchAll(/t=(\d+(?:\.\d+)?(?:[,、]\d+(?:\.\d+)?)*)(?:s|(?=时))/gu)];
  if (!records.length || records.length!==before.match(/t=/gu)?.length) return false;
  const times=records.flatMap(row=>row[1]!.split(/[,、]/u).map(Number));
  return times.length>=3 && times.every((t,i)=>Number.isFinite(t) && (!i || t>times[i-1]!)) &&
    ranges.every(range=>{
      const start=Number(range[1]),end=Number(range[2]);
      return start<end && times.includes(start) && times.includes(end);
    });
}

function singleEdgePower(s:string): boolean {
  return /矩形(?:导线框|线框)/u.test(s) && /磁场/u.test(s) && /匀速|恒定速度|恒速/u.test(s) &&
    /(?:只有|仅有|仅)[一1](?:条|侧)边|仅在.{0,12}边已进入.{0,12}边尚未进入/u.test(s) &&
    /总电阻/u.test(s) && /功率/u.test(s) && /速度|速率/u.test(s) && /记录|数据|测得/u.test(s) &&
    /(?:与速度无关|不随速度改变|恒定摩擦阻力)/u.test(s) && /电磁阻尼|感应电流发热/u.test(s) &&
    /判断|辨别|区分/u.test(s) && /解释/u.test(s) &&
    !/不匀速|变速|开关|对照|另测|补测|换电阻|改变电阻|调节|误差|精度|偏差|空载|固定损耗|固定功|异常|抄录|电机效率|外推/u.test(s);
}

export function structuredTask(s:string) {
  if (/依据上|共用|以下材料|上述材料|不要求|无需|不必/u.test(s)) return;
  if (verticalShift(s)) return fixedAxis;
  if (measuredEndpoints(s)) return directFlux;
  if (singleEdgePower(s)) return oneSide;
  return;
}

export function structuredRevision(route:string): string | undefined {
  if (route===fixedAxis) return CHALLENGE_ACTIONS.movingAxis;
  if (route===directFlux) return CHALLENGE_ACTIONS.sampleTime;
  if (route===oneSide) return CHALLENGE_ACTIONS.baseline;
  return;
}
