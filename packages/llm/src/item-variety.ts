import { LIMITS, type BlueprintItemSpec, type FormBlueprint } from "@intentform/schema";
import type { DesignTarget } from "./advanced-design.ts";

type Choices = readonly [string,string,string,string];
interface Focus {
  readonly options: Choices;
  readonly family: string;
}

// 提示基于该题的目标，而不是整门课的关键词。不得更改教师指定的题型、材料、动作或难度。
const choices = {
  fluxChange:["比较匀强场内平移与转动后的磁通量","绕平行磁场的轴转动，核对有效面积是否改变","可让线圈只移出部分磁区，按剩余面积算磁通量","保持线圈不动，选定正方向后判断外场反向对磁通量的影响"],
  direction:["明确观察面，由外场增强判断电流方向","可从线圈另一侧观察，依据外场减弱判向","给定线圈绕向，判断磁通增加时某段导线中电流的方向","可让向纸内的磁场逐渐减弱，分清感应场和电流方向"],
  rate:["用非零初场，区分磁通量变化与变化率","可给毫秒计时，区分单匝变化率与总电动势","可让磁场均匀过零，注明正方向，核对电动势方向","可从两个非零时刻的读数求变化率，区分时刻与时长"],
  terminal:["区分棒的电动势与有内阻时的路端电压","可令内外电阻相等，核对分压和电流","可给串联外阻，分清整段路端电压与局部电压","改变切割方向，对照电流方向与端电压极性"],
  heat:["主问指定电阻的分段热量分配，不额外设净电荷空","区分内外电阻发热及总热量","用不等时段检验平均电流能否直接算热量","可让两段电流反向，区分热量叠加与电荷抵消"],
  charge:["可用部分有效面积，明确电荷量按方向抵消还是逐段取大小","可让计量时段跨过转折但不覆盖全程","可在两个阶段之间改变回路电阻，写清切换瞬间","可在磁场方向反转时考查符号，明确正方向"],
  axis:["对照顶点横坐标的正负号","可把横向平移量写成分数，干扰项区分横纵坐标","可用顶点在纵轴上的情形，区分轴与点","可令开口向下，区分对称轴与开口方向"],
  point:["可选纵轴截距与易混坐标对照","可用对称点成对检验，防止两个选项都对","可用函数零点，区分横坐标和交点","可给同横坐标的不同候选点，用函数值区分"],
  square:["首错可在提出二次项系数","首错可在补常数时漏乘外系数","首错可在完全平方的符号","首错可在移项还原时改变了常数项的符号"],
  count:["让一根落在不计入的端点","让切点落在区间内，区分重根与点数","让两根分居区间两侧，不能只看判别式","可让两根恰为一开一闭的端点，区分可见点与全部解"],
  extreme:["让顶点在区间外，检查单调方向","让两端关于轴对称，区分最值与取得位置","让顶点偏离区间中点，需比较端点而非直接取顶点","可让顶点恰在区间一端，区分顶点值与另一端函数值"],
  gap:["让零点关于已知轴对称，仍须用已知点定系数","让对称轴含待定系数，用点和根距联合筛选","给开口方向，用根距排除不合要求的分支","可给两根在纵轴同侧，用根的位置消去多解"],
  flux:["可让线圈平面平行磁场","可给法线夹角并选特殊角","可让磁场只覆盖已知部分面积","可给线圈平面与磁场的角度，区分它与法线夹角"],
  lenz:["用外场增强","用外场减弱，区分场方向与变化方向","可用磁场区域移出线圈，明确观察方向","可对照方向相反、强弱变化趋势也相反的两个外场"],
  magnet:["首错可在原磁通变化","首错可在观察面改变后的电流方向","首错可在磁体所受力的方向","首错可把阻碍磁通量变化理解为完全抵消变化"],
  emf:["跨转折，磁通有增有减","取样起止至少一个在段内，需插值","可有恒定段，区分全时长与有效变化时长","可让两端磁通量大小相同、方向相反，明确正方向"],
  circuit:["用内外电阻和运动方向判断回路电流","区分支路与干路电流，明确电流方向的参照点","可给两个反向电动势，判断合电动势与电流方向","可给端电压，结合内外电阻和运动方向核对电流"],
  heatRatio:["分时比较同一电阻发热，防止时间被约掉","可设中途换挡，区分总电流与支路电流","可比较不同阶段两只电阻的发热，需保留电阻分配","可在不同时段改变接线，比较指定电阻而非整个回路的热量"],
  compare:["对照两个仅一处条件不同的情形","用容易误读的条件设计干扰项","用边界实例检验概念的适用条件","用同一结论的不同理由检验判断依据"],
  data:["区分直接给出的量与需要换算的量","可从多条记录提取一个必要条件","可由结果反推一个条件，核对唯一性","可从同一材料中筛出能确定答案的最少信息"],
  argument:["由多条信息合用确定结论","检验一个有迷惑性的解释","考查结论适用的条件","从结论反推必要条件并举例验证"],
} as const satisfies Record<string,Choices>;

