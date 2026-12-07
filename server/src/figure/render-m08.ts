/**
 * M08：立体几何线框确定性 SVG 渲染器。
 *
 * 特性：
 * - 正交 3D→2D 投影，支持方位角 `viewAzimuthDeg` 与俯仰角 `viewElevationDeg`
 * - 内置 4 类凸多面体：`cuboid`、`triangular_pyramid`、`square_pyramid`、`prism`
 * - 基于面外法线朝向精确判定可见棱（实线）与隐藏棱（虚线，`showHiddenDashed !== false`）
 * - 顶点字母沿 2D 质心外推自动避让压线，支持高亮棱与辅助线段
 */

import type { M08FigureSpec } from "@intentform/schema";

import {
  clamp,
  FIGURE_COLORS,
  FIGURE_HEIGHT,
  FIGURE_WIDTH,
  svgDocument,
  svgLine,
  svgText,
  vecLen,
  vecScale,
  vecSub,
  type FigureRenderOutput,
  type Point2D,
} from "./svg-primitives.ts";

interface Point3D {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

interface SolidGeometry {
  readonly vertices: readonly Point3D[];
  readonly defaultLabels: readonly string[];
  readonly faces: readonly (readonly number[])[];
}

function sub3(a: Point3D, b: Point3D): Point3D {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
}

function dot3(a: Point3D, b: Point3D): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

function cross3(a: Point3D, b: Point3D): Point3D {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}

function buildSolidGeometry(spec: Readonly<M08FigureSpec>): SolidGeometry {
  const w = spec.dimensions?.width ?? 4;
  const d = spec.dimensions?.depth ?? 3;
  const h = spec.dimensions?.height ?? 3;
  const hw = w / 2;
  const hd = d / 2;
  const hh = h / 2;

  switch (spec.solidType) {
    case "cuboid":
      return {
        vertices: [
          { x: -hw, y: -hd, z: -hh }, // A
          { x: hw, y: -hd, z: -hh }, // B
          { x: hw, y: hd, z: -hh }, // C
          { x: -hw, y: hd, z: -hh }, // D
          { x: -hw, y: -hd, z: hh }, // A1
          { x: hw, y: -hd, z: hh }, // B1
          { x: hw, y: hd, z: hh }, // C1
          { x: -hw, y: hd, z: hh }, // D1
        ],
        defaultLabels: ["A", "B", "C", "D", "A1", "B1", "C1", "D1"],
        faces: [
          [0, 1, 2, 3], // bottom
          [4, 5, 6, 7], // top
          [0, 1, 5, 4], // front
          [1, 2, 6, 5], // right
          [2, 3, 7, 6], // back
          [3, 0, 4, 7], // left
        ],
      };

    case "triangular_pyramid":
      return {
        vertices: [
          { x: 0, y: 0, z: hh }, // P
          { x: -hw, y: -d / 3, z: -hh }, // A
          { x: hw, y: -d / 3, z: -hh }, // B
          { x: 0, y: (2 * d) / 3, z: -hh }, // C
        ],
        defaultLabels: ["P", "A", "B", "C"],
        faces: [
          [1, 2, 3], // base
          [0, 1, 2], // front
          [0, 2, 3], // right-back
          [0, 3, 1], // left-back
        ],
      };

    case "square_pyramid":
      return {
        vertices: [
          { x: 0, y: 0, z: hh }, // P
          { x: -hw, y: -hd, z: -hh }, // A
          { x: hw, y: -hd, z: -hh }, // B
          { x: hw, y: hd, z: -hh }, // C
          { x: -hw, y: hd, z: -hh }, // D
        ],
        defaultLabels: ["P", "A", "B", "C", "D"],
        faces: [
          [1, 2, 3, 4], // base
          [0, 1, 2], // front
          [0, 2, 3], // right
          [0, 3, 4], // back
          [0, 4, 1], // left
        ],
      };

    case "prism":
      return {
        vertices: [
          { x: -hw, y: -d / 3, z: -hh }, // A
          { x: hw, y: -d / 3, z: -hh }, // B
          { x: 0, y: (2 * d) / 3, z: -hh }, // C
          { x: -hw, y: -d / 3, z: hh }, // A1
          { x: hw, y: -d / 3, z: hh }, // B1
          { x: 0, y: (2 * d) / 3, z: hh }, // C1
        ],
        defaultLabels: ["A", "B", "C", "A1", "B1", "C1"],
        faces: [
          [0, 1, 2], // bottom
          [3, 4, 5], // top
          [0, 1, 4, 3], // front
          [1, 2, 5, 4], // right-back
          [2, 0, 3, 5], // left-back
        ],
      };
  }
}

interface EdgeRecord {
  readonly u: number;
  readonly v: number;
  readonly visible: boolean;
}

function edgeKey(u: number, v: number): string {
  return u < v ? `${String(u)}-${String(v)}` : `${String(v)}-${String(u)}`;
}

function pointToSegmentDist(p: Point2D, a: Point2D, b: Point2D): number {
  const abx = b.x - a.x;
  const aby = b.y - a.y;
  const lenSq = abx * abx + aby * aby;
  if (lenSq < 1e-9) return Math.hypot(p.x - a.x, p.y - a.y);
  const t = clamp(((p.x - a.x) * abx + (p.y - a.y) * aby) / lenSq, 0, 1);
  const projX = a.x + t * abx;
  const projY = a.y + t * aby;
  return Math.hypot(p.x - projX, p.y - projY);
}

interface PlacedVertexLabel {
  readonly x: number;
  readonly y: number;
  readonly label: string;
}

const MIN_LABEL_CENTER_DIST = 22;
const LABEL_SAFE_MARGIN = 20;
const LABEL_CANDIDATE_RADII = [16, 22, 29, 36] as const;
const LABEL_ANGLE_OFFSETS_DEG = [
  0, 25, -25, 50, -50, 75, -75, 105, -105, 130, -130, 155, -155, 180,
] as const;

function labelHalfWidth(label: string): number {
  return Math.max(9, label.length * 4.2 + 4);
}

function overlapsPlacedLabel(
  cx: number,
  cy: number,
  label: string,
  placed: readonly PlacedVertexLabel[],
): boolean {
  const hw = labelHalfWidth(label);
  const hh = 9.5;
  for (const prev of placed) {
    const dx = Math.abs(cx - prev.x);
    const dy = Math.abs(cy - prev.y);
    if (dx * dx + dy * dy < MIN_LABEL_CENTER_DIST * MIN_LABEL_CENTER_DIST) {
      return true;
    }
    if (dx < hw + labelHalfWidth(prev.label) && dy < hh * 2) {
      return true;
    }
  }
  return false;
}

function placeVertexLabel(
  vertexIdx: number,
  label: string,
  svgPts: readonly Point2D[],
  centroid2: Point2D,
  edges: readonly EdgeRecord[],
  placed: readonly PlacedVertexLabel[],
): Point2D {
  const pt = svgPts[vertexIdx]!;
  const outVec = vecSub(pt, centroid2);
  const dist = vecLen(outVec);
  const outDir: Point2D = dist > 1e-3 ? vecScale(outVec, 1 / dist) : { x: 0, y: -1 };
  const baseAngle = Math.atan2(outDir.y, outDir.x);

  let bestPos: Point2D | undefined;
  let bestScore = Number.POSITIVE_INFINITY;

  let fallbackPos: Point2D = {
    x: clamp(pt.x + outDir.x * 16, LABEL_SAFE_MARGIN, FIGURE_WIDTH - LABEL_SAFE_MARGIN),
    y: clamp(pt.y + outDir.y * 16, LABEL_SAFE_MARGIN, FIGURE_HEIGHT - LABEL_SAFE_MARGIN),
  };
  let bestFallbackMinDist = -1;

  for (const radius of LABEL_CANDIDATE_RADII) {
    for (const degOffset of LABEL_ANGLE_OFFSETS_DEG) {
      const ang = baseAngle + (degOffset * Math.PI) / 180;
      const dirX = Math.cos(ang);
      const dirY = Math.sin(ang);
      const cx = pt.x + dirX * radius;
      const cy = pt.y + dirY * radius;

      if (
        cx < LABEL_SAFE_MARGIN ||
        cx > FIGURE_WIDTH - LABEL_SAFE_MARGIN ||
        cy < LABEL_SAFE_MARGIN ||
        cy > FIGURE_HEIGHT - LABEL_SAFE_MARGIN
      ) {
        continue;
      }

      let minPlacedDist = Number.POSITIVE_INFINITY;
      for (const prev of placed) {
        const d = Math.hypot(cx - prev.x, cy - prev.y);
        if (d < minPlacedDist) minPlacedDist = d;
      }
      if (minPlacedDist > bestFallbackMinDist) {
        bestFallbackMinDist = minPlacedDist;
        fallbackPos = { x: cx, y: cy };
      }

      if (overlapsPlacedLabel(cx, cy, label, placed)) {
        continue;
      }

      const alignDot = dirX * outDir.x + dirY * outDir.y;
      let score = (1 - alignDot) * 18 + (radius - 16) * 0.9;

      for (const edge of edges) {
        const p1 = svgPts[edge.u]!;
        const p2 = svgPts[edge.v]!;
        const dEdge = pointToSegmentDist({ x: cx, y: cy }, p1, p2);
        if (dEdge < 12) {
          score += (12 - dEdge) * 6;
        }
      }

      for (let j = 0; j < svgPts.length; j += 1) {
        if (j === vertexIdx) continue;
        const other = svgPts[j]!;
        const dPt = Math.hypot(cx - other.x, cy - other.y);
        if (dPt < 14) {
          score += (14 - dPt) * 5;
        }
      }

      for (const prev of placed) {
        const dLbl = Math.hypot(cx - prev.x, cy - prev.y);
        if (dLbl < 28) {
          score += (28 - dLbl) * 1.5;
        }
      }

      if (score < bestScore) {
        bestScore = score;
        bestPos = { x: cx, y: cy };
      }
    }
  }

  return bestPos ?? fallbackPos;
}

export function renderM08(spec: Readonly<M08FigureSpec>): FigureRenderOutput {
  const warnings: string[] = [];
  const geom = buildSolidGeometry(spec);
  const azRad = ((spec.viewAzimuthDeg ?? 32) * Math.PI) / 180;
  const elRad = ((spec.viewElevationDeg ?? 24) * Math.PI) / 180;

  // 右手正交相机基：(uRight, uUp, viewDir) 满足 uRight × uUp = viewDir
  const viewDir: Point3D = {
    x: Math.sin(azRad) * Math.cos(elRad),
    y: -Math.cos(azRad) * Math.cos(elRad),
    z: Math.sin(elRad),
  };
  const uRight: Point3D = {
    x: Math.cos(azRad),
    y: Math.sin(azRad),
    z: 0,
  };
  const uUp: Point3D = {
    x: -Math.sin(azRad) * Math.sin(elRad),
    y: Math.cos(azRad) * Math.sin(elRad),
    z: Math.cos(elRad),
  };

  // 1. 计算多面体质心，确保每个面外法线朝向严格向外
  let sumX = 0;
  let sumY = 0;
  let sumZ = 0;
  for (const v of geom.vertices) {
    sumX += v.x;
    sumY += v.y;
    sumZ += v.z;
  }
  const centroid3: Point3D = {
    x: sumX / geom.vertices.length,
    y: sumY / geom.vertices.length,
    z: sumZ / geom.vertices.length,
  };

  const faceVisible: boolean[] = [];
  for (const face of geom.faces) {
    const v0 = geom.vertices[face[0] ?? 0]!;
    const v1 = geom.vertices[face[1] ?? 0]!;
    const v2 = geom.vertices[face[2] ?? 0]!;
    let normal = cross3(sub3(v1, v0), sub3(v2, v0));

    let fx = 0;
    let fy = 0;
    let fz = 0;
    for (const vi of face) {
      const vt = geom.vertices[vi]!;
      fx += vt.x;
      fy += vt.y;
      fz += vt.z;
    }
    const faceCenter: Point3D = {
      x: fx / face.length,
      y: fy / face.length,
      z: fz / face.length,
    };
    if (dot3(normal, sub3(faceCenter, centroid3)) < 0) {
      normal = { x: -normal.x, y: -normal.y, z: -normal.z };
    }

    faceVisible.push(dot3(normal, viewDir) > 1e-6);
  }

  // 2. 提取所有棱并判定可见性：至少有一个相邻面朝向相机则可见，否则为隐藏棱
  const edgeFaceMap = new Map<string, { readonly u: number; readonly v: number; readonly faces: number[] }>();
  for (let fIdx = 0; fIdx < geom.faces.length; fIdx += 1) {
    const face = geom.faces[fIdx]!;
    for (let i = 0; i < face.length; i += 1) {
      const a = face[i]!;
      const b = face[(i + 1) % face.length]!;
      const key = edgeKey(a, b);
      const existing = edgeFaceMap.get(key);
      if (existing === undefined) {
        edgeFaceMap.set(key, { u: Math.min(a, b), v: Math.max(a, b), faces: [fIdx] });
      } else {
        existing.faces.push(fIdx);
      }
    }
  }

  const edges: EdgeRecord[] = [];
  for (const rec of edgeFaceMap.values()) {
    const visible = rec.faces.some((fi) => faceVisible[fi] === true);
    edges.push({ u: rec.u, v: rec.v, visible });
  }

  // 3. 正交投影至 2D 并自适应居中缩放
  const projected2D: Point2D[] = geom.vertices.map((v) => ({
    x: dot3(v, uRight),
    y: dot3(v, uUp),
  }));

  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const p of projected2D) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }

  const worldW = Math.max(0.5, maxX - minX);
  const worldH = Math.max(0.5, maxY - minY);
  const padX = 96;
  const padY = 54;
  const scale = Math.min((FIGURE_WIDTH - padX * 2) / worldW, (FIGURE_HEIGHT - padY * 2) / worldH);
  const midX = (minX + maxX) / 2;
  const midY = (minY + maxY) / 2;

  const svgPts: Point2D[] = projected2D.map((p) => ({
    x: FIGURE_WIDTH / 2 + (p.x - midX) * scale,
    y: FIGURE_HEIGHT / 2 - (p.y - midY) * scale,
  }));

  // 4. 顶点标签映射
  const labels: string[] = geom.defaultLabels.map((def, idx) => spec.vertexLabels?.[idx] ?? def);
  const labelToIndex = new Map<string, number>();
  for (let i = 0; i < labels.length; i += 1) {
    const lbl = labels[i];
    if (lbl !== undefined) labelToIndex.set(lbl, i);
  }

  const body: string[] = [];

  // 5. 先画隐藏棱，再画可见棱（纯黑白试卷印刷风格，纯白底）
  const showHiddenDashed = spec.showHiddenDashed !== false;
  const edgeVisibilityByKey = new Map<string, boolean>();
  for (const edge of edges) {
    edgeVisibilityByKey.set(edgeKey(edge.u, edge.v), edge.visible);
    if (edge.visible) continue;
    const p1 = svgPts[edge.u]!;
    const p2 = svgPts[edge.v]!;
    body.push(
      svgLine(p1.x, p1.y, p2.x, p2.y, {
        stroke: FIGURE_COLORS.ink,
        strokeWidth: 1.3,
        ...(showHiddenDashed ? { dashArray: "5 4" } : {}),
      }),
    );
  }

  for (const edge of edges) {
    if (!edge.visible) continue;
    const p1 = svgPts[edge.u]!;
    const p2 = svgPts[edge.v]!;
    body.push(
      svgLine(p1.x, p1.y, p2.x, p2.y, {
        stroke: FIGURE_COLORS.ink,
        strokeWidth: 1.8,
      }),
    );
  }

  // 6. 高亮棱（统一纯黑印刷风格）
  if (spec.highlightEdges !== undefined) {
    for (const [l1, l2] of spec.highlightEdges) {
      const i1 = labelToIndex.get(l1);
      const i2 = labelToIndex.get(l2);
      if (i1 === undefined || i2 === undefined || i1 === i2) {
        warnings.push(`高亮棱 ["${l1}", "${l2}"] 引用了未知顶点`);
        continue;
      }
      const p1 = svgPts[i1]!;
      const p2 = svgPts[i2]!;
      const isVisible = edgeVisibilityByKey.get(edgeKey(i1, i2)) ?? true;
      body.push(
        svgLine(p1.x, p1.y, p2.x, p2.y, {
          stroke: FIGURE_COLORS.ink,
          strokeWidth: 2.3,
          ...(!isVisible && showHiddenDashed ? { dashArray: "5 4" } : {}),
        }),
      );
    }
  }

  // 7. 辅助线段（对角线/截面连线等，纯黑印刷风格）
  if (spec.auxSegments !== undefined) {
    for (const seg of spec.auxSegments) {
      const i1 = labelToIndex.get(seg.from);
      const i2 = labelToIndex.get(seg.to);
      if (i1 === undefined || i2 === undefined || i1 === i2) {
        warnings.push(`辅助线段 "${seg.from}-${seg.to}" 引用了未知顶点`);
        continue;
      }
      const p1 = svgPts[i1]!;
      const p2 = svgPts[i2]!;
      const dashed = seg.dashed !== false;
      body.push(
        svgLine(p1.x, p1.y, p2.x, p2.y, {
          stroke: FIGURE_COLORS.ink,
          strokeWidth: 1.4,
          ...(dashed ? { dashArray: "5 4" } : {}),
        }),
      );
    }
  }

  // 8. 确定性外推与碰撞避让放置顶点字母（重合/近距投影绝不叠印、不越界、不压线）
  let cx2 = 0;
  let cy2 = 0;
  for (const p of svgPts) {
    cx2 += p.x;
    cy2 += p.y;
  }
  const centroid2: Point2D = { x: cx2 / svgPts.length, y: cy2 / svgPts.length };
  const placedLabels: PlacedVertexLabel[] = [];

  for (let i = 0; i < svgPts.length; i += 1) {
    const label = labels[i] ?? "";
    const pos = placeVertexLabel(i, label, svgPts, centroid2, edges, placedLabels);
    placedLabels.push({ x: pos.x, y: pos.y, label });

    body.push(
      svgText(pos.x, pos.y, label, {
        fontSize: 14,
        fontStyle: "italic",
        fontWeight: "600",
        fill: FIGURE_COLORS.ink,
        halo: true,
      }),
    );
  }

  return {
    svg: svgDocument(body),
    width: FIGURE_WIDTH,
    height: FIGURE_HEIGHT,
    warnings,
  };
}
