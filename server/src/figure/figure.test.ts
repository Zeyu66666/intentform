/**
 * P49 确定性 SVG 引擎、安全校验器与并发/LRU 执行器单测。
 *
 * 覆盖：
 * - 4 类模板（M01 / M06 / P03 / P05）16+ 合法渲染用例
 * - 确定性字节级一致校验
 * - 8+ 负向/边界用例（含 u≈f 平行光警告、越界警告、各类恶意 SVG 拦截）
 * - 并发队列满抛 `figure_busy` 与 LRU 缓存命中/驱逐/跨教师隔离
 */

import { describe, expect, it } from "vitest";

import type { FigureSpec, M01FigureSpec, M06FigureSpec, P03FigureSpec, P05FigureSpec } from "@intentform/schema";

import {
  createDefaultFigureExecutor,
  createFigureExecutor,
  FIGURE_HEIGHT,
  FIGURE_WIDTH,
  FigureBusyError,
  figureCacheKey,
  isFigureBusyError,
  renderFigureSpec,
  SVG_MAX_BYTES,
  SVG_MAX_ELEMENTS,
  validateGeneratedSvg,
} from "./index.ts";

function assertValidCanvasSvg(svg: string): void {
  expect(svg.startsWith("<svg ")).toBe(true);
  expect(svg.endsWith("</svg>")).toBe(true);
  expect(svg).toContain(`viewBox="0 0 ${String(FIGURE_WIDTH)} ${String(FIGURE_HEIGHT)}"`);
  expect(svg).toContain('<rect width="100%" height="100%" fill="#ffffff"/>');
  const verdict = validateGeneratedSvg(svg);
  expect(verdict).toEqual({ ok: true });
}

