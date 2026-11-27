import { describe, expect, it } from "vitest";
import {
  API_PATHS,
  FIGURE_ERROR_CODES,
  FIGURE_SOURCES,
  FIGURE_TEMPLATE_IDS,
  FIGURE_TEMPLATE_META,
  LIMITS,
  figureGenerateRequestSchema,
  figureLegendItemSchema,
  figureSpecSchema,
  isFigureTemplateId,
  m01FigureSpecSchema,
  m06FigureSpecSchema,
  p03FigureSpecSchema,
  p05FigureSpecSchema,
  validateFigureSpec,
  type FigureGenerateResponse,
  type FigureSpec,
} from "./index.ts";

describe("AI 配图模板元信息与常量（P49）", () => {
  it("首批 4 类模板 ID 与元信息完整对齐", () => {
    expect(FIGURE_TEMPLATE_IDS).toEqual(["M01", "M06", "P03", "P05"]);
    expect(FIGURE_TEMPLATE_META.M01).toEqual({
      id: "M01",
      subject: "math",
      name: "二次函数图像",
    });
    expect(FIGURE_TEMPLATE_META.M06).toEqual({
      id: "M06",
      subject: "math",
      name: "三角形与辅助线",
    });
    expect(FIGURE_TEMPLATE_META.P03).toEqual({
      id: "P03",
      subject: "physics",
      name: "斜面与受力分析",
    });
    expect(FIGURE_TEMPLATE_META.P05).toEqual({
      id: "P05",
      subject: "physics",
      name: "薄透镜成像光路",
    });
    expect(FIGURE_ERROR_CODES).toHaveLength(8);
    expect(FIGURE_SOURCES).toEqual(["live", "record", "replay", "mock", "deterministic"]);
  });

  it("isFigureTemplateId 仅接受首批 4 个合法模板 ID", () => {
    for (const id of FIGURE_TEMPLATE_IDS) {
      expect(isFigureTemplateId(id)).toBe(true);
    }
    expect(isFigureTemplateId("M02")).toBe(false);
    expect(isFigureTemplateId("m01")).toBe(false);
    expect(isFigureTemplateId(null)).toBe(false);
  });

  it("figureLegendItemSchema 去空白并校验长度上限", () => {
    expect(figureLegendItemSchema.parse({ symbol: "  F_N  ", text: "  斜面对物块的支持力  " })).toEqual({
      symbol: "F_N",
      text: "斜面对物块的支持力",
    });
    expect(figureLegendItemSchema.safeParse({ symbol: "   ", text: "说明" }).success).toBe(false);
    expect(figureLegendItemSchema.safeParse({ symbol: "x".repeat(25), text: "说明" }).success).toBe(
      false,
    );
    expect(figureLegendItemSchema.safeParse({ symbol: "F", text: "说".repeat(81) }).success).toBe(
      false,
    );
  });
});

