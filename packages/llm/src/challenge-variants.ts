import type { FormBlueprint } from "@intentform/schema";
import type { DesignTarget } from "./advanced-design.ts";

interface Design {
  readonly aim: string;
  readonly variants: readonly [string, string, string, string];
  readonly markers?: readonly [RegExp, RegExp, RegExp, RegExp];
}

// 仅分配论证任务，不给具体数据或结论。每组构造都须服从该题已确认的条件。
const designs = {
  fiveReadings: {
    aim:"保留五组记录，控制量不变，比较线性与平方阻力。写清功率口径、电磁制动贡献、精度、误差基准、重复次数和适用速度范围。不能靠单个比值。核验同一组参数与各条有效记录相容。",
    variants:[
      "可测含未知恒定损耗的总功率。两端读数两模型均能拟合，合用中间的带误差记录排除其一，证明结论唯一。",
      "可含未知恒定损耗。反求使另一模型也能解释全部读数的最小绝对误差限，同时给出下界与达到它的参数。",
      "可含未知恒定损耗，至多一组均值抄错。要求同时辨模、定位并确定错项的真值范围，排除其他解释。",
      "可设只有未知公共零点偏差和逐次有界读数误差。辨模并求公共偏差的完整范围，验证两端，不能把系统误差随次数缩小。"
    ],
    markers:[/两端读数|中间.{0,4}记录/u,/最小.{0,5}误差|误差.{0,5}最小/u,/抄错|抄录|异常组/u,/零点偏差|公共偏差/u],
  },
  fixedMotion: {
    aim:"保留导轨棒给定的恒力、摩擦、初速与指定速度。给出有限正时间可达的充要条件，用高中方法证明，不能只做力平衡。可自拟数据时取正初速、同向拉力。",
    variants:[
      "初速高于正的稳定速度，指定值恰为稳定速度。要求辨别它与任意邻近可达值的差别，解析可用速度差反复减半的时间下界。",
      "初速低于正的稳定速度，目标位于两者之间。要求给出到达时间的有限上界，并证明临界目标不能同样到达。",
      "恒力恰抵消滑动摩擦力，目标含零和一个较小正值。须区分任意接近静止和真正停下，并证明两种判断。",
      "恒力小于滑动摩擦力，研究到首次静止为止。要求判定能否有限时间停下，并说明临界情形为何改变结论。"
    ],
    markers:[/初速.{0,6}高于|速度差.{0,4}减半/u,/时间.{0,4}上界|最迟/u,/恰.{0,3}抵消|任意接近静止/u,/首次静止|停下前/u],
  },
  drag: {
    aim:"保留电磁制动与线性、平方两种阻力。可测含未知恒定损耗的总输入功率。明确控制量、误差基准和速度范围。不能靠单个比值判别。",
    variants:[
      "两端精确校准均相容，独立读数只支持一种。再以校准为准，求保证区分的全部补测速度，检查误差区间相切。",
      "两端校准，另给有界误差记录。要求判别并反求使另一模型也相容的最小误差，证明下界可达。",
      "可使至多一组记录超差。要求由全部记录同时确定模型和异常组，逐一排除其他解释。",
      "可给两档装置共用固定损耗，阻力系数各自未知。单档都无法区分，合用后排除一种并求损耗的最紧范围，证明两端可达。"
    ],
    markers:[/补测|保证区分/u,/最小.{0,6}误差|误差.{0,4}最小/u,/异常组|超差|异常记录|抄录/u,/两档|各档/u],
  },
  power: {
    aim:"电磁实验注明总表测量对象、控制量和误差。两种解释都能拟合初始记录，不能凭比值或同速换阻定论。",
    variants:[
      "可让恒阻力和电磁阻力分别带未知固定功耗，用独立读数辨模并反求保证区分的补测范围。",
      "可让两档各有不同阻力系数但共用固定功耗。单档均可拟合，用跨档约束求另一解释容许的最小误差并证可达。",
      "可用三种速度和一次未知的恒定仪表偏差，辨别两种损耗规律，证明结论对哪些偏差仍成立。",
      "可给带有界误差的独立记录，至多一次抄录出错。联合辨模、定位错项、求其真值的完整范围并验证可达。"
    ],
    markers:[/补测|保证区分/u,/最小.{0,6}误差|两档|两种电阻/u,/仪表偏差|零点偏差/u,/抄录|超差|异常记录/u],
  },
  speed: {
    aim:"保留导轨棒、恒力、摩擦和目标速度。须证明有限正时间可达性，区分初值、稳定值和实际可达值，用高中方法。",
    variants:[
      "可求全部可达速度，设初速非零且偏离平衡。解析用速度差减半的时间下界验证极限。",
      "可反求使给定速度可达的全部外力，让等号情形改变结果，验证充分性。",
      "可给两个不同的初速，求两次都能达到的目标范围，检查初速与平衡速度的相对位置。",
      "可让滑动摩擦力在已知区间内取任一恒值。反求保证达到目标速度的全部拉力，证明最不利情形也可达。"
    ],
    markers:[/全部.{0,5}速度|目标速度|可达.{0,5}范围/u,/外力.{0,6}范围|恒力.{0,6}取值/u,/两次|两个初速/u,/摩擦.{0,8}区间|最不利/u],
  },
  rail: {
    aim:"导轨棒须判断有限时间可达性，不先问速度与位移的关系。解析可用电荷量与冲量、剩余距离减半，不用微积分。",
    variants:[
      "可让穿出磁区与出射速度上限各决定一端，反求外阻范围。",
      "可耦合穿出磁区和电阻热量上限，反求全部允许初速，区别两端能否取等。",
      "可用双棒相对运动，判断给定初速下哪些初始间距会碰撞，证明临界距离的结论。",
      "可设换阻位置有误差，穿出与换阻后的限热分别决定一端。求保证达标的全部设置，辨别误差有无最大值。"
    ],
    markers:[/外阻|电阻.{0,6}范围/u,/热量|产热|发热|焦耳热/u,/双棒|两根|相碰|碰撞/u,/换阻|换接|触发位置/u],
  },
  market: {
    aim:"由供货充足时的记录推线性需求。明确是否满足全部需求，须用二次利润和整数限制。只问全部最优安排与证明，检查并列。",
    variants:[
      "可比较两种产能与单位成本，升级另收未知固定费。让一支受产能约束，另一支顶点落在两整数正中，费用能改变选择。",
      "可设整批折扣门槛，使两段都有可行内点，求导致不同安排并列最优的折扣条件。",
      "可给两种需求情形，事前统一定价。使两条利润曲线在可行区内交叉，求最坏情形下的最优整数定价。",
      "可按整箱备货，滞销品按低于进价的残值回收。需同时确定售价与订货量，证明没有遗漏箱数跳变处的最优方案。"
    ],
    markers:[/升级|固定费|两种产能/u,/折扣|整批/u,/最坏|保底|两种需求/u,/整箱|残值/u],
  },
  roots: {
    aim:"让相切、两端和两根归属都影响交点个数。代回每个分界，切点只数一次，不替学生划分区间。",
    variants:[
      "可让对称轴和水平线高度同参变化，使一根折返越过端点两次。",
      "可令抛物线的一次项系数变化，恒过一个定点，使两次相切均在区间内部，产生孤立解。",
      "可让两根间距与中点同时变化，使一根在另一根入区间前先离开，解集不连通。",
      "可让二次项与一次项的系数都随参数变化。限定参数使二次项不为零，检查相切时的孤立解与端点开闭。"
    ],
    markers:[/水平线|水平直线/u,/定点|一次项系数/u,/间距|中点/u,/二次项|开口大小/u],
  },
  general: {
    aim:"紧扣本单元，结论须有可核查的依据。",
    variants:[
      "可设置两条分别不足的条件，合用后才能确定结论，要求说明排除了哪些可能。",
      "可让一个看似充足的理由在边界失效，要求独立修正结论并验证适用范围。",
      "可设置各有证据的竞争方案，让学生提出判据，解释另一方案何时失效。",
      "可从一组结果反推未知条件，要求证明唯一，或给出两个都满足全部记录的不同构造。"
    ],
  },
} as const satisfies Record<string,Design>;