describe("确定性 SVG 引擎（M01 / M06 / P03 / P05）", () => {
  const m01Cases: readonly { readonly name: string; readonly spec: M01FigureSpec; readonly expectContains: readonly string[] }[] = [
    {
      name: "M01-1 开口向上含双实根、顶点与对称轴",
      spec: {
        templateId: "M01",
        a: 1,
        b: -2,
        c: -3,
        xMin: -3,
        xMax: 5,
        showAxisOfSymmetry: true,
        showVertex: true,
        showRoots: true,
        showYIntercept: false,
      },
      expectContains: ["<polyline", "x = 1", "(1, -4)", "(-1, 0)", "(3, 0)"],
    },
    {
      name: "M01-2 开口向下显式 y 范围 + y 截距 + 自定义高亮点",
      spec: {
        templateId: "M01",
        a: -1,
        b: 2,
        c: 3,
        xMin: -3,
        xMax: 5,
        yMin: -5,
        yMax: 6,
        showAxisOfSymmetry: true,
        showVertex: true,
        showRoots: true,
        showYIntercept: true,
        highlightPoints: [{ label: "P(2,3)", x: 2, y: 3 }],
      },
      expectContains: ["(1, 4)", "(0, 3)", "P(2,3)", "(-1, 0)", "(3, 0)"],
    },
    {
      name: "M01-3 判别式为零相切于 x 轴且隐藏顶点仅显单根",
      spec: {
        templateId: "M01",
        a: 1,
        b: -4,
        c: 4,
        xMin: -1,
        xMax: 5,
        showAxisOfSymmetry: false,
        showVertex: false,
        showRoots: true,
        showYIntercept: true,
      },
      expectContains: ["(2, 0)", "(0, 4)"],
    },
    {
      name: "M01-4 无实根抛物线与 XML 特殊字符标签转义",
      spec: {
        templateId: "M01",
        a: 0.5,
        b: 0,
        c: 2,
        xMin: -4,
        xMax: 4,
        showAxisOfSymmetry: true,
        showVertex: true,
        showRoots: true,
        showYIntercept: false,
        highlightPoints: [{ label: "A<1>&\"x\"", x: 2, y: 4 }],
      },
      expectContains: ["(0, 2)", "A&lt;1&gt;&amp;&quot;x&quot;"],
    },
  ];

  const m06Cases: readonly { readonly name: string; readonly spec: M06FigureSpec; readonly expectContains: readonly string[] }[] = [
    {
      name: "M06-1 锐角三角形 + 高线垂足 D + 边长标 + 角标",
      spec: {
        templateId: "M06",
        vertices: { A: [1, 5], B: [0, 0], C: [6, 0] },
        auxiliaryLines: [{ kind: "altitude", fromVertex: "A", footLabel: "D", dashed: true }],
        sideLabels: { AB: "c", BC: "a", CA: "b" },
        angleLabels: [{ vertex: "B", text: "60°" }],
      },
      expectContains: ["<polygon", ">A<", ">B<", ">C<", ">D<", ">60°<", 'stroke-dasharray="5 4"'],
    },
    {
      name: "M06-2 钝角三角形高线落于底边延长线上",
      spec: {
        templateId: "M06",
        vertices: { A: [-2, 4], B: [0, 0], C: [5, 0] },
        auxiliaryLines: [{ kind: "altitude", fromVertex: "A", footLabel: "H" }],
      },
      expectContains: [">H<", 'stroke-dasharray="4 4"'],
    },
    {
      name: "M06-3 中线 + 角平分线 + 垂直平分线 + 普通连线",
      spec: {
        templateId: "M06",
        vertices: { A: [2, 5], B: [0, 0], C: [7, 0] },
        auxiliaryLines: [
          { kind: "median", fromVertex: "A", footLabel: "M" },
          { kind: "angle_bisector", fromVertex: "B", footLabel: "E", dashed: false },
          { kind: "perpendicular_bisector", fromVertex: "C", footLabel: "N" },
          { kind: "segment", fromVertex: "C", footLabel: "K" },
        ],
      },
      expectContains: [">M<", ">E<", ">N<", ">K<"],
    },
    {
      name: "M06-4 直角三角形自定义顶点标签与直角方标",
      spec: {
        templateId: "M06",
        vertices: { A: [0, 4], B: [3, 0], C: [0, 0] },
        labels: { A: "P", B: "Q", C: "R" },
        rightAngleAt: "C",
        sideLabels: { BC: "3", CA: "4", AB: "5" },
      },
      expectContains: [">P<", ">Q<", ">R<", ">3<", ">4<", ">5<"],
    },
  ];

  const p03Cases: readonly { readonly name: string; readonly spec: P03FigureSpec; readonly expectContains: readonly string[] }[] = [
    {
      name: "P03-1 标准 30° 斜面 + 重力 G / 支持力 N / 摩擦力 f",
      spec: {
        templateId: "P03",
        angleDeg: 30,
        forces: [
          { label: "G", direction: "down", magnitude: 1.2 },
          { label: "N", direction: "normal_up", magnitude: 1 },
          { label: "f", direction: "up_slope", magnitude: 0.8 },
        ],
        showAngleLabel: true,
      },
      expectContains: ["30°", ">G<", ">N<", ">f<"],
    },
    {
      name: "P03-2 陡峭 60° 粗糙斜面 + 正交虚线坐标系 + 物块标签",
      spec: {
        templateId: "P03",
        angleDeg: 60,
        blockLabel: "m",
        forces: [
          { label: "mg", direction: "down" },
          { label: "F_N", direction: "normal_up" },
        ],
        showFrictionSurface: true,
        showAxes: true,
      },
      expectContains: ["60°", ">m<", ">mg<", ">F_N<", ">x<", ">y<"],
    },
    {
      name: "P03-3 平缓 15° 斜面 + 水平力与虚线分力",
      spec: {
        templateId: "P03",
        angleDeg: 15,
        forces: [
          { label: "F_1", direction: "horizontal_right" },
          { label: "F_2", direction: "horizontal_left", dashed: true },
          { label: "G_x", direction: "down_slope", dashed: true },
        ],
      },
      expectContains: ["15°", ">F_1<", ">F_2<", ">G_x<", 'stroke-dasharray="5 4"'],
    },
    {
      name: "P03-4 自定义角度拉力 + 隐藏倾角标",
      spec: {
        templateId: "P03",
        angleDeg: 37,
        forces: [
          { label: "T", direction: "custom", customAngleDeg: 45, magnitude: 1.3 },
          { label: "G", direction: "down", magnitude: 1.1 },
        ],
        showAngleLabel: false,
      },
      expectContains: [">T<", ">G<"],
    },
  ];

  const p05Cases: readonly { readonly name: string; readonly spec: P05FigureSpec; readonly expectContains: readonly string[] }[] = [
    {
      name: "P05-1 凸透镜 u > 2f 成倒立缩小实像",
      spec: {
        templateId: "P05",
        lensType: "convex",
        focalLength: 2,
        objectDistance: 5,
        objectHeight: 1.4,
      },
      expectContains: [">O<", ">F<", ">F&#39;<", ">2F<", ">2F&#39;<", ">A<", ">B<", ">A&#39;<", ">B&#39;<"],
    },
    {
      name: "P05-2 凸透镜 f < u < 2f 成倒立放大实像",
      spec: {
        templateId: "P05",
        lensType: "convex",
        focalLength: 2,
        objectDistance: 3,
        objectHeight: 1.0,
      },
      expectContains: [">F<", ">A&#39;<", ">B&#39;<"],
    },
    {
      name: "P05-3 凸透镜 u < f 成正立放大虚像（虚箭头 + 反向虚延长线）",
      spec: {
        templateId: "P05",
        lensType: "convex",
        focalLength: 3,
        objectDistance: 1.8,
        objectHeight: 1.0,
      },
      expectContains: ['stroke-dasharray="4 4"', 'stroke-dasharray="5 4"', ">A&#39;<", ">B&#39;<"],
    },
    {
      name: "P05-4 凹透镜成正立缩小虚像 + 自定义物/像标签",
      spec: {
        templateId: "P05",
        lensType: "concave",
        focalLength: 2.5,
        objectDistance: 5,
        objectHeight: 1.5,
        objectLabel: "Obj",
        imageLabel: "Img",
      },
      expectContains: [">Obj<", ">Img<", 'stroke-dasharray="4 4"'],
    },
  ];

  const allValidCases = [...m01Cases, ...m06Cases, ...p03Cases, ...p05Cases];

  for (const testCase of allValidCases) {
    it(testCase.name, () => {
      const result = renderFigureSpec(testCase.spec);
      expect(result.width).toBe(FIGURE_WIDTH);
      expect(result.height).toBe(FIGURE_HEIGHT);
      assertValidCanvasSvg(result.svg);
      for (const fragment of testCase.expectContains) {
        expect(result.svg).toContain(fragment);
      }
    });
  }

  it("同参数二次渲染逐字节一致（100% 确定性）", () => {
    const specs: readonly FigureSpec[] = [
      m01Cases[0]!.spec,
      m06Cases[0]!.spec,
      p03Cases[0]!.spec,
      p05Cases[0]!.spec,
    ];
    for (const spec of specs) {
      const first = renderFigureSpec(spec);
      const second = renderFigureSpec(spec);
      expect(second.svg).toBe(first.svg);
      expect(second.warnings).toEqual(first.warnings);
    }
  });
});

