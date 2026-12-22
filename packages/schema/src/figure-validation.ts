/* --------------------------------- 学科语义规则校验 --------------------------------- */

export const FIGURE_ERROR_CODES = [
  "E_FIG_QUADRATIC_A_ZERO",
  "E_FIG_X_RANGE",
  "E_FIG_Y_RANGE",
  "E_FIG_VERTEX_OUT_OF_VIEW",
  "E_FIG_SEGMENT_INVALID",
  "E_FIG_EXPONENT_LOG_BASE",
  "E_FIG_TRIG_INVALID",
  "E_FIG_CONIC_PARAMS",
  "E_FIG_DEGENERATE_TRIANGLE",
  "E_FIG_CIRCLE_REF",
  "E_FIG_SOLID_LABELS",
  "E_FIG_CIRCUIT_TOPOLOGY",
  "E_FIG_CUSTOM_FORCE_ANGLE",
  "E_FIG_DUPLICATE_FORCE_LABEL",
  "E_FIG_LEVER_ARMS",
  "E_FIG_OPTICS_AT_FOCUS",
  "E_FIG_TOTAL_INTERNAL_REFLECTION",
  "E_FIG_MOTION_TIME_ORDER",
  "E_FIG_MAGNETIC_PARAMS",
  "E_FIG_FLUID_DUPLICATE",
  "E_FIG_FILTER_NO_ROD",
  "E_FIG_DISTILL_THERMOMETER",
  "E_FIG_DISTILL_CONDENSER",
  "E_FIG_TITRATION_READING",
  "E_FIG_GAS_TUBE_DEPTH",
  "E_FIG_SEPARATION_LAYERS",
  "E_FIG_ORGANIC_CHAIN",
  "E_FIG_PARTICLE_REACTION",
  "E_FIG_PARTICLE_DUPLICATE",
  "E_FIG_PARTICLE_COUNT",
  "E_FIG_CUSTOM_BOUNDS",
  "E_FIG_CUSTOM_PRIMITIVE",
] as const;

export type FigureErrorCode = (typeof FIGURE_ERROR_CODES)[number];

export interface FigureValidationError {
  readonly code: FigureErrorCode;
  readonly path: string;
  readonly message: string;
  readonly repair: string;
}

export type FigureValidationResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly errors: readonly FigureValidationError[] };

/** 归一化标签：去除空白并保留大小写（物理/化学中 `f` 摩擦力与 `F` 拉力等大小写语义不同）。 */
export function repeatedFigureLabel(seen: Set<string>, label: string): boolean {
  const key = label.replace(/\s+/gu, "");
  if (seen.has(key)) return true;
  seen.add(key);
  return false;
}
