/** 给教师的绘图提示。校验器仍保留路径和完整的模型修复指令。 */
import type { FigureErrorCode, FigureValidationError } from "./figure.ts";
import type { PlotMismatch } from "./plot-data.ts";

const FIGURE_HINTS: Readonly<Record<FigureErrorCode, string>> = {
  E_FIG_QUADRATIC_A_ZERO: "二次项系数的绝对值不能小于 0.05。",
  E_FIG_X_RANGE: "请把横轴最大值调到最小值以上。",
  E_FIG_Y_RANGE: "请把纵轴最大值调到最小值以上。",
  E_FIG_VERTEX_OUT_OF_VIEW: "抛物线顶点不在图内，请扩大横轴范围。",
  E_FIG_SEGMENT_INVALID: "请检查各段区间的起点、终点和重叠情况。",
  E_FIG_EXPONENT_LOG_BASE: "底数应大于零，且与 1 的差的绝对值不能小于 0.05。",
  E_FIG_TRIG_INVALID: "请将振幅的绝对值调到 0.1 或以上。",
  E_FIG_CONIC_PARAMS: "请检查焦准距或半轴长度是否大于零。",
  E_FIG_DEGENERATE_TRIANGLE: "三个顶点无法组成三角形，请检查是否重合或共线。",
  E_FIG_CIRCLE_REF: "请核对圆上的点和相应的字母标记。",
  E_FIG_SOLID_LABELS: "请给立体图形的每个顶点指定不同的名称。",
  E_FIG_CIRCUIT_TOPOLOGY: "请核对电路中的元件个数和名称，同名元件应加上不同编号。",
  E_FIG_CUSTOM_FORCE_ANGLE: "选择自定义方向时，请填写 −180° 到 180° 之间的角度。",
  E_FIG_DUPLICATE_FORCE_LABEL: "请给各个力标上不同的名称。",
  E_FIG_LEVER_ARMS: "请填写左右两侧的力臂长度，范围为 0.5 到 10。",
  E_FIG_OPTICS_AT_FOCUS: "物体在焦点附近，无法在图中成像。请核对物距，或关闭成像显示。",
  E_FIG_TOTAL_INTERNAL_REFLECTION: "当前条件下会发生全反射，请核对入射角和两侧折射率。",
  E_FIG_MOTION_TIME_ORDER: "请按时间先后填写各点，每个时刻只能出现一次。",
  E_FIG_MAGNETIC_PARAMS: "请指定直导线中的电流方向。",
  E_FIG_FLUID_DUPLICATE: "请检查力的符号和深度标记，删除重复项。",
  E_FIG_FILTER_NO_ROD: "标准过滤装置需要用玻璃棒引流。",
  E_FIG_DISTILL_THERMOMETER: "标准蒸馏装置中，温度计的水银球应位于烧瓶支管口。",
  E_FIG_DISTILL_CONDENSER: "冷凝水应从下口流入、上口流出。",
  E_FIG_TITRATION_READING: "显示放大刻度时，请填写 0 到 50 毫升之间的读数。",
  E_FIG_GAS_TUBE_DEPTH: "排空气法收集气体时，请把导气管伸到集气瓶底部。",
  E_FIG_SEPARATION_LAYERS: "请为上下两层液体标注不同的名称。",
  E_FIG_ORGANIC_CHAIN: "请填写碳原子个数，范围为 1 到 6。",
  E_FIG_PARTICLE_REACTION: "请补充反应后的粒子种类和数量。",
  E_FIG_PARTICLE_DUPLICATE: "同一容器里有重复的粒子符号，请合并数量。",
  E_FIG_PARTICLE_COUNT: "每个容器最多画 24 个粒子，请按相同比例减少各类粒子的数量。",
  E_FIG_CUSTOM_BOUNDS: "请检查坐标轴范围，确保所有点都在图内。",
  E_FIG_CUSTOM_PRIMITIVE: "请检查线段、角和曲线的端点位置。",
};

export function figureIssue(error: FigureValidationError | undefined): string {
  if (!error) return "请检查配图设置后重试。";
  const { code, message, path } = error;
  if (code === "E_FIG_X_RANGE" && message.includes(">= 1")) return "横轴最大值应比最小值至少大 1。";
  if (code === "E_FIG_SEGMENT_INVALID") {
    const index = /^segments\[(\d+)\]/u.exec(path)?.[1];
    const part = index === undefined ? "" : `第 ${Number(index) + 1} 段，`;
    const hint = message.includes("无界") ? "向外延伸的一端不能再标出端点。"
      : message.includes("同时闭合") ? "相邻两段在交界处的函数值不同，至少有一个端点应为空心。"
      : message.includes("重叠") ? "这段区间和上一段重叠了，请核对端点。"
      : "右端点的横坐标应大于左端点。";
    return part + hint;
  }
  if (code === "E_FIG_EXPONENT_LOG_BASE") {
    if (path.endsWith(".scale")) return "缩放系数的绝对值不能小于 0.05。";
    if (message.includes("定义域")) return "图中没有可见的对数曲线，请增大横轴最大值或向左平移曲线。";
  }
  if (code === "E_FIG_CUSTOM_BOUNDS" && (path === "xMax" || path === "yMax")) {
    return `${path === "xMax" ? "横轴" : "纵轴"}最大值应比最小值至少大 0.5。`;
  }
  if (code === "E_FIG_CUSTOM_PRIMITIVE" && message.includes("线段")) return "线段太短，请将两个端点分开。";
  return FIGURE_HINTS[code];
}

/** 绘图模型需要字段名和边界值。教师只需要知道题图与题干哪里不符。 */
export function plotGuidance(issue: PlotMismatch): string {
  const prefix = "配图与题干不一致，请";
  switch (issue.path) {
    case "spec.segments": return prefix + "逐段核对斜率、截距、定义域和端点的空心或实心标记。";
    case "spec.xMin": return prefix + "扩大坐标范围，让每段图像的端点都能看见。";
    case "spec.graphType": return prefix + "核对纵轴表示位置还是速度。";
    case "spec.optics": return prefix + "核对光的入射角和两侧介质的折射率。";
    case "spec.media": return prefix + "核对光从哪种介质射向哪种介质，以及两侧的折射率。";
    case "spec.refraction": return prefix + "核对题目给出的折射角、入射角和折射率。";
    case "spec.points": return prefix + "核对每个时刻的数值和折点顺序。";
    case "spec.valueUnit": return prefix + "核对横轴和纵轴的单位。";
    case "spec": return prefix + "核对二次项系数、一次项系数和常数项。";
  }
  return prefix + "核对题目给出的条件。";
}

/** 旧绘图记录里的固定警告也需适配，不对题目或标注做文本替换。 */
export function figureWarning(message: string): string {
  if (message.includes("extendsLeft=")) return "请核对分段函数的定义域，向外延伸的一端不用标出端点。";
  if (message.includes("hideFieldDirection")) return "为避免提示答案，已隐藏磁感线方向和小磁针指向。";
  if (message.includes("rightAngleAt")) return "标注垂足处的直角前，请先添加高线。";
  if (message.includes("afterSpecies")) return "还未填写反应后的粒子，右侧容器为空。";
  return message.replace(/（xEnd <= xStart）/gu, "，终点应在起点右侧")
    .replace(/未在 points 中定义/gu, "未标在圆上")
    .replace(/当前视口范围|视口范围|当前视口|有限视口/gu, "显示范围")
    .replace(/已自动紧凑适配/gu, "已自动调整").replace(/已自动截断适配/gu, "只显示了图内的部分");
}
