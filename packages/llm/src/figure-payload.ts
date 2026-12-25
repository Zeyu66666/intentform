import {
  figureAnnotationSchema,
  type FigureAnnotation,
  type FigureLegendItem,
  type FigureSpec,
  LIMITS,
  figureLegendItemSchema,
  figureSpecSchema,
  validateFigureSpec,
} from "@intentform/schema";
import { type JsonRecord, readArray, readString, asRecord, tryParseJson } from "./json.ts";

export const MAX_FIGURE_LEGEND_ITEMS = 8;
export const MAX_FIGURE_ANNOTATIONS = 12;
const MAX_CLARIFY_HINTS = 6;
const MAX_CLARIFY_HINT_CHARS = 80;
const MAX_MESSAGE_CHARS = 200;

const figureAnnotationsSchema = figureAnnotationSchema.array().max(MAX_FIGURE_ANNOTATIONS).optional();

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

function extractJsonSlice(rawText: string): string | null {
  const trimmed = rawText.trim();
  const withoutFence = trimmed.replace(/^```(?:json)?\s*/iu, "").replace(/\s*```$/iu, "");
  const start = withoutFence.indexOf("{");
  const end = withoutFence.lastIndexOf("}");
  if (start === -1 || end <= start) return null;
  return withoutFence.slice(start, end + 1);
}

function parseReadyPayload(record: JsonRecord): ParseFigurePayloadResult {
  const issues: FigurePayloadIssue[] = [];

  const specResult = figureSpecSchema.safeParse(record["spec"]);
  if (!specResult.success) {
    for (const issue of specResult.error.issues) {
      issues.push({
        code: "E_FIG_SCHEMA",
        path: ["spec", ...issue.path.map((segment) => String(segment))].join("."),
        message: issue.message,
        repair: "按受支持模板（M01–M08、P01–P09、C01–C07 或 CUSTOM）的字段类型与数值区间修正 spec",
      });
    }
  } else {
    const semantic = validateFigureSpec(specResult.data);
    if (!semantic.ok) {
      for (const error of semantic.errors) {
        issues.push({
          code: error.code,
          path: `spec.${error.path}`,
          message: error.message,
          repair: error.repair,
        });
      }
    }
  }

  const rawAlt = readString(record, "alt")?.trim() ?? "";
  if (rawAlt === "" || rawAlt.length > LIMITS.optionTextMax) {
    issues.push({
      code: "E_FIG_ALT_INVALID",
      path: "alt",
      message: `alt 需为 1–${String(LIMITS.optionTextMax)} 字的非空字符串`,
      repair: "提供简明准确的中文无障碍配图描述 alt",
    });
  }

  const legendItems: FigureLegendItem[] = [];
  const rawLegend = record["legend"];
  if (rawLegend !== undefined) {
    const arr = readArray(record, "legend");
    if (arr === undefined) {
      issues.push({
        code: "E_FIG_LEGEND_INVALID",
        path: "legend",
        message: "legend 必须是数组",
        repair: '将 legend 改为数组，每项形如 {"symbol":"G","text":"重力"}',
      });
    } else if (arr.length > MAX_FIGURE_LEGEND_ITEMS) {
      issues.push({
        code: "E_FIG_LEGEND_INVALID",
        path: "legend",
        message: `legend 最多 ${String(MAX_FIGURE_LEGEND_ITEMS)} 条`,
        repair: `精简 legend 至不超过 ${String(MAX_FIGURE_LEGEND_ITEMS)} 条`,
      });
    } else {
      for (let index = 0; index < arr.length; index += 1) {
        const itemParsed = figureLegendItemSchema.safeParse(arr[index]);
        if (!itemParsed.success) {
          const first = itemParsed.error.issues[0];
          issues.push({
            code: "E_FIG_LEGEND_INVALID",
            path: `legend[${String(index)}]`,
            message: first?.message ?? "图例项格式不合法",
            repair: '每条图例必须包含非空 symbol（<=24 字）和 text（<=80 字）',
          });
        } else {
          legendItems.push(itemParsed.data);
        }
      }
    }
  }

  let parsedAnnotations: readonly FigureAnnotation[] | undefined;
  const annotationsResult = figureAnnotationsSchema.safeParse(record["annotations"]);
  if (!annotationsResult.success) {
    for (const issue of annotationsResult.error.issues) {
      issues.push({
        code: "E_FIG_ANNOTATION_INVALID",
        path: ["annotations", ...issue.path.map((segment) => String(segment))].join("."),
        message: issue.message,
        repair: `annotations 须为不超过 ${String(MAX_FIGURE_ANNOTATIONS)} 条的数组，每项包含 x/y∈[0.02,0.98] 与 1–24 字短标注 text，可选 anchor 与 boxed`,
      });
    }
  } else if (annotationsResult.data !== undefined && annotationsResult.data.length > 0) {
    parsedAnnotations = annotationsResult.data;
  }

  if (issues.length > 0 || !specResult.success) {
    return { ok: false, issues };
  }
  return {
    ok: true,
    payload: {
      status: "ready",
      spec: specResult.data,
      alt: rawAlt,
      legend: legendItems,
      ...(parsedAnnotations === undefined ? {} : { annotations: parsedAnnotations }),
    },
  };
}

