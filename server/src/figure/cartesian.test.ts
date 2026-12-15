import { describe, expect, it } from "vitest";
import {
  m01FigureSpecSchema, m02FigureSpecSchema, piecewisePlot, protectFigureAnswer, validateFigureSpec,
} from "@intentform/schema";
import { renderM01 } from "./render-m01.ts";
import { renderM02 } from "./render-m02.ts";
import { autoVerticalRange, ticks } from "./cartesian.ts";

const parabola = m01FigureSpecSchema.parse({
  templateId: "M01", a: 1, b: -4, c: 3, xMin: -1, xMax: 5,
  showYIntercept: true, highlightPoints: [{ label: "P(2,-1)", x: 2, y: -1 }],
});

describe("函数图的最终输出", () => {
  it("保留样卷要求的点与虚线，题面不能直接出现选项坐标或无关实根", () => {
    const stem = "已知二次函数 $y=x^2-4x+3$，图中用虚线标出了它的对称轴，并标出了顶点与图象和 $y$ 轴的交点。下列关于该函数图象的说法正确的是（　　）";
    const safe = protectFigureAnswer(stem, parabola);
    expect(safe?.spec).toMatchObject({ showCoordinates: false, showRoots: false, showYIntercept: true });
    if (safe?.spec.templateId !== "M01") throw new Error("必须保护该题");
    const { svg } = renderM01(safe.spec);
    expect(svg).toContain("stroke-dasharray");
    expect(svg.match(/<circle /gu)).toHaveLength(2);
    expect(svg).not.toMatch(/>[^<]*(?:x =|,|≈)/u);
    expect(safe.legend).toEqual([]);
    expect(safe.annotations).toEqual([]);
    expect(safe.alt).not.toMatch(/\d/u);
  });

  it("直接重绘、重根、自定义点也遵守坐标显示开关", () => {
    for (const c of [3, 4]) {
      const { svg } = renderM01({ ...parabola, c, showVertex: false, showCoordinates: false });
      expect(svg).toContain("<circle");
      expect(svg).not.toMatch(/>[^<]*(?:x =|,|≈|P\()/u);
    }
    expect(renderM01(parabola).svg).toContain("(2, -1)");
  });

  it("单侧指定视口不会倒置，无零轴时不用边框冒充原点", () => {
    expect(autoVerticalRange({ yMin: 180 }, [0, 4])).toEqual({ yMin: 180, yMax: 181 });
    expect(autoVerticalRange({ yMax: -180 }, [0, 4])).toEqual({ yMin: -181, yMax: -180 });
    const hidden = renderM01({ ...parabola, yMin: 180, xMin: 1 });
    expect(hidden.svg).not.toContain(">O<");
    expect(hidden.warnings.join("")).toContain("曲线位于");
    expect(hidden.svg).not.toMatch(/NaN|Infinity/u);
    expect(ticks(-0.0002, 0.0002, 4)).toEqual([-0.0002, -0.0001, 0.0001, 0.0002]);
    expect(ticks(0, Number.MIN_VALUE, 5).length).toBeLessThan(15);
  });

  it("分段函数在同一横坐标不能有两个不同闭点，同值开闭交接优先画实心", () => {
    const make = (b: number, startOpen = false) => m02FigureSpecSchema.parse({
      templateId: "M02", xMin: -2, xMax: 3, segments: [
        { xStart: 0, xEnd: 2, k: 1, b, startOpen },
        { xStart: -1, xEnd: 0, k: -1, b: 0 },
      ],
    });
    expect(validateFigureSpec(make(1)).ok).toBe(false);
    expect(validateFigureSpec(make(1, true)).ok).toBe(true);
    expect(validateFigureSpec(make(0)).ok).toBe(true);
    expect(renderM02(make(0, true)).svg.match(/<circle /gu)).toHaveLength(3);
  });
});

it("半直线的视口边界不绘制实心端点", () => {
  const spec = piecewisePlot("分段函数在 x<0 时 y=3x+5，在 x≥0 时 y=2x-1。")!;
  expect(renderM02({ ...spec,xMin:-50,xMax:50 }).svg.match(/<circle /gu)).toHaveLength(2);
});
