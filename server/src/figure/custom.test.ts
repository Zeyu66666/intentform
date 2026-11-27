/**
 * P51 受约束长尾组合图（`CUSTOM`）确定性渲染测试集。
 *
 * 覆盖：
 * - 固定 12 道模板外三科长尾样题（数学 4 / 物理 4 / 化学 4）
 * - 全部 10 类 `customPrimitiveSchema` 与全部 18 种 `CUSTOM_COMPONENT_PARTS`
 * - 全部 6 类 `curve` 表达式（poly2 / sin / cos / exp / log / reciprocal）
 * - 零 NaN / Infinity / undefined、XML 转义防注入、`validateGeneratedSvg` 与逐字节确定性
 */

import { describe, expect, it } from "vitest";

import {
  CUSTOM_COMPONENT_PARTS,
  customFigureSpecSchema,
  figureTemplateMetaOf,
  validateFigureSpec,
  type CustomFigureSpec,
} from "@intentform/schema";

import {
  FIGURE_HEIGHT,
  FIGURE_WIDTH,
  renderCustom,
  renderFigureSpec,
  SVG_MAX_BYTES,
  SVG_MAX_ELEMENTS,
  validateGeneratedSvg,
} from "./index.ts";

interface LongTailSample {
  readonly id: string;
  readonly subject: "math" | "physics" | "chemistry";
  readonly name: string;
  readonly spec: CustomFigureSpec;
}