function focus(spec: BlueprintItemSpec, title:string, major:number): Focus | undefined {
  const {action:a,material}=spec;
  const text=a+" "+(material??"");
  const group=(key:keyof typeof choices, family:string=key): Focus=>({options:choices[key],family});
  if (spec.type==="short" && spec.difficulty==="advanced") return;
  if (/磁场|磁感应强度|磁通量/u.test(text) && /两段|分段|各段|逐段/u.test(text)) {
    if (/焦耳热|发热量/u.test(a)) return group("heat","分段电磁");
    if (/电荷量/u.test(a)) return group("charge","分段电磁");
    if (/平均感应电动势/u.test(a)) return group("emf");
  }
  if (major>=22) {
    if (/切割|导体棒|金属棒/u.test(text) && /路端电压|端电压/u.test(a) && /电流/u.test(a)) return group("terminal");
    if (/感应电动势/u.test(a) && /匝数/u.test(text) && /变化率|均匀变化|均匀减小|均匀增大/u.test(text)) return group("rate");
    if (/感应电流.{0,4}方向/u.test(a) && /楞次|磁通量/u.test(a) && !/磁铁|磁体/u.test(text)) return group("direction");
    if (/线圈|线框/u.test(text) && /磁通量/u.test(a) && /平移|转动|移出|移入/u.test(a)) return group("fluxChange");
  }
  if (/对称轴/u.test(a) && /顶点式/u.test(text)) return group("axis");
  if (/图[像象]|抛物线/u.test(a) && /经过.{0,5}点/u.test(a)) return group("point");
  if (/配方/u.test(text) && /错/u.test(a)) return group("square");
  if (/零点|两根/u.test(a) && /距离|根距/u.test(a) && /已知点/u.test(text) && /二次函数|抛物线/u.test(title+text)) return group("gap");
  if (/交点/u.test(a) && /个数|交点数/u.test(a) && /抛物线|二次函数/u.test(text) && /区间/u.test(text)) return group("count");
  if (/区间/u.test(text) && /最值|最大值|最小值/u.test(a) && /顶点|二次函数|抛物线/u.test(title+text)) return group("extreme");
  if (/磁通量大小/u.test(a) && /线圈|线框/u.test(text)) return group("flux");
  if (/磁铁|磁体/u.test(text) && /推理|解释/u.test(a) && /错误|首错/u.test(a)) return group("magnet");
  if (/感应磁场方向/u.test(a)) return group("lenz");
  if (/运动方向/u.test(a) && /电流/u.test(a) && /回路/u.test(a) && /电磁|感应/u.test(title+text)) return group("circuit");
  if (/焦耳热.{0,4}比/u.test(a) && /电阻/u.test(a) && /分段|时间变化/u.test(text)) return group("heatRatio");
  return;
}

function groupKey(spec: BlueprintItemSpec): string {
  return [spec.knowledgePoint,spec.type,spec.difficulty].join("/");
}

function generic(spec: BlueprintItemSpec): Choices {
  if (spec.type==="short") return choices.argument;
  return spec.type==="single" || spec.type==="multi" ? choices.compare : choices.data;
}

/** 整卷一次排定，实际请求只带本批题号和预定义短句。没有可靠题位时不借用其他题的规格。 */
export function itemVariety(bp: FormBlueprint, targets: readonly DesignTarget[], variant: number, requirement="", major=21): string {
  if (bp.kind!=="quiz" || !bp.items?.length) return "";
  const practice=practiceScope(bp,requirement,major);
  if (practice.all) return "";
  const ordered=[...bp.items].sort((a,b)=>a.number-b.number);
  const active=new Map(targets.filter(t=>t.number!==undefined && t.action).map(t=>[t.number,t]));
  const records=ordered.filter(s=>s.type!=="short" || s.difficulty!=="advanced")
    .map(spec=>({spec,focus:focus(spec,bp.title,major),key:groupKey(spec),action:spec.action.replace(/[\s\d.。]/gu,"")}));
  const grouped=new Map<string,number[]>();
  const seed=Number.isSafeInteger(variant) && variant>=0 ? variant : 0;
  for(const record of records) {
    const {spec,focus:f}=record;
    const target=active.get(spec.number);
    if (!target || practice.includes(spec.number) || target.action!==spec.action || target.type!==spec.type ||
        target.knowledgePoint!==spec.knowledgePoint || target.difficulty!==spec.difficulty) continue;
    const options=f?.options??generic(spec);
    // 不同考点若都退回通用考法，也按同一组候选错开。偏移取全卷顺序，分批和补题保持一致。
    const peers=records.filter(r=>f ? r.focus?.family===f.family :
      major>=22 ? !r.focus && generic(r.spec)===options :
      r.key===record.key || (record.action && r.action===record.action));
    if (major<22 && !f && peers.length<2 && seed===0 && spec.difficulty!=="advanced") continue;
    const offset=peers.filter(r=>r.spec.number<spec.number && r.focus?.options===f?.options).length;
    const cue=options[(offset+seed)%options.length]!;
    const numbers=grouped.get(cue)??[];
    numbers.push(spec.number);
    grouped.set(cue,numbers);
  }
  if (!grouped.size) return "";
  return "\n同卷避重。仅在符合教师要求、题型、难度和逐题规格时选用，不向学生明示。"+
    [...grouped].map(([cue,ns])=>"第"+ns.join("、")+"题可选："+cue+"。").join("");
}