describe("M01 二次函数图像 Schema 与规则校验", () => {
  it("正向用例：自动填充默认布尔开关并通过 validateFigureSpec", () => {
    const parsed = figureSpecSchema.parse({
      templateId: "M01",
      a: 1,
      b: -2,
      c: -3,
      xMin: -3,
      xMax: 5,
      yMin: -6,
      yMax: 10,
      highlightPoints: [{ label: "P", x: 1, y: -4 }],
    });

    expect(parsed.templateId).toBe("M01");
    if (parsed.templateId === "M01") {
      expect(parsed.showAxisOfSymmetry).toBe(true);
      expect(parsed.showVertex).toBe(true);
      expect(parsed.showRoots).toBe(true);
      expect(parsed.showYIntercept).toBe(false);
    }
    expect(validateFigureSpec(parsed)).toEqual({ ok: true });
  });

  it("规则失败：|a| < 0.05 触发 E_FIG_QUADRATIC_A_ZERO", () => {
    const spec = m01FigureSpecSchema.parse({
      templateId: "M01",
      a: 0.02,
      b: 1,
      c: 0,
      xMin: -5,
      xMax: 5,
    });
    const res = validateFigureSpec(spec);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.errors.map((e) => e.code)).toContain("E_FIG_QUADRATIC_A_ZERO");
    }
  });

  it("规则失败：xMin >= xMax 或跨度小于 1 触发 E_FIG_X_RANGE", () => {
    const inverted = m01FigureSpecSchema.parse({
      templateId: "M01",
      a: 1,
      b: 0,
      c: 0,
      xMin: 4,
      xMax: 2,
    });
    const narrow = m01FigureSpecSchema.parse({
      templateId: "M01",
      a: 1,
      b: 0,
      c: 0,
      xMin: 0,
      xMax: 0.5,
    });

    const r1 = validateFigureSpec(inverted);
    const r2 = validateFigureSpec(narrow);
    expect(r1.ok).toBe(false);
    expect(r2.ok).toBe(false);
    if (!r1.ok) expect(r1.errors.map((e) => e.code)).toContain("E_FIG_X_RANGE");
    if (!r2.ok) expect(r2.errors.map((e) => e.code)).toContain("E_FIG_X_RANGE");
  });

  it("规则失败：yMin >= yMax 触发 E_FIG_Y_RANGE", () => {
    const spec = m01FigureSpecSchema.parse({
      templateId: "M01",
      a: 1,
      b: 0,
      c: 0,
      xMin: -4,
      xMax: 4,
      yMin: 5,
      yMax: 5,
    });
    const res = validateFigureSpec(spec);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.errors.map((e) => e.code)).toContain("E_FIG_Y_RANGE");
    }
  });

  it("规则失败：顶点横坐标严重偏离视口触发 E_FIG_VERTEX_OUT_OF_VIEW", () => {
    // a=0.5, b=-20 => vertexX = 20; xMin=-2, xMax=2 => allowed [-10, 10]
    const spec = m01FigureSpecSchema.parse({
      templateId: "M01",
      a: 0.5,
      b: -20,
      c: 0,
      xMin: -2,
      xMax: 2,
    });
    const res = validateFigureSpec(spec);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.errors.map((e) => e.code)).toContain("E_FIG_VERTEX_OUT_OF_VIEW");
    }
  });

  it("Schema 边界拒绝非有限值与超范围数值", () => {
    expect(
      m01FigureSpecSchema.safeParse({
        templateId: "M01",
        a: Number.NaN,
        b: 0,
        c: 0,
        xMin: -5,
        xMax: 5,
      }).success,
    ).toBe(false);
    expect(
      m01FigureSpecSchema.safeParse({
        templateId: "M01",
        a: 11,
        b: 0,
        c: 0,
        xMin: -5,
        xMax: 5,
      }).success,
    ).toBe(false);
  });
});

describe("M06 三角形与辅助线 Schema 与规则校验", () => {
  it("正向用例：标准直角三角形与高线通过校验", () => {
    const spec = m06FigureSpecSchema.parse({
      templateId: "M06",
      vertices: { A: [0, 3], B: [0, 0], C: [4, 0] },
      labels: { A: "A", B: "B", C: "C" },
      auxiliaryLines: [{ kind: "altitude", fromVertex: "B", footLabel: "D", dashed: true }],
      rightAngleAt: "B",
      sideLabels: { AB: "3", BC: "4", CA: "5" },
      angleLabels: [{ vertex: "C", text: "θ" }],
    });
    expect(validateFigureSpec(spec)).toEqual({ ok: true });
  });

  it("规则失败：三点共线（面积 < 0.25）触发 E_FIG_DEGENERATE_TRIANGLE", () => {
    const collinear = m06FigureSpecSchema.parse({
      templateId: "M06",
      vertices: { A: [0, 0], B: [2, 2], C: [4, 4] },
    });
    const res = validateFigureSpec(collinear);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.errors.map((e) => e.code)).toContain("E_FIG_DEGENERATE_TRIANGLE");
    }
  });

  it("规则失败：存在边长 < 0.5 时触发 E_FIG_DEGENERATE_TRIANGLE", () => {
    const shortSide = m06FigureSpecSchema.parse({
      templateId: "M06",
      vertices: { A: [0, 0], B: [0.3, 0], C: [0, 10] },
    });
    const res = validateFigureSpec(shortSide);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.errors.map((e) => e.code)).toContain("E_FIG_DEGENERATE_TRIANGLE");
    }
  });
});

