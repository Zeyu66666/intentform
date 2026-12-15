/**
 * P50 阶段 2A 数学 6 类确定性 SVG 渲染器单测（M02 / M03 / M04 / M05 / M07 / M08）。
 *
 * 覆盖：
 * - 全部 6 类模板各 ≥ 3 种参数变体（共 21 测例）
 * - validateFigureSpec 契约自洽校验 + validateGeneratedSvg 安全门禁
 * - 零 NaN / Infinity / undefined 校验与二次渲染逐字节一致校验
 * - 核心视觉要素验证：空心/实心端点（M02）、对数裁剪与渐近线（M03）、π 刻度与 ≥160 采样点（M04）、
 *   双曲线双支/准线/焦点（M05）、切线直角方标与圆心角弧（M07）、3D 隐藏棱虚线（M08）
 */

import { describe, expect, it } from "vitest";

import {
  validateFigureSpec,
  type M02FigureSpec,
  type M03FigureSpec,
  type M04FigureSpec,
  type M05FigureSpec,
  type M07FigureSpec,
  type M08FigureSpec,
} from "@intentform/schema";

import { renderM02 } from "./render-m02.ts";
import { renderM03 } from "./render-m03.ts";
import { renderM04 } from "./render-m04.ts";
import { renderM05 } from "./render-m05.ts";
import { renderM07 } from "./render-m07.ts";
import { renderM08 } from "./render-m08.ts";
import { validateGeneratedSvg } from "./sanitize.ts";
import { FIGURE_HEIGHT, FIGURE_WIDTH, type FigureRenderOutput } from "./svg-primitives.ts";

function assertCleanDeterministicSvg(
  renderOnce: () => FigureRenderOutput,
): FigureRenderOutput {
  const first = renderOnce();
  const second = renderOnce();

  expect(first.width).toBe(FIGURE_WIDTH);
  expect(first.height).toBe(FIGURE_HEIGHT);
  expect(first.svg).toBe(second.svg);

  expect(first.svg.startsWith("<svg ")).toBe(true);
  expect(first.svg.endsWith("</svg>")).toBe(true);
  expect(first.svg).toContain(`viewBox="0 0 ${String(FIGURE_WIDTH)} ${String(FIGURE_HEIGHT)}"`);
  expect(first.svg).toContain('<rect width="100%" height="100%" fill="#ffffff"/>');

  expect(first.svg).not.toContain("NaN");
  expect(first.svg).not.toContain("Infinity");
  expect(first.svg).not.toContain("undefined");

  const verdict = validateGeneratedSvg(first.svg);
  expect(verdict).toEqual({ ok: true });

  return first;
}

