import {
  FIGURE_ALL_TEMPLATE_IDS,
  type FigureAnyTemplateId,
  assertNever,
  opticalPlot,
  missingExactRefraction,
  piecewisePlot,
  validateFigureSpec,
  type FigureSpec,
} from "@intentform/schema";
import { MOTION_GRAPH_PATTERN, conflictingPlots, motionPlot, quadraticPlot } from "./plot-data.ts";
import { detectCustomMockScenario, buildMockCustom } from "./figure-mock-custom.ts";
import {
  type ReadyFigurePlanResult,
  FIGURE_PROMPT_VERSION,
  type FigurePromptInput,
  type FigurePlanResult,
  DRAWING_QUESTION,
  UPLOAD_SUGGESTION,
  DEFAULT_CLARIFY_HINTS,
} from "./figure-contract.ts";
import {
  buildMockM02,
  buildMockM04,
  buildMockM03,
  buildMockM05,
  buildMockM06,
  buildMockM07,
  buildMockM08,
} from "./figure-mock-math.ts";
import {
  buildMockP01,
  buildMockP02,
  buildMockP03,
  buildMockP04,
  buildMockP05,
  buildMockP08,
  buildMockP09,
} from "./figure-mock-physics.ts";
import {
  buildMockC01,
  buildMockC02,
  buildMockC03,
  buildMockC04,
  buildMockC05,
  buildMockC06,
  buildMockC07,
} from "./figure-mock-chemistry.ts";
import { LlmError } from "./errors.ts";

const EXPLICIT_TEMPLATE_ID_PATTERN =
  /(?<![A-Za-z0-9])(M0[1-8]|P0[1-9]|C0[1-7]|CUSTOM)(?![A-Za-z0-9])/iu;

// 化学 C01–C07
const C01_PATTERN = /过滤|滤纸|滤液|玻璃棒引流/u;
const C02_PATTERN = /蒸馏|冷凝管|分馏|蒸馏烧瓶|牛角管/u;
const C03_PATTERN = /滴定|滴定管|中和滴定/u;
const C04_PATTERN = /气体收集|收集气体|排水法|排水集气|排空气法|向上排空气|向下排空气|集气瓶/u;
const C05_PATTERN = /分液漏斗|分液|萃取分液|蒸发皿|蒸发浓缩|蒸发结晶|浓缩结晶/u;
const C07_PATTERN =
  /离子示意|粒子示意|微粒示意|微观示意|电离示意|反应前后.*(?:粒子|微粒|离子|分子)|(?:粒子|微粒|离子).*(?:模型|示意图)|离子分布/u;
const C06_PATTERN =
  /结构式|有机结构|有机分子|碳链|官能团|甲烷|乙烷|乙烯|乙炔|乙醇|乙酸乙酯|乙酸|乙醛|苯环|苯分子|\b(?:CH4|C2H6|C2H4|C2H2|C2H5OH|CH3CH2OH|CH3COOH|CH3CHO|C6H6|CH3COOC2H5)\b/u;

// 物理 P01–P09
const P02_PATTERN =
  /混联|伏安法|测电阻|滑动变阻器|内接法|外接法|电流表.*电压表|电压表.*电流表/u;
const P01_PATTERN =
  /串联电路|并联电路|串并联|电路图|(?:电阻|灯泡|小灯).*(?:串联|并联)|(?:串联|并联).*(?:电阻|灯泡|小灯)/u;
const P09_PATTERN = /液体压强|液柱压强|浮力|漂浮|悬浮|沉底|阿基米德|浸没/u;
const P04_PATTERN = /杠杆|力臂|支点|定滑轮|动滑轮|滑轮/u;
const P08_PATTERN = /磁场|磁感线|条形磁铁|通电直导线|通电导线|螺线管|小磁针|右手螺旋|安培定则/u;
const P07_PATTERN = MOTION_GRAPH_PATTERN;
const P05_PRIMARY_PATTERN = /凸透镜|凹透镜|薄透镜/u;
const P06_PATTERN =
  /光的?反射|光的?折射|反射与折射|反射定律|折射定律|入射角|折射角|折射率|全反射|平面镜反射|折射光[线路]|反射光[线路]|入射光线?与(?:分?界面|法线)/u;
