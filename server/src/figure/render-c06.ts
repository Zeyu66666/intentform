/**
 * C06：简单有机结构式确定性 SVG 渲染器。
 *
 * 严格遵循碳四价、氧二价、氢一价规则，覆盖：
 * `methane`、`ethane`、`ethene`、`ethyne`、`ethanol`、`acetic_acid`、
 * `benzene`、`acetaldehyde`、`ethyl_acetate`、`custom_chain`（1..6 碳 + none/oh/cho/cooh）。
 * 支持单键 / 平行双键 / 平行三键 / 苯环正六边形+芳香内圆、
 * `showHydrogens` 展开式/简写式切换、`highlightGroup` 虚线框高亮与 `formulaLabel` 标题。
 */

import type { C06FigureSpec } from "@intentform/schema";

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
  vecPerp,
  vecScale,
  vecSub,
  vecUnit,
  type FigureRenderOutput,
  type Point2D,
} from "./svg-primitives.ts";

interface AtomNode {
  readonly id: string;
  readonly symbol: string;
  readonly x: number;
  readonly y: number;
  readonly isHydrogen?: boolean;
  readonly groupTag?: string;
}

interface BondEdge {
  readonly from: string;
  readonly to: string;
  readonly order: 1 | 2 | 3;
}

interface MoleculeModel {
  readonly defaultTitle: string;
  readonly atoms: readonly AtomNode[];
  readonly bonds: readonly BondEdge[];
  readonly aromaticRing?: { readonly cx: number; readonly cy: number; readonly r: number };
  readonly isBenzene?: boolean;
}

const SUBSCRIPT_DIGITS = ["₀", "₁", "₂", "₃", "₄", "₅", "₆", "₇", "₈", "₉"] as const;

function toSubscript(n: number): string {
  return String(n)
    .split("")
    .map((ch) => {
      const idx = Number.parseInt(ch, 10);
      return Number.isNaN(idx) ? ch : (SUBSCRIPT_DIGITS[idx] ?? ch);
    })
    .join("");
}