function parseClarifyPayload(record: JsonRecord): ParseFigurePayloadResult {
  const issues: FigurePayloadIssue[] = [];
  const question = readString(record, "question")?.trim() ?? "";
  if (question === "" || question.length > MAX_MESSAGE_CHARS) {
    issues.push({
      code: "E_FIG_CLARIFY_INVALID",
      path: "question",
      message: `question 需为 1–${String(MAX_MESSAGE_CHARS)} 字的非空字符串`,
      repair: "填写简明中文澄清问题 question",
    });
  }
  const rawHints = readArray(record, "hints");
  const hints: string[] = [];
  if (rawHints === undefined || rawHints.length === 0 || rawHints.length > MAX_CLARIFY_HINTS) {
    issues.push({
      code: "E_FIG_CLARIFY_INVALID",
      path: "hints",
      message: `hints 需为 1–${String(MAX_CLARIFY_HINTS)} 条非空提示`,
      repair: "提供 1–6 条可供教师点击的简短中文补充示例 hints",
    });
  } else {
    for (let index = 0; index < rawHints.length; index += 1) {
      const entry = rawHints[index];
      if (typeof entry !== "string" || entry.trim() === "" || entry.trim().length > MAX_CLARIFY_HINT_CHARS) {
        issues.push({
          code: "E_FIG_CLARIFY_INVALID",
          path: `hints[${String(index)}]`,
          message: `hints[${String(index)}] 需为 1–${String(MAX_CLARIFY_HINT_CHARS)} 字字符串`,
          repair: "确保每条 hint 均为简短非空中文字符串",
        });
      } else {
        hints.push(entry.trim());
      }
    }
  }
  if (issues.length > 0) return { ok: false, issues };
  return { ok: true, payload: { status: "clarify", question, hints } };
}

function parseUnsupportedPayload(record: JsonRecord): ParseFigurePayloadResult {
  const issues: FigurePayloadIssue[] = [];
  const reason = readString(record, "reason")?.trim() ?? "";
  const suggestion = readString(record, "suggestion")?.trim() ?? "";
  if (reason === "" || reason.length > MAX_MESSAGE_CHARS) {
    issues.push({
      code: "E_FIG_UNSUPPORTED_INVALID",
      path: "reason",
      message: `reason 需为 1–${String(MAX_MESSAGE_CHARS)} 字的非空字符串`,
      repair: "说明不支持该配图类型的具体原因 reason",
    });
  }
  if (suggestion === "" || suggestion.length > MAX_MESSAGE_CHARS) {
    issues.push({
      code: "E_FIG_UNSUPPORTED_INVALID",
      path: "suggestion",
      message: `suggestion 需为 1–${String(MAX_MESSAGE_CHARS)} 字的非空字符串`,
      repair: "给出替代建议 suggestion（如手动上传图片）",
    });
  }
  if (issues.length > 0) return { ok: false, issues };
  return { ok: true, payload: { status: "unsupported", reason, suggestion } };
}

/**
 * 解析并校验模型返回的配图规划载荷（JSON 语法 + 状态结构 + `figureSpecSchema` + `validateFigureSpec`）。
 *
 * 不抛异常，而是返回结构化 `issues`（含 `code` / `path` / `message` / `repair`），
 * 便于修复环直接回喂模型，也便于 `check-fixtures.ts` 输出诊断明细。
 */
export function parseFigureModelPayload(rawText: string): ParseFigurePayloadResult {
  const slice = extractJsonSlice(rawText);
  if (slice === null) {
    return {
      ok: false,
      issues: [
        {
          code: "E_FIG_JSON_PARSE",
          path: "",
          message: "模型输出中未找到 JSON 对象",
          repair: "只输出一个合法 JSON 对象，不要代码围栏或额外说明",
        },
      ],
    };
  }

  const jsonParsed = tryParseJson(slice);
  if (!jsonParsed.ok) {
    return {
      ok: false,
      issues: [
        {
          code: "E_FIG_JSON_PARSE",
          path: "",
          message: `JSON 解析失败：${jsonParsed.reason}`,
          repair: "修正 JSON 语法错误，只输出一个合法 JSON 对象",
        },
      ],
    };
  }

  const record = asRecord(jsonParsed.value);
  if (record === undefined) {
    return {
      ok: false,
      issues: [
        {
          code: "E_FIG_JSON_PARSE",
          path: "",
          message: "顶层结果必须是 JSON 对象",
          repair: '输出形如 {"status":"ready"|"clarify"|"unsupported", ...} 的 JSON 对象',
        },
      ],
    };
  }

  const status = readString(record, "status")?.trim();
  if (status === "ready") return parseReadyPayload(record);

  if (status === "clarify") return parseClarifyPayload(record);

  if (status === "unsupported") return parseUnsupportedPayload(record);

  return {
    ok: false,
    issues: [
      {
        code: "E_FIG_STATUS_INVALID",
        path: "status",
        message: `无效的 status：${status ?? "<空>"}`,
        repair: 'status 必须是 "ready"、"clarify" 或 "unsupported" 之一',
      },
    ],
  };
}