describe("边界条件与负向预警", () => {
  it("M01 顶点超出显式视口时输出可读警告", () => {
    const res = renderFigureSpec({
      templateId: "M01",
      a: 1,
      b: 0,
      c: 0,
      xMin: 1,
      xMax: 5,
      yMin: 1,
      yMax: 10,
      showAxisOfSymmetry: true,
      showVertex: true,
      showRoots: true,
      showYIntercept: false,
    });
    assertValidCanvasSvg(res.svg);
    expect(res.warnings.length).toBeGreaterThan(0);
    expect(res.warnings[0]).toContain("顶点");
  });

  it("M01 高亮点越界时输出可读警告且仍合法渲染", () => {
    const res = renderFigureSpec({
      templateId: "M01",
      a: 1,
      b: 0,
      c: 0,
      xMin: -3,
      xMax: 3,
      showAxisOfSymmetry: true,
      showVertex: true,
      showRoots: true,
      showYIntercept: false,
      highlightPoints: [{ label: "Q", x: 10, y: 100 }],
    });
    assertValidCanvasSvg(res.svg);
    expect(res.warnings.some((w) => w.includes("Q"))).toBe(true);
  });

  it("M06 指定 rightAngleAt=foot 但无高线时给出警告", () => {
    const res = renderFigureSpec({
      templateId: "M06",
      vertices: { A: [0, 3], B: [0, 0], C: [4, 0] },
      rightAngleAt: "foot",
    });
    assertValidCanvasSvg(res.svg);
    expect(res.warnings.some((w) => w.includes("altitude"))).toBe(true);
  });

  it("P05 凸透镜 u ≈ f 且 showImage=false 时输出平行光与清晰警告", () => {
    const res = renderFigureSpec({
      templateId: "P05",
      lensType: "convex",
      focalLength: 2,
      objectDistance: 2,
      objectHeight: 1.2,
      showImage: false,
    });
    assertValidCanvasSvg(res.svg);
    expect(res.warnings.some((w) => w.includes("平行"))).toBe(true);
    expect(res.svg).not.toContain("A&#39;");
  });

  it("P05 极近焦点成像极远时自动裁剪视口并附带警告", () => {
    const res = renderFigureSpec({
      templateId: "P05",
      lensType: "convex",
      focalLength: 2,
      objectDistance: 2.06,
      objectHeight: 1.0,
    });
    assertValidCanvasSvg(res.svg);
    expect(res.warnings.some((w) => w.includes("裁剪"))).toBe(true);
  });

  it("P03 过长力矢量碰触画布边界时自动适配并附带警告", () => {
    const res = renderFigureSpec({
      templateId: "P03",
      angleDeg: 10,
      forces: [{ label: "G", direction: "down", magnitude: 2.2 }],
    });
    assertValidCanvasSvg(res.svg);
    expect(res.warnings.some((w) => w.includes("G"))).toBe(true);
  });
});