const P05_SECONDARY_PATTERN = /焦距|成像光路|光路图|物距|像距/u;
const P03_PATTERN = /斜面|倾角|受力分析|滑块|摩擦力|支持力/u;

// 数学 M01–M08
const M08_PATTERN =
  /立体几何|长方体|正方体|立方体|三棱锥|四棱锥|棱锥|三棱柱|直棱柱|棱柱|四面体|多面体|空间几何体|线框/u;
const M07_PATTERN = /圆与切线|切线|切点|圆心角|圆周角|弦长|⊙\s*O|圆\s*O|作圆/u;
const M04_PATTERN = /正弦|余弦|三角函数|\bsin\b|\bcos\b/iu;
const M03_PATTERN =
  /指数函数|对数函数|\blog(?:_|\s*\d|\s*\()|\bln\b|(?:(?<![A-Za-z])[ae]|\d+|\(1\/2\))\s*\^\s*x/iu;
const M01_PATTERN = /二次函数|抛物线|(?:x|\))\s*(?:\^\s*(?:2|\{2\})|²)/iu;
const M02_PATTERN =
  /分段函数|一次函数|正比例函数|绝对值函数|y\s*=\s*[+-]?\s*\d*(?:\.\d+)?\s*x(?:\s*[+-]\s*\d+(?:\.\d+)?)?(?![\s*^²])/iu;
const M06_PATTERN =
  /三角形|△|辅助线|高线|作高|中线|角平分线|垂直平分线|中垂线|直角三角形|等腰三角形/u;

function isM05ConicText(raw: string): boolean {
  if (/圆锥曲线|椭圆|双曲线/u.test(raw)) return true;
  if (/渐近线/u.test(raw) && !M03_PATTERN.test(raw)) return true;
  const normalized = raw.replace(/[−－–]/gu, "-").replace(/＋/gu, "+").replace(/＝/gu, "=").replace(/²/gu, "^2");
  if (/x\s*\^\s*2\s*\/\s*\d+(?:\.\d+)?\s*[+-]\s*y\s*\^\s*2\s*\/\s*\d+(?:\.\d+)?\s*=\s*1/iu.test(normalized)) {
    return true;
  }
  if (/y\s*\^\s*2\s*\/\s*\d+(?:\.\d+)?\s*[+-]\s*x\s*\^\s*2\s*\/\s*\d+(?:\.\d+)?\s*=\s*1/iu.test(normalized)) {
    return true;
  }
  if (/y\s*\^\s*2\s*=\s*[+-]?\s*\d*(?:\.\d+)?\s*x(?![\s*^])/iu.test(normalized)) return true;
  if (/x\s*\^\s*2\s*=\s*[+-]?\s*\d*(?:\.\d+)?\s*y(?![\s*^])/iu.test(normalized)) return true;
  if (/抛物线/u.test(raw) && /焦点|准线|通径|p\s*=/iu.test(raw) && !/二次函数/u.test(raw)) return true;
  return false;
}