function buildCustomChain(
  carbonsRaw: number | undefined,
  fgRaw: C06FigureSpec["customFunctionalGroup"],
): MoleculeModel {
  const n = clamp(Math.round(carbonsRaw ?? 3), 1, 6);
  const fg = fgRaw ?? "none";

  const atoms: AtomNode[] = [];
  const bonds: BondEdge[] = [];
  const stepX = 1.15;

  // 创建 n 个主链碳原子（C0 .. C_{n-1}）
  for (let i = 0; i < n; i += 1) {
    const isTerminalFgCarbon = i === n - 1 && (fg === "cho" || fg === "cooh");
    atoms.push({
      id: `C${String(i)}`,
      symbol: "C",
      x: i * stepX,
      y: 0,
      ...(isTerminalFgCarbon ? { groupTag: fg } : {}),
    });
    if (i > 0) {
      bonds.push({ from: `C${String(i - 1)}`, to: `C${String(i)}`, order: 1 });
    }
  }

  let hIdx = 0;
  const addH = (parentId: string, px: number, py: number, dx: number, dy: number, groupTag?: string): void => {
    const hid = `H${String(hIdx)}`;
    hIdx += 1;
    atoms.push({
      id: hid,
      symbol: "H",
      x: px + dx,
      y: py + dy,
      isHydrogen: true,
      ...(groupTag !== undefined ? { groupTag } : {}),
    });
    bonds.push({ from: parentId, to: hid, order: 1 });
  };

  // 为每个碳补齐合法氢原子与端基官能团（严格四价）
  for (let i = 0; i < n; i += 1) {
    const cid = `C${String(i)}`;
    const cx = i * stepX;
    const isFirst = i === 0;
    const isLast = i === n - 1;

    if (isLast && fg === "cho") {
      // -CHO：端碳带 =O 与 -H（若 n===1 则为甲醛，左侧再补 1 个 H）
      atoms.push({ id: "O_cho", symbol: "O", x: cx, y: -0.98, groupTag: "cho" });
      bonds.push({ from: cid, to: "O_cho", order: 2 });
      addH(cid, cx, 0, 0.96, 0, "cho");
      if (n === 1) {
        addH(cid, cx, 0, -0.96, 0);
      }
      continue;
    }

    if (isLast && fg === "cooh") {
      // -COOH：端碳带 =O1 与 -O2-H（若 n===1 则为甲酸，左侧再补 1 个 H）
      atoms.push({ id: "O_cooh1", symbol: "O", x: cx, y: -0.98, groupTag: "cooh" });
      atoms.push({ id: "O_cooh2", symbol: "O", x: cx + 1.02, y: 0, groupTag: "cooh" });
      bonds.push({ from: cid, to: "O_cooh1", order: 2 });
      bonds.push({ from: cid, to: "O_cooh2", order: 1 });
      addH("O_cooh2", cx + 1.02, 0, 0.92, 0, "cooh");
      if (n === 1) {
        addH(cid, cx, 0, -0.96, 0);
      }
      continue;
    }

    // 普通饱和碳：上下各 1 个 H
    addH(cid, cx, 0, 0, -0.95);
    addH(cid, cx, 0, 0, 0.95);
    if (isFirst) {
      addH(cid, cx, 0, -0.95, 0);
    }
    if (isLast) {
      if (fg === "oh") {
        atoms.push({ id: "O_oh", symbol: "O", x: cx + 1.02, y: 0, groupTag: "oh" });
        bonds.push({ from: cid, to: "O_oh", order: 1 });
        addH("O_oh", cx + 1.02, 0, 0.92, 0, "oh");
      } else {
        addH(cid, cx, 0, 0.95, 0);
      }
    }
  }

  let defaultTitle: string;
  if (fg === "none") {
    defaultTitle = `C${n > 1 ? toSubscript(n) : ""}H${toSubscript(2 * n + 2)}`;
  } else if (fg === "oh") {
    defaultTitle = `C${n > 1 ? toSubscript(n) : ""}H${toSubscript(2 * n + 1)}OH`;
  } else if (fg === "cho") {
    defaultTitle = n === 1 ? "HCHO" : `C${n > 1 ? toSubscript(n) : ""}H${toSubscript(2 * n)}O`;
  } else {
    defaultTitle = n === 1 ? "HCOOH" : `C${n > 1 ? toSubscript(n) : ""}H${toSubscript(2 * n)}O₂`;
  }

  return { defaultTitle, atoms, bonds };
}

