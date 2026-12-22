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

export interface FigureRule {
  readonly pattern: RegExp;
  readonly templateHint?: string;
  readonly reason: string;
}

/** 题干明确要求配图、作图或看图的强正向信号（优先级高于负向代数排除）。 */
export const EXPLICIT_FIGURE_CUE_PATTERN =
  /如图所示|如图|见图|下图|右图|左图|图中|示意图|几何图|电路图|光路图|装置图|实验图|受力分析|受力图|函数图[像象]|图[像象]|草图|画出|绘制|作图|平面直角坐标系/u;

/** 蓝图材料要求明确表明禁止或不需要配图的词（区分“纯文字”与明确“不要画电路图/不需要图表”等拒图指令）。 */
export const MATERIAL_EXPLICIT_NO_FIGURE_PATTERN =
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
