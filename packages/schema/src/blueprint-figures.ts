/* --------------------------- 蓝图与单题可配图判定（#5） --------------------------- */

/* --------------------------- 蓝图与单题可配图判定（#5） --------------------------- */

/* --------------------------- 蓝图与单题可配图判定（#5） --------------------------- */

/* --------------------------- 蓝图与单题可配图判定（#5） --------------------------- */

import type { BlueprintFigurePlanItem, FormBlueprint, BlueprintItemSpec } from "./blueprint.ts";
import type { FormItem } from "./types.ts";
import { knowledgePointOf } from "./blueprint-fields.ts";

/* --------------------------- 蓝图与单题可配图判定（#5） --------------------------- */

/* --------------------------- 蓝图与单题可配图判定（#5） --------------------------- */

/* --------------------------- 蓝图与单题可配图判定（#5） --------------------------- */

/* --------------------------- 蓝图与单题可配图判定（#5） --------------------------- */

export interface BlueprintFigureEligibilityItem {
  readonly knowledgePoint: string;
  readonly name: string;
  /** 按知识点语义是否推荐自动配图（不受教师手动勾选影响）。 */
  readonly recommended: boolean;
  /** 最终是否启用自动配图（优先采纳 blueprint.figurePlan，否则默认等于 recommended）。 */
  readonly enabled: boolean;
  readonly templateHint?: string | undefined;
  readonly reason: string;
}

export interface BlueprintFigureEligibility {
  readonly items: readonly BlueprintFigureEligibilityItem[];
  readonly eligibleCount: number;
  readonly enabledCount: number;
}

export interface ItemFigureEligibility {
  readonly eligible: boolean;
  readonly templateHint?: string | undefined;
  readonly reason: string;
}

interface FigureRule {
  readonly pattern: RegExp;
  readonly templateHint?: string;
  readonly reason: string;
}

/** 题干明确要求配图、作图或看图的强正向信号（优先级高于负向代数排除）。 */
const EXPLICIT_FIGURE_CUE_PATTERN =
  /如图所示|如图|见图|下图|右图|左图|图中|示意图|几何图|电路图|光路图|装置图|实验图|受力分析|受力图|函数图[像象]|图[像象]|草图|画出|绘制|作图|平面直角坐标系/u;

/** 蓝图材料要求明确表明禁止或不需要配图的词（区分“纯文字”与明确“不要画电路图/不需要图表”等拒图指令）。 */
const MATERIAL_EXPLICIT_NO_FIGURE_PATTERN =
  /(?:无|无需|不用|不|不要|不需要)(?:额外|任何)?(?:配图|画图|作图|附图|附带图形|图形|图示|图表|图像)|(?:无需|不用|不|不要|不需要)(?:绘制|画出|画|附带|附)[\u4e00-\u9fa5A-Za-z0-9]{0,8}图[表像象形]?|无图/u;
/** 蓝图材料要求需要绘制或展示图形的词。 */
const MATERIAL_FIGURE_PATTERN =
  /配图|图形|函数图|几何图|结构图|线框图|矢量图|曲线图|函数曲线|变化曲线|折线图|柱状图|条形图|饼图|散点图|统计图|直方图|分布图|趋势图|走势图|对比图|图表/u;
/** 题干显式引用图形的词（供教师预览核对材料状态）。 */
const STEM_FIGURE_REFERENCE_PATTERN = /如图|见图|下图|右图|左图|图中|图[像象形]如[下右左]|(?:根据|观察|由|读出)图[一二三四五六七八九十甲乙丙丁\d]|图\s*[一二三四五六七八九十甲乙丙丁\d]\s*(?:中|为|所示)/u;

/** 蓝图材料要求是否明确需要配图（显式拒图指令优先，混合纯文字与图表描述时按图表 cue 识别）。 */
export function materialRequiresFigure(material: string | undefined): boolean {
  const trimmed = material?.trim() ?? "";
  if (trimmed === "") return false;
  if (MATERIAL_EXPLICIT_NO_FIGURE_PATTERN.test(trimmed)) return false;
  return EXPLICIT_FIGURE_CUE_PATTERN.test(trimmed) || MATERIAL_FIGURE_PATTERN.test(trimmed);
}