export function detectMockTemplateId(primaryText: string): FigureAnyTemplateId | null {
  const explicitMatch = EXPLICIT_TEMPLATE_ID_PATTERN.exec(primaryText);
  if (explicitMatch?.[1] !== undefined) {
    const upper = explicitMatch[1].toUpperCase();
    return FIGURE_ALL_TEMPLATE_IDS.find((id) => id === upper) ?? null;
  }

  // 优先识别明确的长尾组合场景（单模板无法完整表达时走受约束 CUSTOM）
  if (detectCustomMockScenario(primaryText) !== null) return "CUSTOM";

  // 化学 C01–C07（实验装置与微粒/有机分子）
  if (C01_PATTERN.test(primaryText)) return "C01";
  if (C02_PATTERN.test(primaryText)) return "C02";
  if (C03_PATTERN.test(primaryText)) return "C03";
  if (C04_PATTERN.test(primaryText)) return "C04";
  if (C05_PATTERN.test(primaryText)) return "C05";
  if (C07_PATTERN.test(primaryText)) return "C07";
  if (C06_PATTERN.test(primaryText)) return "C06";

  // 物理 P01–P09（按专有度由高到低防碰撞）
  if (P02_PATTERN.test(primaryText)) return "P02";
  if (P01_PATTERN.test(primaryText)) return "P01";
  if (P09_PATTERN.test(primaryText)) return "P09";
  if (P04_PATTERN.test(primaryText)) return "P04";
  if (P08_PATTERN.test(primaryText)) return "P08";
  if (P07_PATTERN.test(primaryText)) return "P07";
  if (P05_PRIMARY_PATTERN.test(primaryText)) return "P05";
  if (P06_PATTERN.test(primaryText)) return "P06";
  if (P05_SECONDARY_PATTERN.test(primaryText)) return "P05";
  if (P03_PATTERN.test(primaryText)) return "P03";

  // 数学 M01–M08（立体几何/圆/圆锥曲线优先于三角形/抛物线二次函数，二次函数优先于一次函数）
  if (M08_PATTERN.test(primaryText)) return "M08";
  if (M07_PATTERN.test(primaryText)) return "M07";
  if (isM05ConicText(primaryText)) return "M05";
  if (M04_PATTERN.test(primaryText)) return "M04";
  if (M03_PATTERN.test(primaryText)) return "M03";
  if (M01_PATTERN.test(primaryText)) return "M01";
  if (M02_PATTERN.test(primaryText)) return "M02";
  if (M06_PATTERN.test(primaryText)) return "M06";

  return null;
}

export function buildMockByTemplateId(templateId: Exclude<FigureAnyTemplateId, "M01" | "P06" | "P07">, fullText: string): ReadyFigurePlanResult {
  switch (templateId) {
    case "M02":
      return buildMockM02(fullText);
    case "M03":
      return buildMockM03(fullText);
    case "M04":
      return buildMockM04(fullText);
    case "M05":
      return buildMockM05(fullText);
    case "M06":
      return buildMockM06(fullText);
    case "M07":
      return buildMockM07(fullText);
    case "M08":
      return buildMockM08(fullText);
    case "P01":
      return buildMockP01(fullText);
    case "P02":
      return buildMockP02(fullText);
    case "P03":
      return buildMockP03(fullText);
    case "P04":
      return buildMockP04(fullText);
    case "P05":
      return buildMockP05(fullText);
    case "P08":
      return buildMockP08(fullText);
    case "P09":
      return buildMockP09(fullText);
    case "C01":
      return buildMockC01(fullText);
    case "C02":
      return buildMockC02(fullText);
    case "C03":
      return buildMockC03(fullText);
    case "C04":
      return buildMockC04(fullText);
    case "C05":
      return buildMockC05(fullText);
    case "C06":
      return buildMockC06(fullText);
    case "C07":
      return buildMockC07(fullText);
    case "CUSTOM":
      return buildMockCustom(fullText);
    default:
      return assertNever(templateId);
  }
}

/* --------------------------------- Mock 确定性提取（全量 24 类 + CUSTOM 长尾组合图） --------------------------------- */

const UNSUPPORTED_PATTERN =
  /照片|实拍|人像|人物像|历史人物|实景|风景照|历史地图|疆域图|地形图|细胞显微|显微结构|显微镜|解剖图|实验照片|真实图片|实物图/u;

