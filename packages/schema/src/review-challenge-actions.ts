// 教师点击按建议换题时只允许精确匹配本地固定动作。不得拼接证据、题面、解析或模型补充文字。
export const CHALLENGE_ACTIONS = {
  charge:"保留指定的物理量，可改用部分有效面积或跨段取样，明确求净电荷量还是双向电荷量大小之和。",
  movingAxis:"保留区间内唯一交点的要求，可让对称轴随参数移动，核对相切和端点是否计入。",
  sampleTime:"可把取样时刻放在记录之间，写清各段变化规律，使学生需要先推算端点磁通量。",
  market:"保留记录、成本和可行条件，只问随费用变化的全部最优方案与证明，把建模步骤留给学生。",
  rail:"保留回路和边界，只问全部允许范围及端点能否达到，让学生自主建立运动关系。",
  contrast:"让两种解释都能通过单组数据，明确共同参数和误差界，要求用跨组证据作判断。",
  baseline:"用两种均能拟合初始记录的模型，另给独立证据，要求检验误差范围或设计区分实验。",
  supply:"注明试销时的供应条件，区分市场需求和实际销量，并说明本期是否必须满足全部需求。",
  meter:"明确仪表测量范围和固定损耗的来源。若计入控制用电，应说明总输入功率如何测得及传动效率假设。",
  precision:"明确功率计误差按读数还是真值计算，若按满量程计算须给量程，或直接给出每次测量的绝对误差上限。",
  profit:"先把利润写成产量与费用的函数，求出可行最优产量后再写最大利润，并检查并列解。",
} as const;

const bypass = [CHALLENGE_ACTIONS.market,CHALLENGE_ACTIONS.rail,CHALLENGE_ACTIONS.contrast,CHALLENGE_ACTIONS.baseline];
const uncertain = [CHALLENGE_ACTIONS.supply,CHALLENGE_ACTIONS.meter,CHALLENGE_ACTIONS.profit,CHALLENGE_ACTIONS.precision];
const repeated = [CHALLENGE_ACTIONS.charge,CHALLENGE_ACTIONS.movingAxis,CHALLENGE_ACTIONS.sampleTime,CHALLENGE_ACTIONS.baseline];

export function fixedChallengeRevision(issue: {
  readonly kind: string;
  readonly correction: string;
}): string | undefined {
  const choices = issue.kind === "bypass" ? bypass : issue.kind === "uncertain" ? uncertain :
    issue.kind === "repeat" ? repeated : [];
  return choices.find(action=>action===issue.correction)?.replace(/。$/u,"");
}