/** 题干是否显式引用了图形（例如「如图所示」「如图」）。 */
export function stemReferencesFigure(stem: string): boolean {
  // 文字明确给出视角的两个相反方位时，“俯视图中”本身不要求读图。
  const text = stem.replace(/(?<!根据|观察|查看|结合|见)俯视图中(?=[^。；\n]{0,14}(?:在|为|位于)[上下左右]方?[，、,][^。；\n]{0,14}(?:在|为|位于)[上下左右]方?)/gu, "俯视时");
  return STEM_FIGURE_REFERENCE_PATTERN.test(text);
}

/**
 * 强学科视觉/几何/图像/实验正向规则（按专有度排序，规避关键字碰撞）。
 * 不匹配纯代数计算（复数、二项式、集合、数列、纯分段求值等）。
 */
const POSITIVE_FIGURE_RULES: readonly FigureRule[] = [
  {
    pattern:
      /立体几何|三棱锥|四棱锥|正棱锥|棱锥|三棱柱|四棱柱|正棱柱|棱柱|正方体|长方体|四面体|圆锥(?!曲线)|圆柱|外接球|内切球|空间几何体|异面直线|二面角|线面角|线面垂直|面面垂直|线面平行|三视图/u,
    templateHint: "M08",
    reason: "立体几何适合自动生成空间线框图",
  },
  {
    pattern:
      /圆锥曲线|椭圆|双曲线|抛物线.{0,24}(?:焦点|准线|离心率)|(?:焦点|准线).{0,24}抛物线|双曲线.{0,12}渐近线/u,
    templateHint: "M05",
    reason: "圆锥曲线适合自动生成曲线与焦点图",
  },
  {
    pattern: /二次函数|抛物线|(?:顶点坐标|对称轴).{0,12}开口|开口方向.{0,12}(?:顶点|对称轴)/u,
    templateHint: "M01",
    reason: "二次函数适合自动生成抛物线图像",
  },
  {
    pattern:
      /圆的切线|切线长|圆周角|圆心角|垂径定理|内切圆|外接圆|同心圆|弦心距|弦长.{0,12}圆|圆.{0,12}相切|扇形|⊙|\\odot/u,
    templateHint: "M07",
    reason: "圆与切线适合自动生成平面圆示意图",
  },
  {
    pattern:
      /三角形|\\triangle|△|直角三角|等腰三角|等边三角|全等|相似三角|中位线|角平分线|垂直平分线|平行四边形|矩形|菱形|正方形|梯形|平面几何|几何证明/u,
    templateHint: "M06",
    reason: "平面几何适合自动生成三角形/多边形示意图",
  },
  {
    pattern:
      /匀强磁场|磁场|带电粒子|洛伦兹力|安培力|电磁感应|导体棒|通电螺线管|左手定则|右手定则|电场线|等势面/u,
    templateHint: "P08",
    reason: "电磁场模型适合自动生成磁场/粒子示意图",
  },
  {
    pattern: /凸透镜|凹透镜|薄透镜|透镜成像|光路|焦距.{0,12}成像/u,
    templateHint: "P05",
    reason: "光学透镜适合自动生成光路示意图",
  },
  {
    pattern: /平面镜|光的反射|光的折射|全反射|三棱镜|折射角|入射角/u,
    templateHint: "P06",
    reason: "反射与折射适合自动生成光路示意图",
  },
  {
    pattern: /滑动变阻器|伏安法|混联|测量电路|闭合电路|电桥/u,
    templateHint: "P02",
    reason: "测量与混联电路适合自动生成电路图",
  },
  {
    pattern: /串联|并联|电路|电流表|电压表|欧姆定律.{0,10}电路/u,
    templateHint: "P01",
    reason: "基础电路适合自动生成电路示意图",
  },
  {
    pattern: /杠杆|定滑轮|动滑轮|滑轮组|力臂/u,
    templateHint: "P04",
    reason: "杠杆与滑轮适合自动生成力学装置图",
  },
  {
    pattern: /\b[vxs]\s*[-—–−]\s*t\b|运动图[像象]|(?:速度|位移|位置)\s*[-—–−]\s*时间/iu,
    templateHint: "P07",
    reason: "运动图像题适合自动生成坐标系运动图",
  },
  {
    pattern: /浮力|液体压强|阿基米德|连通器|U形管/u,
    templateHint: "P09",
    reason: "液体压强与浮力适合自动生成液面受力示意图",
  },
  {
    pattern: /斜面|滑块|受力分析|木块.{0,10}摩擦|轻绳|弹簧.{0,10}(?:物块|小球)|平抛|斜抛|传送带/u,
    templateHint: "P03",
    reason: "物理力学模型适合自动生成受力分析图",
  },
  {
    pattern: /过滤装置|漏斗.{0,10}烧杯|玻璃棒.{0,10}过滤|过滤操作/u,
    templateHint: "C01",
    reason: "化学过滤实验适合自动生成实验装置图",
  },
  {
    pattern: /蒸馏|分馏|冷凝管|蒸馏烧瓶/u,
    templateHint: "C02",
    reason: "化学蒸馏实验适合自动生成蒸馏装置图",
  },
  {
    pattern: /滴定管|中和滴定|酸碱滴定|滴定装置/u,
    templateHint: "C03",
    reason: "化学滴定实验适合自动生成滴定装置图",
  },
  {
    pattern: /气体收集|排水法|排空气法|制取.{0,10}装置|发生装置|收集装置|尾气吸收|洗气瓶|实验装置/u,
    templateHint: "C04",
    reason: "化学气体与实验装置适合自动生成装置图",
  },
  {
    pattern: /分液漏斗|萃取|分液装置|蒸发皿|浓缩结晶/u,
    templateHint: "C05",
    reason: "分离与浓缩实验适合自动生成实验装置图",
  },
  {
    pattern: /有机结构式|键线式|球棍模型|比例模型/u,
    templateHint: "C06",
    reason: "有机结构适合自动生成结构示意图",
  },
  {
    pattern: /原子结构示意图|离子结构示意图|电子层结构示意图/u,
    templateHint: "C07",
    reason: "微观粒子结构适合自动生成粒子示意图",
  },
  {
    pattern: /(?:正弦|余弦|三角函数).{0,16}(?:图[像象]|曲线|波形|五点|周期图)|(?:\\sin|\\cos).{0,16}图[像象]/u,
    templateHint: "M04",
    reason: "三角函数图像适合自动生成正余弦曲线图",
  },
  {
    pattern: /(?:指数|对数).{0,16}(?:图[像象]|曲线|渐近线)/u,
    templateHint: "M03",
    reason: "可画出指数函数或对数函数的曲线",
  },
  {
    pattern:
      /(?:一次函数|反比例函数|分段函数|函数).{0,16}(?:图[像象]|草图|交点个数|零点个数|画出)|平面直角坐标系|曲线\s*\$?y\s*=/u,
    templateHint: "M02",
    reason: "函数图像题适合自动生成坐标系曲线图",
  },
];

