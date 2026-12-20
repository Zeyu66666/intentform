import { CHALLENGE_ACTIONS } from "./review-challenge-actions.ts";
import { stemReferencesFigure } from "./blueprint.ts";
import type { ReviewFinding, ReviewTask } from "./independent-review.ts";
import { hasSharedConditions } from "./review-shortcuts.ts";

// 只把带有明确单位和行列绑定的学生题面用于数值复核。无法解析时不猜测。
function plain(text: string): string {
  return text.normalize("NFKC").replace(/\\(?:mathrm|text)\s*\{([^{}]*)\}/gu,"$1")
    .replace(/\\Omega(?![a-zA-Z])/gu,"Ω").replace(/\\pm(?![a-zA-Z])/gu,"±")
    .replace(/\\(?:rm|quad|qquad)(?![a-zA-Z])|\\[ ,;!]|[$\s]/gu,"");
}

function route(s: string): ReviewFinding | undefined {
  if (!/导轨/u.test(s) || !/磁场|磁区/u.test(s)) return;
  const hint = /(?:导出|推导出?|求出?)(?:棒|金属棒|导体棒)?[^。;?!]{0,20}?(?:速率|速度)v?(?:与|和|随)(?:位移|距离)?x的?(?:关系|变化规律)/u.exec(s);
  if (!hint || /(?:无需|无须|不必|不要|禁止|不要求)(?:先)?$/u.test(s.slice(0,hint.index))) return;
  const rest = s.slice(hint.index + hint[0].length);
  if (!/临界[^。;?!]{0,24}(?:初速|速度)|(?:初速|速度)[^。;?!]{0,24}临界/u.test(rest) ||
      !/有限时间/u.test(rest) || !/分别|逐一/u.test(rest)) return;
  return {
    kind:"bypass",
    evidence:"前问指定求速度与位移关系，继而求临界值并逐项判断，已经提示了穿出条件的关键转化。有限时间可达性仍须证明。",
    correction:CHALLENGE_ACTIONS.rail,
  };
}

// 分问本身不代表降难。只识别同一经营情境中连续拆出的两个中间目标。
function marketRoute(s: string, action: string): ReviewFinding | undefined {
  if (!/销量|销售量|需求量/u.test(s) || !/售价|单价|定价/u.test(s) ||
      !/固定(?:升级)?费/u.test(s) || !/整数/u.test(s) ||
      /分(?:步|三问|问引导)|逐步建模|引导建模/u.test(action)) return;
  const parts=s.split(/\(([123])\)/u);
  if (parts.length!==7 || parts[1]!=="1" || parts[3]!=="2" || parts[5]!=="3") return;
  const first=parts[2]!,second=parts[4]!,last=parts[6]!;
  if (!/^(?:请)?(?:(?:根据|由|利用)记录)?求(?:出)?[^。;]{0,28}函数关系/u.test(first) ||
      !/^(?:请)?(?:写出|列出|建立|求出?)[^。;]{0,24}利润[^。;]{0,22}(?:约束|取值范围|定义域)/u.test(second) ||
      !/随(?:[A-Za-z]|(?:固定)?费用?)(?:的|取值)?变化/u.test(last) ||
      !/(?:求|确定|给出)(?:出|全部|所有)?最优(?:生产|经营|定价)?方案/u.test(last) ||
      /不要求|无须|无需|不必|不要|不得/u.test(first+second+last)) return;
  return {
    kind:"bypass",
    evidence:"前两问已指定先求函数关系，再列利润与约束，减少了末问自主建模的空间。整数最优和费用变化仍需分析。",
    correction:CHALLENGE_ACTIONS.market,
  };
}

function fmt(n: number): string {
  return String(Number(n.toPrecision(10)));
}

function sameSpeed(s: string): ReviewFinding | undefined {
  const claim = /[甲乙](?:[,、:]|认为)[^。;甲乙]{0,60}?(?:与|随)(?:回路|总)?(?:电阻R?|R)(几乎|基本|近似)?(?:无关|不变)/u.exec(s);
  if (!claim || /可随|允许随|随电阻改变|另有|系统误差|相对误差|误差.*最小|最小.*误差/u.test(s)) return;
  const errors = [...s.matchAll(/误差(?:不超过|至多|为|≤)?±?(\d+(?:\.\d+)?)W/gu)];
  if (errors.length !== 1 || s.match(/误差/gu)?.length !== 1) return;
  const limit = 2 * Number(errors[0]![1]);
  if (!Number.isFinite(limit)) return;
  const groups = [...s.matchAll(/R=(\d+(?:\.\d+)?)Ω时,?([^;。]+)/gu)];
  if (groups.length!==2 || !(Number(groups[0]![1])>0 && Number(groups[1]![1])>0) ||
      Number(groups[0]![1])===Number(groups[1]![1])) return;
  const read = (group: string) => {
    const result = new Map<number,number>();
    for (const entry of group.split(/[,、]/u)) {
      const m = /^v=(\d+(?:\.\d+)?)m\/s(?:得|时P=)(\d+(?:\.\d+)?)W$/u.exec(entry);
      if (!m || result.has(Number(m[1]))) return;
      result.set(Number(m[1]),Number(m[2]));
    }
    return result;
  };
  const left=read(groups[0]![2]!);
  if (!left) return;
  const second=groups[1]![2]!;
  const same=/^(?:以上|上述)两速度分别(?:得|为)(\d+(?:\.\d+)?)W[、,](\d+(?:\.\d+)?)W$/u.exec(second);
  const right=same && left.size===2
    ? new Map([...left.keys()].map((speed,i)=>[speed,Number(same[i+1])])) : read(second);
  if (!right) return;
  for (const [speed,x] of left) {
    const y=right.get(speed);
    if (y===undefined || !(speed>0 && x>0 && y>0) || ![speed,x,y].every(Number.isFinite)) continue;
    const gap = Math.abs(x-y);
    if (gap <= limit + 1e-10 * Math.max(x,y,1)) continue;
    const caveat = claim[1] ? "“近似无关”的容许差也需明确。" : "";
    return {
      kind:"bypass",
      evidence:"在 "+fmt(speed)+" m/s，两阻值读数差为 "+fmt(gap)+" W，大于两次误差之和 "+fmt(limit)+
        " W。若同速功率与电阻无关，仅这两条记录就能排除该解释。"+caveat,
      correction:CHALLENGE_ACTIONS.contrast,
    };
  }
  return;
}