describe("M02 一次与分段函数渲染器", () => {
  it("M02-1 分段函数含空心圆与实心圆端点及高亮标注点", () => {
    const spec: M02FigureSpec = {
      templateId: "M02",
      segments: [
        { k: 1, b: 2, xStart: -4, xEnd: 0, startOpen: false, endOpen: true },
        { k: -0.5, b: 1, xStart: 0, xEnd: 4, startOpen: false, endOpen: false },
      ],
      xMin: -5,
      xMax: 5,
      highlightPoints: [{ label: "P(2,0)", x: 2, y: 0 }],
    };
    expect(validateFigureSpec(spec)).toEqual({ ok: true });

    const out = assertCleanDeterministicSvg(() => renderM02(spec));
    expect(out.svg).toContain('fill="#ffffff"');
    expect(out.svg).toContain('fill="#111827"');
    expect(out.svg).toContain(">P(2,0)<");
    expect(out.svg).toContain('clip-path="url(#m02-clip)"');
    expect(out.svg).not.toContain('stroke="#cbd5e1"');
    expect(out.svg).not.toContain('stroke="#1d4ed8"');
  });

  it("M02-2 单段一次函数越界裁剪与显式纵轴范围", () => {
    const spec: M02FigureSpec = {
      templateId: "M02",
      segments: [{ k: 3, b: 1, xStart: -6, xEnd: 6, startOpen: true, endOpen: true }],
      xMin: -3,
      xMax: 3,
      yMin: -4,
      yMax: 6,
    };
    expect(validateFigureSpec(spec)).toEqual({ ok: true });

    const out = assertCleanDeterministicSvg(() => renderM02(spec));
    expect(out.svg).toContain("<polyline");
    expect(out.svg).toContain(">O<");
  });

  it("M02-3 三段阶梯/分段函数与 XML 特殊字符转义", () => {
    const spec: M02FigureSpec = {
      templateId: "M02",
      segments: [
        { k: 0, b: -2, xStart: -4, xEnd: -1, endOpen: true },
        { k: 2, b: 0, xStart: -1, xEnd: 1, startOpen: false, endOpen: true },
        { k: 0, b: 3, xStart: 1, xEnd: 4, startOpen: false, endOpen: false },
      ],
      xMin: -5,
      xMax: 5,
      highlightPoints: [{ label: "A<0>&1", x: 0, y: 0 }],
    };
    expect(validateFigureSpec(spec)).toEqual({ ok: true });

    const out = assertCleanDeterministicSvg(() => renderM02(spec));
    expect(out.svg).toContain("A&lt;0&gt;&amp;1");
    expect(out.svg).toContain('fill="#ffffff"');
    expect(out.svg).toContain('fill="#111827"');
  });
});

describe("M03 指数与对数渲染器", () => {
  it("M03-1 同图绘制指数 y=2^x 与对数 y=log2(x)（含关键点与渐近线）", () => {
    const spec: M03FigureSpec = {
      templateId: "M03",
      curves: [
        { kind: "exp", base: 2, label: "y = 2^x" },
        { kind: "log", base: 2, label: "y = log2(x)" },
      ],
      xMin: -3,
      xMax: 6,
      yMin: -4,
      yMax: 6,
      showAsymptote: true,
    };
    expect(validateFigureSpec(spec)).toEqual({ ok: true });

    const out = assertCleanDeterministicSvg(() => renderM03(spec));
    expect(out.svg).toContain("(0, 1)");
    expect(out.svg).toContain("(1, 0)");
    expect(out.svg).toContain(">y = 2^x<");
    expect(out.svg).toContain(">y = log2(x)<");
    expect(out.svg).toContain('stroke-dasharray="5 4"');
  });

  it("M03-2 平移对数函数靠近垂直渐近线安全裁剪无爆炸", () => {
    const spec: M03FigureSpec = {
      templateId: "M03",
      curves: [
        { kind: "log", base: 0.5, scale: 1.5, shiftX: 1, shiftY: 2, label: "f(x)" },
      ],
      xMin: -1,
      xMax: 7,
      showAsymptote: true,
      highlightPoints: [{ label: "M(3,0.5)", x: 3, y: 0.5 }],
    };
    expect(validateFigureSpec(spec)).toEqual({ ok: true });

    const out = assertCleanDeterministicSvg(() => renderM03(spec));
    expect(out.svg).toContain("x = 1");
    expect(out.svg).toContain("(2, 2)");
    expect(out.svg).toContain(">M(3,0.5)<");
  });

  it("M03-3 递减指数函数关闭渐近线显示", () => {
    const spec: M03FigureSpec = {
      templateId: "M03",
      curves: [
        { kind: "exp", base: 0.5, shiftX: -1, shiftY: -1, label: "g(x)" },
      ],
      xMin: -4,
      xMax: 4,
      showAsymptote: false,
    };
    expect(validateFigureSpec(spec)).toEqual({ ok: true });

    const out = assertCleanDeterministicSvg(() => renderM03(spec));
    expect(out.svg).toContain("(-1, 0)");
    expect(out.svg).not.toContain('stroke-dasharray="5 4"');
  });
});