/** 纯代数/求值/集合/逻辑/文字计算题负向意图规则（无显式作图指令时优先排除，避免关键词误触发）。 */
const NEGATIVE_NON_VISUAL_RULES: readonly { readonly pattern: RegExp; readonly reason: string }[] = [
  {
    pattern:
      /(?:求|计算|则|那么)\s*\$?[fghFGH]\s*\([^)]*\)\s*(?:\$?\s*(?:=|等于|的值)|\$?(?=$|[。，,；;！？?\s]))|求.{0,8}函数值/u,
    reason: "纯函数代入求值题，无需自动配图",
  },
  {
    pattern:
      /集合|元素个数|真子集|子集|交集|并集|补集|充要条件|充分条件|必要条件|全称量词|存在量词|命题的否定/u,
    reason: "集合与常用逻辑题，无需自动配图",
  },
  { pattern: /复数|虚数|共轭复数/u, reason: "纯代数计算（复数），无需自动配图" },
  {
    pattern: /二项式|二项展开|排列组合|古典概型|条件概率|二项分布|正态分布|独立性检验/u,
    reason: "纯代数/概率计算，无需自动配图",
  },
  {
    pattern: /数列|等差|等比|通项公式|前\s*\$?n\$?\s*项和|递推数列|错位相减|裂项相消/u,
    reason: "纯数列代数计算，无需自动配图",
  },
  {
    pattern: /分段函数/u,
    reason: "纯分段函数求值，无需自动配图",
  },
  {
    pattern:
      /定义域|值域|因式分解|解方程|解不等式|不等式的解集|基本不等式|对数运算|指数运算|幂运算|恒等变换|化简求值|矩阵|行列式/u,
    reason: "这类题通常可以直接列式求解",
  },
];