function squareRatio(s: string): ReviewFinding | undefined {
  if (!/恒定(?:附加)?阻力矩|恒(?:定)?阻力/u.test(s) || !/附加功率/u.test(s)) return;
  if (/误差界|最小误差|误差上限|补测|保证区分|临界误差/u.test(s)) return;
  const rows = [...s.matchAll(/(v\(m\/s\)|P_?0\(W\)|P\(W\)):(\d+(?:\.\d+)?(?:[,、]\d+(?:\.\d+)?){2,})(?=[;。]|$)/gu)];
  if (rows.length !== 3) return;
  const values = new Map(rows.map(m=>[m[1]!.replace("_",""),m[2]!.split(/[,、]/u).map(Number)]));
  const v = values.get("v(m/s)"), off = values.get("P0(W)"), on = values.get("P(W)");
  if (!v || !off || !on || v.length!==off.length || v.length!==on.length ||
      v.some(x=>x<=0) || new Set(v).size!==v.length) return;
  const ratios = v.map((x,i)=>(on[i]!-off[i]!)/(x*x));
  const k = ratios[0]!;
  if (!(k>0) || ratios.some(x=>!Number.isFinite(x) || Math.abs(x-k)>1e-9*k)) return;
  return {
    kind:"bypass",
    evidence:"按读数中心值，"+v.length+" 组 (P−P₀)/v² 均为 "+fmt(k)+
      "，扣除空载即可看出平方关系。请检查是否仍须独立辨别模型或证明误差界。",
    correction:CHALLENGE_ACTIONS.baseline,
  };
}

// 只筛选读数中心值有明显捷径的题。两个倍数是提醒阈值，不代替误差分析或难度判定。
function powerTrend(s: string): ReviewFinding | undefined {
  if (!/匀速/u.test(s) || !/牵引/u.test(s) || !/阻力/u.test(s) || !/与速度成正比/u.test(s) ||
      !/与速度(?:的)?平方成正比/u.test(s) ||
      /不匀速|非匀速运动|变速运动|额外|附加|固定功|空载|总输入|效率|补测|保证区分|最小误差|误差界|证明|反例/u.test(s)) return;
  const rows = [...s.matchAll(/(?:^|[,:;。])v=(\d+(?:\.\d+)?)m\/s时P=(\d+(?:\.\d+)?)W(?=[,;。]|$)/gu)];
  if (rows.length < 3 || rows.length !== s.match(/v=/gu)?.length || rows.length !== s.match(/P=/gu)?.length) return;
  const v = rows.map(row => Number(row[1]));
  const p = rows.map(row => Number(row[2]));
  if (new Set(v).size !== v.length || [...v,...p].some(x=>!Number.isFinite(x) || x<=0)) return;
  const spread = (power: number) => {
    const values = p.map((watts,i) => watts/v[i]!**power);
    return Math.max(...values)/Math.min(...values);
  };
  const square = spread(2), cube = spread(3);
  if (!Number.isFinite(square) || !Number.isFinite(cube)) return;
  const [flat,other] = square < cube ? [square,cube] : [cube,square];
  if (flat > 1.1 || other < 2) return;
  const [one,two] = square < cube ? ["P/v²","P/v³"] : ["P/v³","P/v²"];
  return {
    kind:"bypass",
    evidence:"仅按 "+rows.length+" 组读数中心值，"+one+" 的最大值与最小值之比约 "+flat.toFixed(2)+
      "，"+two+" 约 "+other.toFixed(2)+"。直接比较比值就能看出趋势，请核对是否还需独立论证误差和边界。",
    correction:CHALLENGE_ACTIONS.baseline,
  };
}

export function challengeFindings(task: ReviewTask): readonly ReviewFinding[] {
  if (task.item.type!=="short" || task.target?.difficulty!=="advanced" || task.hasFigure ||
      task.item.image || hasSharedConditions(task) || stemReferencesFigure(task.item.title)) return [];
  const s = plain(task.item.title);
  const hint = route(s) ?? marketRoute(s,task.target.action);
  if (hint) return [hint];
  if (!/功率|损耗/u.test(s) || !/解释|模型/u.test(s) || !/判断|辨别|排除|比较/u.test(s)) return [];
  const result = sameSpeed(s) ?? squareRatio(s) ?? powerTrend(s);
  return result ? [result] : [];
}
