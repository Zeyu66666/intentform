import { describe, expect, it } from "vitest";

import {
  RASTER_MAX_BYTES,
  computeLegendLines,
  layoutInFigureAnnotations,
  rasterizeFigureToPng,
  svgToDataUrl,
  type RasterCanvasContextLike,
  type RasterCanvasLike,
  type RasterImageLike,
} from "./rasterize";

const SAMPLE_SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="480" height="320"><rect width="480" height="320" fill="#ffffff"/></svg>';

function createFakeImageFactory(shouldError = false): () => RasterImageLike {
  return () => {
    let onLoad: (() => void) | null = null;
    let onError: (() => void) | null = null;
    const img: RasterImageLike = {
      addEventListener: (type, listener) => {
        if (type === "load") onLoad = listener;
        else onError = listener;
      },
      set src(_value: string) {
        queueMicrotask(() => {
          if (shouldError) {
            onError?.();
          } else {
            onLoad?.();
          }
        });
      },
      get src() {
        return "";
      },
    };
    return img;
  };
}

interface RecordedDraw {
  readonly width: number;
  readonly height: number;
  readonly fillRects: Array<{ readonly fillStyle: string; readonly w: number; readonly h: number }>;
  readonly texts: Array<{ readonly text: string; readonly fillStyle: string }>;
  readonly strokes: number;
}

function createFakeCanvasFactory(
  blobSizeByWidth: (width: number) => number | null,
  recorded: RecordedDraw[] = [],
): () => RasterCanvasLike {
  return () => {
    const fillRects: Array<{ readonly fillStyle: string; readonly w: number; readonly h: number }> = [];
    const texts: Array<{ readonly text: string; readonly fillStyle: string }> = [];
    let strokes = 0;

    const ctx: RasterCanvasContextLike = {
      fillStyle: "#000000",
      strokeStyle: "#000000",
      lineWidth: 1,
      font: "",
      textBaseline: "alphabetic",
      setTransform: () => undefined,
      fillRect: (_x, _y, w, h) => {
        fillRects.push({ fillStyle: ctx.fillStyle, w, h });
      },
      drawImage: () => undefined,
      beginPath: () => undefined,
      moveTo: () => undefined,
      lineTo: () => undefined,
      stroke: () => {
        strokes += 1;
      },
      fillText: (text) => {
        texts.push({ text, fillStyle: ctx.fillStyle });
      },
    };

    const canvas: RasterCanvasLike = {
      width: 0,
      height: 0,
      getContext: () => ctx,
      toBlob: (callback, type) => {
        recorded.push({
          width: canvas.width,
          height: canvas.height,
          fillRects,
          texts,
          strokes,
        });
        const size = blobSizeByWidth(canvas.width);
        if (size === null) {
          callback(null);
          return;
        }
        callback(new Blob([new Uint8Array(size)], { type: type ?? "image/png" }));
      },
    };
    return canvas;
  };
}

describe("svgToDataUrl（CSP 合规编码）", () => {
  it("输出 data:image/svg+xml;charset=utf-8 data URL 并正确转义特殊字符", () => {
    const url = svgToDataUrl('<svg><text>二次函数 #1 & "对称轴"</text></svg>');
    expect(url.startsWith("data:image/svg+xml;charset=utf-8,")).toBe(true);
    expect(url).not.toContain("<svg>");
    expect(decodeURIComponent(url.replace("data:image/svg+xml;charset=utf-8,", ""))).toContain(
      "二次函数",
    );
  });
});

describe("computeLegendLines（中文图例排版折行）", () => {
  it("空图例返回空数组", () => {
    expect(computeLegendLines([])).toEqual([]);
  });

  it("按 symbol：text 格式化并按 maxCharsPerLine 折行", () => {
    const lines = computeLegendLines(
      [
        { symbol: "V", text: "顶点 (1, -4)" },
        { symbol: "G", text: "物体所受竖直向下的重力，大小为 mg" },
      ],
      10,
    );

    expect(lines[0]).toBe("V：顶点 (1, -");
    expect(lines[1]).toBe("4)");
    expect(lines[2]).toBe("G：物体所受竖直向下");
    expect(lines[3]).toBe("的重力，大小为 mg");
    for (const line of lines) {
      expect(Array.from(line).length).toBeLessThanOrEqual(10);
    }
  });

  it("支持含换行符与空白规范化", () => {
    const lines = computeLegendLines([{ symbol: " F ", text: "第一行\n第二行" }], 20);
    expect(lines).toEqual(["F：第一行", "第二行"]);
  });
});