describe("validateGeneratedSvg 安全校验器", () => {
  const wrap = (inner: string): string =>
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 560 340">${inner}</svg>`;

  it("放行合法页内 #id 与 url(#id) 引用", () => {
    const svg = wrap(
      '<defs><clipPath id="c1"><rect x="0" y="0" width="10" height="10"/></clipPath></defs>' +
        '<g clip-path="url(#c1)"><use href="#c1"/><text x="5" y="5">action=1</text></g>',
    );
    expect(validateGeneratedSvg(svg)).toEqual({ ok: true });
  });

  it("拦截非 <svg> 根节点与空字符串", () => {
    expect(validateGeneratedSvg("").ok).toBe(false);
    expect(validateGeneratedSvg("<div>not svg</div>").ok).toBe(false);
  });

  it("拦截 <script> / <foreignObject> / <iframe> / <object> / <embed> / <animate> / <set>", () => {
    const payloads = [
      wrap("<script>alert(1)</script>"),
      wrap("<foreignObject><div>hi</div></foreignObject>"),
      wrap('<iframe src="https://evil.test"/>'),
      wrap('<object data="x"/>'),
      wrap('<embed src="x"/>'),
      wrap('<rect><animate attributeName="x" to="10"/></rect>'),
      wrap('<rect><set attributeName="fill" to="red"/></rect>'),
    ];
    for (const payload of payloads) {
      expect(validateGeneratedSvg(payload).ok).toBe(false);
    }
  });

  it("拦截内联事件处理器 on*=、javascript: 与 @import", () => {
    expect(validateGeneratedSvg(wrap('<rect onload="alert(1)"/>')).ok).toBe(false);
    expect(validateGeneratedSvg(wrap('<circle onclick="x()"/>')).ok).toBe(false);
    expect(validateGeneratedSvg(wrap('<a href="javascript:alert(1)">x</a>')).ok).toBe(false);
    expect(validateGeneratedSvg(wrap("<style>@import url('https://evil.test/a.css');</style>")).ok).toBe(false);
  });

  it("拦截外链 href / xlink:href / url(...)", () => {
    expect(validateGeneratedSvg(wrap('<image href="https://evil.test/a.png"/>')).ok).toBe(false);
    expect(validateGeneratedSvg(wrap('<image xlink:href="http://evil.test/a.png"/>')).ok).toBe(false);
    expect(validateGeneratedSvg(wrap('<rect fill="url(https://evil.test/x#g)"/>')).ok).toBe(false);
    expect(validateGeneratedSvg(wrap('<rect fill="url(data:image/png;base64,AAAA)"/>')).ok).toBe(false);
  });

  it("拦截超过 128 KiB 或超过 800 元素的 SVG", () => {
    const hugeText = wrap(`<text>${"A".repeat(SVG_MAX_BYTES)}</text>`);
    expect(validateGeneratedSvg(hugeText).ok).toBe(false);

    const manyNodes = wrap("<line x1='0' y1='0' x2='1' y2='1'/>".repeat(SVG_MAX_ELEMENTS + 5));
    expect(validateGeneratedSvg(manyNodes).ok).toBe(false);
  });
});

