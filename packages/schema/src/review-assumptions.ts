import { CHALLENGE_ACTIONS } from "./review-challenge-actions.ts";
import { stemReferencesFigure } from "./blueprint.ts";
import type { ReviewFinding, ReviewTask } from "./independent-review.ts";
import { hasSharedConditions } from "./review-shortcuts.ts";

function compact(s: string): string {
  return s.normalize("NFKC").replace(/[−–]/gu,"-").replace(/[$\s]|\\[,;! ]/gu,"");
}

// 历史销售可能来自限产前。本地只能提示核对口径，不据此断言矛盾或自行推算需求。
function production(s: string): ReviewFinding | undefined {
  if (!/记录|实测|试销/u.test(s) || !/两种(?:生产)?方案|二选一/u.test(s) ||
      /不限产|产能不限|无产能限制|不受.{0,6}(?:产能|库存|供给)|限产前|(?:试销|记录|当时|历史)[^。;]{0,8}(?:供应|供货)充足|需求量|库存|外购|代工|可同时|合并产能/u.test(s)) return;
  const caps=[...s.matchAll(/(?:日(?:最[高大])?产能|每日最多生产)(?:为|是)?(\d+)件/gu)].map(m=>Number(m[1]));
  if (caps.length!==2 || !caps.every(Number.isSafeInteger)) return;
  const axes=/(?:每日|日)销量([a-zA-Z])\(件(?:,整数)?\)(?:与|和)售价([a-zA-Z])\(元(?:\/件)?\)/u.exec(s);
  const records=axes
    ? [...s.matchAll(/([a-zA-Z])=\d+(?:\.\d+)?时,?([a-zA-Z])=(\d+)(?=[,、;。]|$)/gu)]
      .filter(m=>m[1]===axes[2] && m[2]===axes[1]).map(m=>Number(m[3]))
    : [...s.matchAll(/售价(?:为)?\d+(?:\.\d+)?元时,?(?:每日|日)销量(?:为)?(\d+)件/gu)].map(m=>Number(m[1]));
  if (records.length<2 || !records.every(Number.isSafeInteger)) return;
  const peak=Math.max(...records), max=Math.max(...caps);
  if (peak<=max) return;
  return {
    kind:"uncertain",
    evidence:"记录中日销量达到 "+peak+" 件，高于两种方案中较大的日产能 "+max+" 件。记录是否来自供应不受限的阶段？",
    correction:CHALLENGE_ACTIONS.supply,
  };
}

function measuredPower(s:string): ReviewFinding | undefined {
  if (!/机械功率|轴功率/u.test(s) || !/控制(?:器|电路|系统)?功耗/u.test(s) ||
      !/测(?:量|得)?[^。;]{0,12}(?:机械功率|轴功率)/u.test(s) ||
      !/(?:除|计入|包括)(?:共同|同一|固定)?P_?0(?:外|以外)?/u.test(s) ||
      /(?:已|未|不|另行)(?:包含|计入|扣除|包括)|(?:机械功率|轴功率)[^。;]{0,16}(?:含|加上|包括|之和)|独立供电|由轴驱动|折算到/u.test(s)) return;
  return {
    kind:"uncertain",
    evidence:"题面测的是机械功率，却把控制功耗作为共同项。控制电路的耗电未必经过驱动轴。",
    correction:CHALLENGE_ACTIONS.meter,
  };
}

// 只看功率仪表所在的分句。速度计的相对误差或仪表分度值不能补足功率误差基准。
function powerPrecision(s:string): ReviewFinding | undefined {
  const text=s.replace(/\\pm(?![a-zA-Z])/gu,"±").replace(/\\%/gu,"%");
  if (!/辨别|区分|是否.{0,6}(?:改变|影响|排除)|判定|判断/u.test(text) ||
      !/误差/u.test(text) || /忽略功率.{0,6}误差|不考虑功率.{0,6}误差/u.test(text)) return;
  const instrument=/(?:功率计|功率表)(?:的)?(?:精度|准确度)等级(?:为|是|约为|:)?±?\d+(?:\.\d+)?%/u.exec(text);
  if (!instrument) return;
  const related=text.split(/[。;!?]|,(?=(?:速度|速率|计时|温度|电流表|电压表))/u)
    .filter(clause=>/功率计|功率表|功率(?:的)?(?:绝对|相对)?误差/u.test(clause));
  if (related.some(clause=>/量程|满度|满偏|示值的|读数的|真值的|相对(?:于)?(?:读数|示值|真值)|按(?:仪表)?(?:读数|示值|真值)|(?:误差|偏差).{0,12}\d(?:k|m)?W/u.test(clause))) return;
  return {kind:"uncertain",
    evidence:"功率计给出了百分数精度等级，但未识别到计算误差所用的基准。最小分度不能直接确定每个读数的误差上限",
    correction:CHALLENGE_ACTIONS.precision};
}

// 只核对已有参考解的记号。题面验算、独立作答和难度判断均不使用这里的数值。
function netProfit(s:string, solution:string): ReviewFinding | undefined {
  if (!/利润/u.test(s) || !/产量|生产/u.test(s) || !/固定(?:升级)?费/u.test(s)) return;
  const fee=/固定(?:升级)?费(?:用)?(?:为)?([a-zA-Z])元/u.exec(s);
  const text=compact(solution);
  const claim=/(?:扣费后|扣除(?:固定|升级)?费后)(?:日利润)?[a-zA-Z](?:_\{?[a-zA-Z]\}?)?=(\d+(?:\.\d+)?)-([a-zA-Z])(?=[,;。]|$)/u.exec(text);
  if (!fee || !claim || fee[1]!==claim[2] || /最优|最大|最高|最佳|至多|上界|当.{0,10}时/u.test(text.slice(0,claim.index))) return;
  return {
    kind:"uncertain",
    evidence:"解析中的扣费后利润 "+claim[1]+"−"+claim[2]+" 不含产量，且在证明最优之前给出。请核对这里是否仅指最大利润。",
    correction:CHALLENGE_ACTIONS.profit,
  };
}

export function assumptionFindings(task:ReviewTask): readonly ReviewFinding[] {
  if (task.target?.difficulty!=="advanced" || task.item.type!=="short" || task.hasFigure ||
      task.item.image || hasSharedConditions(task) || stemReferencesFigure(task.item.title)) return [];
  const text=compact(task.item.title);
  return [production(text), measuredPower(text), powerPrecision(text), netProfit(text,task.item.explanation ?? "")]
    .filter((f):f is ReviewFinding=>f!==undefined);
}
