import type { DifficultyLevel, FormBlueprint } from "@intentform/schema";
import { challengeVariants } from "./challenge-variants.ts";

export interface DesignTarget {
  readonly type: string;
  readonly number?: number;
  readonly knowledgePoint?: string;
  readonly difficulty?: DifficultyLevel;
  readonly action?: string;
  readonly previousItem?: {readonly title: string};
  readonly material?: string | undefined;
  readonly rubric?: string | undefined;
}

// 仅在“压轴简答”上增加一条共享规则，同类题按题号合并，限制提示长度。
const COMMON = "压轴简答各问只给目标，把解题路线留给学生。按学段内最短合法路径反查：若删关键条件、只试几个值或靠前问提示即能解决，须重设。给自主转化、论证与完备性实分。教师指定材料与逐题规格优先。";

// 仅从当前题的规格选择固定构造。自由文本、旧题、解答和审题反馈均不拼进系统消息。
// v17 固定为已归档的匹配逻辑。v18 增加课程范围和旧题结构筛选。
function design(text: string, quadratic: boolean, alternate: boolean, course?: string, major = 17): string {
  const induction = course === undefined || (/电磁|感应电|感应力|磁场|安培力|磁通量|楞次|法拉第/u.test(course) &&
    !/(?:无|忽略|不(?:涉及|含|考查|考虑|设))(?:匀强)?磁场|不(?:涉及|考查|用)电磁感应/u.test(course));
  if (major >= 19 && induction && /功率/u.test(text) && /速度|速率/u.test(text) && /阻力|制动力/u.test(text) &&
      /(?:线性型?|一次方?|正比).{0,12}平方|平方.{0,12}(?:线性型?|一次方?)/u.test(text) &&
      /辨别|区分|判断|判定|比较|辨模|还是/u.test(text)) {
    return "保留线性与平方两种阻力，把实验放在电磁制动情境。明确功率计测量对象、精度基准与适用范围。" +
      "不能凭两行读数或一个比值就定论。可测含未知固定损耗的总输入功率，两端校准均容许两模型，" +
      (alternate ? "要求反求兼容全部读数的最小误差并验证可取。" :
        "让中间读数带误差，要求证明哪些补测速度能保证区分，核验区间相切的边界。");
  }
  if (induction && /功率/u.test(text) && /速度|恒速|速率/u.test(text) &&
      /两种.{0,6}(?:解释|模型)|排除.{0,6}解释|辨模/u.test(text)) {
    if (course !== undefined) return "辨模不能靠同速换阻或单一比值即排除。给线速度，测含恒定辅助功耗的总电功率，说明其他损耗和误差，逐组核验，限制外推。" +
      (alternate
        ? "可用两阻各两速，甲另有感应损耗，乙另有分档恒阻力。按甲造数，两速成倍，固定功耗超过最大附加功率的一半。乙每档可拟合，求共用固定功耗时乙的最小误差界并证可达。"
        : "可让恒阻力与电磁阻力各带未知固定功耗，均吻合两端精确校准。给一次带误差实测排除其一，求所有保证能区分的补测速度，检查预测区间恰接触时。");
    return "辨模不能靠单一恒定比值或同速换阻即排除。给出有物理依据的竞争解释、控制量与误差界，逐组验算，限制外推。" +
      (alternate
        ? "可用两阻各两速，共用未知恒定功耗。甲另有感应损耗，乙另有各阻值下不同的恒阻力。按甲造数（两档速度成倍，固定功耗大于最大附加功率的一半），乙单组都能拟合。求让乙也能解释全部读数的最小误差界，须证可达。"
        : "可让恒阻力与电磁阻力各带未知固定功耗，均吻合两端精确校准。给一次有界误差实测排除其一，再求区间内所有保证能区分的补测速度。检查预测区间恰接触时。");
  }
  if (induction && /导轨|金属棒|导体棒/u.test(text) && /临界|可达|穿出|越界/u.test(text)) {
    if (major >= 19 && /摩擦/u.test(text) && /外力|恒力/u.test(text) && /指定速度|目标速度/u.test(text)) {
      return "保留外力、摩擦与速度目标。要求给出有限时间可达的全部目标及证明，区分稳定值与可达值。" +
        "可用速度差减半所需时间的下界，不用微积分。给等号和完备性论证实分，分别写明分值。";
    }
    return "导轨棒不得先问速度与位移的关系或列候选值。可耦合有限时间穿出磁区与" +
      (alternate ? "指定电阻的热量上限，反求全部允许初速。" : "出射速度上限，反求可调外阻范围。") +
      "使不同约束各自决定一端。用电荷量与冲量，临界渐近可用剩余距离减半反证，禁用微积分。";
  }
  if (quadratic && /经营|利润|售价|定价/u.test(text) && /整数|整元/u.test(text)) {
    if (course !== undefined && !/记录|需求|销量|售价|销售量|一次函数|线性/u.test(text)) return "";
    if (course !== undefined) return "从供应充足的记录推线性需求。明确是否须满足全部需求。只问全部最优安排，区分二次利润通式与最大值，查整数并列。" +
      (alternate ? "可用整批折扣，让两段都有可行内点，反求并列条件。" :
        "可设两种产能与单位成本，升级另收未知固定费。一支受限，另一支顶点落在两整数正中，费用能改变选择。");
    return "经营题必须从记录推得线性需求，建立二次利润。可用" +
      (alternate ? "跨门槛后整批折扣，设计两段各有可行内点，反求两段最优并列的折扣条件。" :
        "两种产能和单位成本，升级另付未知固定费。让一支受容量限制，另一支顶点落在两整数正中。求随费用变化的全部最优方案（含并列）。") +
      "不可退化为线性规划或只比端点。";
  }
  if (quadratic && /交点|不同实根/u.test(text) && /参数|取值范围/u.test(text)) {
    if (course !== undefined && !/区间|线段|端点|截取|有限范围/u.test(text)) return "";
    if (course !== undefined) return "区间交点要让相切、两个端点与两根归属都改变答案。可让" +
      (alternate ? "直线绕横坐标在区间内的定点转动，选定点使切线确实存在且切点在区间内部，产生孤立解。" :
        "对称轴位置和水平线高度随同一参数变化，令一根折返越过端点两次。") +
      "按学段逐一代回分界，切点只数一次。";
    return "区间交点要让相切、两个端点与两根归属都影响答案。可用" +
      (alternate ? "一条直线绕区间内定点转动，与抛物线相交，" : "平移抛物线与共参水平线（可取 y=(x-m)² 与 y=4m，左端在−1与0之间，右端为正），") +
      "让一根越过同一端点两次或产生孤立解。按学段逐一代回分界，切点只数一次。";
  }
  return "";
}