describe("M04 正弦与余弦渲染器", () => {
  it("M04-1 正弦波启用 π 刻度与极值点标注且采样点数 ≥ 160", () => {
    const spec: M04FigureSpec = {
      templateId: "M04",
      waves: [{ kind: "sin", amplitude: 2, omega: 1, label: "y = 2sin(x)" }],
      xMin: -Math.PI,
      xMax: 2 * Math.PI,
      piTicks: true,
      showExtrema: true,
    };
    expect(validateFigureSpec(spec)).toEqual({ ok: true });

    const out = assertCleanDeterministicSvg(() => renderM04(spec));
    expect(out.svg).toContain(">-π<");
    expect(out.svg).toContain(">π/2<");
    expect(out.svg).toContain(">π<");
    expect(out.svg).toContain(">2π<");
    expect(out.svg).toContain("<circle");

    const polyMatch = /<polyline\s+points="([^"]+)"/u.exec(out.svg);
    expect(polyMatch).not.toBeNull();
    const pointPairs = (polyMatch?.[1] ?? "").trim().split(/\s+/u);
    expect(pointPairs.length).toBeGreaterThanOrEqual(160);
  });

  it("M04-2 双波正弦+余弦相位偏移虚实区分与曲线标签", () => {
    const spec: M04FigureSpec = {
      templateId: "M04",
      waves: [
        { kind: "sin", amplitude: 1.5, omega: 1, phase: Math.PI / 6, offset: 0.5, label: "y1 = sin" },
        { kind: "cos", amplitude: 1, omega: 2, phase: 0, offset: 0, label: "y2 = cos" },
      ],
      xMin: -2 * Math.PI,
      xMax: 2 * Math.PI,
      piTicks: true,
      showExtrema: true,
    };
    expect(validateFigureSpec(spec)).toEqual({ ok: true });

    const out = assertCleanDeterministicSvg(() => renderM04(spec));
    expect(out.svg).toContain('stroke-dasharray="7 4"');
    expect(out.svg).toContain(">y1 = sin<");
    expect(out.svg).toContain(">y2 = cos<");
  });

  it("M04-3 关闭 π 刻度与极值圆点时使用数值刻度", () => {
    const spec: M04FigureSpec = {
      templateId: "M04",
      waves: [{ kind: "cos", amplitude: 1, omega: 1.5 }],
      xMin: -4,
      xMax: 4,
      piTicks: false,
      showExtrema: false,
    };
    expect(validateFigureSpec(spec)).toEqual({ ok: true });

    const out = assertCleanDeterministicSvg(() => renderM04(spec));
    expect(out.svg).not.toContain("π");
    expect(out.svg).not.toContain("<circle");
  });

  it("M04-4 默认省略 piTicks 与 showExtrema 时不输出 π 刻度与极值数字，显式开启时正常渲染", () => {
    const defaultSpec: M04FigureSpec = {
      templateId: "M04",
      waves: [{ kind: "sin", amplitude: 1, omega: 1 }],
      xMin: -6,
      xMax: 6,
    };
    expect(validateFigureSpec(defaultSpec)).toEqual({ ok: true });

    const defaultOut = assertCleanDeterministicSvg(() => renderM04(defaultSpec));
    expect(defaultOut.svg).not.toContain("π");
    expect(defaultOut.svg).not.toContain("<circle");
    expect(defaultOut.svg).not.toContain(">1<");
    expect(defaultOut.svg).not.toContain(">-1<");

    const explicitSpec: M04FigureSpec = {
      ...defaultSpec,
      piTicks: true,
      showExtrema: true,
    };
    const explicitOut = assertCleanDeterministicSvg(() => renderM04(explicitSpec));
    expect(explicitOut.svg).toContain(">π<");
    expect(explicitOut.svg).toContain("<circle");
    expect(explicitOut.svg).toContain(">1<");
    expect(explicitOut.svg).toContain(">-1<");
  });
});

