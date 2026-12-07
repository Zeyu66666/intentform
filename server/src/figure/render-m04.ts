/**
 * M04：正弦与余弦函数确定性 SVG 渲染器。
 *
 * 特性：
 * - 笛卡尔坐标系，支持常规刻度与 π 倍数刻度（`-π`、`0`、`π/2`、`π`、`2π` 等）
 * - 200 点光滑采样（≥ 160 点），双波实线/虚线高对比区分并配曲线标签
 * - 可选极大/极小值标注圆点与极值坐标提示
 */

import type { M04FigureSpec } from "@intentform/schema";

import {
  clamp,
  FIGURE_COLORS,
  FIGURE_HEIGHT,
  FIGURE_WIDTH,
  fmt,
  fmtNum,
  svgArrow,
  svgCircle,
  svgDocument,
  svgLine,
  svgPolyline,
  svgText,
  type FigureRenderOutput,
  type Point2D,
} from "./svg-primitives.ts";

const PLOT_LEFT = 54;
const PLOT_RIGHT = 524;
const PLOT_TOP = 28;
const PLOT_BOTTOM = 304;
const PLOT_WIDTH = PLOT_RIGHT - PLOT_LEFT;
const PLOT_HEIGHT = PLOT_BOTTOM - PLOT_TOP;
const WAVE_SAMPLES = 200;

type M04Wave = M04FigureSpec["waves"][number];

interface WaveStyle {
  readonly stroke: string;
  readonly strokeWidth: number;
  readonly dashArray?: string;
}

const WAVE_STYLES: readonly WaveStyle[] = [
  { stroke: FIGURE_COLORS.ink, strokeWidth: 1.9 },
  { stroke: FIGURE_COLORS.ink, strokeWidth: 1.6, dashArray: "7 4" },
];

interface TickEntry {
  readonly value: number;
  readonly label: string;
}

function gcd(a: number, b: number): number {
  let x = Math.abs(Math.round(a));
  let y = Math.abs(Math.round(b));
  while (y !== 0) {
    const t = x % y;
    x = y;
    y = t;
  }
  return x === 0 ? 1 : x;
}

function formatPiFraction(num: number, den: number): string {
  if (num === 0) return "0";
  const g = gcd(num, den);
  const n = num / g;
  const d = den / g;
  const sign = n < 0 ? "-" : "";
  const absN = Math.abs(n);
  if (d === 1) {
    return absN === 1 ? `${sign}π` : `${sign}${String(absN)}π`;
  }
  return absN === 1 ? `${sign}π/${String(d)}` : `${sign}${String(absN)}π/${String(d)}`;
}

function generatePiTicks(xMin: number, xMax: number): readonly TickEntry[] {
  const span = xMax - xMin;
  // 选择使刻度数落在约 5~10 个之间的 π 步长分母
  const candidates: readonly { readonly num: number; readonly den: number }[] = [
    { num: 1, den: 6 },
    { num: 1, den: 4 },
    { num: 1, den: 2 },
    { num: 1, den: 1 },
    { num: 2, den: 1 },
    { num: 4, den: 1 },
  ];

  let chosen = candidates[candidates.length - 1]!;
  for (const cand of candidates) {
    const step = (cand.num / cand.den) * Math.PI;
    const count = span / step;
    if (count <= 10.5) {
      chosen = cand;
      break;
    }
  }

  const step = (chosen.num / chosen.den) * Math.PI;
  const kStart = Math.ceil((xMin - 1e-6) / step);
  const kEnd = Math.floor((xMax + 1e-6) / step);
  const ticks: TickEntry[] = [];

  for (let k = kStart; k <= kEnd && ticks.length < 20; k += 1) {
    const value = k * step;
    if (value < xMin - 1e-6 || value > xMax + 1e-6) continue;
    ticks.push({
      value: Math.abs(value) < 1e-9 ? 0 : value,
      label: formatPiFraction(k * chosen.num, chosen.den),
    });
  }
  return ticks;
}

function evalWave(wave: Readonly<M04Wave>, x: number): number {
  const phase = wave.phase ?? 0;
  const offset = wave.offset ?? 0;
  const arg = wave.omega * x + phase;
  const trig = wave.kind === "sin" ? Math.sin(arg) : Math.cos(arg);
  return wave.amplitude * trig + offset;
}

interface ExtremumPoint {
  readonly x: number;
  readonly y: number;
  readonly isMax: boolean;
}