const LONG_TAIL_SAMPLES: readonly LongTailSample[] = [
  // ---------------------------- 数学 4 题 ----------------------------
  {
    id: "LT-M1",
    subject: "math",
    name: "反比例函数与矩形面积模型",
    spec: customFigureSpecSchema.parse({
      templateId: "CUSTOM",
      subject: "math",
      title: "反比例函数与矩形面积",
      coordinateSystem: "cartesian",
      xMin: -6,
      xMax: 6,
      yMin: -6,
      yMax: 6,
      primitives: [
        { kind: "curve", expr: "reciprocal", a: 6, xStart: 0.4, xEnd: 5.8, label: "y=6/x" },
        { kind: "curve", expr: "reciprocal", a: 6, xStart: -5.8, xEnd: -0.4, dashed: true },
        { kind: "rect", x: 0, y: 0, width: 2, height: 3, fill: "hatch", label: "S=6" },
        { kind: "point", x: 2, y: 3, label: "P(2,3)", style: "solid" },
        { kind: "segment", from: [2, 0], to: [2, 3], dashed: true },
        { kind: "segment", from: [0, 3], to: [2, 3], dashed: true },
        { kind: "note", x: -3.2, y: 4.5, text: "矩形面积恒为 |k|", align: "middle" },
      ],
    }),
  },
  {
    id: "LT-M2",
    subject: "math",
    name: "抛物线与一次直线交点封闭区域",
    spec: customFigureSpecSchema.parse({
      templateId: "CUSTOM",
      subject: "math",
      title: "抛物线与直线围成封闭区域",
      coordinateSystem: "cartesian",
      xMin: -3,
      xMax: 5,
      yMin: -2,
      yMax: 8,
      primitives: [
        {
          kind: "polyline",
          points: [
            [0, 0],
            [0.5, 0.25],
            [1, 1],
            [1.5, 2.25],
            [2, 4],
            [2.5, 6.25],
            [3, 6],
            [2, 4],
            [1, 2],
            [0, 0],
          ],
          closed: true,
          fill: "light",
          label: "D",
        },
        { kind: "curve", expr: "poly2", a: 1, b: 0, c: 0, xStart: -2.5, xEnd: 2.8, label: "y=x^2" },
        { kind: "segment", from: [-1, -2], to: [3, 6], emphasize: true, label: "y=2x" },
        { kind: "point", x: 0, y: 0, label: "O", style: "solid" },
        { kind: "point", x: 2, y: 4, label: "A(2,4)", style: "solid" },
      ],
    }),
  },
  {
    id: "LT-M3",
    subject: "math",
    name: "圆内接四边形与外角定理",
    spec: customFigureSpecSchema.parse({
      templateId: "CUSTOM",
      subject: "math",
      title: "圆内接四边形与外角",
      coordinateSystem: "canvas",
      primitives: [
        { kind: "circle", cx: 48, cy: 30, r: 20, label: "O" },
        {
          kind: "polyline",
          points: [
            [34, 16],
            [62, 16],
            [68, 30],
            [42, 49],
          ],
          closed: true,
          fill: "light",
        },
        { kind: "segment", from: [42, 49], to: [84, 30], dashed: false, emphasize: true, label: "延长线" },
        { kind: "point", x: 34, y: 16, label: "A" },
        { kind: "point", x: 62, y: 16, label: "B" },
        { kind: "point", x: 68, y: 30, label: "C" },
        { kind: "point", x: 42, y: 49, label: "D" },
        { kind: "point", x: 84, y: 30, label: "E" },
        { kind: "angle_mark", vertex: [68, 30], arm1: [62, 16], arm2: [84, 30], label: "α" },
        { kind: "angle_mark", vertex: [34, 16], arm1: [62, 16], arm2: [42, 49], label: "β" },
      ],
    }),
  },
  {
    id: "LT-M4",
    subject: "math",
    name: "直角梯形动点路径与轨迹弧",
    spec: customFigureSpecSchema.parse({
      templateId: "CUSTOM",
      subject: "math",
      title: "直角梯形动点路径",
      coordinateSystem: "canvas",
      primitives: [
        {
          kind: "polyline",
          points: [
            [18, 48],
            [18, 16],
            [56, 16],
            [82, 48],
          ],
          closed: true,
          fill: "none",
        },
        { kind: "angle_mark", vertex: [18, 48], arm1: [18, 16], arm2: [82, 48], rightAngle: true },
        { kind: "angle_mark", vertex: [18, 16], arm1: [18, 48], arm2: [56, 16], rightAngle: true },
        { kind: "segment", from: [18, 16], to: [46, 16], arrow: "end", emphasize: true, label: "v=2cm/s" },
        { kind: "point", x: 46, y: 16, label: "P(t)", style: "open" },
        { kind: "arc", cx: 18, cy: 48, r: 22, startDeg: -60, endDeg: 0, dashed: true, label: "弧" },
        { kind: "segment", from: [18, 48], to: [46, 16], dashed: true, label: "DP" },
      ],
    }),
  },

  // ---------------------------- 物理 4 题 ----------------------------
  {
    id: "LT-P1",
    subject: "physics",
    name: "凸透镜与平面镜两段组合光路",
    spec: customFigureSpecSchema.parse({
      templateId: "CUSTOM",
      subject: "physics",
      title: "凸透镜与平面镜组合光路",
      coordinateSystem: "canvas",
      primitives: [
        { kind: "segment", from: [6, 32], to: [94, 32], dashed: true, label: "主光轴" },
        { kind: "segment", from: [14, 32], to: [14, 18], arrow: "end", emphasize: true, label: "AB" },
        { kind: "component", part: "convex_lens", x: 42, y: 32, scale: 1.0, label: "L" },
        { kind: "component", part: "mirror", x: 78, y: 32, scale: 1.0, rotateDeg: 25, label: "M" },
        { kind: "segment", from: [14, 18], to: [42, 18], arrow: "end" },
        { kind: "segment", from: [42, 18], to: [76, 36], arrow: "end", emphasize: true },
        { kind: "segment", from: [76, 36], to: [62, 54], arrow: "end", emphasize: true },
        { kind: "angle_mark", vertex: [76, 36], arm1: [42, 18], arm2: [62, 54], label: "2θ" },
        { kind: "note", x: 50, y: 8, text: "先折射后反射两段光路", align: "middle" },
      ],
    }),
  },
  {
    id: "LT-P2",
    subject: "physics",
    name: "三棱镜色散偏折与凹透镜发散组合",
    spec: customFigureSpecSchema.parse({
      templateId: "CUSTOM",
      subject: "physics",
      title: "三棱镜色散与凹透镜",
      coordinateSystem: "canvas",
      primitives: [
        { kind: "component", part: "prism", x: 36, y: 32, scale: 1.15, label: "三棱镜" },
        { kind: "component", part: "concave_lens", x: 74, y: 32, scale: 1.0, label: "凹透镜" },
        { kind: "segment", from: [8, 34], to: [29, 30], arrow: "end", emphasize: true, label: "白光" },
        { kind: "segment", from: [29, 30], to: [43, 32], arrow: "none" },
        { kind: "segment", from: [43, 32], to: [72, 26], arrow: "end", label: "红" },
        { kind: "segment", from: [43, 32], to: [72, 38], arrow: "end", dashed: true, label: "紫" },
        { kind: "segment", from: [76, 26], to: [94, 20], arrow: "end" },
        { kind: "segment", from: [76, 38], to: [94, 46], arrow: "end", dashed: true },
      ],
    }),
  },
  {
    id: "LT-P3",
    subject: "physics",
    name: "斜面上物块-定滑轮-弹簧测力计复合系统",
    spec: customFigureSpecSchema.parse({
      templateId: "CUSTOM",
      subject: "physics",
      title: "斜面滑轮弹簧复合力学系统",
      coordinateSystem: "canvas",
      primitives: [
        {
          kind: "polyline",
          points: [
            [12, 52],
            [72, 52],
            [72, 20],
          ],
          closed: true,
          fill: "hatch",
        },
        { kind: "angle_mark", vertex: [12, 52], arm1: [72, 52], arm2: [72, 20], label: "30°" },
        { kind: "rect", x: 34, y: 31, width: 12, height: 8, rotateDeg: -28, fill: "light", label: "m" },
        { kind: "component", part: "pulley", x: 74, y: 18, scale: 0.9, label: "定滑轮" },
        { kind: "component", part: "spring", x: 56, y: 26, scale: 0.75, rotateDeg: -28, label: "k" },
        { kind: "segment", from: [44, 33], to: [72, 18], emphasize: true },
        { kind: "segment", from: [76, 20], to: [76, 44], arrow: "both", label: "T" },
        { kind: "rect", x: 71, y: 44, width: 10, height: 10, fill: "light", label: "M" },
      ],
    }),
  },
  {
    id: "LT-P4",
    subject: "physics",
    name: "惠斯通电桥非平衡电路",
    spec: customFigureSpecSchema.parse({
      templateId: "CUSTOM",
      subject: "physics",
      title: "惠斯通电桥测量电路",
      coordinateSystem: "canvas",
      primitives: [
        { kind: "component", part: "battery", x: 14, y: 32, rotateDeg: 90, label: "E" },
        { kind: "component", part: "switch", x: 26, y: 52, label: "S" },
        { kind: "component", part: "resistor", x: 42, y: 18, rotateDeg: -30, label: "R1" },
        { kind: "component", part: "resistor", x: 68, y: 18, rotateDeg: 30, label: "R2" },
        { kind: "component", part: "resistor", x: 42, y: 42, rotateDeg: 30, label: "R3" },
        { kind: "component", part: "resistor", x: 68, y: 42, rotateDeg: -30, label: "Rx" },
        { kind: "component", part: "ammeter", x: 55, y: 30, rotateDeg: 90, scale: 0.85, label: "G" },
        { kind: "component", part: "voltmeter", x: 88, y: 30, rotateDeg: 90, scale: 0.85, label: "V" },
        { kind: "component", part: "bulb", x: 26, y: 12, scale: 0.75, label: "L" },
        { kind: "segment", from: [14, 12], to: [30, 30] },
        { kind: "segment", from: [30, 30], to: [80, 30], dashed: true },
        { kind: "point", x: 30, y: 30, label: "A" },
        { kind: "point", x: 80, y: 30, label: "B" },
      ],
    }),
  },

  // ---------------------------- 化学 4 题 ----------------------------
  {
    id: "LT-C1",
    subject: "chemistry",
    name: "气体发生-洗气除杂-干燥-收集与尾气吸收串联",
    spec: customFigureSpecSchema.parse({
      templateId: "CUSTOM",
      subject: "chemistry",
      title: "氯气制备净化收集与尾气处理",
      coordinateSystem: "canvas",
      primitives: [
        { kind: "component", part: "burner", x: 14, y: 50, scale: 0.85, label: "加热" },
        { kind: "component", part: "flask", x: 14, y: 34, scale: 0.9, label: "A" },
        { kind: "component", part: "funnel", x: 14, y: 16, scale: 0.85, label: "分液" },
        { kind: "segment", from: [18, 28], to: [34, 28], arrow: "end" },
        { kind: "component", part: "gas_jar", x: 40, y: 36, scale: 0.9, label: "饱和食盐水" },
        { kind: "segment", from: [46, 28], to: [58, 28], arrow: "end" },
        { kind: "component", part: "gas_jar", x: 64, y: 36, scale: 0.9, label: "浓硫酸" },
        { kind: "segment", from: [70, 28], to: [82, 34], arrow: "end" },
        { kind: "component", part: "beaker", x: 88, y: 40, scale: 0.9, label: "NaOH" },
      ],
    }),
  },
  {
    id: "LT-C2",
    subject: "chemistry",
    name: "双烧杯铜锌原电池与盐桥装置",
    spec: customFigureSpecSchema.parse({
      templateId: "CUSTOM",
      subject: "chemistry",
      title: "铜锌原电池与盐桥",
      coordinateSystem: "canvas",
      primitives: [
        { kind: "component", part: "beaker", x: 28, y: 42, scale: 1.25, label: "ZnSO4" },
        { kind: "component", part: "beaker", x: 72, y: 42, scale: 1.25, label: "CuSO4" },
        { kind: "rect", x: 21, y: 26, width: 3, height: 22, fill: "light", label: "Zn" },
        { kind: "rect", x: 76, y: 26, width: 3, height: 22, fill: "hatch", label: "Cu" },
        {
          kind: "polyline",
          points: [
            [33, 42],
            [33, 24],
            [67, 24],
            [67, 42],
          ],
          label: "盐桥",
        },
        { kind: "component", part: "voltmeter", x: 50, y: 12, scale: 0.9, label: "V" },
        { kind: "segment", from: [22.5, 26], to: [42, 12], arrow: "end", emphasize: true, label: "e-" },
        { kind: "segment", from: [58, 12], to: [77.5, 26], arrow: "end", emphasize: true },
      ],
    }),
  },
  {
    id: "LT-C3",
    subject: "chemistry",
    name: "电解水双试管装置",
    spec: customFigureSpecSchema.parse({
      templateId: "CUSTOM",
      subject: "chemistry",
      title: "电解水装置示意",
      coordinateSystem: "canvas",
      primitives: [
        { kind: "component", part: "beaker", x: 50, y: 40, scale: 1.6, label: "稀Na2SO4" },
        { kind: "component", part: "test_tube", x: 40, y: 28, rotateDeg: 180, scale: 1.0, label: "H2" },
        { kind: "component", part: "test_tube", x: 60, y: 28, rotateDeg: 180, scale: 1.0, label: "O2" },
        { kind: "component", part: "battery", x: 20, y: 16, scale: 0.9, label: "直流电源" },
        { kind: "component", part: "switch", x: 80, y: 16, scale: 0.9, label: "K" },
        { kind: "segment", from: [20, 22], to: [40, 44], dashed: false },
        { kind: "segment", from: [80, 22], to: [60, 44], dashed: false },
        { kind: "note", x: 50, y: 10, text: "V(H2) : V(O2) = 2 : 1", align: "middle" },
      ],
    }),
  },
  {
    id: "LT-C4",
    subject: "chemistry",
    name: "强酸滴定弱碱 pH 突变曲线",
    spec: customFigureSpecSchema.parse({
      templateId: "CUSTOM",
      subject: "chemistry",
      title: "强酸滴定弱碱 pH 曲线",
      coordinateSystem: "cartesian",
      xMin: 0,
      xMax: 40,
      yMin: 0,
      yMax: 14,
      primitives: [
        {
          kind: "polyline",
          points: [
            [0, 11.1],
            [5, 9.8],
            [10, 9.25],
            [15, 8.8],
            [19, 8.0],
            [20, 5.28],
            [21, 2.7],
            [25, 2.0],
            [35, 1.5],
          ],
          label: "pH曲线",
        },
        { kind: "segment", from: [20, 0], to: [20, 5.28], dashed: true },
        { kind: "segment", from: [0, 5.28], to: [20, 5.28], dashed: true },
        { kind: "segment", from: [0, 7], to: [40, 7], dashed: true, label: "pH=7" },
        { kind: "point", x: 10, y: 9.25, label: "半等当点", style: "open" },
        { kind: "point", x: 20, y: 5.28, label: "滴定终点", style: "solid" },
        { kind: "note", x: 29, y: 11.5, text: "甲基橙变色范围", align: "middle" },
      ],
    }),
  },
];