function choose(bp: FormBlueprint, item: DesignTarget, major:number): Design {
  const point=bp.knowledgePoints.find(k=>k.id===item.knowledgePoint)?.name;
  // 考点名可表明学科，但不能单凭“导轨临界运动”等名称替教师补出具体装置与设问。
  const task=[item.action,item.material,item.rubric].join(" ");
  const text=major>=22 ? task : [point,task].join(" ");
  const course=[bp.title,bp.styleNotes,point,task].join(" ");
  const induction=/电磁|感应电|磁场|安培力|磁通量|楞次|法拉第/u.test(course) &&
    !/(?:无|忽略|不(?:涉及|含|考查|考虑|设))(?:匀强)?磁场|(?:非|不(?:涉及|考查|用))电磁感应/u.test(course);
  if (induction && /功率/u.test(text) && /速度|速率|恒速/u.test(text) && /判断|判定|辨别|区分|比较|辨模|排除|还是/u.test(text)) {
    if (/阻力|制动力/u.test(text) && /(?:线性型?|一次方?|正比).{0,12}平方|平方.{0,12}(?:线性型?|一次方?)/u.test(text)) {
      if (major>=22 && /(?<![\d十百千万])(?:五|5)\s*组/u.test(text) &&
        /(?:保持|相同|同一|不变).{0,8}控制量|控制量.{0,6}(?:相同|不变)/u.test(text) &&
        !/改变控制量|控制量不同|不同的?控制量|两档|两种装置/u.test(text)) return designs.fiveReadings;
      return designs.drag;
    }
    if (/两种.{0,6}(?:解释|模型)|排除.{0,6}解释|辨模/u.test(text)) return designs.power;
  }
  if (induction && /导轨|金属棒|导体棒/u.test(text) && /临界|可达|穿出|越界/u.test(text)) {
    if (/摩擦/u.test(text) && /外力|恒力/u.test(text) && /指定速度|目标速度/u.test(text)) {
      if (major>=22 && /初速(?:度)?(?:为|等于|=)\s*(?:零|0(?![\d.]))|由静止|从静止/u.test(text)) return designs.general;
      if (major>=22 && /恒力|恒定.{0,3}力/u.test(text) && /初速/u.test(text) &&
        /给定|给出|已知/u.test(text) && !/拉力范围|外力范围|反求|可调|两次|变力/u.test(text)) return designs.fixedMotion;
      return designs.speed;
    }
    if (!/电容|交流电|自感|摩擦|外力/u.test(text)) return designs.rail;
  }
  if (/二次函数|抛物线/u.test([bp.title,text].join(" "))) {
    if (/经营|利润|售价|定价/u.test(text) && /整数|整元/u.test(text) && /记录|需求|销量|售价|销售量|一次函数|线性/u.test(text)) return designs.market;
    if (/交点|不同实根/u.test(text) && /参数|取值范围/u.test(text) && /区间|线段|端点|截取|有限范围/u.test(text)) return designs.roots;
  }
  return designs.general;
}

