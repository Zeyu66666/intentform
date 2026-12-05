/**
 * CSP 合规 SVG 预览编码与 Canvas PNG 光栅化（含图内坐标中文标注与中文图例排版）。
 *
 * - 生产 CSP 仅放行 `img-src 'self' data:`，禁止外链或内联脚本，因此所有 SVG 预览与
 *   Canvas 源图一律走 `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`。
 * - 导出 PNG 文件大小上限严格控制在 1 MiB（1024 * 1024 字节）以内，按 DPR 2 → 1.5 → 1 降级。
 */

import type { FigureAnnotation, FigureLegendItem } from "@intentform/schema";

export const RASTER_MAX_BYTES = 1024 * 1024;
export const RASTER_DPR_STEPS = [2, 1.5, 1] as const;

const DEFAULT_MAX_CHARS_PER_LINE = 32;
const LEGEND_FONT_SIZE = 13;
const LEGEND_LINE_HEIGHT = 20;
const LEGEND_PAD_X = 16;
const LEGEND_DIVIDER_GAP_TOP = 8;
const LEGEND_PAD_TOP = 10;
const LEGEND_PAD_BOTTOM = 12;

const ANNOTATION_FONT_SIZE = 12;
const ANNOTATION_PAD_X = 6;
const ANNOTATION_BOX_HEIGHT = 20;
const ANNOTATION_EDGE_MARGIN = 6;
const ANNOTATION_STAGGER_GAP = 4;
const ANNOTATION_FONT_FAMILY =
  '"PingFang SC", "Microsoft YaHei", "Noto Sans CJK SC", system-ui, sans-serif';