describe("CUSTOM 长尾组合图确定性渲染器（P51）", () => {
  it("固定 12 道模板外三科样题全数合法、过净室校验、零 NaN/Infinity 且逐字节确定", () => {
    expect(LONG_TAIL_SAMPLES).toHaveLength(12);
    expect(LONG_TAIL_SAMPLES.filter((s) => s.subject === "math")).toHaveLength(4);
    expect(LONG_TAIL_SAMPLES.filter((s) => s.subject === "physics")).toHaveLength(4);
    expect(LONG_TAIL_SAMPLES.filter((s) => s.subject === "chemistry")).toHaveLength(4);

    for (const sample of LONG_TAIL_SAMPLES) {
      expect(validateFigureSpec(sample.spec), sample.name).toEqual({ ok: true });
      const meta = figureTemplateMetaOf(sample.spec);
      expect(meta.id).toBe("CUSTOM");
      expect(meta.subject).toBe(sample.subject);

      const first = renderFigureSpec(sample.spec);
      const second = renderCustom(sample.spec);

      expect(first.width).toBe(FIGURE_WIDTH);
      expect(first.height).toBe(FIGURE_HEIGHT);
      expect(first.svg).toBe(second.svg);
      expect(first.svg.startsWith("<svg ")).toBe(true);
      expect(first.svg.endsWith("</svg>")).toBe(true);
      expect(first.svg).toContain('fill="#ffffff"');
      expect(first.svg).not.toMatch(/\b(?:NaN|Infinity|undefined)\b/u);
      expect(validateGeneratedSvg(first.svg), sample.name).toEqual({ ok: true });
    }
  });

  it("覆盖全部 18 种 CUSTOM_COMPONENT_PARTS（含缩放、旋转与标签）", () => {
    const spec = customFigureSpecSchema.parse({
      templateId: "CUSTOM",
      subject: "physics",
      title: "18 种标准元件全览",
      coordinateSystem: "canvas",
      primitives: CUSTOM_COMPONENT_PARTS.map((part, idx) => ({
        kind: "component" as const,
        part,
        x: 10 + (idx % 6) * 16,
        y: 12 + Math.floor(idx / 6) * 18,
        scale: 0.75 + (idx % 3) * 0.15,
        rotateDeg: idx % 2 === 0 ? 0 : 15,
        label: part,
      })),
    });

    expect(validateFigureSpec(spec)).toEqual({ ok: true });
    const out = renderCustom(spec);
    expect(out.svg).not.toMatch(/\b(?:NaN|Infinity|undefined)\b/u);
    expect(validateGeneratedSvg(out.svg)).toEqual({ ok: true });
    for (const part of CUSTOM_COMPONENT_PARTS) {
      expect(out.svg).toContain(`>${part}</text>`);
    }
  });

  it("全部 6 种 curve 表达式（poly2/sin/cos/exp/log/reciprocal）含渐近线与边界均光滑无 NaN", () => {
    const spec = customFigureSpecSchema.parse({
      templateId: "CUSTOM",
      subject: "math",
      coordinateSystem: "cartesian",
      xMin: -4,
      xMax: 6,
      yMin: -6,
      yMax: 6,
      primitives: [
        { kind: "curve", expr: "poly2", a: 0.5, b: -1, c: -2, xStart: -4, xEnd: 6, label: "poly2" },
        { kind: "curve", expr: "sin", a: 2, b: 1, c: 0, xStart: -4, xEnd: 6, label: "sin" },
        { kind: "curve", expr: "cos", a: 1.5, b: 1, c: 1, xStart: -4, xEnd: 6, dashed: true, label: "cos" },
        { kind: "curve", expr: "exp", a: 1, b: 0.5, c: -1, xStart: -4, xEnd: 4, label: "exp" },
        { kind: "curve", expr: "log", a: 2, b: 2, c: 0, xStart: -1, xEnd: 6, label: "log2" },
        { kind: "curve", expr: "reciprocal", a: 2, b: 0, c: 0, xStart: -4, xEnd: 4, label: "2/x" },
      ],
    });

    expect(validateFigureSpec(spec)).toEqual({ ok: true });
    const out = renderCustom(spec);
    expect(out.svg).toContain('clip-path="url(#custom-plot-clip)"');
    expect(out.svg).not.toMatch(/\b(?:NaN|Infinity|undefined)\b/u);
    expect(validateGeneratedSvg(out.svg)).toEqual({ ok: true });
  });

  it("XML 特殊字符在标题/标签/注释中被严格转义，不破坏 SVG 结构或净室校验", () => {
    const spec = customFigureSpecSchema.parse({
      templateId: "CUSTOM",
      subject: "math",
      title: 'x < 2 & y > "0"',
      coordinateSystem: "canvas",
      primitives: [
        { kind: "point", x: 20, y: 20, label: "A<1>" },
        { kind: "note", x: 50, y: 30, text: `f(x) < g(x) & 'a' != "b"`, align: "middle" },
      ],
    });

    const out = renderCustom(spec);
    expect(out.svg).toContain("&lt;");
    expect(out.svg).toContain("&gt;");
    expect(out.svg).toContain("&amp;");
    expect(validateGeneratedSvg(out.svg)).toEqual({ ok: true });
  });

  it("对抗回归(a)：直接传极限小跨度 cartesian 视口调 renderCustom 不会产生 Infinity/NaN", () => {
    const spec = customFigureSpecSchema.parse({
      templateId: "CUSTOM",
      subject: "math",
      coordinateSystem: "cartesian",
      xMin: 0,
      xMax: 5e-304,
      yMin: 0,
      yMax: 5e-304,
      primitives: [
        { kind: "point", x: 1, y: 1, label: "P" },
        { kind: "circle", cx: 0, cy: 0, r: 2 },
        { kind: "rect", x: 0, y: 0, width: 2, height: 2 },
        { kind: "curve", expr: "sin", a: 1, b: 1, xStart: 0, xEnd: 5e-304 },
      ],
    });

    const out = renderCustom(spec);
    expect(out.svg).not.toMatch(/\b(?:NaN|Infinity|undefined)\b/u);
    expect(validateGeneratedSvg(out.svg)).toEqual({ ok: true });
  });

  it("对抗回归(b)：validateGeneratedSvg 拦截属性中的 Infinity/NaN，但不误伤 <text> 文本内容", () => {
    const badInf = validateGeneratedSvg('<svg><circle cx="Infinity" cy="0" r="10"/></svg>');
    expect(badInf.ok).toBe(false);
    const badNegInf = validateGeneratedSvg('<svg><path d="M 0 -Infinity L 10 10"/></svg>');
    expect(badNegInf.ok).toBe(false);
    const badNaN = validateGeneratedSvg('<svg><g transform="translate(NaN,0)"/></svg>');
    expect(badNaN.ok).toBe(false);

    const okText = validateGeneratedSvg('<svg><text x="10" y="20">Infinity and NaN</text></svg>');
    expect(okText).toEqual({ ok: true });
  });

  it("对抗回归(c)：40 条高频正弦 curve 原语合并为单 path，体积 < 128 KiB 且节点 <= 800", () => {
    const spec = customFigureSpecSchema.parse({
      templateId: "CUSTOM",
      subject: "math",
      coordinateSystem: "cartesian",
      xMin: -10,
      xMax: 10,
      yMin: -2,
      yMax: 2,
      primitives: Array.from({ length: 40 }, (_, i) => ({
        kind: "curve" as const,
        expr: "sin" as const,
        a: 10,
        b: 10 + (i % 5),
        c: (i - 20) * 0.05,
        xStart: -10,
        xEnd: 10,
      })),
    });

    expect(validateFigureSpec(spec)).toEqual({ ok: true });
    const out = renderCustom(spec);
    const bytes = Buffer.byteLength(out.svg, "utf8");
    const tagCount = (out.svg.match(/<[a-zA-Z][^>]*>/gu) ?? []).length;
    expect(bytes).toBeLessThan(SVG_MAX_BYTES);
    expect(tagCount).toBeLessThanOrEqual(SVG_MAX_ELEMENTS);
    expect(out.svg).not.toMatch(/\b(?:NaN|Infinity|undefined)\b/u);
    expect(validateGeneratedSvg(out.svg)).toEqual({ ok: true });
  });
});