describe("M05 圆锥曲线渲染器", () => {
  it("M05-1 水平椭圆含顶点 A1/A2 与焦点 F1/F2", () => {
    const spec: M05FigureSpec = {
      templateId: "M05",
      conicType: "ellipse",
      orientation: "horizontal",
      a: 5,
      b: 3,
      showFoci: true,
      showVertices: true,
    };
    expect(validateFigureSpec(spec)).toEqual({ ok: true });

    const out = assertCleanDeterministicSvg(() => renderM05(spec));
    expect(out.svg).toContain("<polyline");
    expect(out.svg).toContain(">A1<");
    expect(out.svg).toContain(">A2<");
    expect(out.svg).toContain(">F1<");
    expect(out.svg).toContain(">F2<");
  });

  it("M05-2 垂直椭圆平移中心", () => {
    const spec: M05FigureSpec = {
      templateId: "M05",
      conicType: "ellipse",
      orientation: "vertical",
      a: 4,
      b: 2.5,
      center: [1, -1],
      showFoci: true,
      showVertices: true,
    };
    expect(validateFigureSpec(spec)).toEqual({ ok: true });

    const out = assertCleanDeterministicSvg(() => renderM05(spec));
    expect(out.svg).toContain(">A1<");
    expect(out.svg).toContain(">A2<");
    expect(out.svg).toContain(">F1<");
    expect(out.svg).toContain(">F2<");
  });

  it("M05-3 水平双曲线两支独立采样与虚线渐近线", () => {
    const spec: M05FigureSpec = {
      templateId: "M05",
      conicType: "hyperbola",
      orientation: "horizontal",
      a: 3,
      b: 2,
      showFoci: true,
      showAsymptotes: true,
      showVertices: true,
    };
    expect(validateFigureSpec(spec)).toEqual({ ok: true });

    const out = assertCleanDeterministicSvg(() => renderM05(spec));
    const polylineCount = (out.svg.match(/<polyline\b/gu) ?? []).length;
    expect(polylineCount).toBeGreaterThanOrEqual(2);
    expect(out.svg).toContain('stroke-dasharray="5 4"');
    expect(out.svg).toContain(">F1<");
    expect(out.svg).toContain(">F2<");
    expect(out.svg).toContain(">A1<");
    expect(out.svg).toContain(">A2<");
  });

  it("M05-4 垂直抛物线与水平抛物线（含顶点 V、焦点 F 与准线）", () => {
    const verticalSpec: M05FigureSpec = {
      templateId: "M05",
      conicType: "parabola",
      orientation: "vertical",
      a: 1,
      p: 2,
      showFoci: true,
      showDirectrix: true,
      showVertices: true,
    };
    expect(validateFigureSpec(verticalSpec)).toEqual({ ok: true });
    const outV = assertCleanDeterministicSvg(() => renderM05(verticalSpec));
    expect(outV.svg).toContain(">V<");
    expect(outV.svg).toContain(">F<");
    expect(outV.svg).toContain("y = -1");

    const horizontalSpec: M05FigureSpec = {
      templateId: "M05",
      conicType: "parabola",
      orientation: "horizontal",
      a: 1,
      p: 3,
      showFoci: true,
      showDirectrix: true,
      showVertices: true,
    };
    expect(validateFigureSpec(horizontalSpec)).toEqual({ ok: true });
    const outH = assertCleanDeterministicSvg(() => renderM05(horizontalSpec));
    expect(outH.svg).toContain(">V<");
    expect(outH.svg).toContain(">F<");
    expect(outH.svg).toContain("x = -1.5");
  });
});