interface TextAssessment {
  readonly eligible: boolean;
  readonly explicitCue?: boolean;
  readonly negativeReason?: string;
  readonly templateHint?: string;
  readonly reason: string;
}

function matchPositiveFigureRule(text: string): FigureRule | undefined {
  for (const rule of POSITIVE_FIGURE_RULES) {
    if (rule.pattern.test(text)) return rule;
  }
  return undefined;
}

function assessTextFigureEligibility(text: string): TextAssessment {
  const normalized = text.trim();
  if (normalized.length === 0) {
    return { eligible: false, reason: "内容为空，无需自动配图" };
  }

  // (1) 显式作图/看图/图像/光路/电路/受力分析指令最优先
  if (EXPLICIT_FIGURE_CUE_PATTERN.test(normalized)) {
    const matched = matchPositiveFigureRule(normalized);
    return {
      eligible: true,
      explicitCue: true,
      ...(matched?.templateHint === undefined ? {} : { templateHint: matched.templateHint }),
      reason: matched?.reason ?? "题目要求看图或作图",
    };
  }

  // (2) 无显式作图指令时，先按题干任务意图排除纯求值、集合运算、纯方程不等式与代数计算
  for (const rule of NEGATIVE_NON_VISUAL_RULES) {
    if (rule.pattern.test(normalized)) {
      return {
        eligible: false,
        negativeReason: rule.reason,
        reason: rule.reason,
      };
    }
  }

  // (3) 最后匹配强几何/物理/化学图形场景
  const positive = matchPositiveFigureRule(normalized);
  if (positive !== undefined) {
    return {
      eligible: true,
      ...(positive.templateHint === undefined ? {} : { templateHint: positive.templateHint }),
      reason: positive.reason,
    };
  }

  return {
    eligible: false,
    reason: "通常只需文字或算式",
  };
}

/**
 * 评估蓝图中各知识点是否适合生成后自动配图（#5）。
 *
 * 纯函数，前后端共用：
 * - 问卷类（`kind === "survey"`）一律不推荐也不启用自动配图。
 * - 若蓝图已有 `figurePlan` 覆盖项，则保留教师的 `enabled` 开关状态。
 */
export function assessBlueprintFigureEligibility(
  blueprint: FormBlueprint,
): BlueprintFigureEligibility {
  const planByKp = new Map<string, BlueprintFigurePlanItem>();
  for (const entry of blueprint.figurePlan ?? []) {
    planByKp.set(entry.knowledgePoint, entry);
  }

  const items: BlueprintFigureEligibilityItem[] = blueprint.knowledgePoints.map((kp) => {
    if (blueprint.kind === "survey") {
      return {
        knowledgePoint: kp.id,
        name: kp.name,
        recommended: false,
        enabled: false,
        reason: "问卷类表单无需自动学科配图",
      };
    }
    const textResult = assessTextFigureEligibility(kp.name);
    const override = planByKp.get(kp.id);
    const recommended = textResult.eligible;
    const enabled = override === undefined ? recommended : override.enabled;
    const templateHint = override?.templateHint ?? textResult.templateHint;
    // 旧计划可能保存着模型给出的编号或过期说明。重新按当前考点解释建议。
    const reason = recommended === enabled ? textResult.reason :
      enabled ? "生成题目后，将尝试为这个考点配图" : "这个考点的题目不会自动配图";
    return {
      knowledgePoint: kp.id,
      name: kp.name,
      recommended,
      enabled,
      ...(templateHint === undefined ? {} : { templateHint }),
      reason,
    };
  });

  const eligibleCount = items.filter((item) => item.recommended).length;
  const enabledCount = items.filter((item) => item.enabled).length;
  return { items, eligibleCount, enabledCount };
}