describe("P03 斜面与受力分析 Schema 与规则校验", () => {
  it("正向用例：重力、支持力、摩擦力与自定义角度外力均通过校验", () => {
    const spec = p03FigureSpecSchema.parse({
      templateId: "P03",
      angleDeg: 30,
      blockLabel: "m",
      forces: [
        { label: "G", direction: "down", magnitude: 1.5 },
        { label: "N", direction: "normal_up", magnitude: 1.3 },
        { label: "f", direction: "up_slope", magnitude: 0.8 },
        { label: "F", direction: "custom", customAngleDeg: 15, dashed: false },
      ],
      showAngleLabel: true,
      showFrictionSurface: true,
      showAxes: false,
    });
    expect(validateFigureSpec(spec)).toEqual({ ok: true });
  });

  it("规则失败：custom 方向缺少 customAngleDeg 触发 E_FIG_CUSTOM_FORCE_ANGLE", () => {
    const spec = p03FigureSpecSchema.parse({
      templateId: "P03",
      angleDeg: 37,
      forces: [{ label: "F", direction: "custom" }],
    });
    const res = validateFigureSpec(spec);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.errors.map((e) => e.code)).toContain("E_FIG_CUSTOM_FORCE_ANGLE");
      expect(res.errors[0]?.path).toBe("forces[0].customAngleDeg");
    }
  });

  it("规则失败：力标签原串或去空白后重复触发 E_FIG_DUPLICATE_FORCE_LABEL", () => {
    const spec = p03FigureSpecSchema.parse({
      templateId: "P03",
      angleDeg: 30,
      forces: [
        { label: "F_1", direction: "up_slope" },
        { label: " F _1 ", direction: "down_slope" },
      ],
    });
    const res = validateFigureSpec(spec);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.errors.map((e) => e.code)).toContain("E_FIG_DUPLICATE_FORCE_LABEL");
      expect(res.errors[0]?.path).toBe("forces[1].label");
    }
  });

  it("Schema 边界拒绝空受力列表与越界倾角", () => {
    expect(
      p03FigureSpecSchema.safeParse({
        templateId: "P03",
        angleDeg: 30,
        forces: [],
      }).success,
    ).toBe(false);
    expect(
      p03FigureSpecSchema.safeParse({
        templateId: "P03",
        angleDeg: 5,
        forces: [{ label: "G", direction: "down" }],
      }).success,
    ).toBe(false);
  });
});

describe("P05 薄透镜成像光路 Schema 与规则校验", () => {
  it("正向用例：凸透镜二倍焦距外成像与凹透镜成像通过校验", () => {
    const convex = p05FigureSpecSchema.parse({
      templateId: "P05",
      lensType: "convex",
      focalLength: 3,
      objectDistance: 7.5,
      objectHeight: 1.5,
      showRays: true,
      showFocalPoints: true,
      show2F: true,
      showImage: true,
      objectLabel: "AB",
      imageLabel: "A'B'",
    });
    const concaveAtFocus = p05FigureSpecSchema.parse({
      templateId: "P05",
      lensType: "concave",
      focalLength: 3,
      objectDistance: 3,
      objectHeight: 1.2,
    });
    expect(validateFigureSpec(convex)).toEqual({ ok: true });
    expect(validateFigureSpec(concaveAtFocus)).toEqual({ ok: true });
  });

  it("规则失败：凸透镜物距位于焦点处且未关闭成像时触发 E_FIG_OPTICS_AT_FOCUS", () => {
    const atFocusDefault = p05FigureSpecSchema.parse({
      templateId: "P05",
      lensType: "convex",
      focalLength: 4,
      objectDistance: 4.02,
      objectHeight: 1.5,
    });
    const res = validateFigureSpec(atFocusDefault);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.errors.map((e) => e.code)).toContain("E_FIG_OPTICS_AT_FOCUS");
      expect(res.errors[0]?.repair).toContain("showImage: false");
    }
  });

  it("正向特例：凸透镜一倍焦距显式设置 showImage: false（平行光）允许通过", () => {
    const parallelRays = p05FigureSpecSchema.parse({
      templateId: "P05",
      lensType: "convex",
      focalLength: 4,
      objectDistance: 4,
      objectHeight: 1.5,
      showImage: false,
    });
    expect(validateFigureSpec(parallelRays)).toEqual({ ok: true });
  });
});