export function mockFigurePlan(input: FigurePromptInput): FigurePlanResult {
  const primaryText = [input.intent ?? "", input.stem].join("\n").trim();
  const fullText = [primaryText, ...(input.options ?? [])].join("\n").trim();

  if (UNSUPPORTED_PATTERN.test(primaryText)) {
    return {
      ok: true,
      status: "unsupported",
      reason:
        "目前只能绘制数学、物理和化学示意图，不能生成照片、历史地图、显微图或解剖图。",
      suggestion: UPLOAD_SUGGESTION,
      source: "mock",
      promptVersion: FIGURE_PROMPT_VERSION,
    };
  }

  const fromStem = piecewisePlot(input.stem);
  const fromIntent = input.intent && piecewisePlot(input.intent);
  const segments = fromStem || fromIntent;
  if (segments && !conflictingPlots(input.stem, input.intent)) {
    return {
      ok: true, status: "ready", spec: segments, legend: [], alt: "分段函数图像",
      source: "mock", promptVersion: FIGURE_PROMPT_VERSION,
    };
  }
  if (/\\begin\{cases\}|(?:分段函数|分段一次|分段直线(?!运动))[\s\S]*(?:[0-9]|[a-z]\s*=)/iu.test(primaryText) ||
      (segments && conflictingPlots(input.stem, input.intent))) {
    return {
      ok:true, status:"clarify", source:"mock", promptVersion:FIGURE_PROMPT_VERSION,
      question:"请确认各段的一次函数表达式、定义域与端点开闭。",
      hints:["可写成 x≤1 时 y=x+1，x>1 时 y=−x+3"],
    };
  }

  const templateId = detectMockTemplateId(primaryText);
  if (templateId === "P06") {
    if (missingExactRefraction(input.stem,input.intent)) return {
      ok:true, status:"clarify", source:"mock", promptVersion:FIGURE_PROMPT_VERSION,
      question:"要精确画出折射光线，请补充折射角，或给出两侧介质的折射率。",
      hints:[],
    };
    const spec = opticalPlot(input.stem, input.intent);
    if (!spec) return {
      ok:true, status:"clarify", source:"mock", promptVersion:FIGURE_PROMPT_VERSION,
      question:/折射角|折射率/u.test(input.stem)
        ? "请核对入射角、折射角和两侧的折射率。要求折射率时，请提供两个角度和另一侧的介质或折射率。"
        : "请核对入射角（5° 到 85°），并说明光从哪种介质射向哪种介质，或给出两侧的折射率。",
      hints:[],
    };
    return {
      ok:true,status:"ready",source:"mock",promptVersion:FIGURE_PROMPT_VERSION,spec,
      alt:"光线与两种介质分界面的示意图",legend:[],
    };
  }
  if (templateId === "M01" || templateId === "P07") {
    const spec = templateId === "M01"
      ? quadraticPlot(input.stem, input.intent ?? "")
      : motionPlot(input.stem, input.intent ?? "");
    if (!spec) {
      return {
        ok: true, status: "clarify", source: "mock", promptVersion: FIGURE_PROMPT_VERSION,
        question: templateId === "M01"
          ? "请补充完整的二次函数解析式，含参数的题请指定作图用的参数值。"
          : "请按时间递增给出至少两个折点坐标和坐标轴单位。",
        hints: templateId === "M01" ? ["例如 y=(x-2)^2+3"] : ["例如 v-t 图 (0,0)、(2,4)、(6,-2)，单位 s 和 m/s"],
      };
    }
    return {
      ok: true, status: "ready", source: "mock", promptVersion: FIGURE_PROMPT_VERSION, spec,
      alt: spec.templateId === "M01" ? "二次函数在坐标系中的图像" :
        spec.graphType === "x-t" ? "直线运动的位置时间图像" : "直线运动的速度时间图像",
      legend: [],
    };
  }
  if (templateId !== null) {
    const result = buildMockByTemplateId(templateId, templateId === "M02" ? primaryText : fullText);
    assertValidMockSpec(result.spec);
    return result;
  }

  return {
    ok: true,
    status: "clarify",
    question: DRAWING_QUESTION,
    hints: DEFAULT_CLARIFY_HINTS,
    source: "mock",
    promptVersion: FIGURE_PROMPT_VERSION,
  };
}

function assertValidMockSpec(spec: FigureSpec): void {
  const validation = validateFigureSpec(spec);
  if (!validation.ok) {
    throw new LlmError("internal", `mock 生成的配图参数未通过语义校验：${validation.errors[0]?.code ?? ""}`);
  }
}
