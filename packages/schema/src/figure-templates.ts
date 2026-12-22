/* --------------------------------- 模板清单与元信息 --------------------------------- */

import type { FigureSpec } from "./figure.ts";

/* --------------------------------- 模板清单与元信息 --------------------------------- */

export const FIGURE_TEMPLATE_IDS = [
  "M01",
  "M02",
  "M03",
  "M04",
  "M05",
  "M06",
  "M07",
  "M08",
  "P01",
  "P02",
  "P03",
  "P04",
  "P05",
  "P06",
  "P07",
  "P08",
  "P09",
  "C01",
  "C02",
  "C03",
  "C04",
  "C05",
  "C06",
  "C07",
] as const;

export type FigureTemplateId = (typeof FIGURE_TEMPLATE_IDS)[number];

export const FIGURE_CUSTOM_TEMPLATE_ID = "CUSTOM" as const;

export const FIGURE_ALL_TEMPLATE_IDS = [
  ...FIGURE_TEMPLATE_IDS,
  FIGURE_CUSTOM_TEMPLATE_ID,
] as const;

export type FigureAnyTemplateId = (typeof FIGURE_ALL_TEMPLATE_IDS)[number];

export const FIGURE_ENGINE_VERSION = "svg-engine.v6" as const;

export const FIGURE_SUBJECTS = ["math", "physics", "chemistry"] as const;

export type FigureSubject = (typeof FIGURE_SUBJECTS)[number];

export type FigureTemplateName = string;

export interface FigureTemplateMeta {
  readonly id: FigureTemplateId;
  readonly subject: FigureSubject;
  readonly name: FigureTemplateName;
}

export interface FigureAnyTemplateMeta {
  readonly id: FigureAnyTemplateId;
  readonly subject: FigureSubject;
  readonly name: FigureTemplateName;
}

export const FIGURE_TEMPLATE_META: Readonly<Record<FigureTemplateId, FigureTemplateMeta>> = {
  M01: { id: "M01", subject: "math", name: "二次函数图像" },
  M02: { id: "M02", subject: "math", name: "一次与分段函数" },
  M03: { id: "M03", subject: "math", name: "指数与对数" },
  M04: { id: "M04", subject: "math", name: "正弦与余弦" },
  M05: { id: "M05", subject: "math", name: "圆锥曲线" },
  M06: { id: "M06", subject: "math", name: "三角形与辅助线" },
  M07: { id: "M07", subject: "math", name: "圆与切线" },
  M08: { id: "M08", subject: "math", name: "立体几何线框" },
  P01: { id: "P01", subject: "physics", name: "基础串并联电路" },
  P02: { id: "P02", subject: "physics", name: "混联与测量电路" },
  P03: { id: "P03", subject: "physics", name: "斜面与受力分析" },
  P04: { id: "P04", subject: "physics", name: "杠杆与定滑轮" },
  P05: { id: "P05", subject: "physics", name: "薄透镜成像光路" },
  P06: { id: "P06", subject: "physics", name: "反射与折射" },
  P07: { id: "P07", subject: "physics", name: "运动图像" },
  P08: { id: "P08", subject: "physics", name: "磁场方向" },
  P09: { id: "P09", subject: "physics", name: "液体压强与浮力" },
  C01: { id: "C01", subject: "chemistry", name: "过滤装置" },
  C02: { id: "C02", subject: "chemistry", name: "蒸馏装置" },
  C03: { id: "C03", subject: "chemistry", name: "滴定装置" },
  C04: { id: "C04", subject: "chemistry", name: "气体收集装置" },
  C05: { id: "C05", subject: "chemistry", name: "基础分离与浓缩" },
  C06: { id: "C06", subject: "chemistry", name: "简单有机结构式" },
  C07: { id: "C07", subject: "chemistry", name: "离子与粒子示意" },
};

/** 模板 id 守卫（仅 24 类标准模板）。 */
export function isFigureTemplateId(value: unknown): value is FigureTemplateId {
  return (
    typeof value === "string" && (FIGURE_TEMPLATE_IDS as readonly string[]).includes(value)
  );
}

/** 模板 id 守卫（24 类标准模板 + CUSTOM 长尾原语）。 */
export function isFigureAnyTemplateId(value: unknown): value is FigureAnyTemplateId {
  return (
    typeof value === "string" && (FIGURE_ALL_TEMPLATE_IDS as readonly string[]).includes(value)
  );
}

/** 统一读取任意模板（24 类标准模板或 CUSTOM）的元信息。 */
export function figureTemplateMetaOf(
  specOrId: Readonly<FigureSpec> | FigureAnyTemplateId,
  fallbackSubject: FigureSubject = "math",
): FigureAnyTemplateMeta {
  if (typeof specOrId === "string") {
    if (specOrId === FIGURE_CUSTOM_TEMPLATE_ID) {
      return {
        id: FIGURE_CUSTOM_TEMPLATE_ID,
        subject: fallbackSubject,
        name: "自定义组合图",
      };
    }
    return FIGURE_TEMPLATE_META[specOrId];
  }
  if (specOrId.templateId === FIGURE_CUSTOM_TEMPLATE_ID) {
    return {
      id: FIGURE_CUSTOM_TEMPLATE_ID,
      subject: specOrId.subject,
      name: "自定义组合图",
    };
  }
  return FIGURE_TEMPLATE_META[specOrId.templateId];
}