export function svgToDataUrl(svg: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

/**
 * 纯函数：将图例条目格式化为 `"symbol：text"` 并按行宽折行，便于在节点环境单测。
 */
export function computeLegendLines(
  legend: readonly FigureLegendItem[],
  maxCharsPerLine = DEFAULT_MAX_CHARS_PER_LINE,
): readonly string[] {
  if (legend.length === 0) return [];
  const limit = Number.isFinite(maxCharsPerLine)
    ? Math.max(1, Math.floor(maxCharsPerLine))
    : DEFAULT_MAX_CHARS_PER_LINE;

  const lines: string[] = [];
  for (const item of legend) {
    const symbol = item.symbol.trim();
    const text = item.text.trim();
    const formatted = symbol === "" ? text : text === "" ? symbol : `${symbol}：${text}`;
    if (formatted === "") continue;

    for (const segment of formatted.split(/\r?\n/u)) {
      const chars = Array.from(segment);
      if (chars.length === 0) continue;
      for (let offset = 0; offset < chars.length; offset += limit) {
        lines.push(chars.slice(offset, offset + limit).join(""));
      }
    }
  }
  return lines;
}

export interface InFigureAnnotationLayout {
  readonly annotation: FigureAnnotation;
  readonly text: string;
  readonly anchor: "start" | "middle" | "end";
  readonly boxed: boolean;
  readonly fontSize: number;
  readonly boxX: number;
  readonly boxY: number;
  readonly boxWidth: number;
  readonly boxHeight: number;
  readonly textX: number;
  readonly textY: number;
}

function estimateTextWidthPx(text: string, fontSize: number): number {
  let width = 0;
  for (const ch of Array.from(text)) {
    const code = ch.codePointAt(0) ?? 0;
    width += code > 0xff ? fontSize : fontSize * 0.6;
  }
  return Math.max(fontSize, Math.ceil(width));
}

function boxesOverlap(
  a: { readonly boxX: number; readonly boxY: number; readonly boxWidth: number; readonly boxHeight: number },
  b: { readonly boxX: number; readonly boxY: number; readonly boxWidth: number; readonly boxHeight: number },
): boolean {
  const pad = 2;
  return (
    a.boxX < b.boxX + b.boxWidth + pad &&
    a.boxX + a.boxWidth + pad > b.boxX &&
    a.boxY < b.boxY + b.boxHeight + pad &&
    a.boxY + a.boxHeight + pad > b.boxY
  );
}

/**
 * 纯函数：将归一化图内坐标 `(x, y)` 映射至画布像素、避让四边边缘，并对碰撞标签做纵向错开。
 */
export function layoutInFigureAnnotations(
  annotations: readonly FigureAnnotation[],
  width: number,
  height: number,
): readonly InFigureAnnotationLayout[] {
  if (annotations.length === 0 || !Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return [];
  }

  const edgeX = Math.min(ANNOTATION_EDGE_MARGIN, Math.floor(width / 8));
  const edgeY = Math.min(ANNOTATION_EDGE_MARGIN, Math.floor(height / 8));
  const maxAvailWidth = Math.max(24, width - edgeX * 2);
  const boxHeight = Math.min(ANNOTATION_BOX_HEIGHT, Math.max(14, height - edgeY * 2));
  const placed: InFigureAnnotationLayout[] = [];

  for (const annotation of annotations) {
    const text = annotation.text.trim();
    if (text === "" || !Number.isFinite(annotation.x) || !Number.isFinite(annotation.y)) continue;

    const nx = Math.min(0.98, Math.max(0.02, annotation.x));
    const ny = Math.min(0.98, Math.max(0.02, annotation.y));
    const anchor = annotation.anchor ?? "middle";
    const boxed = annotation.boxed ?? true;

    const estimatedTextWidth = estimateTextWidthPx(text, ANNOTATION_FONT_SIZE);
    const boxWidth = Math.min(maxAvailWidth, Math.max(24, estimatedTextWidth + ANNOTATION_PAD_X * 2));
    const px = nx * width;
    const py = ny * height;

    const rawBoxX =
      anchor === "start" ? px : anchor === "end" ? px - boxWidth : px - boxWidth / 2;
    const maxBoxX = Math.max(edgeX, width - edgeX - boxWidth);
    const boxX = Math.min(maxBoxX, Math.max(edgeX, Math.round(rawBoxX)));

    const maxBoxY = Math.max(edgeY, height - edgeY - boxHeight);
    let boxY = Math.min(maxBoxY, Math.max(edgeY, Math.round(py - boxHeight / 2)));

    // 若与已排标签重叠，先向下错开；触底后改为向上错开，始终保持在画布边界内。
    const step = boxHeight + ANNOTATION_STAGGER_GAP;
    let attempt = 0;
    while (
      attempt < 6 &&
      placed.some((prev) => boxesOverlap({ boxX, boxY, boxWidth, boxHeight }, prev))
    ) {
      attempt += 1;
      const downY = Math.round(py - boxHeight / 2) + attempt * step;
      if (downY <= maxBoxY) {
        boxY = Math.max(edgeY, downY);
      } else {
        const upY = Math.round(py - boxHeight / 2) - attempt * step;
        boxY = Math.min(maxBoxY, Math.max(edgeY, upY));
      }
    }

    const textX = boxX + ANNOTATION_PAD_X;
    const textY = boxY + Math.max(1, Math.floor((boxHeight - ANNOTATION_FONT_SIZE) / 2));

    placed.push({
      annotation,
      text,
      anchor,
      boxed,
      fontSize: ANNOTATION_FONT_SIZE,
      boxX,
      boxY,
      boxWidth,
      boxHeight,
      textX,
      textY,
    });
  }

  return placed;
}

export interface RasterizeFigureInput {
  readonly svg: string;
  readonly width: number;
  readonly height: number;
  readonly legend: readonly FigureLegendItem[];
  readonly annotations?: readonly FigureAnnotation[];
  readonly filename?: string;
}

export interface RasterImageLike {
  readonly element?: HTMLImageElement;
  addEventListener: (type: "load" | "error", listener: () => void) => void;
  src: string;
}

export interface RasterCanvasContextLike {
  fillStyle: string;
  strokeStyle: string;
  lineWidth: number;
  font: string;
  textBaseline: CanvasTextBaseline;
  setTransform: (a: number, b: number, c: number, d: number, e: number, f: number) => void;
  fillRect: (x: number, y: number, w: number, h: number) => void;
  drawImage: (image: RasterImageLike, dx: number, dy: number, dw: number, dh: number) => void;
  beginPath: () => void;
  moveTo: (x: number, y: number) => void;
  lineTo: (x: number, y: number) => void;
  quadraticCurveTo?: (cpx: number, cpy: number, x: number, y: number) => void;
  closePath?: () => void;
  fill?: () => void;
  stroke: () => void;
  fillText: (text: string, x: number, y: number, maxWidth?: number) => void;
}

export interface RasterCanvasLike {
  width: number;
  height: number;
  getContext: (type: "2d") => RasterCanvasContextLike | null;
  toBlob: (callback: (blob: Blob | null) => void, type?: string) => void;
}

export interface RasterizeDeps {
  readonly createImage?: () => RasterImageLike;
  readonly createCanvas?: () => RasterCanvasLike;
}

function defaultCreateImage(): RasterImageLike {
  if (typeof Image === "undefined") {
    throw new Error("当前环境不支持 Image 对象，无法光栅化配图");
  }
  const element = new Image();
  return {
    element,
    addEventListener: (type, listener) => {
      element.addEventListener(type, listener, { once: true });
    },
    get src() {
      return element.src;
    },
    set src(value: string) {
      element.src = value;
    },
  };
}

function defaultCreateCanvas(): RasterCanvasLike {
  if (typeof document === "undefined") {
    throw new Error("当前环境不支持 Canvas，无法光栅化配图");
  }
  const canvas = document.createElement("canvas");
  return {
    get width() {
      return canvas.width;
    },
    set width(value: number) {
      canvas.width = value;
    },
    get height() {
      return canvas.height;
    },
    set height(value: number) {
      canvas.height = value;
    },
    getContext: (type) => {
      const ctx = canvas.getContext(type);
      if (ctx === null) return null;
      return {
        get fillStyle() {
          return typeof ctx.fillStyle === "string" ? ctx.fillStyle : "#ffffff";
        },
        set fillStyle(value: string) {
          ctx.fillStyle = value;
        },
        get strokeStyle() {
          return typeof ctx.strokeStyle === "string" ? ctx.strokeStyle : "#d8d6d0";
        },
        set strokeStyle(value: string) {
          ctx.strokeStyle = value;
        },
        get lineWidth() {
          return ctx.lineWidth;
        },
        set lineWidth(value: number) {
          ctx.lineWidth = value;
        },
        get font() {
          return ctx.font;
        },
        set font(value: string) {
          ctx.font = value;
        },
        get textBaseline() {
          return ctx.textBaseline;
        },
        set textBaseline(value: CanvasTextBaseline) {
          ctx.textBaseline = value;
        },
        setTransform: (a, b, c, d, e, f) => ctx.setTransform(a, b, c, d, e, f),
        fillRect: (x, y, w, h) => ctx.fillRect(x, y, w, h),
        drawImage: (image, dx, dy, dw, dh) => {
          if (image.element !== undefined) {
            ctx.drawImage(image.element, dx, dy, dw, dh);
          }
        },
        beginPath: () => ctx.beginPath(),
        moveTo: (x, y) => ctx.moveTo(x, y),
        lineTo: (x, y) => ctx.lineTo(x, y),
        quadraticCurveTo: (cpx, cpy, x, y) => ctx.quadraticCurveTo(cpx, cpy, x, y),
        closePath: () => ctx.closePath(),
        fill: () => ctx.fill(),
        stroke: () => ctx.stroke(),
        fillText: (text, x, y, maxWidth) => ctx.fillText(text, x, y, maxWidth),
      };
    },
    toBlob: (callback, type) => canvas.toBlob(callback, type),
  };
}

function loadSvgImage(svg: string, createImage: () => RasterImageLike): Promise<RasterImageLike> {
  const img = createImage();
  return new Promise<RasterImageLike>((resolve, reject) => {
    img.addEventListener("load", () => {
      resolve(img);
    });
    img.addEventListener("error", () => {
      reject(new Error("配图 SVG 加载失败，请重试"));
    });
    img.src = svgToDataUrl(svg);
  });
}

function canvasToPngBlob(canvas: RasterCanvasLike): Promise<Blob> {
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob === null) {
        reject(new Error("生成 PNG 图片失败，请重试"));
        return;
      }
      resolve(blob);
    }, "image/png");
  });
}