/**
 * 评估单道题目是否适合自动配图（#5）。
 *
 * 优先级：
 * 1. 分节与量表永不配图。
 * 2. 若 `blueprint.figurePlan` 显式关闭了该题所属考点，直接返回不可配图。
 * 3. 若题干本身命中显式配图词，或逐题规格材料要求明确需要配图，判定可配图。
 * 4. 若题干命中几何/函数图像/理化实验，判定可配图；纯代数负向特征判定不可配图
 *    （除非教师在蓝图中对该原本非推荐考点显式强制开启）。
 * 5. 若题干语义中性，但所属考点在蓝图中已启用自动配图，则继承考点建议。
 */
export function assessItemFigureEligibility(
  item: FormItem,
  blueprint?: FormBlueprint,
  itemSpec?: BlueprintItemSpec,
): ItemFigureEligibility {
  if (item.type === "section" || item.type === "scale") {
    return { eligible: false, reason: "非学科题目无需自动配图" };
  }
  if (blueprint?.kind === "survey") {
    return { eligible: false, reason: "问卷题目无需自动配图" };
  }

  const kpId = knowledgePointOf(item);
  const kpEntry =
    blueprint !== undefined && kpId !== undefined
      ? assessBlueprintFigureEligibility(blueprint).items.find(
          (entry) => entry.knowledgePoint === kpId,
        )
      : undefined;
  const explicitPlan =
    kpId !== undefined
      ? blueprint?.figurePlan?.find((entry) => entry.knowledgePoint === kpId)
      : undefined;

  if (explicitPlan !== undefined && !explicitPlan.enabled) {
    return {
      eligible: false,
      reason: "这个考点已关闭自动配图",
    };
  }

  if (MATERIAL_EXPLICIT_NO_FIGURE_PATTERN.test(itemSpec?.material ?? "") ||
      MATERIAL_EXPLICIT_NO_FIGURE_PATTERN.test(item.title)) {
    return { eligible: false, reason: "本题明确要求不配图" };
  }
  const stemResult = assessTextFigureEligibility(item.title);
  // 1) 显式作图/看图/图像指令最优先（前提：蓝图未显式关闭该考点）
  if (stemResult.explicitCue === true) {
    const templateHint = stemResult.templateHint ?? kpEntry?.templateHint;
    return {
      eligible: true,
      ...(templateHint === undefined ? {} : { templateHint }),
      reason: stemResult.reason,
    };
  }

  // 1.5) 蓝图逐题规格材料要求明确需要配图（前提：蓝图未显式关闭该考点）
  if (materialRequiresFigure(itemSpec?.material)) {
    const materialResult = assessTextFigureEligibility(itemSpec?.material ?? "");
    const templateHint =
      materialResult.templateHint ?? stemResult.templateHint ?? kpEntry?.templateHint;
    return {
      eligible: true,
      ...(templateHint === undefined ? {} : { templateHint }),
      reason: "这道题的材料要求中指定了配图",
    };
  }

  // 2) 若教师显式把原本非推荐的考点勾选开启，则尊重教师意图
  if (explicitPlan !== undefined && explicitPlan.enabled && kpEntry?.recommended === false) {
    const templateHint = explicitPlan.templateHint ?? kpEntry.templateHint;
    return {
      eligible: true,
      ...(templateHint === undefined ? {} : { templateHint }),
      reason: "这个考点已开启自动配图",
    };
  }

  // 3) 无显式作图指令时，先按题干任务意图排除纯求值、集合运算与代数计算
  if (stemResult.negativeReason !== undefined) {
    return { eligible: false, reason: stemResult.negativeReason };
  }

  // 4) 再匹配强几何/物理/化学图形场景
  if (stemResult.eligible) {
    const templateHint = stemResult.templateHint ?? kpEntry?.templateHint;
    return {
      eligible: true,
      ...(templateHint === undefined ? {} : { templateHint }),
      reason: stemResult.reason,
    };
  }

  // 5) 题干偏中性时，参考蓝图考点是否启用自动配图
  if (kpEntry !== undefined && kpEntry.enabled) {
    return {
      eligible: true,
      ...(kpEntry.templateHint === undefined ? {} : { templateHint: kpEntry.templateHint }),
      reason: kpEntry.reason,
    };
  }

  return { eligible: false, reason: stemResult.reason };
}