function collectWaveExtrema(
  wave: Readonly<M04Wave>,
  xMin: number,
  xMax: number,
): readonly ExtremumPoint[] {
  const phase = wave.phase ?? 0;
  const offset = wave.offset ?? 0;
  const omega = wave.omega;
  if (omega <= 1e-6 || Math.abs(wave.amplitude) < 1e-6) return [];

  const baseAngle = wave.kind === "sin" ? Math.PI / 2 : 0;
  const kMin = Math.ceil((omega * xMin + phase - baseAngle) / Math.PI - 1e-6);
  const kMax = Math.floor((omega * xMax + phase - baseAngle) / Math.PI + 1e-6);

  const extrema: ExtremumPoint[] = [];
  for (let k = kMin; k <= kMax && extrema.length < 16; k += 1) {
    const x = (baseAngle + k * Math.PI - phase) / omega;
    if (x < xMin - 1e-6 || x > xMax + 1e-6) continue;
    const y = evalWave(wave, x);
    const isMax = y >= offset;
    extrema.push({ x, y, isMax });
  }
  return extrema;
}

export function renderM04(spec: Readonly<M04FigureSpec>): FigureRenderOutput {
  const warnings: string[] = [];
  const xMin = spec.xMin;
  const xMax = spec.xMax > spec.xMin ? spec.xMax : spec.xMin + 1;
  const xSpan = xMax - xMin;

  // 计算纵轴范围（兼顾偏移与极值标注空间）
  let lo = Number.POSITIVE_INFINITY;
  let hi = Number.NEGATIVE_INFINITY;
  for (const wave of spec.waves) {
    const offset = wave.offset ?? 0;
    const amp = Math.abs(wave.amplitude);
    if (offset - amp < lo) lo = offset - amp;
    if (offset + amp > hi) hi = offset + amp;
  }
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) {
    lo = -1.5;
    hi = 1.5;
  }
  if (lo > 0 && lo < (hi - lo) * 0.8) lo = 0;
  if (hi < 0 && -hi < (hi - lo) * 0.8) hi = 0;

  const rawSpan = Math.max(1.5, hi - lo);
  const pad = Math.max(0.45, rawSpan * 0.25);
  const yMin = lo - pad;
  const yMax = hi + pad;
  const ySpan = yMax - yMin;

  const toSvgX = (x: number): number => PLOT_LEFT + ((x - xMin) / xSpan) * PLOT_WIDTH;
  const toSvgY = (y: number): number => PLOT_BOTTOM - ((y - yMin) / ySpan) * PLOT_HEIGHT;

  const defs: string[] = [
    `<clipPath id="m04-clip"><rect x="${fmt(PLOT_LEFT)}" y="${fmt(PLOT_TOP)}" width="${fmt(PLOT_WIDTH)}" height="${fmt(PLOT_HEIGHT)}"/></clipPath>`,
  ];
  const body: string[] = [];

  // 1. 纯黑带箭头坐标轴与原点 O（无网格、无外框、仅在显式 piTicks === true 时绘制 π 刻度）
  const usePiTicks = spec.piTicks === true;
  const xTicks = usePiTicks ? generatePiTicks(xMin, xMax) : [];

  const hasOriginX = xMin <= 0 && xMax >= 0;
  const hasOriginY = yMin <= 0 && yMax >= 0;
  const xAxisY = hasOriginY ? toSvgY(0) : PLOT_BOTTOM;
  const yAxisX = hasOriginX ? toSvgX(0) : PLOT_LEFT;

  body.push(
    ...svgArrow(
      { x: PLOT_LEFT - 6, y: xAxisY },
      { x: PLOT_RIGHT + 16, y: xAxisY },
      { stroke: FIGURE_COLORS.ink, strokeWidth: 1.5, headLength: 8, headHalfWidth: 3.5 },
    ),
  );
  body.push(
    svgText(PLOT_RIGHT + 24, xAxisY, "x", {
      fontSize: 13,
      fontStyle: "italic",
      fontWeight: "600",
      anchor: "start",
    }),
  );

  body.push(
    ...svgArrow(
      { x: yAxisX, y: PLOT_BOTTOM + 6 },
      { x: yAxisX, y: PLOT_TOP - 14 },
      { stroke: FIGURE_COLORS.ink, strokeWidth: 1.5, headLength: 8, headHalfWidth: 3.5 },
    ),
  );
  body.push(
    svgText(yAxisX, PLOT_TOP - 20, "y", {
      fontSize: 13,
      fontStyle: "italic",
      fontWeight: "600",
      anchor: "middle",
    }),
  );

  const originShown = hasOriginX && hasOriginY;
  for (const t of xTicks) {
    if (originShown && Math.abs(t.value) < 1e-6) continue;
    const sx = toSvgX(t.value);
    body.push(svgLine(sx, xAxisY - 3, sx, xAxisY + 3, { stroke: FIGURE_COLORS.ink, strokeWidth: 1.2 }));
    const labelY = xAxisY + 15 > FIGURE_HEIGHT - 8 ? xAxisY - 13 : xAxisY + 15;
    body.push(
      svgText(sx, labelY, t.label, {
        fontSize: 11,
        fill: FIGURE_COLORS.ink,
        halo: true,
      }),
    );
  }
  if (originShown) {
    body.push(
      svgText(yAxisX - 10, xAxisY + 14, "O", {
        fontSize: 12.5,
        fontStyle: "italic",
        fill: FIGURE_COLORS.ink,
        anchor: "end",
        halo: true,
      }),
    );
  }

  // 3. 正弦/余弦波采样（200 点）与极值点
  const legendEntries: { readonly label: string; readonly style: WaveStyle }[] = [];

  for (let idx = 0; idx < spec.waves.length; idx += 1) {
    const wave = spec.waves[idx];
    if (wave === undefined) continue;
    const style = WAVE_STYLES[idx % WAVE_STYLES.length] ?? WAVE_STYLES[0]!;

    const pts: Point2D[] = [];
    for (let i = 0; i <= WAVE_SAMPLES; i += 1) {
      const x = xMin + (xSpan * i) / WAVE_SAMPLES;
      const y = evalWave(wave, x);
      pts.push({ x: toSvgX(x), y: toSvgY(y) });
    }

    body.push(
      svgPolyline(pts, {
        stroke: style.stroke,
        strokeWidth: style.strokeWidth,
        ...(style.dashArray === undefined ? {} : { dashArray: style.dashArray }),
        clipPath: "m04-clip",
      }),
    );

    // 可选极大/极小值标注圆点（仅显式 showExtrema === true 时绘制）
    if (spec.showExtrema === true) {
      const extrema = collectWaveExtrema(wave, xMin, xMax);
      let labeledMax = false;
      let labeledMin = false;
      for (const ex of extrema) {
        const exSvg = toSvgX(ex.x);
        const eySvg = toSvgY(ex.y);
        body.push(
          svgCircle(exSvg, eySvg, 2.6, {
            fill: ex.isMax ? style.stroke : FIGURE_COLORS.white,
            stroke: style.stroke,
            strokeWidth: 1.5,
          }),
        );
        // 仅对主波首组极大/极小值加数值标签，避免密集压字
        if (idx === 0) {
          if (ex.isMax && !labeledMax) {
            labeledMax = true;
            body.push(
              svgText(
                clamp(exSvg, PLOT_LEFT + 22, PLOT_RIGHT - 22),
                clamp(eySvg - 13, PLOT_TOP + 12, PLOT_BOTTOM - 10),
                fmtNum(ex.y),
                {
                  fontSize: 11,
                  fontWeight: "600",
                  fill: style.stroke,
                  halo: true,
                },
              ),
            );
          } else if (!ex.isMax && !labeledMin) {
            labeledMin = true;
            body.push(
              svgText(
                clamp(exSvg, PLOT_LEFT + 22, PLOT_RIGHT - 22),
                clamp(eySvg + 14, PLOT_TOP + 12, PLOT_BOTTOM - 10),
                fmtNum(ex.y),
                {
                  fontSize: 11,
                  fontWeight: "600",
                  fill: style.stroke,
                  halo: true,
                },
              ),
            );
          }
        }
      }
    }

    if (wave.label !== undefined) {
      legendEntries.push({ label: wave.label, style });
    }
  }

  // 4. 曲线标签（右上角虚实图例）
  for (let i = 0; i < legendEntries.length; i += 1) {
    const entry = legendEntries[i];
    if (entry === undefined) continue;
    const ly = PLOT_TOP + 15 + i * 18;
    const xLineStart = PLOT_RIGHT - 118;
    const xLineEnd = xLineStart + 22;
    body.push(
      svgLine(xLineStart, ly, xLineEnd, ly, {
        stroke: entry.style.stroke,
        strokeWidth: entry.style.strokeWidth,
        ...(entry.style.dashArray === undefined ? {} : { dashArray: entry.style.dashArray }),
      }),
    );
    body.push(
      svgText(xLineEnd + 6, ly, entry.label, {
        fontSize: 11,
        fontWeight: "600",
        fill: entry.style.stroke,
        anchor: "start",
        halo: true,
      }),
    );
  }

  return {
    svg: svgDocument(body, defs),
    width: FIGURE_WIDTH,
    height: FIGURE_HEIGHT,
    warnings,
  };
}