function drawRoundedAnnotationPill(
  ctx: RasterCanvasContextLike,
  x: number,
  y: number,
  w: number,
  h: number,
): void {
  const r = Math.min(4, Math.floor(w / 2), Math.floor(h / 2));
  ctx.fillStyle = "rgba(255, 255, 255, 0.92)";
  ctx.strokeStyle = "#d8d6d0";
  ctx.lineWidth = 1;

  if (
    ctx.quadraticCurveTo !== undefined &&
    ctx.closePath !== undefined &&
    ctx.fill !== undefined
  ) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r);
    ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    return;
  }

  ctx.fillRect(x, y, w, h);
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x + w, y);
  ctx.lineTo(x + w, y + h);
  ctx.lineTo(x, y + h);
  ctx.lineTo(x, y);
  ctx.stroke();
}

function drawInFigureAnnotations(
  ctx: RasterCanvasContextLike,
  items: readonly InFigureAnnotationLayout[],
): void {
  if (items.length === 0) return;
  ctx.font = `${String(ANNOTATION_FONT_SIZE)}px ${ANNOTATION_FONT_FAMILY}`;
  ctx.textBaseline = "top";
  for (const item of items) {
    if (item.boxed) {
      drawRoundedAnnotationPill(ctx, item.boxX, item.boxY, item.boxWidth, item.boxHeight);
    }
    ctx.fillStyle = "#111827";
    ctx.fillText(
      item.text,
      item.textX,
      item.textY,
      Math.max(12, item.boxWidth - ANNOTATION_PAD_X * 2),
    );
  }
}

