import type { FigureAnnotation, FigureLegendItem, FigureSource, FigureSpec } from "@intentform/schema";

/** 配图提取提示词版本，进 `replayKey` 与响应元数据。 */
export const FIGURE_PROMPT_VERSION = "figure.v4";

export interface FigurePromptInput {
  readonly stem: string;
  readonly options?: readonly string[] | undefined;
  readonly intent?: string | undefined;
}

export type FigurePlanSource = Exclude<FigureSource, "deterministic">;

export type FigurePlanResult =
  | {
      readonly ok: true;
      readonly status: "ready";
      readonly spec: FigureSpec;
      readonly alt: string;
      readonly legend: readonly FigureLegendItem[];
      readonly annotations?: readonly FigureAnnotation[];
      readonly source: FigurePlanSource;
      readonly promptVersion: string;
    }
  | {
      readonly ok: true;
      readonly status: "clarify";
      readonly question: string;
      readonly hints: readonly string[];
      readonly source: FigurePlanSource;
      readonly promptVersion: string;
    }
  | {
      readonly ok: true;
      readonly status: "unsupported";
      readonly reason: string;
      readonly suggestion: string;
      readonly source: FigurePlanSource;
      readonly promptVersion: string;
    };

export const DRAWING_QUESTION = "请补充画图需要的条件，例如函数解析式、几何关系、电路连接方式或实验装置名称。";
export const UPLOAD_SUGGESTION = "可以直接上传已有图片，支持 PNG、JPEG 和 WebP 格式。";

export const DEFAULT_CLARIFY_HINTS: readonly string[] = [
  "二次函数 y = x^2 - 2x - 3 的图像，标出顶点与对称轴",
  "三角形 ABC 过顶点 A 作 BC 边上的高 AD",
  "倾角 30° 斜面上物块的重力、支持力与摩擦力受力分析",
  "焦距 10cm 的凸透镜在物距 25cm 处的成像光路图",
  "串联电阻 R1、R2 与电源开关的基础电路图",
  "实验室标准过滤装置或蒸馏装置示意图",
];

export type ReadyFigurePlanResult = Extract<FigurePlanResult, { readonly status: "ready" }>;
