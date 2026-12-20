import type { DifficultyLevel, FormBlueprint } from "@intentform/schema";

interface Target {
  readonly type: string;
  readonly number?: number;
  readonly knowledgePoint?: string;
  readonly difficulty?: DifficultyLevel;
  readonly action?: string;
  readonly material?: string | undefined;
  readonly rubric?: string | undefined;
}

const COMMON = "压轴简答各问只给目标，把解题路线留给学生。按学段内最短合法路径反查：若删关键条件、只试几个值或靠前问提示即能解决，须重设。给自主转化、论证与完备性实分。教师指定材料与逐题规格优先。";

// 仅从当前题的规格选择固定构造。自由文本、旧题、解答和审题反馈均不拼进系统消息。
function design(text: string, quadratic: boolean, alternate: boolean): string {
  if (/功率/u.test(text) && /速度|恒速|速率/u.test(text) &&
      /两种.{0,6}(?:解释|模型)|排除.{0,6}解释|辨模/u.test(text)) {
    return "辨模不能靠单一恒定比值或同速换阻即排除。给出有物理依据的竞争解释、控制量与误差界，逐组验算，限制外推。" +
      (alternate
        ? "可用两阻各两速，共用未知恒定功耗。甲另有感应损耗，乙另有各阻值下不同的恒阻力。按甲造数（两档速度成倍，固定功耗大于最大附加功率的一半），乙单组都能拟合。求让乙也能解释全部读数的最小误差界，须证可达。"
        : "可让恒阻力与电磁阻力各带未知固定功耗，均吻合两端精确校准。给一次有界误差实测排除其一，再求区间内所有保证能区分的补测速度。检查预测区间恰接触时。");
  }
  if (/导轨|金属棒|导体棒/u.test(text) && /临界|可达|穿出|越界/u.test(text)) {
    return "导轨棒不得先问速度与位移的关系或列候选值。可耦合有限时间穿出磁区与" +
      (alternate ? "指定电阻的热量上限，反求全部允许初速。" : "出射速度上限，反求可调外阻范围。") +
      "使不同约束各自决定一端。用电荷量与冲量，临界渐近可用剩余距离减半反证，禁用微积分。";
  }
  if (quadratic && /经营|利润|售价|定价/u.test(text) && /整数|整元/u.test(text)) {
    return "经营题必须从记录推得线性需求，建立二次利润。可用" +
      (alternate ? "跨门槛后整批折扣，设计两段各有可行内点，反求两段最优并列的折扣条件。" :
        "两种产能和单位成本，升级另付未知固定费。让一支受容量限制，另一支顶点落在两整数正中。求随费用变化的全部最优方案（含并列）。") +
      "不可退化为线性规划或只比端点。";
  }
  if (quadratic && /交点|不同实根/u.test(text) && /参数|取值范围/u.test(text)) {
    return "区间交点要让相切、两个端点与两根归属都影响答案。可用" +
      (alternate ? "一条直线绕区间内定点转动，与抛物线相交，" : "平移抛物线与共参水平线（可取 y=(x-m)² 与 y=4m，左端在−1与0之间，右端为正），") +
      "让一根越过同一端点两次或产生孤立解。按学段逐一代回分界，切点只数一次。";
  }
  return "";
}

export function advancedGuidance(
  blueprint: FormBlueprint | undefined, targets: readonly Target[], variant = 0,
): string {
  if (blueprint?.kind !== "quiz") return "";
  const rules = new Map<string, number[]>();
  let active = false;
  for (const item of targets) {
    if (item.type !== "short" || item.difficulty !== "advanced" ||
        item.number === undefined || !Number.isSafeInteger(item.number) || item.number <= 0) continue;
    active = true;
    const point = blueprint.knowledgePoints.find(p => p.id === item.knowledgePoint)?.name;
    const text = [point, item.action, item.material, item.rubric].join(" ");
    const quadratic = /二次函数|抛物线/u.test([blueprint.title, text].join(" "));
    const rule = design(text, quadratic, variant % 2 === 1);
    if (!rule) continue;
    const numbers = rules.get(rule) ?? [];
    numbers.push(item.number);
    rules.set(rule, numbers);
  }
  if (!active) return "";
  return "\n" + [COMMON + (rules.size ? "以下仅供自拟材料选用，不向学生提示构造。" : ""), ...Array.from(rules, ([rule, numbers]) =>
    "第" + numbers.join("、") + "题：" + rule)].join("\n");
}