/**
 * 将 SVG、图内坐标中文标注与中文图例光栅化为白底可打印 PNG `File`（<= 1 MiB）。
 */
export async function rasterizeFigureToPng(
  input: RasterizeFigureInput,
  deps: RasterizeDeps = {},
): Promise<File> {
  if (input.svg.trim() === "") {
    throw new Error("配图内容为空，无法导出 PNG");
  }
  if (!Number.isFinite(input.width) || input.width <= 0 || !Number.isFinite(input.height) || input.height <= 0) {
    throw new Error("配图尺寸无效，无法导出 PNG");
  }

  const createImage = deps.createImage ?? defaultCreateImage;
  const createCanvas = deps.createCanvas ?? defaultCreateCanvas;

  const img = await loadSvgImage(input.svg, createImage);

  const logicalWidth = Math.ceil(input.width);
  const svgHeight = Math.ceil(input.height);
  const annotationLayouts = layoutInFigureAnnotations(
    input.annotations ?? [],
    logicalWidth,
    svgHeight,
  );
  const maxChars = Math.max(10, Math.floor((logicalWidth - LEGEND_PAD_X * 2) / (LEGEND_FONT_SIZE + 1)));
  const legendLines = computeLegendLines(input.legend, maxChars);

  const legendBlockHeight =
    legendLines.length === 0
      ? 0
      : LEGEND_DIVIDER_GAP_TOP + 1 + LEGEND_PAD_TOP + legendLines.length * LEGEND_LINE_HEIGHT + LEGEND_PAD_BOTTOM;
  const totalHeight = svgHeight + legendBlockHeight;

  const filename = (input.filename?.trim() || "figure.png").replace(/\.[^.]+$/u, "") + ".png";

  for (const dpr of RASTER_DPR_STEPS) {
    const canvas = createCanvas();
    canvas.width = Math.round(logicalWidth * dpr);
    canvas.height = Math.round(totalHeight * dpr);

    const ctx = canvas.getContext("2d");
    if (ctx === null) {
      throw new Error("浏览器不支持 Canvas 2D，无法导出配图");
    }

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, logicalWidth, totalHeight);
    ctx.drawImage(img, 0, 0, logicalWidth, svgHeight);
    drawInFigureAnnotations(ctx, annotationLayouts);

    if (legendLines.length > 0) {
      const dividerY = svgHeight + LEGEND_DIVIDER_GAP_TOP;
      ctx.strokeStyle = "#d8d6d0";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(LEGEND_PAD_X, dividerY);
      ctx.lineTo(logicalWidth - LEGEND_PAD_X, dividerY);
      ctx.stroke();

      ctx.fillStyle = "#111827";
      ctx.font = `${String(LEGEND_FONT_SIZE)}px ${ANNOTATION_FONT_FAMILY}`;
      ctx.textBaseline = "top";
      const textStartY = dividerY + 1 + LEGEND_PAD_TOP;
      const maxTextWidth = Math.max(40, logicalWidth - LEGEND_PAD_X * 2);
      for (let index = 0; index < legendLines.length; index += 1) {
        const line = legendLines[index];
        if (line !== undefined) {
          ctx.fillText(line, LEGEND_PAD_X, textStartY + index * LEGEND_LINE_HEIGHT, maxTextWidth);
        }
      }
    }

    const blob = await canvasToPngBlob(canvas);
    if (blob.size <= RASTER_MAX_BYTES) {
      return new File([blob], filename, { type: "image/png" });
    }
  }

  throw new Error("导出 PNG 超过 1 MiB 上限，请简化图形或改用手工上传");
}
