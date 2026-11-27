/**
 * C07：离子与粒子示意确定性 SVG 渲染器。
 *
 * 支持两种模式：
 * - `solution`：单烧杯/容器微粒示意体系
 * - `reaction`：左右反应前后对比体系 + 中间反应箭头 `→`
 *
 * 特性：
 * - 支持 4 种黑白可印高对比粒子造型（`circle_filled` / `circle_open` / `triangle` / `square`）
 * - 确定性分层网格 + 黄金角微抖动防重叠散点排布，严格按每种粒子的 `count` 绘制
 * - 粒子右上角清晰标注电荷 `charge`，底部图例符号与容器内造型完全一致
 */

import type { C07FigureSpec, ParticleSpecies } from "@intentform/schema";

import {
  FIGURE_COLORS,
  FIGURE_HEIGHT,
  FIGURE_WIDTH,
  fmt,
  svgArrow,
  svgCircle,
  svgDocument,
  svgLine,
  svgPath,
  svgPolygon,
  svgText,
  type FigureRenderOutput,
  type Point2D,
} from "./svg-primitives.ts";

interface ContainerBox {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

const GOLDEN_ANGLE = 2.399_963_229_728_653;
const GOLDEN_RATIO_CONJUGATE = 0.618_033_988_749_895;

/** 确定性分层网格 + 黄金角散点坐标生成：数学保证零重叠且物种均匀混匀。 */
function computeParticleSlots(
  totalCount: number,
  box: Readonly<ContainerBox>,
  particleRadius: number,
  seedOffset: number,
): readonly Point2D[] {
  if (totalCount <= 0) return [];
  const aspect = Math.max(0.5, box.w / Math.max(1, box.h));
  const cols = Math.max(1, Math.ceil(Math.sqrt(totalCount * aspect)));
  const rows = Math.max(1, Math.ceil(totalCount / cols));
  const cellW = box.w / cols;
  const cellH = box.h / rows;
  const maxJitterX = Math.max(0, Math.min(cellW * 0.16, cellW / 2 - particleRadius - 3));
  const maxJitterY = Math.max(0, Math.min(cellH * 0.16, cellH / 2 - particleRadius - 3));

  const cells: { readonly idx: number; readonly pt: Point2D; readonly rank: number }[] = [];
  let idx = 0;
  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      const cx = box.x + (c + 0.5) * cellW;
      const cy = box.y + (r + 0.5) * cellH;
      const angle = (idx + seedOffset + 1) * GOLDEN_ANGLE;
      const pt: Point2D = {
        x: cx + Math.cos(angle) * maxJitterX,
        y: cy + Math.sin(angle) * maxJitterY,
      };
      const rank = ((idx + seedOffset + 1) * GOLDEN_RATIO_CONJUGATE) % 1;
      cells.push({ idx, pt, rank });
      idx += 1;
    }
  }

  // 按确定性黄金比例序列重排，使不同物种在容器内均匀交错而不结块
  cells.sort((a, b) => a.rank - b.rank || a.idx - b.idx);
  return cells.slice(0, totalCount).map((entry) => entry.pt);
}

function drawParticleShape(
  cx: number,
  cy: number,
  r: number,
  species: Readonly<ParticleSpecies>,
  isLegend: boolean,
): readonly string[] {
  const parts: string[] = [];
  const fontSize = isLegend
    ? 8.5
    : species.symbol.length >= 4
      ? 8.5
      : species.symbol.length >= 3
        ? 9.5
        : 11;

  switch (species.style) {
    case "circle_filled":
      parts.push(
        svgCircle(cx, cy, r, {
          fill: FIGURE_COLORS.ink,
          stroke: FIGURE_COLORS.ink,
          strokeWidth: 1.5,
        }),
      );
      if (!isLegend) {
        parts.push(
          svgText(cx, cy + 0.5, species.symbol, {
            fontSize,
            fontWeight: "700",
            fill: FIGURE_COLORS.white,
          }),
        );
      }
      break;

    case "circle_open":
      parts.push(
        svgCircle(cx, cy, r, {
          fill: FIGURE_COLORS.white,
          stroke: FIGURE_COLORS.ink,
          strokeWidth: 1.8,
        }),
      );
      if (!isLegend) {
        parts.push(
          svgText(cx, cy + 0.5, species.symbol, {
            fontSize,
            fontWeight: "700",
            fill: FIGURE_COLORS.ink,
          }),
        );
      }
      break;

    case "triangle": {
      const h = r * 1.15;
      const w = r * 1.15;
      parts.push(
        svgPolygon(
          [
            { x: cx, y: cy - h },
            { x: cx + w, y: cy + h * 0.78 },
            { x: cx - w, y: cy + h * 0.78 },
          ],
          {
            fill: FIGURE_COLORS.surface,
            stroke: FIGURE_COLORS.ink,
            strokeWidth: 1.8,
          },
        ),
      );
      if (!isLegend) {
        parts.push(
          svgText(cx, cy + r * 0.28, species.symbol, {
            fontSize: Math.max(8, fontSize - 1),
            fontWeight: "700",
            fill: FIGURE_COLORS.ink,
          }),
        );
      }
      break;
    }

    case "square": {
      const half = r * 0.9;
      parts.push(
        svgPolygon(
          [
            { x: cx - half, y: cy - half },
            { x: cx + half, y: cy - half },
            { x: cx + half, y: cy + half },
            { x: cx - half, y: cy + half },
          ],
          {
            fill: FIGURE_COLORS.accentFill,
            stroke: FIGURE_COLORS.accent,
            strokeWidth: 1.8,
          },
        ),
      );
      if (!isLegend) {
        parts.push(
          svgText(cx, cy + 0.5, species.symbol, {
            fontSize,
            fontWeight: "700",
            fill: FIGURE_COLORS.ink,
          }),
        );
      }
      break;
    }
  }

  // 右上角电荷标注（容器内粒子）
  if (!isLegend && species.charge !== undefined) {
    parts.push(
      svgText(cx + r * 0.9, cy - r * 0.85, species.charge, {
        fontSize: 9.5,
        fontWeight: "700",
        fill: FIGURE_COLORS.accent,
        anchor: "start",
        halo: true,
      }),
    );
  }

  return parts;
}

