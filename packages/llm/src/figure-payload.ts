import {
  figureAnnotationSchema,
  type FigureAnnotation,
  type FigureLegendItem,
  type FigureSpec,
} from "@intentform/schema";

export const MAX_FIGURE_LEGEND_ITEMS = 8;
export const MAX_FIGURE_ANNOTATIONS = 12;
export const MAX_CLARIFY_HINTS = 6;
export const MAX_CLARIFY_HINT_CHARS = 80;
export const MAX_MESSAGE_CHARS = 200;

export const figureAnnotationsSchema = figureAnnotationSchema.array().max(MAX_FIGURE_ANNOTATIONS).optional();

export type FigureModelPayload =
  | {
      readonly status: "ready";
      readonly spec: FigureSpec;
      readonly alt: string;
      readonly legend: readonly FigureLegendItem[];
      readonly annotations?: readonly FigureAnnotation[];
    }
  | {
      readonly status: "clarify";
      readonly question: string;
      readonly hints: readonly string[];
    }
  | {
      readonly status: "unsupported";
      readonly reason: string;
      readonly suggestion: string;
    };

export interface FigurePayloadIssue {
  readonly code: string;
  readonly path: string;
  readonly message: string;
  readonly repair: string;
}

export type ParseFigurePayloadResult =
  | { readonly ok: true; readonly payload: FigureModelPayload }
  | { readonly ok: false; readonly issues: readonly FigurePayloadIssue[] };

/* --------------------------------- 模型输出解析与校验 --------------------------------- */

export function extractJsonSlice(rawText: string): string | null {
  const trimmed = rawText.trim();
  const withoutFence = trimmed.replace(/^```(?:json)?\s*/iu, "").replace(/\s*```$/iu, "");
  const start = withoutFence.indexOf("{");
  const end = withoutFence.lastIndexOf("}");
  if (start === -1 || end <= start) return null;
  return withoutFence.slice(start, end + 1);
}