describe("AI 配图 HTTP 契约（API_PATHS & figureGenerateRequestSchema）", () => {
  it("API_PATHS.formFigure 正确转义 formId", () => {
    expect(API_PATHS.formFigure("f_1")).toBe("/api/forms/f_1/figure");
    expect(API_PATHS.formFigure("f 1/2")).toBe("/api/forms/f%201%2F2/figure");
  });

  it("figureGenerateRequestSchema 接受最小请求与完整覆盖字段", () => {
    const minimal = figureGenerateRequestSchema.parse({
      baseVersionId: "v_1",
      itemId: "q_01",
    });
    expect(minimal.intent).toBeUndefined();
    expect(minimal.specOverride).toBeUndefined();

    const full = figureGenerateRequestSchema.parse({
      baseVersionId: "v_2",
      itemId: "q_02",
      intent: "  画出开口向上的抛物线并标出顶点  ",
      stemOverride: "  已知函数 y = x^2 - 2x - 3  ",
      optionsOverride: ["  A. (1, -4) ", "B. (-1, 4)"],
      specOverride: {
        templateId: "M01",
        a: 1,
        b: -2,
        c: -3,
        xMin: -3,
        xMax: 5,
      },
      altOverride: "  二次函数图像  ",
      legendOverride: [{ symbol: "V", text: "顶点 (1, -4)" }],
    });

    expect(full.intent).toBe("画出开口向上的抛物线并标出顶点");
    expect(full.stemOverride).toBe("已知函数 y = x^2 - 2x - 3");
    expect(full.optionsOverride).toEqual(["A. (1, -4)", "B. (-1, 4)"]);
    expect(full.altOverride).toBe("二次函数图像");
    expect(full.specOverride?.templateId).toBe("M01");
  });

  it("figureGenerateRequestSchema 拒绝缺失必填字段与超上限覆盖载荷", () => {
    expect(figureGenerateRequestSchema.safeParse({ itemId: "q_01" }).success).toBe(false);
    expect(figureGenerateRequestSchema.safeParse({ baseVersionId: "v_1" }).success).toBe(false);
    expect(
      figureGenerateRequestSchema.safeParse({
        baseVersionId: "v_1",
        itemId: "q_01",
        intent: "x".repeat(301),
      }).success,
    ).toBe(false);
    expect(
      figureGenerateRequestSchema.safeParse({
        baseVersionId: "v_1",
        itemId: "q_01",
        stemOverride: "x".repeat(LIMITS.titleMax + 1),
      }).success,
    ).toBe(false);
    expect(
      figureGenerateRequestSchema.safeParse({
        baseVersionId: "v_1",
        itemId: "q_01",
        optionsOverride: Array.from({ length: LIMITS.optionsMax + 1 }, (_, i) => `选项${String(i)}`),
      }).success,
    ).toBe(false);
    expect(
      figureGenerateRequestSchema.safeParse({
        baseVersionId: "v_1",
        itemId: "q_01",
        altOverride: "x".repeat(LIMITS.optionTextMax + 1),
      }).success,
    ).toBe(false);
    expect(
      figureGenerateRequestSchema.safeParse({
        baseVersionId: "v_1",
        itemId: "q_01",
        legendOverride: Array.from({ length: 9 }, (_, i) => ({
          symbol: `S${String(i)}`,
          text: `说明${String(i)}`,
        })),
      }).success,
    ).toBe(false);
    expect(
      figureGenerateRequestSchema.safeParse({
        baseVersionId: "v_1",
        itemId: "q_01",
        specOverride: { templateId: "UNKNOWN" },
      }).success,
    ).toBe(false);
  });

  it("FigureGenerateResponse 三态判别联合形状完整可窄化", () => {
    const spec: FigureSpec = m01FigureSpecSchema.parse({
      templateId: "M01",
      a: 1,
      b: 0,
      c: -1,
      xMin: -3,
      xMax: 3,
    });

    const responses: readonly FigureGenerateResponse[] = [
      {
        ok: true,
        status: "ready",
        templateId: "M01",
        spec,
        svg: "<svg></svg>",
        width: 480,
        height: 320,
        alt: "二次函数图像",
        legend: [{ symbol: "V", text: "顶点 (0, -1)" }],
        warnings: [],
        cached: false,
        source: "deterministic",
        promptVersion: "fig-v1",
      },
      {
        ok: true,
        status: "clarify",
        question: "请补充斜面倾角与需要标注的力",
        hints: ["例如 30° 光滑斜面"],
        source: "mock",
        promptVersion: "fig-v1",
      },
      {
        ok: true,
        status: "unsupported",
        reason: "暂不支持三维立体几何展开图",
        suggestion: "请改用平面几何辅助线或上传已有图片",
        source: "replay",
        promptVersion: "fig-v1",
      },
    ];

    const statuses = responses.map((res) => res.status);
    expect(statuses).toEqual(["ready", "clarify", "unsupported"]);
  });
});