function drawBeakerContainer(
  box: Readonly<ContainerBox>,
  speciesList: readonly ParticleSpecies[],
  seedOffset: number,
  subtitle?: string,
): readonly string[] {
  const parts: string[] = [];
  const liqY = box.y + 24;

  // 溶液淡底填充
  parts.push(
    svgPolygon(
      [
        { x: box.x + 2, y: liqY },
        { x: box.x + box.w - 2, y: liqY },
        { x: box.x + box.w - 2, y: box.y + box.h - 2 },
        { x: box.x + 2, y: box.y + box.h - 2 },
      ],
      { fill: FIGURE_COLORS.surface, stroke: "none" },
    ),
  );
  // 液面波纹线
  parts.push(
    svgPath(
      `M ${fmt(box.x + 2)} ${fmt(liqY)} Q ${fmt(box.x + box.w * 0.25)} ${fmt(liqY - 3)} ${fmt(box.x + box.w * 0.5)} ${fmt(liqY)} Q ${fmt(box.x + box.w * 0.75)} ${fmt(liqY + 3)} ${fmt(box.x + box.w - 2)} ${fmt(liqY)}`,
      { stroke: FIGURE_COLORS.accent, strokeWidth: 1.5 },
    ),
  );

  // 烧杯外框（左上带倾倒口）
  parts.push(
    svgPath(
      `M ${fmt(box.x - 6)} ${fmt(box.y)} L ${fmt(box.x)} ${fmt(box.y + 8)} L ${fmt(box.x)} ${fmt(box.y + box.h - 6)} Q ${fmt(box.x)} ${fmt(box.y + box.h)} ${fmt(box.x + 7)} ${fmt(box.y + box.h)} L ${fmt(box.x + box.w - 7)} ${fmt(box.y + box.h)} Q ${fmt(box.x + box.w)} ${fmt(box.y + box.h)} ${fmt(box.x + box.w)} ${fmt(box.y + box.h - 6)} L ${fmt(box.x + box.w)} ${fmt(box.y)}`,
      { stroke: FIGURE_COLORS.ink, strokeWidth: 2 },
    ),
  );

  if (subtitle !== undefined) {
    parts.push(
      svgText(box.x + box.w / 2, box.y - 10, subtitle, {
        fontSize: 12,
        fontWeight: "600",
        fill: FIGURE_COLORS.muted,
      }),
    );
  }

  // 展开每个粒子实例并按防重叠槽位绘制
  const expanded: ParticleSpecies[] = [];
  for (const sp of speciesList) {
    for (let k = 0; k < sp.count; k += 1) {
      expanded.push(sp);
    }
  }

  const total = expanded.length;
  const radius = total > 18 ? 11.5 : total > 10 ? 13 : 14.5;
  const innerBox: ContainerBox = {
    x: box.x + 14,
    y: liqY + 12,
    w: Math.max(40, box.w - 30),
    h: Math.max(40, box.y + box.h - liqY - 22),
  };

  const slots = computeParticleSlots(total, innerBox, radius, seedOffset);
  for (let i = 0; i < expanded.length; i += 1) {
    const sp = expanded[i];
    const pt = slots[i];
    if (sp === undefined || pt === undefined) continue;
    parts.push(...drawParticleShape(pt.x, pt.y, radius, sp, false));
  }

  return parts;
}