describe("M07 圆与切线渲染器", () => {
  it("M07-1 圆、圆心 O、弦、切线直角方标及圆心角弧线", () => {
    const spec: M07FigureSpec = {
      templateId: "M07",
      radius: 4,
      centerLabel: "O",
      points: [
        { label: "A", angleDeg: 30 },
        { label: "B", angleDeg: 150 },
        { label: "P", angleDeg: -60 },
      ],
      chords: [
        ["A", "B"],
        ["B", "P"],
      ],
      tangents: [{ atLabel: "P", length: 6, showRightAngle: true }],
      showCenter: true,
      showCentralAngle: ["A", "B"],
    };
    expect(validateFigureSpec(spec)).toEqual({ ok: true });

    const out = assertCleanDeterministicSvg(() => renderM07(spec));
    expect(out.svg).toContain(">O<");
    expect(out.svg).toContain(">A<");
    expect(out.svg).toContain(">B<");
    expect(out.svg).toContain(">P<");
    expect(out.svg).toContain("120°");
    expect(out.svg).toContain("<path");
    expect(out.svg).not.toContain('stroke="#1d4ed8"');
    expect(out.svg).not.toContain('fill="#f8fafc"');
  });

  it("M07-2 双切线（其一隐藏直角记号）与自定义圆心标签", () => {
    const spec: M07FigureSpec = {
      templateId: "M07",
      radius: 3,
      centerLabel: "C",
      points: [
        { label: "M", angleDeg: 0 },
        { label: "N", angleDeg: 90 },
      ],
      tangents: [
        { atLabel: "M", showRightAngle: true },
        { atLabel: "N", length: 5, showRightAngle: false },
      ],
      showCentralAngle: ["M", "N"],
    };
    expect(validateFigureSpec(spec)).toEqual({ ok: true });

    const out = assertCleanDeterministicSvg(() => renderM07(spec));
    expect(out.svg).toContain(">C<");
    expect(out.svg).toContain(">M<");
    expect(out.svg).toContain(">N<");
    expect(out.svg).toContain("90°");
  });

  it("M07-3 隐藏圆心仅保留圆周点与弦", () => {
    const spec: M07FigureSpec = {
      templateId: "M07",
      radius: 5,
      points: [
        { label: "A", angleDeg: 45 },
        { label: "B", angleDeg: 135 },
        { label: "C", angleDeg: 225 },
        { label: "D", angleDeg: 315 },
      ],
      chords: [
        ["A", "B"],
        ["B", "C"],
        ["C", "D"],
        ["D", "A"],
      ],
      showCenter: false,
    };
    expect(validateFigureSpec(spec)).toEqual({ ok: true });

    const out = assertCleanDeterministicSvg(() => renderM07(spec));
    expect(out.svg).not.toContain(">O<");
    expect(out.svg).toContain(">A<");
    expect(out.svg).toContain(">D<");
  });
});