export function advancedGuidance(
  blueprint: FormBlueprint | undefined, targets: readonly DesignTarget[], variant = 0, major = 17,
): string {
  if (blueprint?.kind !== "quiz") return "";
  if (major >= 20) return challengeVariants(blueprint,targets,variant,major);
  const rules = new Map<string, number[]>();
  let active = false;
  for (const item of targets) {
    if (item.type !== "short" || item.difficulty !== "advanced" ||
        item.number === undefined || !Number.isSafeInteger(item.number) || item.number <= 0) continue;
    active = true;
    const point = blueprint.knowledgePoints.find(p => p.id === item.knowledgePoint)?.name;
    const text = [point, item.action, item.material, item.rubric].join(" ");
    const quadratic = /二次函数|抛物线/u.test([blueprint.title, text].join(" "));
    const course = major >= 18 ? [blueprint.title, blueprint.styleNotes, text].join(" ") : undefined;
    const last = item.previousItem?.title ?? "";
    const recentAlternative = major >= 18 && /热量|产热|发热|最小.{0,5}误差|最小.{0,4}Δ|折扣|绕.{0,8}转动/u.test(last);
    const rule = design(text, quadratic, variant % 2 === 1 && !recentAlternative, course, major);
    if (!rule) continue;
    const numbers = rules.get(rule) ?? [];
    numbers.push(item.number);
    rules.set(rule, numbers);
  }
  if (!active) return "";
  return "\n" + [COMMON + (rules.size ? "以下仅供自拟材料选用，不向学生提示构造。" : ""), ...Array.from(rules, ([rule, numbers]) =>
    "第" + numbers.join("、") + "题：" + rule)].join("\n");
}