export function repeatedPractice(bp: FormBlueprint | undefined, requirement:string): boolean {
  if (bp && bp.kind!=="quiz") return false;
  return [bp?.styleNotes,requirement].some(part=>part?.split(/[，。！,；;\n]/u).some(clause=>{
    if (/(?:避免|不(?:要|得|可|能|用|做|安排|需要)|禁止|无须|无需|拒绝)/u.test(clause)) return false;
    return /(?:^|安排|需要|要求|专门|进行|保留|仅做|为|做|请)(?:同一(?:题型|方法|解法)的?)?(?:重复训练|反复练习|同构训练)|(?:只换|仅换|只改)(?:数字|数值|数据)(?:即可|就行|[！!\s]|$)/u.test(clause.trim());
  }));
}

function ordinal(text:string): number {
  if (/^\d+$/u.test(text)) return Number(text);
  const digits="〇一二三四五六七八九";
  const parts=text.replace("两","二").split("十");
  if (parts.length===1) return parts[0]?.length===1 ? digits.indexOf(parts[0]) : NaN;
  if (parts.length!==2 || parts.some(p=>p.length>1)) return NaN;
  return (parts[0] ? digits.indexOf(parts[0]) : 1)*10+(parts[1] ? digits.indexOf(parts[1]) : 0);
}

/** v21 及以前保留整卷开关。新版本只豁免教师明确指定的题号，范围始终受蓝图约束。 */
export function practiceScope(bp:FormBlueprint|undefined,requirement:string,major=22) {
  const selected=new Set<number>();
  const limit=Math.min(bp?.totalCount??LIMITS.fieldsMax,LIMITS.fieldsMax);
  const add=(from:number,to:number)=>{
    if (from>=1 && from<=to && to<=limit) for(let n=from;n<=to;n++) selected.add(n);
  };
  let all=major===21 && repeatedPractice(bp,requirement);
  if (major>=22 && (!bp || bp.kind==="quiz")) {
    for(const raw of [bp?.styleNotes??"",requirement]) {
      const text=raw.normalize("NFKC").replace(/[ \t]/gu,"").replace(/(?<=\d),(?=\d)/gu,"、")
        .replace(/(第[\d一二两三四五六七八九十、至-]+题),(?=(?:请)?(?:只换|仅换|只改|重复训练|反复练习|同构训练))/gu,"$1");
      for(const clause of text.split(/[,。!;！；\n]/u)) {
        if (/避免|禁止|无需|无须|拒绝|防止|并非|切勿|不(?:要|得|可|能|用|做|安排|需要|希望|想|应|允许|是|必|只|仅)/u.test(clause)) continue;
        if (!repeatedPractice(undefined,clause) &&
            !/(?:题|按|沿用|采用|用)(?:(?:同一|相同的?)(?:题型|方法|解法)的?)?(?:进行|做)?(?:重复训练|反复练习|同构训练)/u.test(clause)) continue;
        const sequence=clause.replace(/[一二两三四五六七八九十]+(?=[道题、和与及到至~—-])/gu,s=>String(ordinal(s)));
        const first=/前(\d+)道?题/u.exec(sequence);
        if (first) add(1,Number(first[1]));
        const groups=sequence.matchAll(/第(\d+(?:(?:题?[、和与及到至~—-]第?)\d+)*)题/gu);
        for(const [,group] of groups) {
          for(const part of group!.replace(/[第题]/gu,"").split(/[、和与及]/u)) {
            const [start,end=start,extra]=part.split(/[到至~—-]/u);
            if (extra===undefined) add(Number(start),Number(end));
          }
        }
        if (first || /第.*题|前.{1,6}题/u.test(sequence)) continue;
        const types=[["单选题","single"],["多选题","multi"],["填空题","fill"],["简答题","short"]] as const;
        const match=types.filter(([label])=>clause.includes(label));
        if (match.length && bp?.items?.length) {
          for(const spec of bp.items) if (match.some(([,type])=>type===spec.type)) add(spec.number,spec.number);
        } else all=true;
      }
    }
  }
  return {all,any:all||selected.size>0,includes:(n?:number)=>all||(n!==undefined&&selected.has(n))};
}