describe("layoutInFigureAnnotations（图内坐标中文标注布局与边界夹紧）", () => {
  it("将归一化坐标映射至画布像素并夹紧在四边安全边距内", () => {
    const layouts = layoutInFigureAnnotations(
      [
        { x: 0.02, y: 0.02, text: "左上角标注", anchor: "end", boxed: true },
        { x: 0.98, y: 0.98, text: "右下角较长标注", anchor: "start", boxed: true },
      ],
      480,
      320,
    );

    expect(layouts).toHaveLength(2);
    for (const item of layouts) {
      expect(item.boxX).toBeGreaterThanOrEqual(6);
      expect(item.boxY).toBeGreaterThanOrEqual(6);
      expect(item.boxX + item.boxWidth).toBeLessThanOrEqual(480 - 6);
      expect(item.boxY + item.boxHeight).toBeLessThanOrEqual(320 - 6);
    }
  });

  it("相同坐标多条标注自动纵向错开避免重叠", () => {
    const layouts = layoutInFigureAnnotations(
      [
        { x: 0.5, y: 0.5, text: "标注一", anchor: "middle", boxed: true },
        { x: 0.5, y: 0.5, text: "标注二", anchor: "middle", boxed: true },
        { x: 0.5, y: 0.5, text: "标注三", anchor: "middle", boxed: true },
      ],
      480,
      320,
    );

    expect(layouts).toHaveLength(3);
    const [a, b, c] = layouts;
    expect(a).toBeDefined();
    expect(b).toBeDefined();
    expect(c).toBeDefined();
    if (a && b && c) {
      expect(b.boxY).toBeGreaterThanOrEqual(a.boxY + a.boxHeight);
      expect(c.boxY).toBeGreaterThanOrEqual(b.boxY + b.boxHeight);
    }
  });
});

describe("rasterizeFigureToPng（白底 Canvas + 图内标注 + 图例 + DPR 降级）", () => {
  it("在 DPR=2 下绘制白底、图内白底胶囊中文标注、分割线与 #111827 图例文字并产出 PNG File", async () => {
    const recorded: RecordedDraw[] = [];
    const file = await rasterizeFigureToPng(
      {
        svg: SAMPLE_SVG,
        width: 480,
        height: 320,
        annotations: [
          { x: 0.25, y: 0.3, text: "洗气瓶", anchor: "middle", boxed: true },
          { x: 0.72, y: 0.45, text: "集气瓶", anchor: "middle", boxed: false },
        ],
        legend: [
          { symbol: "V", text: "顶点 (1, -4)" },
          { symbol: "l", text: "对称轴 x = 1" },
        ],
        filename: "m01-figure",
      },
      {
        createImage: createFakeImageFactory(false),
        createCanvas: createFakeCanvasFactory(() => 1024, recorded),
      },
    );

    expect(file.name).toBe("m01-figure.png");
    expect(file.type).toBe("image/png");
    expect(file.size).toBe(1024);
    expect(recorded).toHaveLength(1);
    const draw = recorded[0];
    expect(draw?.width).toBe(960);
    expect(draw?.height).toBeGreaterThan(640);
    expect(draw?.fillRects[0]?.fillStyle).toBe("#ffffff");
    // 1 条 boxed 胶囊边框 + 1 条图例分隔线
    expect(draw?.strokes).toBe(2);
    expect(draw?.texts.map((t) => t.text)).toEqual([
      "洗气瓶",
      "集气瓶",
      "V：顶点 (1, -4)",
      "l：对称轴 x = 1",
    ]);
    expect(draw?.texts.every((t) => t.fillStyle === "#111827")).toBe(true);
  });

  it("产物超过 1 MiB 时自动按 DPR 2 -> 1.5 -> 1 降级", async () => {
    const recorded: RecordedDraw[] = [];
    const file = await rasterizeFigureToPng(
      {
        svg: SAMPLE_SVG,
        width: 400,
        height: 300,
        legend: [],
      },
      {
        createImage: createFakeImageFactory(false),
        createCanvas: createFakeCanvasFactory((canvasWidth) => {
          // DPR=2 (800) 和 DPR=1.5 (600) 均超 1 MiB，DPR=1 (400) 合规
          return canvasWidth > 400 ? RASTER_MAX_BYTES + 100 : 512_000;
        }, recorded),
      },
    );

    expect(recorded.map((r) => r.width)).toEqual([800, 600, 400]);
    expect(file.size).toBe(512_000);
    expect(file.name).toBe("figure.png");
  });

  it("即使降到 DPR=1 仍超过 1 MiB 时抛出友好错误", async () => {
    await expect(
      rasterizeFigureToPng(
        { svg: SAMPLE_SVG, width: 400, height: 300, legend: [] },
        {
          createImage: createFakeImageFactory(false),
          createCanvas: createFakeCanvasFactory(() => RASTER_MAX_BYTES + 1),
        },
      ),
    ).rejects.toThrow("1 MiB");
  });

  it("非法入参、SVG 加载失败或 Canvas 失败时抛出友好错误", async () => {
    await expect(
      rasterizeFigureToPng({ svg: "  ", width: 400, height: 300, legend: [] }),
    ).rejects.toThrow("配图内容为空");

    await expect(
      rasterizeFigureToPng({ svg: SAMPLE_SVG, width: 0, height: 300, legend: [] }),
    ).rejects.toThrow("配图尺寸无效");

    await expect(
      rasterizeFigureToPng(
        { svg: SAMPLE_SVG, width: 400, height: 300, legend: [] },
        { createImage: createFakeImageFactory(true), createCanvas: createFakeCanvasFactory(() => 100) },
      ),
    ).rejects.toThrow("SVG 加载失败");

    await expect(
      rasterizeFigureToPng(
        { svg: SAMPLE_SVG, width: 400, height: 300, legend: [] },
        {
          createImage: createFakeImageFactory(false),
          createCanvas: createFakeCanvasFactory(() => null),
        },
      ),
    ).rejects.toThrow("生成 PNG 图片失败");
  });
});