describe("createFigureExecutor 并发队列与 LRU 缓存", () => {
  const sampleM01 = (a: number): M01FigureSpec => ({
    templateId: "M01",
    a,
    b: 0,
    c: 0,
    xMin: -4,
    xMax: 4,
    showAxisOfSymmetry: true,
    showVertex: true,
    showRoots: true,
    showYIntercept: false,
  });

  it("同教师同参数命中 LRU 缓存（键序归一化），不同教师隔离", async () => {
    let calls = 0;
    const executor = createFigureExecutor({
      maxRunning: 1,
      maxWaiting: 4,
      cacheMaxEntries: 2,
      renderFn: (spec) => {
        calls += 1;
        return renderFigureSpec(spec);
      },
    });

    const specA = sampleM01(1);
    const specAReordered: M01FigureSpec = {
      xMax: 4,
      xMin: -4,
      c: 0,
      b: 0,
      a: 1,
      templateId: "M01",
      showYIntercept: false,
      showRoots: true,
      showVertex: true,
      showAxisOfSymmetry: true,
    };

    expect(figureCacheKey("t1", specA)).toBe(figureCacheKey("t1", specAReordered));
    expect(figureCacheKey("t1", specA)).not.toBe(figureCacheKey("t2", specA));

    const r1 = await executor.render("t1", specA);
    expect(r1.cached).toBe(false);
    expect(calls).toBe(1);

    const r2 = await executor.render("t1", specAReordered);
    expect(r2.cached).toBe(true);
    expect(r2.svg).toBe(r1.svg);
    expect(calls).toBe(1);

    // 另一教师不共享缓存
    const r3 = await executor.render("t2", specA);
    expect(r3.cached).toBe(false);
    expect(calls).toBe(2);

    // 超过 cacheMaxEntries=2 触发 LRU 驱逐（t1 的 specA 更早被访问，t2 是最新的；再插第 3 条会驱逐 t1）
    await executor.render("t1", sampleM01(2));
    expect(executor.stats().cacheSize).toBe(2);
    const r4 = await executor.render("t1", specA);
    expect(r4.cached).toBe(false);
  });

  it("队列超过 maxRunning + maxWaiting 时立即抛出 code=figure_busy", async () => {
    const executor = createDefaultFigureExecutor({
      maxRunning: 1,
      maxWaiting: 2,
      taskDelayMs: 35,
    });

    const p1 = executor.render("t1", sampleM01(1));
    const p2 = executor.render("t1", sampleM01(2));
    const p3 = executor.render("t1", sampleM01(3));
    const p4 = executor.render("t1", sampleM01(4));

    await expect(p4).rejects.toThrow(FigureBusyError);
    try {
      await p4;
    } catch (err) {
      expect(isFigureBusyError(err)).toBe(true);
      expect((err as FigureBusyError).code).toBe("figure_busy");
    }

    const done = await Promise.all([p1, p2, p3]);
    expect(done.every((item) => item.svg.startsWith("<svg "))).toBe(true);
    expect(executor.stats().running).toBe(0);
    expect(executor.stats().waiting).toBe(0);
  });
});