describe("M08 立体几何线框渲染器", () => {
  it("M08-1 长方体 cuboid 隐藏棱虚线 + 高亮棱 + 体对角线辅助线", () => {
    const spec: M08FigureSpec = {
      templateId: "M08",
      solidType: "cuboid",
      dimensions: { width: 5, depth: 3, height: 4 },
      viewAzimuthDeg: 32,
      viewElevationDeg: 24,
      highlightEdges: [["A", "B1"]],
      auxSegments: [{ from: "A", to: "C1", dashed: true }],
      showHiddenDashed: true,
    };
    expect(validateFigureSpec(spec)).toEqual({ ok: true });

    const out = assertCleanDeterministicSvg(() => renderM08(spec));
    expect(out.svg).toContain(">A<");
    expect(out.svg).toContain(">D1<");
    expect(out.svg).toContain('stroke-dasharray="5 4"');
    expect(out.svg).toContain('stroke="#111827"');
    expect(out.svg).not.toContain('stroke="#1d4ed8"');
    expect(out.svg).not.toContain('fill="#f8fafc"');
    expect(out.svg).not.toContain("<circle");
  });

  it("M08-2 三棱锥 triangular_pyramid 自定义顶点与虚线隐藏棱", () => {
    const spec: M08FigureSpec = {
      templateId: "M08",
      solidType: "triangular_pyramid",
      vertexLabels: ["S", "A", "B", "C"],
      viewAzimuthDeg: 30,
      viewElevationDeg: 22,
      showHiddenDashed: true,
    };
    expect(validateFigureSpec(spec)).toEqual({ ok: true });

    const out = assertCleanDeterministicSvg(() => renderM08(spec));
    expect(out.svg).toContain(">S<");
    expect(out.svg).toContain(">A<");
    expect(out.svg).toContain(">B<");
    expect(out.svg).toContain(">C<");
    expect(out.svg).toContain('stroke-dasharray="5 4"');
  });

  it("M08-3 四棱锥 square_pyramid 负方位角视角", () => {
    const spec: M08FigureSpec = {
      templateId: "M08",
      solidType: "square_pyramid",
      dimensions: { width: 4, depth: 4, height: 5 },
      viewAzimuthDeg: -28,
      viewElevationDeg: 28,
      auxSegments: [{ from: "A", to: "C", dashed: true }],
      showHiddenDashed: true,
    };
    expect(validateFigureSpec(spec)).toEqual({ ok: true });

    const out = assertCleanDeterministicSvg(() => renderM08(spec));
    expect(out.svg).toContain(">P<");
    expect(out.svg).toContain(">D<");
    expect(out.svg).toContain('stroke-dasharray="5 4"');
  });

  it("M08-4 三棱柱 prism 关闭隐藏虚线时不含虚线属性", () => {
    const spec: M08FigureSpec = {
      templateId: "M08",
      solidType: "prism",
      dimensions: { width: 4, depth: 3.5, height: 4 },
      viewAzimuthDeg: 25,
      viewElevationDeg: 26,
      showHiddenDashed: false,
    };
    expect(validateFigureSpec(spec)).toEqual({ ok: true });

    const out = assertCleanDeterministicSvg(() => renderM08(spec));
    expect(out.svg).toContain(">A1<");
    expect(out.svg).toContain(">C1<");
    expect(out.svg).not.toContain("stroke-dasharray");
  });

  it("M08-5 重合投影视角（4x3x3 长方体 az=0° el=45°）下 8 个顶点标签互不叠印且不裁切", () => {
    const spec: M08FigureSpec = {
      templateId: "M08",
      solidType: "cuboid",
      dimensions: { width: 4, depth: 3, height: 3 },
      viewAzimuthDeg: 0,
      viewElevationDeg: 45,
      showHiddenDashed: true,
    };
    expect(validateFigureSpec(spec)).toEqual({ ok: true });

    const out = assertCleanDeterministicSvg(() => renderM08(spec));
    const coords = new Map<string, { readonly x: number; readonly y: number }>();
    for (const match of out.svg.matchAll(/<text\b[^>]*\bx="([^"]+)"[^>]*\by="([^"]+)"[^>]*>([^<]+)<\/text>/gu)) {
      const x = Number(match[1]);
      const y = Number(match[2]);
      const label = match[3] ?? "";
      coords.set(label, { x, y });
    }

    const expectedLabels = ["A", "B", "C", "D", "A1", "B1", "C1", "D1"];
    expect(coords.size).toBe(8);
    for (const label of expectedLabels) {
      const pos = coords.get(label);
      expect(pos, `缺少顶点标签 ${label}`).toBeDefined();
      expect(pos!.x).toBeGreaterThanOrEqual(18);
      expect(pos!.x).toBeLessThanOrEqual(FIGURE_WIDTH - 18);
      expect(pos!.y).toBeGreaterThanOrEqual(18);
      expect(pos!.y).toBeLessThanOrEqual(FIGURE_HEIGHT - 18);
    }

    const entries = [...coords.entries()];
    for (let i = 0; i < entries.length; i += 1) {
      for (let j = i + 1; j < entries.length; j += 1) {
        const [l1, p1] = entries[i]!;
        const [l2, p2] = entries[j]!;
        const dist = Math.hypot(p1.x - p2.x, p1.y - p2.y);
        expect(dist, `顶点 ${l1} 与 ${l2} 标签距离过近 (${String(dist)})`).toBeGreaterThanOrEqual(14);
      }
    }
  });
});