function buildMoleculeModel(spec: Readonly<C06FigureSpec>): MoleculeModel {
  switch (spec.molecule) {
    case "methane":
      return {
        defaultTitle: "甲烷  CH₄",
        atoms: [
          { id: "C1", symbol: "C", x: 0, y: 0 },
          { id: "H1", symbol: "H", x: 0, y: -1, isHydrogen: true },
          { id: "H2", symbol: "H", x: 0, y: 1, isHydrogen: true },
          { id: "H3", symbol: "H", x: -1, y: 0, isHydrogen: true },
          { id: "H4", symbol: "H", x: 1, y: 0, isHydrogen: true },
        ],
        bonds: [
          { from: "C1", to: "H1", order: 1 },
          { from: "C1", to: "H2", order: 1 },
          { from: "C1", to: "H3", order: 1 },
          { from: "C1", to: "H4", order: 1 },
        ],
      };

    case "ethane":
      return {
        defaultTitle: "乙烷  CH₃CH₃",
        atoms: [
          { id: "C1", symbol: "C", x: -0.6, y: 0 },
          { id: "C2", symbol: "C", x: 0.6, y: 0 },
          { id: "H1", symbol: "H", x: -1.55, y: 0, isHydrogen: true },
          { id: "H2", symbol: "H", x: -0.6, y: -0.95, isHydrogen: true },
          { id: "H3", symbol: "H", x: -0.6, y: 0.95, isHydrogen: true },
          { id: "H4", symbol: "H", x: 1.55, y: 0, isHydrogen: true },
          { id: "H5", symbol: "H", x: 0.6, y: -0.95, isHydrogen: true },
          { id: "H6", symbol: "H", x: 0.6, y: 0.95, isHydrogen: true },
        ],
        bonds: [
          { from: "C1", to: "C2", order: 1 },
          { from: "C1", to: "H1", order: 1 },
          { from: "C1", to: "H2", order: 1 },
          { from: "C1", to: "H3", order: 1 },
          { from: "C2", to: "H4", order: 1 },
          { from: "C2", to: "H5", order: 1 },
          { from: "C2", to: "H6", order: 1 },
        ],
      };

    case "ethene":
      return {
        defaultTitle: "乙烯  CH₂=CH₂",
        atoms: [
          { id: "C1", symbol: "C", x: -0.65, y: 0, groupTag: "double" },
          { id: "C2", symbol: "C", x: 0.65, y: 0, groupTag: "double" },
          { id: "H1", symbol: "H", x: -1.28, y: -0.78, isHydrogen: true },
          { id: "H2", symbol: "H", x: -1.28, y: 0.78, isHydrogen: true },
          { id: "H3", symbol: "H", x: 1.28, y: -0.78, isHydrogen: true },
          { id: "H4", symbol: "H", x: 1.28, y: 0.78, isHydrogen: true },
        ],
        bonds: [
          { from: "C1", to: "C2", order: 2 },
          { from: "C1", to: "H1", order: 1 },
          { from: "C1", to: "H2", order: 1 },
          { from: "C2", to: "H3", order: 1 },
          { from: "C2", to: "H4", order: 1 },
        ],
      };

    case "ethyne":
      return {
        defaultTitle: "乙炔  CH≡CH",
        atoms: [
          { id: "H1", symbol: "H", x: -1.7, y: 0, isHydrogen: true },
          { id: "C1", symbol: "C", x: -0.65, y: 0, groupTag: "triple" },
          { id: "C2", symbol: "C", x: 0.65, y: 0, groupTag: "triple" },
          { id: "H2", symbol: "H", x: 1.7, y: 0, isHydrogen: true },
        ],
        bonds: [
          { from: "H1", to: "C1", order: 1 },
          { from: "C1", to: "C2", order: 3 },
          { from: "C2", to: "H2", order: 1 },
        ],
      };

    case "ethanol":
      return {
        defaultTitle: "乙醇  CH₃CH₂OH",
        atoms: [
          { id: "C1", symbol: "C", x: -1.2, y: 0 },
          { id: "C2", symbol: "C", x: 0, y: 0 },
          { id: "O1", symbol: "O", x: 1.1, y: 0, groupTag: "oh" },
          { id: "H_oh", symbol: "H", x: 2.02, y: 0, isHydrogen: true, groupTag: "oh" },
          { id: "H1", symbol: "H", x: -2.15, y: 0, isHydrogen: true },
          { id: "H2", symbol: "H", x: -1.2, y: -0.95, isHydrogen: true },
          { id: "H3", symbol: "H", x: -1.2, y: 0.95, isHydrogen: true },
          { id: "H4", symbol: "H", x: 0, y: -0.95, isHydrogen: true },
          { id: "H5", symbol: "H", x: 0, y: 0.95, isHydrogen: true },
        ],
        bonds: [
          { from: "C1", to: "C2", order: 1 },
          { from: "C2", to: "O1", order: 1 },
          { from: "O1", to: "H_oh", order: 1 },
          { from: "C1", to: "H1", order: 1 },
          { from: "C1", to: "H2", order: 1 },
          { from: "C1", to: "H3", order: 1 },
          { from: "C2", to: "H4", order: 1 },
          { from: "C2", to: "H5", order: 1 },
        ],
      };

    case "acetic_acid":
      return {
        defaultTitle: "乙酸  CH₃COOH",
        atoms: [
          { id: "C1", symbol: "C", x: -1.25, y: 0 },
          { id: "C2", symbol: "C", x: -0.05, y: 0, groupTag: "cooh" },
          { id: "O1", symbol: "O", x: -0.05, y: -1.0, groupTag: "cooh" },
          { id: "O2", symbol: "O", x: 1.05, y: 0, groupTag: "cooh" },
          { id: "H_oh", symbol: "H", x: 1.98, y: 0, isHydrogen: true, groupTag: "cooh" },
          { id: "H1", symbol: "H", x: -2.2, y: 0, isHydrogen: true },
          { id: "H2", symbol: "H", x: -1.25, y: -0.95, isHydrogen: true },
          { id: "H3", symbol: "H", x: -1.25, y: 0.95, isHydrogen: true },
        ],
        bonds: [
          { from: "C1", to: "C2", order: 1 },
          { from: "C2", to: "O1", order: 2 },
          { from: "C2", to: "O2", order: 1 },
          { from: "O2", to: "H_oh", order: 1 },
          { from: "C1", to: "H1", order: 1 },
          { from: "C1", to: "H2", order: 1 },
          { from: "C1", to: "H3", order: 1 },
        ],
      };

    case "acetaldehyde":
      return {
        defaultTitle: "乙醛  CH₃CHO",
        atoms: [
          { id: "C1", symbol: "C", x: -1.1, y: 0 },
          { id: "C2", symbol: "C", x: 0.1, y: 0, groupTag: "cho" },
          { id: "O1", symbol: "O", x: 0.1, y: -1.0, groupTag: "cho" },
          { id: "H_cho", symbol: "H", x: 1.1, y: 0, isHydrogen: true, groupTag: "cho" },
          { id: "H1", symbol: "H", x: -2.05, y: 0, isHydrogen: true },
          { id: "H2", symbol: "H", x: -1.1, y: -0.95, isHydrogen: true },
          { id: "H3", symbol: "H", x: -1.1, y: 0.95, isHydrogen: true },
        ],
        bonds: [
          { from: "C1", to: "C2", order: 1 },
          { from: "C2", to: "O1", order: 2 },
          { from: "C2", to: "H_cho", order: 1 },
          { from: "C1", to: "H1", order: 1 },
          { from: "C1", to: "H2", order: 1 },
          { from: "C1", to: "H3", order: 1 },
        ],
      };

    case "ethyl_acetate":
      return {
        defaultTitle: "乙酸乙酯  CH₃COOCH₂CH₃",
        atoms: [
          { id: "C1", symbol: "C", x: -2.2, y: 0 },
          { id: "C2", symbol: "C", x: -1.05, y: 0, groupTag: "ester" },
          { id: "O1", symbol: "O", x: -1.05, y: -1.0, groupTag: "ester" },
          { id: "O2", symbol: "O", x: 0.05, y: 0, groupTag: "ester" },
          { id: "C3", symbol: "C", x: 1.15, y: 0 },
          { id: "C4", symbol: "C", x: 2.3, y: 0 },
          { id: "H1", symbol: "H", x: -3.12, y: 0, isHydrogen: true },
          { id: "H2", symbol: "H", x: -2.2, y: -0.95, isHydrogen: true },
          { id: "H3", symbol: "H", x: -2.2, y: 0.95, isHydrogen: true },
          { id: "H4", symbol: "H", x: 1.15, y: -0.95, isHydrogen: true },
          { id: "H5", symbol: "H", x: 1.15, y: 0.95, isHydrogen: true },
          { id: "H6", symbol: "H", x: 2.3, y: -0.95, isHydrogen: true },
          { id: "H7", symbol: "H", x: 2.3, y: 0.95, isHydrogen: true },
          { id: "H8", symbol: "H", x: 3.22, y: 0, isHydrogen: true },
        ],
        bonds: [
          { from: "C1", to: "C2", order: 1 },
          { from: "C2", to: "O1", order: 2 },
          { from: "C2", to: "O2", order: 1 },
          { from: "O2", to: "C3", order: 1 },
          { from: "C3", to: "C4", order: 1 },
          { from: "C1", to: "H1", order: 1 },
          { from: "C1", to: "H2", order: 1 },
          { from: "C1", to: "H3", order: 1 },
          { from: "C3", to: "H4", order: 1 },
          { from: "C3", to: "H5", order: 1 },
          { from: "C4", to: "H6", order: 1 },
          { from: "C4", to: "H7", order: 1 },
          { from: "C4", to: "H8", order: 1 },
        ],
      };

    case "benzene": {
      const rC = 1.15;
      const rH = 2.02;
      const atoms: AtomNode[] = [];
      const bonds: BondEdge[] = [];
      for (let k = 0; k < 6; k += 1) {
        const angle = (-90 + k * 60) * (Math.PI / 180);
        const cosA = Math.cos(angle);
        const sinA = Math.sin(angle);
        atoms.push({ id: `C${String(k)}`, symbol: "C", x: rC * cosA, y: rC * sinA, groupTag: "ring" });
        atoms.push({ id: `H${String(k)}`, symbol: "H", x: rH * cosA, y: rH * sinA, isHydrogen: true });
        bonds.push({ from: `C${String(k)}`, to: `H${String(k)}`, order: 1 });
      }
      for (let k = 0; k < 6; k += 1) {
        bonds.push({ from: `C${String(k)}`, to: `C${String((k + 1) % 6)}`, order: 1 });
      }
      return {
        defaultTitle: "苯  C₆H₆",
        atoms,
        bonds,
        aromaticRing: { cx: 0, cy: 0, r: rC * 0.62 },
        isBenzene: true,
      };
    }

    case "custom_chain":
      return buildCustomChain(spec.customCarbons, spec.customFunctionalGroup);
  }
}