export function renderC07(spec: Readonly<C07FigureSpec>): FigureRenderOutput {
  const warnings: string[] = [];
  const body: string[] = [];

  const title =
    spec.containerLabel ?? (spec.mode === "reaction" ? "化学反应前后微粒示意图" : "溶液微粒示意图");

  body.push(
    svgText(FIGURE_WIDTH / 2, 20, title, {
      fontSize: 14,
      fontWeight: "700",
      fill: FIGURE_COLORS.ink,
    }),
  );

  // 1. 容器主体渲染
  if (spec.mode === "solution") {
    body.push(
      ...drawBeakerContainer({ x: 112, y: 46, w: 336, h: 196 }, spec.species, 0),
    );
  } else {
    const afterSpecies = spec.afterSpecies ?? [];
    if (afterSpecies.length === 0) {
      warnings.push("reaction 模式未提供 afterSpecies，右侧反应后容器为空");
    }

    body.push(
      ...drawBeakerContainer({ x: 34, y: 54, w: 204, h: 188 }, spec.species, 0, "反应前"),
    );

    // 中间反应箭头 →
    body.push(
      ...svgArrow(
        { x: 252, y: 152 },
        { x: 308, y: 152 },
        { stroke: FIGURE_COLORS.ink, strokeWidth: 2.5, headLength: 10, headHalfWidth: 4.5 },
      ),
    );
    body.push(
      svgText(280, 134, "反应", {
        fontSize: 12,
        fontWeight: "600",
        fill: FIGURE_COLORS.muted,
      }),
    );

    body.push(
      ...drawBeakerContainer({ x: 322, y: 54, w: 204, h: 188 }, afterSpecies, 7, "反应后"),
    );
  }

  // 2. 底部图例栏（合并去重 species 与 afterSpecies，保证符号与造型完全一致）
  const legendEntries: ParticleSpecies[] = [];
  const seenKeys = new Set<string>();
  const allSpecies =
    spec.mode === "reaction" && spec.afterSpecies !== undefined
      ? [...spec.species, ...spec.afterSpecies]
      : [...spec.species];

  for (const sp of allSpecies) {
    const key = `${sp.symbol}|${sp.charge ?? ""}|${sp.style}`;
    if (!seenKeys.has(key)) {
      seenKeys.add(key);
      legendEntries.push(sp);
    }
  }

  const legendBoxX = 34;
  const legendBoxY = 262;
  const legendBoxW = FIGURE_WIDTH - 68;
  const legendBoxH = 60;

  body.push(
    svgPolygon(
      [
        { x: legendBoxX, y: legendBoxY },
        { x: legendBoxX + legendBoxW, y: legendBoxY },
        { x: legendBoxX + legendBoxW, y: legendBoxY + legendBoxH },
        { x: legendBoxX, y: legendBoxY + legendBoxH },
      ],
      { fill: FIGURE_COLORS.white, stroke: FIGURE_COLORS.grid, strokeWidth: 1.4 },
    ),
  );
  body.push(
    svgLine(legendBoxX + 54, legendBoxY + 10, legendBoxX + 54, legendBoxY + legendBoxH - 10, {
      stroke: FIGURE_COLORS.grid,
      strokeWidth: 1.2,
    }),
  );
  body.push(
    svgText(legendBoxX + 27, legendBoxY + legendBoxH / 2, "图例", {
      fontSize: 12,
      fontWeight: "700",
      fill: FIGURE_COLORS.muted,
    }),
  );

  const itemsAreaX = legendBoxX + 68;
  const itemsAreaW = legendBoxW - 78;
  const count = Math.max(1, legendEntries.length);
  const slotW = itemsAreaW / count;
  const legendMidY = legendBoxY + legendBoxH / 2;

  for (let i = 0; i < legendEntries.length; i += 1) {
    const entry = legendEntries[i];
    if (entry === undefined) continue;
    const baseX = itemsAreaX + i * slotW + 18;
    body.push(...drawParticleShape(baseX, legendMidY, 8.5, entry, true));
    const textX = baseX + 16;
    body.push(
      svgText(textX, legendMidY + 1, entry.symbol, {
        fontSize: 12,
        fontWeight: "700",
        fill: FIGURE_COLORS.ink,
        anchor: "start",
      }),
    );
    if (entry.charge !== undefined) {
      const chargeX = textX + entry.symbol.length * 7.4 + 2;
      body.push(
        svgText(chargeX, legendMidY - 6, entry.charge, {
          fontSize: 9.5,
          fontWeight: "700",
          fill: FIGURE_COLORS.accent,
          anchor: "start",
        }),
      );
    }
  }

  return {
    svg: svgDocument(body),
    width: FIGURE_WIDTH,
    height: FIGURE_HEIGHT,
    warnings,
  };
}