function usable(item: DesignTarget): item is DesignTarget & {readonly number:number} {
  return item.type==="short" && item.difficulty==="advanced" && item.number!==undefined &&
    Number.isSafeInteger(item.number) && item.number>0;
}

/** 仅覆盖已有专项构造与验算规则的压轴。未匹配时用完整提示，不由自由文本生成系统消息。 */
export function proofChecks(bp: FormBlueprint, item: DesignTarget, major:number): string {
  if (major<22 || bp.kind!=="quiz" || !usable(item)) return "";
  const design=choose(bp,item,major);
  if (design===designs.general) return "";
  const common="只给现象、约束和目标，不点名定律、分界或中间步骤。用学生可见信息验算，直接套公式或常规两步能解则改题。只给一种解法，保留必要推导、结论与所有等号情形。";
  if (design===designs.market) return common+"核对各段的可行整数、单位、取整、跳变点和并列最优。";
  if (design===designs.roots) return common+"逐一代回分界和相切点，核对区间内不同根的个数和端点开闭。";
  if (design===designs.power || design===designs.drag || design===designs.fiveReadings)
    return common+"明确控制量、精度与误差基准。须有独立证据排除另一解释，不规定计算比值。逐组核算，限制外推。";
  return common+"明确闭合路径、总电阻、磁场与运动方向。逐段查变号和停顿，不能仅凭力平衡判断可达，禁用超纲微积分。";
}

export function challengeVariants(bp: FormBlueprint, targets: readonly DesignTarget[], variant: number, major:number): string {
  const active=targets.filter(usable);
  if (!active.length) return "";
  // 同类压轴按全卷题号分派。同题重试、单批、整卷及漏题补齐不因切批顺序改变。
  const earlier=(bp.items ?? targets).filter(usable).map(t=>({number:t.number,design:choose(bp,t,major)}));
  const rules=new Map<string,number[]>();
  for (const item of active) {
    const design=choose(bp,item,major);
    const offset=earlier.filter(e=>e.number<item.number && e.design===design).length;
    const seed=Number.isSafeInteger(variant) && variant>=0 ? variant : 0;
    const count=major>=21 ? design.variants.length : 3;
    let index=(offset+seed)%count;
    const previous=item.previousItem?.title;
    if (previous && design.markers?.[index]?.test(previous)) index=(index+1)%count;
    const rule=design.aim+design.variants[index]!;
    const numbers=rules.get(rule) ?? [];
    numbers.push(item.number);
    rules.set(rule,numbers);
  }
  return "\n压轴只问目标，把解题路线留给学生。按学段内最短解反查，若试几个值、删关键条件或读前问即可作答，重设条件。给自主转化与完备性实分。以下仅供自拟材料，冲突时服从教师要求与逐题规格，勿向学生透露。"+
    [...rules].map(([rule,numbers])=>"\n第"+numbers.join("、")+"题："+rule).join("");
}