function resolveHighlightTag(highlightGroup: string): string | undefined {
  const norm = highlightGroup.toUpperCase().replace(/\s+/gu, "");
  if (norm.includes("COOH") || norm.includes("羧")) return "cooh";
  if (norm.includes("CHO") || norm.includes("醛")) return "cho";
  if (norm.includes("COO") || norm.includes("酯")) return "ester";
  if (norm.includes("OH") || norm.includes("羟")) return "oh";
  if (norm.includes("=") || norm.includes("双键")) return "double";
  if (norm.includes("≡") || norm.includes("三键")) return "triple";
  if (norm.includes("苯") || norm.includes("RING")) return "ring";
  return undefined;
}

export function renderC06(spec: Readonly<C06FigureSpec>): FigureRenderOutput {
  const warnings: string[] = [];
  const body: string[] = [];

  const model = buildMoleculeModel(spec);
  const showHydrogens = spec.showHydrogens !== false;

  // 若 showHydrogens === false：苯环以经典键线式展示；其余分子将 C-H/O-H 折叠为简写基团标签（如 CH₃、OH）
  const visibleAtoms: { readonly atom: AtomNode; readonly displayLabel: string }[] = [];
  const visibleAtomSet = new Set<string>();

  if (showHydrogens) {
    for (const atom of model.atoms) {
      visibleAtoms.push({ atom, displayLabel: atom.symbol });
      visibleAtomSet.add(atom.id);
    }
  } else {
    // 统计每个重原子连接的氢原子数量
    const attachedHCount = new Map<string, number>();
    const atomById = new Map<string, AtomNode>(model.atoms.map((a) => [a.id, a]));
    for (const bond of model.bonds) {
      const a = atomById.get(bond.from);
      const b = atomById.get(bond.to);
      if (a === undefined || b === undefined) continue;
      if (a.isHydrogen === true && b.isHydrogen !== true) {
        attachedHCount.set(b.id, (attachedHCount.get(b.id) ?? 0) + 1);
      } else if (b.isHydrogen === true && a.isHydrogen !== true) {
        attachedHCount.set(a.id, (attachedHCount.get(a.id) ?? 0) + 1);
      }
    }

    for (const atom of model.atoms) {
      if (atom.isHydrogen === true) continue;
      const hCount = attachedHCount.get(atom.id) ?? 0;
      let displayLabel = "";
      if (model.isBenzene === true) {
        displayLabel = "";
      } else if (hCount === 0) {
        displayLabel = atom.symbol;
      } else if (hCount === 1) {
        displayLabel = `${atom.symbol}H`;
      } else {
        displayLabel = `${atom.symbol}H${toSubscript(hCount)}`;
      }
      visibleAtoms.push({ atom, displayLabel });
      visibleAtomSet.add(atom.id);
    }
  }

  const visibleBonds = model.bonds.filter(
    (b) => visibleAtomSet.has(b.from) && visibleAtomSet.has(b.to),
  );

  // 计算模型包围盒并等比映射到画布可视区域 [68..492] × [56..264]
  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;

  for (const item of visibleAtoms) {
    minX = Math.min(minX, item.atom.x);
    maxX = Math.max(maxX, item.atom.x);
    minY = Math.min(minY, item.atom.y);
    maxY = Math.max(maxY, item.atom.y);
  }
  if (!Number.isFinite(minX)) {
    minX = -1;
    maxX = 1;
    minY = -1;
    maxY = 1;
  }

  const spanX = Math.max(1.2, maxX - minX);
  const spanY = Math.max(1.2, maxY - minY);
  const boxLeft = 68;
  const boxRight = FIGURE_WIDTH - 68;
  const boxTop = 58;
  const boxBot = 262;

  const scale = Math.min(58, (boxRight - boxLeft) / spanX, (boxBot - boxTop) / spanY);
  const midX = (minX + maxX) / 2;
  const midY = (minY + maxY) / 2;
  const canvasCx = FIGURE_WIDTH / 2;
  const canvasCy = (boxTop + boxBot) / 2;

  const toCanvas = (x: number, y: number): Point2D => ({
    x: canvasCx + (x - midX) * scale,
    y: canvasCy + (y - midY) * scale,
  });

  const screenMap = new Map<string, { readonly pt: Point2D; readonly label: string; readonly atom: AtomNode }>();
  for (const item of visibleAtoms) {
    screenMap.set(item.atom.id, {
      pt: toCanvas(item.atom.x, item.atom.y),
      label: item.displayLabel,
      atom: item.atom,
    });
  }

  // 1. 可选官能团虚线高亮框（先绘制底色层，保证线条和原子文字清晰在前）
  if (spec.highlightGroup !== undefined) {
    const preferredTag = resolveHighlightTag(spec.highlightGroup);
    let highlighted = visibleAtoms.filter(
      (item) => preferredTag !== undefined && item.atom.groupTag === preferredTag,
    );
    if (highlighted.length === 0) {
      highlighted = visibleAtoms.filter((item) => item.atom.groupTag !== undefined);
    }
    if (highlighted.length === 0 && visibleAtoms.length > 0) {
      const last = visibleAtoms[visibleAtoms.length - 1];
      if (last !== undefined) highlighted = [last];
    }

    if (highlighted.length > 0) {
      let hxMin = Number.POSITIVE_INFINITY;
      let hxMax = Number.NEGATIVE_INFINITY;
      let hyMin = Number.POSITIVE_INFINITY;
      let hyMax = Number.NEGATIVE_INFINITY;
      for (const item of highlighted) {
        const entry = screenMap.get(item.atom.id);
        if (entry === undefined) continue;
        hxMin = Math.min(hxMin, entry.pt.x);
        hxMax = Math.max(hxMax, entry.pt.x);
        hyMin = Math.min(hyMin, entry.pt.y);
        hyMax = Math.max(hyMax, entry.pt.y);
      }
      const padX = 24;
      const padY = 22;
      const rx1 = clamp(hxMin - padX, 24, FIGURE_WIDTH - 48);
      const rx2 = clamp(hxMax + padX, rx1 + 32, FIGURE_WIDTH - 24);
      const ry1 = clamp(hyMin - padY, 26, FIGURE_HEIGHT - 80);
      const ry2 = clamp(hyMax + padY, ry1 + 32, FIGURE_HEIGHT - 44);

      body.push(
        svgPolygon(
          [
            { x: rx1, y: ry1 },
            { x: rx2, y: ry1 },
            { x: rx2, y: ry2 },
            { x: rx1, y: ry2 },
          ],
          {
            fill: FIGURE_COLORS.accentFill,
            stroke: FIGURE_COLORS.accent,
            strokeWidth: 1.6,
            dashArray: "5 4",
            opacity: 0.9,
          },
        ),
      );
      body.push(
        svgText((rx1 + rx2) / 2, ry1 - 12, spec.highlightGroup, {
          fontSize: 12,
          fontWeight: "700",
          fill: FIGURE_COLORS.accent,
          halo: true,
        }),
      );
    }
  }

  // 2. 苯环内芳香共轭圆
  if (model.aromaticRing !== undefined) {
    const center = toCanvas(model.aromaticRing.cx, model.aromaticRing.cy);
    body.push(
      svgCircle(center.x, center.y, model.aromaticRing.r * scale, {
        fill: "none",
        stroke: FIGURE_COLORS.ink,
        strokeWidth: 1.8,
      }),
    );
  }

  // 3. 化学键（单键 / 双键平行双线 / 三键平行三线，自动避让原子字母）
  for (const bond of visibleBonds) {
    const fromEntry = screenMap.get(bond.from);
    const toEntry = screenMap.get(bond.to);
    if (fromEntry === undefined || toEntry === undefined) continue;

    const delta = vecSub(toEntry.pt, fromEntry.pt);
    const dist = Math.hypot(delta.x, delta.y);
    if (dist < 1e-3) continue;

    const dir = vecUnit(delta);
    const perp = vecPerp(dir);

    const trimFrom = fromEntry.label.length === 0 ? 0 : Math.min(dist * 0.36, 11 + fromEntry.label.length * 3.2);
    const trimTo = toEntry.label.length === 0 ? 0 : Math.min(dist * 0.36, 11 + toEntry.label.length * 3.2);
    const pStart = vecAdd(fromEntry.pt, vecScale(dir, trimFrom));
    const pEnd = vecSub(toEntry.pt, vecScale(dir, trimTo));

    if (bond.order === 1) {
      body.push(svgLine(pStart.x, pStart.y, pEnd.x, pEnd.y, { stroke: FIGURE_COLORS.ink, strokeWidth: 2 }));
    } else if (bond.order === 2) {
      const off = vecScale(perp, 3.3);
      const a1 = vecAdd(pStart, off);
      const b1 = vecAdd(pEnd, off);
      const a2 = vecSub(pStart, off);
      const b2 = vecSub(pEnd, off);
      body.push(svgLine(a1.x, a1.y, b1.x, b1.y, { stroke: FIGURE_COLORS.ink, strokeWidth: 1.8 }));
      body.push(svgLine(a2.x, a2.y, b2.x, b2.y, { stroke: FIGURE_COLORS.ink, strokeWidth: 1.8 }));
    } else {
      const off = vecScale(perp, 5.2);
      const a1 = vecAdd(pStart, off);
      const b1 = vecAdd(pEnd, off);
      const a2 = vecSub(pStart, off);
      const b2 = vecSub(pEnd, off);
      body.push(svgLine(pStart.x, pStart.y, pEnd.x, pEnd.y, { stroke: FIGURE_COLORS.ink, strokeWidth: 1.6 }));
      body.push(svgLine(a1.x, a1.y, b1.x, b1.y, { stroke: FIGURE_COLORS.ink, strokeWidth: 1.6 }));
      body.push(svgLine(a2.x, a2.y, b2.x, b2.y, { stroke: FIGURE_COLORS.ink, strokeWidth: 1.6 }));
    }
  }

  // 4. 原子符号文本（带白色 halo 避免键线压字）
  for (const item of visibleAtoms) {
    const entry = screenMap.get(item.atom.id);
    if (entry === undefined || entry.label.length === 0) continue;
    const isOxygen = item.atom.symbol === "O";
    body.push(
      svgText(entry.pt.x, entry.pt.y, entry.label, {
        fontSize: entry.label.length > 2 ? 15 : 17,
        fontWeight: "700",
        fill: isOxygen ? FIGURE_COLORS.accent : FIGURE_COLORS.ink,
        halo: true,
      }),
    );
  }

  // 5. 底部结构式 / 分子式标题
  const titleText = spec.formulaLabel ?? model.defaultTitle;
  body.push(
    svgText(FIGURE_WIDTH / 2, 306, titleText, {
      fontSize: 15,
      fontWeight: "700",
      fill: FIGURE_COLORS.ink,
    }),
  );

  return {
    svg: svgDocument(body),
    width: FIGURE_WIDTH,
    height: FIGURE_HEIGHT,
    warnings,
  };
}
