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
  svgCircle,
  svgDocument,
  svgLine,
  svgPolygon,
  svgText,
  vecAdd,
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

  // 5. 可见面浅灰底色（增强黑白打印体块层次感）
  for (let fIdx = 0; fIdx < geom.faces.length; fIdx += 1) {
    if (faceVisible[fIdx] !== true) continue;
    const face = geom.faces[fIdx]!;
    const polyPts = face.map((vi) => svgPts[vi]!);
    body.push(
      svgPolygon(polyPts, {
        fill: FIGURE_COLORS.surface,
        stroke: "none",
        opacity: 0.65,
      }),
    );
  }

  // 6. 先画隐藏棱，再画可见棱
  const showHiddenDashed = spec.showHiddenDashed !== false;
  const edgeVisibilityByKey = new Map<string, boolean>();
  for (const edge of edges) {
    edgeVisibilityByKey.set(edgeKey(edge.u, edge.v), edge.visible);
    if (edge.visible) continue;
    const p1 = svgPts[edge.u]!;
    const p2 = svgPts[edge.v]!;
    body.push(
      svgLine(p1.x, p1.y, p2.x, p2.y, {
        stroke: FIGURE_COLORS.muted,
        strokeWidth: 1.5,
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
        strokeWidth: 2.1,
      }),
    );
  }

  // 7. 高亮棱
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
          stroke: FIGURE_COLORS.accent,
          strokeWidth: 2.8,
          ...(!isVisible && showHiddenDashed ? { dashArray: "6 4" } : {}),
        }),
      );
    }
  }

  // 8. 辅助线段（对角线/截面连线等）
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
          stroke: FIGURE_COLORS.accent,
          strokeWidth: 1.8,
          ...(dashed ? { dashArray: "5 4" } : {}),
        }),
      );
    }
  }

  // 9. 顶点圆点与自动外推标签（远离 2D 质心避免压线）
  let cx2 = 0;
  let cy2 = 0;
  for (const p of svgPts) {
    cx2 += p.x;
    cy2 += p.y;
  }
  const centroid2: Point2D = { x: cx2 / svgPts.length, y: cy2 / svgPts.length };

  for (let i = 0; i < svgPts.length; i += 1) {
    const pt = svgPts[i]!;
    const label = labels[i] ?? "";
    const outVec = vecSub(pt, centroid2);
    const dist = vecLen(outVec);
    const outDir: Point2D = dist > 1e-3 ? vecScale(outVec, 1 / dist) : { x: 0, y: -1 };
    const labelPos = vecAdd(pt, vecScale(outDir, 17));

    body.push(svgCircle(pt.x, pt.y, 2.8, { fill: FIGURE_COLORS.ink }));
    body.push(
      svgText(
        clamp(labelPos.x, 18, FIGURE_WIDTH - 18),
        clamp(labelPos.y, 16, FIGURE_HEIGHT - 16),
        label,
        {
          fontSize: 13.5,
          fontWeight: "700",
          fill: FIGURE_COLORS.ink,
          halo: true,
        },
      ),
    );
  }

  return {
    svg: svgDocument(body),
    width: FIGURE_WIDTH,
    height: FIGURE_HEIGHT,
    warnings,
  };
}
