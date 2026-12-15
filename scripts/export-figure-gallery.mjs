#!/usr/bin/env node
/**
 * 24 类学科配图全套代表样张画册（HTML + Markdown）与 3 科打印样卷（.docx）导出器。
 *
 * 零第三方依赖，直接复用：
 * - `@intentform/schema`：`FIGURE_TEMPLATE_IDS`、`figureSpecSchema`、`validateFigureSpec`、`formSchema`、`validateForm`
 * - `server/src/figure/index.ts`：`renderFigureSpec`、`validateGeneratedSvg`、`SVG_MAX_BYTES`、`SVG_MAX_ELEMENTS`
 * - `web/src/figure/rasterize.ts`：`layoutInFigureAnnotations`、`computeLegendLines`、`svgToDataUrl`、`RASTER_DPR_STEPS`、`RASTER_MAX_BYTES`
 * - `web/src/print/sheet.ts` + `web/src/print/docx.ts`：`buildPrintSheet`、`buildDocx`、`imageSize`
 *
 * 用法（需 `--experimental-strip-types` 以加载工作区 `.ts` 源码）：
 *   node --experimental-strip-types scripts/export-figure-gallery.mjs
 *   node --experimental-strip-types scripts/export-figure-gallery.mjs --out-dir docs/evidence/figure --date 2026-12-01
 *   node --experimental-strip-types scripts/export-figure-gallery.mjs --out-dir /tmp/gallery-smoke --skip-docx
 */

import { execFileSync, spawn } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:net";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = resolve(import.meta.dirname, "..");

/**
 * 为 `web/src/print/docx.ts` 等浏览器源码中的无扩展名相对导入补全 `.ts`/`.tsx` 后缀，
 * 使 Node `--experimental-strip-types` 能直接加载仓库单一事实源实现。
 */
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (
      specifier.startsWith(".") &&
      context.parentURL !== undefined &&
      !/\.[a-z0-9]+$/iu.test(specifier)
    ) {
      const parentDir = dirname(fileURLToPath(context.parentURL));
      const base = resolve(parentDir, specifier);
      if (existsSync(`${base}.ts`)) {
        return nextResolve(pathToFileURL(`${base}.ts`).href, context);
      }
      if (existsSync(`${base}.tsx`)) {
        return nextResolve(pathToFileURL(`${base}.tsx`).href, context);
      }
    }
    return nextResolve(specifier, context);
  },
});

const schemaMod = await import("@intentform/schema");
const figureMod = await import(pathToFileURL(join(ROOT, "server", "src", "figure", "index.ts")).href);
const rasterMod = await import(pathToFileURL(join(ROOT, "web", "src", "figure", "rasterize.ts")).href);
const sheetMod = await import(pathToFileURL(join(ROOT, "web", "src", "print", "sheet.ts")).href);
const docxMod = await import(pathToFileURL(join(ROOT, "web", "src", "print", "docx.ts")).href);

const {
  FIGURE_ENGINE_VERSION,
  FIGURE_TEMPLATE_IDS,
  FIGURE_TEMPLATE_META,
  figureSpecSchema,
  figureTemplateMetaOf,
  formSchema,
  validateFigureSpec,
  validateForm,
} = schemaMod;

const {
  FIGURE_COLORS,
  FIGURE_HEIGHT,
  FIGURE_WIDTH,
  SVG_MAX_BYTES,
  SVG_MAX_ELEMENTS,
  renderFigureSpec,
  validateGeneratedSvg,
} = figureMod;

const {
  RASTER_DPR_STEPS,
  RASTER_MAX_BYTES,
  computeLegendLines,
  layoutInFigureAnnotations,
  svgToDataUrl,
} = rasterMod;

const { buildPrintSheet } = sheetMod;
const { buildDocx, imageSize } = docxMod;

const DEFAULT_OUT_DIR = join("docs", "evidence", "figure");
const DEFAULT_DATE = "2026-12-01";

const DEFAULT_CHROME_CANDIDATES = [
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
  join(process.env["LOCALAPPDATA"] ?? "", "Google", "Chrome", "Application", "chrome.exe"),
  join(process.env["PROGRAMFILES"] ?? "", "Google", "Chrome", "Application", "chrome.exe"),
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
  "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
];

// ── CLI 参数解析 ──────────────────────────────────────────────────────────

function parseCliArgs(argv) {
  let outDir = DEFAULT_OUT_DIR;
  let date = DEFAULT_DATE;
  let skipDocx = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--skip-docx") {
      skipDocx = true;
      continue;
    }
    if (arg === "--out-dir") {
      const next = argv[i + 1];
      if (next === undefined || next.startsWith("--")) {
        throw new Error("--out-dir 缺少目录参数");
      }
      outDir = next;
      i += 1;
      continue;
    }
    if (arg.startsWith("--out-dir=")) {
      outDir = arg.slice("--out-dir=".length);
      continue;
    }
    if (arg === "--date") {
      const next = argv[i + 1];
      if (next === undefined || next.startsWith("--")) {
        throw new Error("--date 缺少日期参数");
      }
      date = next;
      i += 1;
      continue;
    }
    if (arg.startsWith("--date=")) {
      date = arg.slice("--date=".length);
      continue;
    }
    if (arg === "--help" || arg === "-h") {
      process.stdout.write(
        "用法: node --experimental-strip-types scripts/export-figure-gallery.mjs [--out-dir <path>] [--date <YYYY-MM-DD>] [--skip-docx]\n",
      );
      process.exit(0);
    }
    throw new Error(`未知参数: ${arg}`);
  }

  if (!/^\d{4}-\d{2}-\d{2}$/u.test(date)) {
    throw new Error(`--date 必须为 YYYY-MM-DD 格式，收到: ${date}`);
  }

  return {
    outDir: resolve(ROOT, outDir),
    date,
    skipDocx,
  };
}

// ── 24 类标准模板样本库（每类 1 正向代表 + 1 正向变参 + 1 学科反例）────────────

function buildStandardTemplateCases() {
  return [
    // ── 数学 M01–M08 ──
    {
      templateId: "M01",
      ruleNote: "开口/顶点/双根/对称轴/y截距及顶点视口约束",
      repTitle: "二次函数标准抛物线（开口向下含双根与顶点）",
      rep: {
        templateId: "M01",
        a: -1,
        b: 2,
        c: 3,
        xMin: -3,
        xMax: 5,
        showAxisOfSymmetry: true,
        showVertex: true,
        showRoots: true,
        showYIntercept: true,
        highlightPoints: [{ label: "P(2,3)", x: 2, y: 3 }],
      },
      repLegend: [
        { symbol: "V(1,4)", text: "抛物线顶点" },
        { symbol: "x=1", text: "对称轴" },
      ],
      variantTitle: "开口向上相切抛物线（判别式为零）",
      variant: {
        templateId: "M01",
        a: 0.5,
        b: -2,
        c: 2,
        xMin: -2,
        xMax: 6,
        yMin: -1,
        yMax: 7,
        showAxisOfSymmetry: true,
        showVertex: true,
        showRoots: true,
        showYIntercept: true,
      },
      negReason: "二次项系数 |a|<0.05 退化为直线",
      negExpectedCode: "E_FIG_QUADRATIC_A_ZERO",
      neg: {
        templateId: "M01",
        a: 0.01,
        b: 2,
        c: 1,
        xMin: -4,
        xMax: 4,
        showAxisOfSymmetry: true,
        showVertex: true,
        showRoots: true,
        showYIntercept: false,
      },
    },
    {
      templateId: "M02",
      ruleNote: "分段定义域不重叠与空心/实心端点区分",
      repTitle: "三段一次与常数分段函数（含空心/实心端点）",
      rep: {
        templateId: "M02",
        segments: [
          { k: 1, b: 2, xStart: -4, xEnd: 0, startOpen: false, endOpen: true },
          { k: 0, b: 1, xStart: 0, xEnd: 2, startOpen: false, endOpen: true },
          { k: -0.5, b: 3, xStart: 2, xEnd: 5, startOpen: false, endOpen: false },
        ],
        xMin: -5,
        xMax: 6,
        highlightPoints: [{ label: "P(4,1)", x: 4, y: 1 }],
      },
      repLegend: [{ symbol: "○ / ●", text: "开区间端点与闭区间端点" }],
      variantTitle: "绝对值折线分段函数 y=|x|",
      variant: {
        templateId: "M02",
        segments: [
          { k: -1, b: 0, xStart: -4, xEnd: 0, endOpen: false },
          { k: 1, b: 0, xStart: 0, xEnd: 4, startOpen: false },
        ],
        xMin: -5,
        xMax: 5,
        highlightPoints: [{ label: "O(0,0)", x: 0, y: 0 }],
      },
      negReason: "相邻分段区间 [-2,2] 与 [1,4] 重叠",
      negExpectedCode: "E_FIG_SEGMENT_INVALID",
      neg: {
        templateId: "M02",
        segments: [
          { k: 1, b: 0, xStart: -2, xEnd: 2 },
          { k: -1, b: 3, xStart: 1, xEnd: 4 },
        ],
        xMin: -4,
        xMax: 5,
      },
    },
    {
      templateId: "M03",
      ruleNote: "底数 |base-1|>=0.05、对数定义域 x>shiftX 与渐近线",
      repTitle: "指数 y=2^x 与对数 y=log2(x) 同图对照",
      rep: {
        templateId: "M03",
        curves: [
          { kind: "exp", base: 2, label: "y=2^x" },
          { kind: "log", base: 2, label: "y=log2(x)" },
        ],
        xMin: -3,
        xMax: 6,
        yMin: -4,
        yMax: 6,
        showAsymptote: true,
        highlightPoints: [
          { label: "A(0,1)", x: 0, y: 1 },
          { label: "B(1,0)", x: 1, y: 0 },
        ],
      },
      repLegend: [
        { symbol: "y=2^x", text: "指数函数曲线" },
        { symbol: "y=log2(x)", text: "对数函数曲线" },
      ],
      variantTitle: "衰减指数与平移对数曲线",
      variant: {
        templateId: "M03",
        curves: [{ kind: "log", base: 0.5, scale: 1.5, shiftX: 1, shiftY: 2, label: "f(x)" }],
        xMin: -1,
        xMax: 7,
        showAsymptote: true,
      },
      negReason: "对数函数定义域 x>5 与视口上限 xMax=4 矛盾",
      negExpectedCode: "E_FIG_EXPONENT_LOG_BASE",
      neg: {
        templateId: "M03",
        curves: [{ kind: "log", base: 2, shiftX: 5 }],
        xMin: -2,
        xMax: 4,
      },
    },
    {
      templateId: "M04",
      ruleNote: "π 刻度采样 >=160 点、振幅 |amplitude|>=0.1",
      repTitle: "正弦与余弦双波对照（π 刻度与极值点）",
      rep: {
        templateId: "M04",
        waves: [
          { kind: "sin", amplitude: 2, omega: 1, label: "y=2sin(x)" },
          { kind: "cos", amplitude: 1.5, omega: 1, phase: Math.PI / 6, label: "y=1.5cos(x+π/6)" },
        ],
        xMin: -Math.PI,
        xMax: 2 * Math.PI,
        piTicks: true,
        showExtrema: true,
      },
      repLegend: [{ symbol: "π", text: "横轴弧度刻度与极值点" }],
      variantTitle: "倍频余弦波（数值刻度）",
      variant: {
        templateId: "M04",
        waves: [{ kind: "cos", amplitude: 1.5, omega: 2, offset: 0.5, label: "y=1.5cos(2x)+0.5" }],
        xMin: -4,
        xMax: 4,
        piTicks: false,
        showExtrema: false,
      },
      negReason: "振幅 |amplitude|<0.1 退化为水平直线",
      negExpectedCode: "E_FIG_TRIG_INVALID",
      neg: {
        templateId: "M04",
        waves: [{ kind: "sin", amplitude: 0.05, omega: 1 }],
        xMin: -4,
        xMax: 4,
      },
    },
    {
      templateId: "M05",
      ruleNote: "椭圆/双曲线 b 必填、抛物线 p 必填及焦点准线一致",
      repTitle: "水平双曲线（含渐近线、焦点与顶点）",
      rep: {
        templateId: "M05",
        conicType: "hyperbola",
        orientation: "horizontal",
        a: 3,
        b: 2,
        showFoci: true,
        showAsymptotes: true,
        showVertices: true,
      },
      repLegend: [
        { symbol: "F1, F2", text: "双曲线左右焦点" },
        { symbol: "虚线", text: "双曲线渐近线" },
      ],
      variantTitle: "竖直开口抛物线（含焦点与准线）",
      variant: {
        templateId: "M05",
        conicType: "parabola",
        orientation: "vertical",
        a: 1,
        p: 2,
        showFoci: true,
        showDirectrix: true,
        showVertices: true,
      },
      negReason: "抛物线模板缺失焦准距 p",
      negExpectedCode: "E_FIG_CONIC_PARAMS",
      neg: {
        templateId: "M05",
        conicType: "parabola",
        orientation: "horizontal",
        a: 2,
      },
    },
    {
      templateId: "M06",
      ruleNote: "非退化三角形（面积>=0.25 且三边>=0.5）与垂足/角标",
      repTitle: "三角形高线、中线与直角垂足标注",
      rep: {
        templateId: "M06",
        vertices: { A: [1.5, 5], B: [0, 0], C: [6, 0] },
        auxiliaryLines: [{ kind: "altitude", fromVertex: "A", footLabel: "D", dashed: true }],
        rightAngleAt: "foot",
        sideLabels: { AB: "c", BC: "a", CA: "b" },
        angleLabels: [{ vertex: "B", text: "60°" }],
      },
      repLegend: [{ symbol: "AD", text: "边 BC 上的高（垂足 D）" }],
      variantTitle: "直角三角形角平分线与中垂线",
      variant: {
        templateId: "M06",
        vertices: { A: [0, 4], B: [0, 0], C: [5, 0] },
        auxiliaryLines: [
          { kind: "angle_bisector", fromVertex: "B", footLabel: "E", dashed: true },
          { kind: "median", fromVertex: "A", footLabel: "M", dashed: false },
        ],
        rightAngleAt: "B",
      },
      negReason: "三点共线导致三角形退化",
      negExpectedCode: "E_FIG_DEGENERATE_TRIANGLE",
      neg: {
        templateId: "M06",
        vertices: { A: [0, 0], B: [2, 0], C: [4, 0] },
      },
    },
    {
      templateId: "M07",
      ruleNote: "点标签唯一且弦/切线/圆心角引用必须在 points 中声明",
      repTitle: "圆与切线（含垂直切点半径与弦 BC）",
      rep: {
        templateId: "M07",
        radius: 4,
        centerLabel: "O",
        points: [
          { label: "A", angleDeg: 40 },
          { label: "B", angleDeg: 165 },
          { label: "C", angleDeg: -50 },
        ],
        chords: [
          ["A", "B"],
          ["B", "C"],
        ],
        tangents: [{ atLabel: "A", length: 4.5, showRightAngle: true }],
        showCenter: true,
        showCentralAngle: ["A", "C"],
      },
      repLegend: [{ symbol: "⊙O", text: "过点 A 的切线与半径 OA 垂直" }],
      variantTitle: "圆内接三角形双切线",
      variant: {
        templateId: "M07",
        radius: 3.5,
        points: [
          { label: "P", angleDeg: 90 },
          { label: "Q", angleDeg: 210 },
          { label: "R", angleDeg: 330 },
        ],
        chords: [
          ["P", "Q"],
          ["Q", "R"],
          ["R", "P"],
        ],
        tangents: [{ atLabel: "P", length: 4, showRightAngle: true }],
        showCenter: true,
      },
      negReason: "弦引用了未声明的圆上点 B",
      negExpectedCode: "E_FIG_CIRCLE_REF",
      neg: {
        templateId: "M07",
        radius: 4,
        points: [{ label: "A", angleDeg: 30 }],
        chords: [["A", "B"]],
      },
    },
    {
      templateId: "M08",
      ruleNote: "3D 正交投影隐藏棱虚线区分与顶点标签唯一性",
      repTitle: "四棱锥 P-ABCD 立体几何线框（含辅助高与高亮棱）",
      rep: {
        templateId: "M08",
        solidType: "square_pyramid",
        dimensions: { width: 4.2, depth: 3.6, height: 4.0 },
        viewAzimuthDeg: 32,
        viewElevationDeg: 24,
        vertexLabels: ["P", "A", "B", "C", "D"],
        highlightEdges: [
          ["P", "A"],
          ["A", "B"],
        ],
        auxSegments: [{ from: "P", to: "C", dashed: true }],
        showHiddenDashed: true,
      },
      repLegend: [
        { symbol: "实线", text: "可见棱与高亮棱 PA/AB" },
        { symbol: "虚线", text: "隐藏棱与空间辅助线段" },
      ],
      variantTitle: "长方体 ABCD-A1B1C1D1 体对角线示意",
      variant: {
        templateId: "M08",
        solidType: "cuboid",
        dimensions: { width: 4, depth: 3, height: 2.8 },
        viewAzimuthDeg: 35,
        viewElevationDeg: 22,
        auxSegments: [{ from: "A", to: "C1", dashed: true }],
        showHiddenDashed: true,
      },
      negReason: "立体几何顶点标签重复（A 出现两次）",
      negExpectedCode: "E_FIG_SOLID_LABELS",
      neg: {
        templateId: "M08",
        solidType: "triangular_pyramid",
        vertexLabels: ["P", "A", "B", "A"],
      },
    },

    // ── 物理 P01–P09 ──
    {
      templateId: "P01",
      ruleNote: "器件标签唯一且并联拓扑至少 2 个支路器件",
      repTitle: "串联电路（电源、开关、定值电阻与小灯泡）",
      rep: {
        templateId: "P01",
        topology: "series",
        components: [
          { kind: "resistor", label: "R1" },
          { kind: "bulb", label: "L1" },
          { kind: "switch", label: "S1", closed: true },
        ],
        sourceLabel: "U=6V",
        showSwitch: true,
        switchClosed: true,
        showCurrentArrow: true,
      },
      repLegend: [{ symbol: "I →", text: "闭合回路电流方向" }],
      variantTitle: "三支路并联电路（含汇流节点）",
      variant: {
        templateId: "P01",
        topology: "parallel",
        components: [
          { kind: "resistor", label: "R1" },
          { kind: "bulb", label: "L2" },
          { kind: "switch", label: "S2", closed: false },
        ],
        showSwitch: true,
        switchClosed: false,
      },
      negReason: "并联电路仅含 1 个器件（至少需 2 个）",
      negExpectedCode: "E_FIG_CIRCUIT_TOPOLOGY",
      neg: {
        templateId: "P01",
        topology: "parallel",
        components: [{ kind: "resistor", label: "R1" }],
      },
    },
    {
      templateId: "P02",
      ruleNote: "电阻标签唯一且 series_parallel 至少 2 个电阻",
      repTitle: "伏安法测电阻内接法（含电流表、电压表与滑变器）",
      rep: {
        templateId: "P02",
        variant: "volt_amp_internal",
        resistorLabels: ["Rx"],
        showAmmeter: true,
        showVoltmeter: true,
        showRheostat: true,
        sourceLabel: "E",
        switchClosed: true,
      },
      repLegend: [
        { symbol: "A / V", text: "电流表与电压表（内接法）" },
        { symbol: "P", text: "滑动变阻器滑片" },
      ],
      variantTitle: "串并联混联电路（3 电阻与双表）",
      variant: {
        templateId: "P02",
        variant: "series_parallel",
        resistorLabels: ["R1", "R2", "R3"],
        showAmmeter: true,
        showVoltmeter: true,
        showRheostat: false,
      },
      negReason: "series_parallel 混联电路电阻数量不足 2 个",
      negExpectedCode: "E_FIG_CIRCUIT_TOPOLOGY",
      neg: {
        templateId: "P02",
        variant: "series_parallel",
        resistorLabels: ["R1"],
      },
    },
    {
      templateId: "P03",
      ruleNote: "斜面受力标签不重名且 custom 方向必给角度",
      repTitle: "30° 粗糙斜面滑块受力分析（G、N、f 与正交轴）",
      rep: {
        templateId: "P03",
        angleDeg: 30,
        blockLabel: "m",
        forces: [
          { label: "G", direction: "down", magnitude: 1.5 },
          { label: "N", direction: "normal_up", magnitude: 1.3 },
          { label: "f", direction: "up_slope", magnitude: 0.9 },
        ],
        showAngleLabel: true,
        showFrictionSurface: true,
        showAxes: true,
      },
      repLegend: [
        { symbol: "G", text: "重力（竖直向下）" },
        { symbol: "N / f", text: "支持力与沿斜面静摩擦力" },
      ],
      variantTitle: "45° 斜面含水平外力与自定义方向拉力",
      variant: {
        templateId: "P03",
        angleDeg: 45,
        blockLabel: "M",
        forces: [
          { label: "G", direction: "down", magnitude: 1.4 },
          { label: "F", direction: "custom", customAngleDeg: 15, magnitude: 1.2 },
          { label: "N", direction: "normal_up", magnitude: 1.0 },
        ],
        showAngleLabel: true,
        showFrictionSurface: false,
      },
      negReason: "direction=\"custom\" 缺少 customAngleDeg",
      negExpectedCode: "E_FIG_CUSTOM_FORCE_ANGLE",
      neg: {
        templateId: "P03",
        angleDeg: 30,
        forces: [{ label: "F", direction: "custom" }],
      },
    },
    {
      templateId: "P04",
      ruleNote: "杠杆两侧力臂 leftArm/rightArm 必为正值",
      repTitle: "倾斜杠杆平衡示意图（含支点 O 与力臂虚线）",
      rep: {
        templateId: "P04",
        mechanism: "lever",
        leftArm: 4,
        rightArm: 2.5,
        leftForceLabel: "F1",
        rightForceLabel: "F2",
        fulcrumLabel: "O",
        tiltDeg: 14,
        showArms: true,
      },
      repLegend: [{ symbol: "L1, L2", text: "支点 O 到两力作用线垂直距离" }],
      variantTitle: "动滑轮省力提升装置（15° 斜拉）",
      variant: {
        templateId: "P04",
        mechanism: "movable_pulley",
        loadLabel: "G",
        rightForceLabel: "F",
        pullAngleDeg: 15,
      },
      negReason: "杠杆模式缺少右侧力臂 rightArm",
      negExpectedCode: "E_FIG_LEVER_ARMS",
      neg: {
        templateId: "P04",
        mechanism: "lever",
        leftArm: 3,
      },
    },
    {
      templateId: "P05",
      ruleNote: "薄透镜高斯公式 1/v=1/f-1/u 且禁止凸透镜成实像时 u≈f",
      repTitle: "凸透镜成像光路（u > 2f 成倒立缩小实像）",
      rep: {
        templateId: "P05",
        lensType: "convex",
        focalLength: 3,
        objectDistance: 7.5,
        objectHeight: 1.6,
        showRays: true,
        showFocalPoints: true,
        show2F: true,
        showImage: true,
        objectLabel: "AB",
        imageLabel: "A'B'",
      },
      repLegend: [
        { symbol: "AB", text: "发光物（位于二倍焦距外）" },
        { symbol: "A'B'", text: "倒立缩小实像（位于 f 与 2f 之间）" },
      ],
      variantTitle: "凹透镜发散成正立缩小虚像光路",
      variant: {
        templateId: "P05",
        lensType: "concave",
        focalLength: 3,
        objectDistance: 5,
        objectHeight: 1.6,
        showRays: true,
        showFocalPoints: true,
        show2F: false,
        showImage: true,
        objectLabel: "AB",
        imageLabel: "A'B'",
      },
      negReason: "凸透镜物距 u=f 且未关闭 showImage 无法成有限像",
      negExpectedCode: "E_FIG_OPTICS_AT_FOCUS",
      neg: {
        templateId: "P05",
        lensType: "convex",
        focalLength: 3,
        objectDistance: 3,
        objectHeight: 1.5,
        showImage: true,
      },
    },
    {
      templateId: "P06",
      ruleNote: "斯涅尔折射定律与全反射临界角 (n1/n2)sinθ<0.999",
      repTitle: "空气射入玻璃的反射与折射光路（含法线与角度标）",
      rep: {
        templateId: "P06",
        phenomenon: "both",
        incidentAngleDeg: 45,
        n1: 1,
        n2: 1.5,
        medium1Label: "空气",
        medium2Label: "玻璃",
        showNormal: true,
        showAngles: true,
      },
      repLegend: [
        { symbol: "θ1 / θ1'", text: "入射角与反射角（45°）" },
        { symbol: "θ2", text: "折射角（满足 n1 sinθ1 = n2 sinθ2）" },
      ],
      variantTitle: "水射入空气临界全反射边界示意（both）",
      variant: {
        templateId: "P06",
        phenomenon: "both",
        incidentAngleDeg: 60,
        n1: 1.5,
        n2: 1,
        medium1Label: "玻璃",
        medium2Label: "空气",
        showNormal: true,
        showAngles: true,
      },
      negReason: "refraction 模式在全反射条件 n1=1.5, n2=1, θ=60° 下无折射光线",
      negExpectedCode: "E_FIG_TOTAL_INTERNAL_REFLECTION",
      neg: {
        templateId: "P06",
        phenomenon: "refraction",
        incidentAngleDeg: 60,
        n1: 1.5,
        n2: 1,
      },
    },
    {
      templateId: "P07",
      ruleNote: "时间坐标 t 严格递增与 v-t 面积位移阴影",
      repTitle: "匀变速直线运动 v-t 图像（含面积阴影与分段标注）",
      rep: {
        templateId: "P07",
        graphType: "v-t",
        timeUnit: "s",
        valueUnit: "m/s",
        points: [
          [0, 0],
          [4, 8],
          [8, 8],
          [12, 0],
        ],
        seriesLabel: "v(t)",
        showArea: true,
        annotateSegments: true,
      },
      repLegend: [{ symbol: "阴影面积", text: "0–12 s 内的总位移" }],
      variantTitle: "往返运动 x-t 位移-时间折线",
      variant: {
        templateId: "P07",
        graphType: "x-t",
        timeUnit: "s",
        valueUnit: "m",
        points: [
          [0, 0],
          [3, 12],
          [6, 12],
          [9, -6],
        ],
        seriesLabel: "x(t)",
        showArea: false,
        annotateSegments: true,
      },
      negReason: "时刻序列 [0, 4, 2] 未按时间严格递增",
      negExpectedCode: "E_FIG_MOTION_TIME_ORDER",
      neg: {
        templateId: "P07",
        graphType: "v-t",
        points: [
          [0, 0],
          [4, 8],
          [2, 4],
        ],
      },
    },
    {
      templateId: "P08",
      ruleNote: "通电直导线电流方向必填及 hideFieldDirection 防泄题模式",
      repTitle: "通电螺线管磁场与小磁针指向示意",
      rep: {
        templateId: "P08",
        source: "solenoid",
        orientation: "horizontal",
        polarity: "NS",
        currentDir: "up",
        showCompass: true,
        showFieldLines: true,
        hideFieldDirection: false,
      },
      repLegend: [{ symbol: "N / S", text: "螺线管等价磁极与外部磁感线方向" }],
      variantTitle: "条形磁铁（hideFieldDirection 防泄题模式）",
      variant: {
        templateId: "P08",
        source: "bar_magnet",
        orientation: "horizontal",
        polarity: "SN",
        showCompass: true,
        showFieldLines: true,
        hideFieldDirection: true,
      },
      negReason: "straight_wire 未指定电流方向 currentDir",
      negExpectedCode: "E_FIG_MAGNETIC_PARAMS",
      neg: {
        templateId: "P08",
        source: "straight_wire",
      },
    },
    {
      templateId: "P09",
      ruleNote: "受力符号与深度标尺标签唯一性",
      repTitle: "水中系绳浸没物块浮力与液体深度压强示意",
      rep: {
        templateId: "P09",
        liquidLabel: "水",
        liquidLevel: 0.72,
        objectState: "submerged_tethered",
        objectLabel: "A",
        forces: ["G", "F_buoy", "T"],
        depthMarkers: [
          { label: "h1", depthRatio: 0.35 },
          { label: "h2", depthRatio: 0.75 },
        ],
      },
      repLegend: [
        { symbol: "F_buoy", text: "向上的阿基米德浮力" },
        { symbol: "G, T", text: "物块重力与底部细绳拉力" },
      ],
      variantTitle: "漂浮木块平衡受力（G 与 F_buoy）",
      variant: {
        templateId: "P09",
        liquidLabel: "盐水",
        liquidLevel: 0.65,
        objectState: "floating",
        objectLabel: "M",
        forces: ["G", "F_buoy"],
      },
      negReason: "浮力受力列表 forces 中出现重复符号 G",
      negExpectedCode: "E_FIG_FLUID_DUPLICATE",
      neg: {
        templateId: "P09",
        liquidLevel: 0.6,
        objectState: "floating",
        forces: ["G", "G"],
      },
    },

    // ── 化学 C01–C07 ──
    {
      templateId: "C01",
      ruleNote: "标准过滤必含玻璃棒引流（纠错演示须显式 allowErrorDemo）",
      repTitle: "标准过滤实验装置（铁架台、漏斗、滤纸与玻璃棒引流）",
      rep: {
        templateId: "C01",
        showStand: true,
        showGlassRod: true,
        liquidLevel: 0.58,
        showFlowArrow: true,
        labels: {
          funnel: "漏斗",
          rod: "玻璃棒",
          beaker: "烧杯",
          filterPaper: "滤纸",
        },
      },
      repLegend: [{ symbol: "一贴二低三靠", text: "玻璃棒紧靠三层滤纸引流" }],
      variantTitle: "过滤纠错题演示（缺少玻璃棒引流 + allowErrorDemo）",
      variant: {
        templateId: "C01",
        showStand: true,
        showGlassRod: false,
        liquidLevel: 0.45,
        allowErrorDemo: true,
      },
      negReason: "非纠错模式下缺玻璃棒引流（showGlassRod: false）",
      negExpectedCode: "E_FIG_FILTER_NO_ROD",
      neg: {
        templateId: "C01",
        showStand: true,
        showGlassRod: false,
      },
    },
    {
      templateId: "C02",
      ruleNote: "温度计水银球位置（branch）与冷凝水流向（下进上出）校验",
      repTitle: "标准实验室蒸馏装置（支管口温度计 + 下进上出冷凝水）",
      rep: {
        templateId: "C02",
        condenserFlow: "bottom_in_top_out",
        thermometerPosition: "branch",
        heatSource: "alcohol_lamp",
        labels: {
          flask: "蒸馏烧瓶",
          thermometer: "温度计",
          condenser: "直形冷凝管",
          receiver: "锥形瓶",
        },
      },
      repLegend: [
        { symbol: "温度计", text: "水银球与蒸馏烧瓶支管口平齐" },
        { symbol: "冷凝水", text: "下口进冷水、上口出温水" },
      ],
      variantTitle: "水浴加热蒸馏装置（水浴锅 + 支管口温度计）",
      variant: {
        templateId: "C02",
        condenserFlow: "bottom_in_top_out",
        thermometerPosition: "branch",
        heatSource: "water_bath",
      },
      negReason: "温度计插入液面且冷凝水上进下出（未设 allowErrorDemo）",
      negExpectedCode: "E_FIG_DISTILL_THERMOMETER",
      neg: {
        templateId: "C02",
        condenserFlow: "top_in_bottom_out",
        thermometerPosition: "liquid",
        heatSource: "burner",
      },
    },
    {
      templateId: "C03",
      ruleNote: "开启放大刻度（showZoomScale）时读数 readingMl 必填",
      repTitle: "酸式滴定管中和滴定装置（含凹液面放大刻度 22.40 mL）",
      rep: {
        templateId: "C03",
        buretteType: "acid",
        titrantLabel: "HCl",
        analyteLabel: "NaOH",
        readingMl: 22.4,
        showZoomScale: true,
        showMeniscus: true,
        showStand: true,
      },
      repLegend: [{ symbol: "22.4 mL", text: "视线与凹液面最低处相切读数" }],
      variantTitle: "碱式滴定管（橡胶管玻璃珠 + 15.60 mL 读数）",
      variant: {
        templateId: "C03",
        buretteType: "alkali",
        titrantLabel: "NaOH",
        analyteLabel: "CH3COOH",
        readingMl: 15.6,
        showZoomScale: true,
        showMeniscus: true,
        showStand: true,
      },
      negReason: "开启 showZoomScale: true 但未提供 readingMl",
      negExpectedCode: "E_FIG_TITRATION_READING",
      neg: {
        templateId: "C03",
        buretteType: "acid",
        showZoomScale: true,
      },
    },
    {
      templateId: "C04",
      ruleNote: "排空气法导气管必须伸至集气瓶底部（deep）",
      repTitle: "向上排空气法收集 CO2（导管伸至瓶底）",
      rep: {
        templateId: "C04",
        method: "upward_air",
        gasLabel: "CO2",
        tubeDepth: "deep",
      },
      repLegend: [{ symbol: "CO2", text: "密度大于空气，采用向上排空气法" }],
      variantTitle: "排水集气法收集氧气 O2",
      variant: {
        templateId: "C04",
        method: "water_displacement",
        gasLabel: "O2",
      },
      negReason: "排空气法导管过浅（tubeDepth: shallow）未设 allowErrorDemo",
      negExpectedCode: "E_FIG_GAS_TUBE_DEPTH",
      neg: {
        templateId: "C04",
        method: "downward_air",
        gasLabel: "H2",
        tubeDepth: "shallow",
      },
    },
    {
      templateId: "C05",
      ruleNote: "分液装置上下层液体标签不得重名",
      repTitle: "分液漏斗萃取分液装置（水相在上、CCl4 在下）",
      rep: {
        templateId: "C05",
        operation: "separatory_funnel",
        upperLayerLabel: "水层",
        lowerLayerLabel: "CCl4 层",
      },
      repLegend: [
        { symbol: "上层", text: "水相（从上口倒出）" },
        { symbol: "下层", text: "四氯化碳相（从下口放出）" },
      ],
      variantTitle: "蒸发皿蒸发浓缩结晶装置（含玻璃棒搅拌）",
      variant: {
        templateId: "C05",
        operation: "evaporation",
        soluteLabel: "NaCl(aq)",
        showGlassRod: true,
        showBurner: true,
      },
      negReason: "分液漏斗上下两相液层标签相同",
      negExpectedCode: "E_FIG_SEPARATION_LAYERS",
      neg: {
        templateId: "C05",
        operation: "separatory_funnel",
        upperLayerLabel: "水层",
        lowerLayerLabel: "水层",
      },
    },
    {
      templateId: "C06",
      ruleNote: "custom_chain 必须提供碳原子数 customCarbons∈[1,6]",
      repTitle: "乙醇（CH3CH2OH）结构式与羟基官能团高亮",
      rep: {
        templateId: "C06",
        molecule: "ethanol",
        showHydrogens: true,
        highlightGroup: "-OH",
        formulaLabel: "CH3CH2OH",
      },
      repLegend: [{ symbol: "-OH", text: "醇羟基特征官能团" }],
      variantTitle: "苯环（C6H6）结构式与自定义四碳羧酸链",
      variant: {
        templateId: "C06",
        molecule: "custom_chain",
        showHydrogens: true,
        customCarbons: 4,
        customFunctionalGroup: "cooh",
        highlightGroup: "-COOH",
        formulaLabel: "CH3CH2CH2COOH",
      },
      negReason: "molecule=\"custom_chain\" 缺失 customCarbons",
      negExpectedCode: "E_FIG_ORGANIC_CHAIN",
      neg: {
        templateId: "C06",
        molecule: "custom_chain",
      },
    },
    {
      templateId: "C07",
      ruleNote: "单容器粒子 symbol 唯一、总数<=24 且 reaction 模式必给 afterSpecies",
      repTitle: "酸碱中和反应前后微观粒子变化示意（H+ + OH- -> H2O）",
      rep: {
        templateId: "C07",
        mode: "reaction",
        species: [
          { symbol: "H", charge: "+", count: 3, style: "circle_filled" },
          { symbol: "Cl", charge: "-", count: 3, style: "circle_open" },
          { symbol: "Na", charge: "+", count: 3, style: "triangle" },
          { symbol: "OH", charge: "-", count: 3, style: "square" },
        ],
        afterSpecies: [
          { symbol: "Na", charge: "+", count: 3, style: "triangle" },
          { symbol: "Cl", charge: "-", count: 3, style: "circle_open" },
          { symbol: "H2O", count: 3, style: "circle_filled" },
        ],
        containerLabel: "HCl + NaOH",
      },
      repLegend: [
        { symbol: "H+, OH-", text: "中和反应结合生成 H2O" },
        { symbol: "Na+, Cl-", text: "反应前后数目不变的旁观离子" },
      ],
      variantTitle: "氯化钠水溶液微观电离粒子示意",
      variant: {
        templateId: "C07",
        mode: "solution",
        species: [
          { symbol: "Na", charge: "+", count: 5, style: "circle_filled" },
          { symbol: "Cl", charge: "-", count: 5, style: "circle_open" },
        ],
        containerLabel: "NaCl(aq)",
      },
      negReason: "reaction 模式缺少反应后粒子列表 afterSpecies",
      negExpectedCode: "E_FIG_PARTICLE_REACTION",
      neg: {
        templateId: "C07",
        mode: "reaction",
        species: [{ symbol: "H", charge: "+", count: 2, style: "circle_filled" }],
      },
    },
  ];
}

// ── 12 类 CUSTOM 长尾组合样本（数学 4 / 物理 4 / 化学 4）─────────────────────

function buildCustomSamples() {
  return [
    {
      id: "CUSTOM-M1",
      subject: "math",
      name: "反比例函数与矩形面积模型",
      spec: {
        templateId: "CUSTOM",
        subject: "math",
        title: "反比例函数与矩形面积",
        coordinateSystem: "cartesian",
        xMin: -6,
        xMax: 6,
        yMin: -6,
        yMax: 6,
        primitives: [
          { kind: "curve", expr: "reciprocal", a: 6, xStart: 0.4, xEnd: 5.8, label: "y=6/x" },
          { kind: "curve", expr: "reciprocal", a: 6, xStart: -5.8, xEnd: -0.4, dashed: true },
          { kind: "rect", x: 0, y: 0, width: 2, height: 3, fill: "hatch", label: "S=6" },
          { kind: "point", x: 2, y: 3, label: "P(2,3)", style: "solid" },
          { kind: "segment", from: [2, 0], to: [2, 3], dashed: true },
          { kind: "segment", from: [0, 3], to: [2, 3], dashed: true },
          { kind: "note", x: -3.2, y: 4.5, text: "矩形面积恒为 |k|", align: "middle" },
        ],
      },
    },
    {
      id: "CUSTOM-M2",
      subject: "math",
      name: "抛物线与一次直线交点封闭区域",
      spec: {
        templateId: "CUSTOM",
        subject: "math",
        title: "抛物线与直线围成区域",
        coordinateSystem: "cartesian",
        xMin: -3,
        xMax: 5,
        yMin: -2,
        yMax: 8,
        primitives: [
          {
            kind: "polyline",
            points: [
              [0, 0],
              [0.5, 0.25],
              [1, 1],
              [1.5, 2.25],
              [2, 4],
              [2.5, 6.25],
              [3, 6],
              [2, 4],
              [1, 2],
              [0, 0],
            ],
            closed: true,
            fill: "light",
            label: "D",
          },
          { kind: "curve", expr: "poly2", a: 1, b: 0, c: 0, xStart: -2.5, xEnd: 2.8, label: "y=x^2" },
          { kind: "segment", from: [-1, -2], to: [3, 6], emphasize: true, label: "y=2x" },
          { kind: "point", x: 0, y: 0, label: "O", style: "solid" },
          { kind: "point", x: 2, y: 4, label: "A(2,4)", style: "solid" },
        ],
      },
    },
    {
      id: "CUSTOM-M3",
      subject: "math",
      name: "圆内接四边形与外角定理",
      spec: {
        templateId: "CUSTOM",
        subject: "math",
        title: "圆内接四边形与外角",
        coordinateSystem: "canvas",
        primitives: [
          { kind: "circle", cx: 48, cy: 30, r: 20, label: "O" },
          {
            kind: "polyline",
            points: [
              [34, 16],
              [62, 16],
              [68, 30],
              [42, 49],
            ],
            closed: true,
            fill: "light",
          },
          { kind: "segment", from: [42, 49], to: [84, 30], dashed: false, emphasize: true, label: "延长线" },
          { kind: "point", x: 34, y: 16, label: "A" },
          { kind: "point", x: 62, y: 16, label: "B" },
          { kind: "point", x: 68, y: 30, label: "C" },
          { kind: "point", x: 42, y: 49, label: "D" },
          { kind: "point", x: 84, y: 30, label: "E" },
          { kind: "angle_mark", vertex: [68, 30], arm1: [62, 16], arm2: [84, 30], label: "α" },
          { kind: "angle_mark", vertex: [34, 16], arm1: [62, 16], arm2: [42, 49], label: "β" },
        ],
      },
    },
    {
      id: "CUSTOM-M4",
      subject: "math",
      name: "直角梯形动点路径与轨迹弧",
      spec: {
        templateId: "CUSTOM",
        subject: "math",
        title: "直角梯形动点路径",
        coordinateSystem: "canvas",
        primitives: [
          {
            kind: "polyline",
            points: [
              [18, 48],
              [18, 16],
              [56, 16],
              [82, 48],
            ],
            closed: true,
            fill: "none",
          },
          { kind: "angle_mark", vertex: [18, 48], arm1: [18, 16], arm2: [82, 48], rightAngle: true },
          { kind: "angle_mark", vertex: [18, 16], arm1: [18, 48], arm2: [56, 16], rightAngle: true },
          { kind: "segment", from: [18, 16], to: [46, 16], arrow: "end", emphasize: true, label: "v=2cm/s" },
          { kind: "point", x: 46, y: 16, label: "P(t)", style: "open" },
          { kind: "arc", cx: 18, cy: 48, r: 22, startDeg: -60, endDeg: 0, dashed: true, label: "弧" },
          { kind: "segment", from: [18, 48], to: [46, 16], dashed: true, label: "DP" },
        ],
      },
    },
    {
      id: "CUSTOM-P1",
      subject: "physics",
      name: "凸透镜与平面镜双段组合光路",
      spec: {
        templateId: "CUSTOM",
        subject: "physics",
        title: "凸透镜与平面镜双段光路",
        coordinateSystem: "canvas",
        primitives: [
          { kind: "segment", from: [6, 32], to: [94, 32], dashed: true, label: "主光轴" },
          { kind: "segment", from: [14, 32], to: [14, 18], arrow: "end", emphasize: true, label: "AB" },
          { kind: "component", part: "convex_lens", x: 42, y: 32, scale: 1.0, label: "L" },
          { kind: "component", part: "mirror", x: 78, y: 32, scale: 1.0, rotateDeg: 25, label: "M" },
          { kind: "segment", from: [14, 18], to: [42, 18], arrow: "end" },
          { kind: "segment", from: [42, 18], to: [76, 36], arrow: "end", emphasize: true },
          { kind: "segment", from: [76, 36], to: [62, 54], arrow: "end", emphasize: true },
          { kind: "angle_mark", vertex: [76, 36], arm1: [42, 18], arm2: [62, 54], label: "2θ" },
          { kind: "note", x: 50, y: 8, text: "先折射后反射两段光路", align: "middle" },
        ],
      },
    },
    {
      id: "CUSTOM-P2",
      subject: "physics",
      name: "三棱镜色散偏折与凹透镜发散组合",
      spec: {
        templateId: "CUSTOM",
        subject: "physics",
        title: "三棱镜色散与凹透镜",
        coordinateSystem: "canvas",
        primitives: [
          { kind: "component", part: "prism", x: 36, y: 32, scale: 1.15, label: "三棱镜" },
          { kind: "component", part: "concave_lens", x: 74, y: 32, scale: 1.0, label: "凹透镜" },
          { kind: "segment", from: [8, 34], to: [29, 30], arrow: "end", emphasize: true, label: "白光" },
          { kind: "segment", from: [29, 30], to: [43, 32], arrow: "none" },
          { kind: "segment", from: [43, 32], to: [72, 26], arrow: "end", label: "红" },
          { kind: "segment", from: [43, 32], to: [72, 38], arrow: "end", dashed: true, label: "紫" },
          { kind: "segment", from: [76, 26], to: [94, 20], arrow: "end" },
          { kind: "segment", from: [76, 38], to: [94, 46], arrow: "end", dashed: true },
        ],
      },
    },
    {
      id: "CUSTOM-P3",
      subject: "physics",
      name: "斜面-定滑轮-弹簧复合力学系统",
      spec: {
        templateId: "CUSTOM",
        subject: "physics",
        title: "斜面滑轮弹簧复合系统",
        coordinateSystem: "canvas",
        primitives: [
          {
            kind: "polyline",
            points: [
              [12, 52],
              [72, 52],
              [72, 20],
            ],
            closed: true,
            fill: "hatch",
          },
          { kind: "angle_mark", vertex: [12, 52], arm1: [72, 52], arm2: [72, 20], label: "30°" },
          { kind: "rect", x: 34, y: 31, width: 12, height: 8, rotateDeg: -28, fill: "light", label: "m" },
          { kind: "component", part: "pulley", x: 74, y: 18, scale: 0.9, label: "定滑轮" },
          { kind: "component", part: "spring", x: 56, y: 26, scale: 0.75, rotateDeg: -28, label: "k" },
          { kind: "segment", from: [44, 33], to: [72, 18], emphasize: true },
          { kind: "segment", from: [76, 20], to: [76, 44], arrow: "both", label: "T" },
          { kind: "rect", x: 71, y: 44, width: 10, height: 10, fill: "light", label: "M" },
        ],
      },
    },
    {
      id: "CUSTOM-P4",
      subject: "physics",
      name: "惠斯通电桥非平衡测量电路",
      spec: {
        templateId: "CUSTOM",
        subject: "physics",
        title: "惠斯通电桥测量电路",
        coordinateSystem: "canvas",
        primitives: [
          { kind: "component", part: "battery", x: 14, y: 32, rotateDeg: 90, label: "E" },
          { kind: "component", part: "switch", x: 26, y: 52, label: "S" },
          { kind: "component", part: "resistor", x: 42, y: 18, rotateDeg: -30, label: "R1" },
          { kind: "component", part: "resistor", x: 68, y: 18, rotateDeg: 30, label: "R2" },
          { kind: "component", part: "resistor", x: 42, y: 42, rotateDeg: 30, label: "R3" },
          { kind: "component", part: "resistor", x: 68, y: 42, rotateDeg: -30, label: "Rx" },
          { kind: "component", part: "ammeter", x: 55, y: 30, rotateDeg: 90, scale: 0.85, label: "G" },
          { kind: "component", part: "voltmeter", x: 88, y: 30, rotateDeg: 90, scale: 0.85, label: "V" },
          { kind: "component", part: "bulb", x: 26, y: 12, scale: 0.75, label: "L" },
          { kind: "segment", from: [14, 12], to: [30, 30] },
          { kind: "segment", from: [30, 30], to: [80, 30], dashed: true },
          { kind: "point", x: 30, y: 30, label: "A" },
          { kind: "point", x: 80, y: 30, label: "B" },
        ],
      },
    },
    {
      id: "CUSTOM-C1",
      subject: "chemistry",
      name: "制气-洗气除杂-干燥-收集尾气串联装置",
      spec: {
        templateId: "CUSTOM",
        subject: "chemistry",
        title: "制气洗气干燥尾气串联",
        coordinateSystem: "canvas",
        primitives: [
          { kind: "component", part: "burner", x: 14, y: 50, scale: 0.85, label: "加热" },
          { kind: "component", part: "flask", x: 14, y: 34, scale: 0.9, label: "A" },
          { kind: "component", part: "funnel", x: 14, y: 16, scale: 0.85, label: "分液" },
          { kind: "segment", from: [18, 28], to: [34, 28], arrow: "end" },
          { kind: "component", part: "gas_jar", x: 40, y: 36, scale: 0.9, label: "饱和食盐水" },
          { kind: "segment", from: [46, 28], to: [58, 28], arrow: "end" },
          { kind: "component", part: "gas_jar", x: 64, y: 36, scale: 0.9, label: "浓硫酸" },
          { kind: "segment", from: [70, 28], to: [82, 34], arrow: "end" },
          { kind: "component", part: "beaker", x: 88, y: 40, scale: 0.9, label: "NaOH" },
        ],
      },
    },
    {
      id: "CUSTOM-C2",
      subject: "chemistry",
      name: "双烧杯铜锌原电池与盐桥装置",
      spec: {
        templateId: "CUSTOM",
        subject: "chemistry",
        title: "铜锌原电池与盐桥",
        coordinateSystem: "canvas",
        primitives: [
          { kind: "component", part: "beaker", x: 28, y: 42, scale: 1.25, label: "ZnSO4" },
          { kind: "component", part: "beaker", x: 72, y: 42, scale: 1.25, label: "CuSO4" },
          { kind: "rect", x: 21, y: 26, width: 3, height: 22, fill: "light", label: "Zn" },
          { kind: "rect", x: 76, y: 26, width: 3, height: 22, fill: "hatch", label: "Cu" },
          {
            kind: "polyline",
            points: [
              [33, 42],
              [33, 24],
              [67, 24],
              [67, 42],
            ],
            label: "盐桥",
          },
          { kind: "component", part: "voltmeter", x: 50, y: 12, scale: 0.9, label: "V" },
          { kind: "segment", from: [22.5, 26], to: [42, 12], arrow: "end", emphasize: true, label: "e-" },
          { kind: "segment", from: [58, 12], to: [77.5, 26], arrow: "end", emphasize: true },
        ],
      },
    },
    {
      id: "CUSTOM-C3",
      subject: "chemistry",
      name: "电解水双试管装置",
      spec: {
        templateId: "CUSTOM",
        subject: "chemistry",
        title: "电解水装置示意",
        coordinateSystem: "canvas",
        primitives: [
          { kind: "component", part: "beaker", x: 50, y: 40, scale: 1.6, label: "稀Na2SO4" },
          { kind: "component", part: "test_tube", x: 40, y: 28, rotateDeg: 180, scale: 1.0, label: "H2" },
          { kind: "component", part: "test_tube", x: 60, y: 28, rotateDeg: 180, scale: 1.0, label: "O2" },
          { kind: "component", part: "battery", x: 20, y: 16, scale: 0.9, label: "直流电源" },
          { kind: "component", part: "switch", x: 80, y: 16, scale: 0.9, label: "K" },
          { kind: "segment", from: [20, 22], to: [40, 44], dashed: false },
          { kind: "segment", from: [80, 22], to: [60, 44], dashed: false },
          { kind: "note", x: 50, y: 10, text: "V(H2) : V(O2) = 2 : 1", align: "middle" },
        ],
      },
    },
    {
      id: "CUSTOM-C4",
      subject: "chemistry",
      name: "强酸滴定弱碱 pH 突变曲线",
      spec: {
        templateId: "CUSTOM",
        subject: "chemistry",
        title: "强酸滴定弱碱 pH 曲线",
        coordinateSystem: "cartesian",
        xMin: 0,
        xMax: 40,
        yMin: 0,
        yMax: 14,
        primitives: [
          {
            kind: "polyline",
            points: [
              [0, 11.1],
              [5, 9.8],
              [10, 9.25],
              [15, 8.8],
              [19, 8.0],
              [20, 5.28],
              [21, 2.7],
              [25, 2.0],
              [35, 1.5],
            ],
            label: "pH曲线",
          },
          { kind: "segment", from: [20, 0], to: [20, 5.28], dashed: true },
          { kind: "segment", from: [0, 5.28], to: [20, 5.28], dashed: true },
          { kind: "segment", from: [0, 7], to: [40, 7], dashed: true, label: "pH=7" },
          { kind: "point", x: 10, y: 9.25, label: "半等当点", style: "open" },
          { kind: "point", x: 20, y: 5.28, label: "滴定终点", style: "solid" },
          { kind: "note", x: 29, y: 11.5, text: "甲基橙变色范围", align: "middle" },
        ],
      },
    },
  ];
}

// ── SVG 校验、确定性与黑白打印高对比静态检查 ─────────────────────────────

function countSvgElements(svg) {
  const tags = svg.match(/<(?![/?!])[A-Za-z][A-Za-z0-9:._-]*(?=[\s/>])/gu);
  return tags === null ? 0 : tags.length;
}

function inspectSvgQuality(svg) {
  const bytes = Buffer.byteLength(svg, "utf8");
  const elements = countSvgElements(svg);
  const hasWhiteBg = /<rect[^>]*fill="#ffffff"/iu.test(svg);
  const hasDarkInk = svg.includes(FIGURE_COLORS.ink);
  const hasForbiddenToken = /\b(?:NaN|Infinity|undefined)\b/u.test(svg);
  const strokeWidths = [];
  const swPattern = /stroke-width="([0-9]+(?:\.[0-9]+)?)"/gu;
  let match = swPattern.exec(svg);
  while (match !== null) {
    const val = Number(match[1]);
    if (Number.isFinite(val)) strokeWidths.push(val);
    match = swPattern.exec(svg);
  }
  const minStrokeWidth = strokeWidths.length === 0 ? 0 : Math.min(...strokeWidths);
  const maxStrokeWidth = strokeWidths.length === 0 ? 0 : Math.max(...strokeWidths);

  const safety = validateGeneratedSvg(svg);
  const pass =
    safety.ok &&
    hasWhiteBg &&
    hasDarkInk &&
    !hasForbiddenToken &&
    bytes < SVG_MAX_BYTES &&
    elements <= SVG_MAX_ELEMENTS;

  return {
    pass,
    safetyOk: safety.ok,
    safetyReason: safety.ok ? "" : safety.reason,
    hasWhiteBg,
    hasDarkInk,
    hasForbiddenToken,
    bytes,
    elements,
    minStrokeWidth,
    maxStrokeWidth,
  };
}

function evaluatePositiveSpec(label, rawSpec) {
  const parsed = figureSpecSchema.safeParse(rawSpec);
  if (!parsed.success) {
    throw new Error(`${label} 未通过 figureSpecSchema: ${JSON.stringify(parsed.error.issues)}`);
  }
  const semantic = validateFigureSpec(parsed.data);
  if (!semantic.ok) {
    throw new Error(`${label} 未通过 validateFigureSpec: ${JSON.stringify(semantic.errors)}`);
  }

  const startMs = performance.now();
  const first = renderFigureSpec(parsed.data);
  const renderMs = performance.now() - startMs;
  const second = renderFigureSpec(parsed.data);

  if (first.svg !== second.svg) {
    throw new Error(`${label} 二次渲染结果非逐字节一致`);
  }
  if (first.width !== FIGURE_WIDTH || first.height !== FIGURE_HEIGHT) {
    throw new Error(`${label} 尺寸异常: ${String(first.width)}x${String(first.height)}`);
  }

  const metrics = inspectSvgQuality(first.svg);
  if (!metrics.pass) {
    throw new Error(
      `${label} 静态检查未通过: safety=${String(metrics.safetyOk)}(${metrics.safetyReason}), whiteBg=${String(metrics.hasWhiteBg)}, darkInk=${String(metrics.hasDarkInk)}, bytes=${String(metrics.bytes)}, elements=${String(metrics.elements)}`,
    );
  }

  return {
    spec: parsed.data,
    svg: first.svg,
    warnings: first.warnings,
    renderMs,
    metrics,
  };
}

function evaluateNegativeSpec(label, rawSpec, expectedCode) {
  const parsed = figureSpecSchema.safeParse(rawSpec);
  if (!parsed.success) {
    throw new Error(
      `${label} 反例应由 validateFigureSpec 语义拦截（而非 Zod 截断），但 Zod 失败: ${JSON.stringify(parsed.error.issues)}`,
    );
  }
  const semantic = validateFigureSpec(parsed.data);
  if (semantic.ok) {
    throw new Error(`${label} 反例预期失败（${expectedCode}），但 validateFigureSpec 返回 ok: true`);
  }
  const codes = semantic.errors.map((e) => e.code);
  if (!codes.includes(expectedCode)) {
    throw new Error(
      `${label} 反例错误码不匹配：预期 ${expectedCode}，实际 [${codes.join(", ")}]`,
    );
  }
  return {
    ok: false,
    codes,
    firstMessage: semantic.errors[0]?.message ?? "",
  };
}

// ── 静态画册 HTML 与 Markdown 报告生成 ───────────────────────────────────

function escapeHtml(text) {
  return String(text)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function subjectLabel(subject) {
  if (subject === "math") return "数学";
  if (subject === "physics") return "物理";
  return "化学";
}

function buildGalleryHtml({ date, standardResults, customResults, summary }) {
  const renderCard = ({ badge, subject, title, subtitle, renderMs, metrics, svg, legend }) => {
    const legendHtml =
      legend && legend.length > 0
        ? `<div class="card-legend">${legend
            .map((item) => `<span><strong>${escapeHtml(item.symbol)}</strong>：${escapeHtml(item.text)}</span>`)
            .join("")}</div>`
        : "";
    return `<article class="card">
      <header class="card-head">
        <div class="card-tags">
          <span class="badge">${escapeHtml(badge)}</span>
          <span class="subject subject-${escapeHtml(subject)}">${escapeHtml(subjectLabel(subject))}</span>
        </div>
        <div class="card-metrics">${renderMs.toFixed(2)} ms · ${String(metrics.bytes)} B · ${String(metrics.elements)} 节点</div>
      </header>
      <h3 class="card-title">${escapeHtml(title)}</h3>
      <p class="card-sub">${escapeHtml(subtitle)}</p>
      <div class="svg-stage">${svg}</div>
      ${legendHtml}
      <footer class="card-foot">确定性一致 · 净室校验通过 · 白底 #ffffff / 墨色 #111827 · 线宽 ${String(metrics.minStrokeWidth)}–${String(metrics.maxStrokeWidth)}px</footer>
    </article>`;
  };

  const mathCards = standardResults
    .filter((r) => r.meta.subject === "math")
    .map((r) =>
      renderCard({
        badge: `${r.templateId} · ${r.meta.name}`,
        subject: r.meta.subject,
        title: r.repTitle,
        subtitle: `变参验证通过（${r.variantTitle}）；反例拦截 ${r.negExpectedCode}`,
        renderMs: r.repRender.renderMs,
        metrics: r.repRender.metrics,
        svg: r.repRender.svg,
        legend: r.repLegend,
      }),
    )
    .join("\n");

  const physicsCards = standardResults
    .filter((r) => r.meta.subject === "physics")
    .map((r) =>
      renderCard({
        badge: `${r.templateId} · ${r.meta.name}`,
        subject: r.meta.subject,
        title: r.repTitle,
        subtitle: `变参验证通过（${r.variantTitle}）；反例拦截 ${r.negExpectedCode}`,
        renderMs: r.repRender.renderMs,
        metrics: r.repRender.metrics,
        svg: r.repRender.svg,
        legend: r.repLegend,
      }),
    )
    .join("\n");

  const chemistryCards = standardResults
    .filter((r) => r.meta.subject === "chemistry")
    .map((r) =>
      renderCard({
        badge: `${r.templateId} · ${r.meta.name}`,
        subject: r.meta.subject,
        title: r.repTitle,
        subtitle: `变参验证通过（${r.variantTitle}）；反例拦截 ${r.negExpectedCode}`,
        renderMs: r.repRender.renderMs,
        metrics: r.repRender.metrics,
        svg: r.repRender.svg,
        legend: r.repLegend,
      }),
    )
    .join("\n");

  const customCards = customResults
    .map((c) =>
      renderCard({
        badge: `${c.id} · CUSTOM`,
        subject: c.subject,
        title: c.name,
        subtitle: `坐标系：${c.spec.coordinateSystem} · 原语数：${String(c.spec.primitives.length)}`,
        renderMs: c.render.renderMs,
        metrics: c.render.metrics,
        svg: c.render.svg,
        legend: [],
      }),
    )
    .join("\n");

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8"/>
<meta name="viewport" content="width=device-width, initial-scale=1"/>
<title>意卷 IntentForm — 24 类标准学科配图 + 12 类 CUSTOM 长尾样张画册（${escapeHtml(date)}）</title>
<style>
  :root { color-scheme: light; }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    padding: 24px 28px 48px;
    background: #ffffff;
    color: #111827;
    font-family: "PingFang SC", "Microsoft YaHei", "Noto Sans CJK SC", system-ui, -apple-system, sans-serif;
    line-height: 1.5;
  }
  .page-header {
    border-bottom: 2px solid #111827;
    padding-bottom: 14px;
    margin-bottom: 24px;
  }
  .page-header h1 {
    margin: 0 0 6px;
    font-size: 22px;
    font-weight: 700;
  }
  .page-header .meta {
    margin: 0;
    color: #4b5563;
    font-size: 13px;
  }
  .summary-strip {
    display: flex;
    flex-wrap: wrap;
    gap: 10px;
    margin-top: 12px;
  }
  .stat-pill {
    border: 1px solid #cbd5e1;
    background: #f8fafc;
    border-radius: 6px;
    padding: 5px 10px;
    font-size: 12px;
    font-weight: 600;
  }
  .section-title {
    margin: 28px 0 12px;
    padding-left: 10px;
    border-left: 4px solid #111827;
    font-size: 17px;
    font-weight: 700;
  }
  .grid {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 16px;
  }
  .card {
    border: 1px solid #cbd5e1;
    border-radius: 8px;
    background: #ffffff;
    padding: 12px;
    display: flex;
    flex-direction: column;
    gap: 6px;
    break-inside: avoid;
    page-break-inside: avoid;
  }
  .card-head {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }
  .card-tags {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .badge {
    font-size: 12px;
    font-weight: 700;
    color: #111827;
    background: #f1f5f9;
    border: 1px solid #cbd5e1;
    border-radius: 4px;
    padding: 2px 6px;
  }
  .subject {
    font-size: 11px;
    font-weight: 600;
    border-radius: 4px;
    padding: 2px 6px;
    border: 1px solid #cbd5e1;
    background: #ffffff;
    color: #111827;
  }
  .card-metrics {
    font-size: 11px;
    color: #4b5563;
    font-variant-numeric: tabular-nums;
  }
  .card-title {
    margin: 2px 0 0;
    font-size: 14px;
    font-weight: 700;
  }
  .card-sub {
    margin: 0;
    font-size: 11.5px;
    color: #4b5563;
  }
  .svg-stage {
    border: 1px solid #e2e8f0;
    border-radius: 4px;
    background: #ffffff;
    padding: 4px;
    overflow: hidden;
  }
  .svg-stage svg {
    display: block;
    width: 100%;
    height: auto;
  }
  .card-legend {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    font-size: 11.5px;
    color: #111827;
    border-top: 1px dashed #cbd5e1;
    padding-top: 6px;
  }
  .card-foot {
    margin-top: auto;
    font-size: 11px;
    color: #4b5563;
    border-top: 1px solid #f1f5f9;
    padding-top: 5px;
  }
  @media (max-width: 1120px) {
    .grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  }
  @media (max-width: 720px) {
    .grid { grid-template-columns: 1fr; }
  }
  @media print {
    body { padding: 8mm 10mm; }
    .grid { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
    .section-title { break-after: avoid; page-break-after: avoid; }
    .card { break-inside: avoid; page-break-inside: avoid; border-color: #94a3b8; }
  }
</style>
</head>
<body>
  <header class="page-header">
    <h1>意卷 IntentForm — 24 类标准学科配图 + 12 类 CUSTOM 长尾样张审阅画册</h1>
    <p class="meta">导出日期：${escapeHtml(date)} · 引擎：${escapeHtml(FIGURE_ENGINE_VERSION)}（零外部字体 / 零外部脚本 / 纯白底黑白高对比可打印）</p>
    <div class="summary-strip">
      <span class="stat-pill">标准模板：${String(summary.templateCount)} / 24</span>
      <span class="stat-pill">正向验证（代表+变参）：${String(summary.positiveStandardCount)} / 48 通过</span>
      <span class="stat-pill">学科反例拦截：${String(summary.negativeStandardCount)} / 24 通过</span>
      <span class="stat-pill">CUSTOM 长尾样张：${String(summary.customCount)} / 12 通过</span>
      <span class="stat-pill">二次渲染逐字节一致：100%</span>
      <span class="stat-pill">冷渲染平均耗时：${summary.avgRenderMs.toFixed(2)} ms</span>
    </div>
  </header>

  <h2 class="section-title">一、数学标准模板（M01–M08）</h2>
  <section class="grid">${mathCards}</section>

  <h2 class="section-title">二、物理标准模板（P01–P09）</h2>
  <section class="grid">${physicsCards}</section>

  <h2 class="section-title">三、化学标准模板（C01–C07）</h2>
  <section class="grid">${chemistryCards}</section>

  <h2 class="section-title">四、受约束长尾组合图 CUSTOM（12 类数理化样张）</h2>
  <section class="grid">${customCards}</section>
</body>
</html>
`;
}

function buildGalleryMarkdown({ date, standardResults, customResults, summary, docxInfo }) {
  const lines = [
    `# G4 学科配图 24 类标准模板 + 12 类 CUSTOM 样张自动化导出报告（${date}）`,
    "",
    "## 1. 总览指标",
    "",
    `- 标准模板覆盖：**${String(summary.templateCount)} / 24**（\`M01–M08\`、\`P01–P09\`、\`C01–C07\`）`,
    `- 正向用例（每类 1 代表 + 1 变参）：**${String(summary.positiveStandardCount)} / 48** 通过`,
    `- 负向反例（每类 1 越界/学科矛盾）：**${String(summary.negativeStandardCount)} / 24** 被 \`validateFigureSpec\` 精准拦截（\`ok: false\`）`,
    `- \`CUSTOM\` 长尾组合图（数学 4 / 物理 4 / 化学 4）：**${String(summary.customCount)} / 12** 通过`,
    `- 确定性复验：全部 ${String(summary.positiveStandardCount + summary.customCount)} 次正向上下文 \`renderFigureSpec\` 二次调用逐字节一致（100%）`,
    `- 净室与白底高对比检查：全部通过（白底 \`#ffffff\`、高对比墨色 \`#111827\`、体积 \`< 128 KiB\`、节点数 \`<= 800\`）`,
    `- 平均冷渲染耗时：**${summary.avgRenderMs.toFixed(2)} ms**（最大 ${summary.maxRenderMs.toFixed(2)} ms）`,
    `- 3 科打印样卷 \`.docx\`：${docxInfo.exported ? `已生成 \`${docxInfo.filename}\`（${String(docxInfo.bytes)} 字节，含 M08 / P05 / C02 光栅化 PNG）` : "本次执行传入 `--skip-docx` 跳过浏览器光栅化导出"}`,
    `- 3 科打印样卷 \`.pdf\`：${docxInfo.pdfExported ? `已生成 \`${docxInfo.pdfFilename}\`（${String(docxInfo.pdfBytes)} 字节，Chrome CDP A4 矢量/PNG 印刷排版）` : "本次执行传入 `--skip-docx` 跳过 PDF 导出"}`,
    "",
    "> 说明：本报告仅记录脚本自动化校验与渲染度量，不包含外部人工审阅签名。",
    "",
    "## 2. 24 类标准模板逐类校验与对比度指标",
    "",
    "| 模板 | 学科 | 名称 | 代表/变参 | 反例拦截码 | 代表耗时 (ms) | 代表/变参 SVG 字节 | 节点数 (代表/变参) | 线宽范围 (px) | 白底/对比度 | 学科规则覆盖 |",
    "| --- | --- | --- | --- | --- | ---: | --- | --- | --- | --- | --- |",
  ];

  for (const r of standardResults) {
    const repM = r.repRender.metrics;
    const varM = r.varRender.metrics;
    lines.push(
      `| ${r.templateId} | ${subjectLabel(r.meta.subject)} | ${r.meta.name} | PASS / PASS | \`${r.negExpectedCode}\` (ok:false) | ${r.repRender.renderMs.toFixed(2)} | ${String(repM.bytes)} / ${String(varM.bytes)} | ${String(repM.elements)} / ${String(varM.elements)} | ${String(repM.minStrokeWidth)}–${String(repM.maxStrokeWidth)} | #ffffff / #111827 | ${r.ruleNote} |`,
    );
  }

  lines.push(
    "",
    "## 3. 12 类 CUSTOM 长尾组合图样张指标",
    "",
    "| 编号 | 学科 | 场景名称 | 坐标系 | 原语数 | 渲染耗时 (ms) | SVG 字节 | 节点数 | 线宽范围 (px) | 状态 |",
    "| --- | --- | --- | --- | ---: | ---: | ---: | ---: | --- | --- |",
  );

  for (const c of customResults) {
    const m = c.render.metrics;
    lines.push(
      `| ${c.id} | ${subjectLabel(c.subject)} | ${c.name} | \`${c.spec.coordinateSystem}\` | ${String(c.spec.primitives.length)} | ${c.render.renderMs.toFixed(2)} | ${String(m.bytes)} | ${String(m.elements)} | ${String(m.minStrokeWidth)}–${String(m.maxStrokeWidth)} | PASS |`,
    );
  }

  lines.push("");
  return lines.join("\n");
}

// ── Headless Chrome/Edge CDP 光栅化（遵循 web/src/figure/rasterize.ts 逻辑）──

function resolveChrome() {
  const explicit = process.env["CHROME_PATH"];
  if (explicit !== undefined && explicit !== "") {
    if (!existsSync(explicit)) {
      throw new Error(`CHROME_PATH 指向的文件不存在：${explicit}`);
    }
    return explicit;
  }
  for (const candidate of DEFAULT_CHROME_CANDIDATES) {
    if (candidate !== "" && existsSync(candidate)) {
      return candidate;
    }
  }
  throw new Error(
    `未找到本机 Chrome 或 Edge（可设环境变量 CHROME_PATH 指定路径）。已尝试：\n${DEFAULT_CHROME_CANDIDATES.join("\n")}`,
  );
}

function findFreePort() {
  return new Promise((resolvePort, reject) => {
    const probe = createServer();
    probe.unref();
    probe.on("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const address = probe.address();
      if (address === null || typeof address === "string") {
        probe.close();
        reject(new Error("无法获取空闲端口"));
        return;
      }
      const { port } = address;
      probe.close(() => resolvePort(port));
    });
  });
}

function killTree(child) {
  if (child === undefined) return;
  try {
    child.stdout?.destroy();
    child.stderr?.destroy();
  } catch {
    // ignore stream destroy errors
  }
  if (child.exitCode !== null || child.killed) return;
  if (process.platform === "win32" && child.pid !== undefined) {
    try {
      execFileSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" });
    } catch {
      // process may already have exited
    }
    return;
  }
  child.kill("SIGTERM");
}

async function removeDirQuietly(dir) {
  for (let attempt = 1; attempt <= 6; attempt += 1) {
    try {
      rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 120 });
      return;
    } catch {
      await sleep(250 * attempt);
    }
  }
}

async function waitForChromeTarget(debugPort, stderrChunks) {
  const endpoints = [
    `http://127.0.0.1:${String(debugPort)}/json/list`,
    `http://127.0.0.1:${String(debugPort)}/json`,
  ];
  const deadline = Date.now() + 25_000;
  while (Date.now() < deadline) {
    for (const url of endpoints) {
      const res = await fetch(url).catch(() => null);
      if (res !== null && res.ok) {
        const targets = await res.json();
        const page = targets.find(
          (item) => item.type === "page" && typeof item.webSocketDebuggerUrl === "string",
        );
        if (page !== undefined) return page;
      }
    }
    await sleep(150);
  }
  throw new Error(`等待 Chrome CDP /json 就绪超时：${stderrChunks.join("").slice(-400)}`);
}

class CdpClient {
  constructor(socket) {
    this.socket = socket;
    this.nextId = 1;
    this.pending = new Map();
    socket.addEventListener("message", (event) => {
      const msg = JSON.parse(String(event.data));
      if (typeof msg.id !== "number") return;
      const entry = this.pending.get(msg.id);
      if (entry === undefined) return;
      this.pending.delete(msg.id);
      if (msg.error !== undefined) {
        entry.reject(new Error(`CDP ${entry.method} 失败: ${JSON.stringify(msg.error)}`));
      } else {
        entry.resolve(msg.result);
      }
    });
    socket.addEventListener("close", () => {
      for (const entry of this.pending.values()) {
        entry.reject(new Error(`CDP 连接关闭: ${entry.method}`));
      }
      this.pending.clear();
    });
  }

  static async connect(wsUrl) {
    const socket = new WebSocket(wsUrl);
    await new Promise((resolveOpen, rejectOpen) => {
      socket.addEventListener("open", () => resolveOpen(), { once: true });
      socket.addEventListener("error", () => rejectOpen(new Error(`无法连接 CDP: ${wsUrl}`)), {
        once: true,
      });
    });
    return new CdpClient(socket);
  }

  send(method, params = {}) {
    const id = this.nextId;
    this.nextId += 1;
    return new Promise((resolveCall, rejectCall) => {
      this.pending.set(id, { resolve: resolveCall, reject: rejectCall, method });
      this.socket.send(JSON.stringify({ id, method, params }));
    });
  }

  close() {
    this.socket.close();
  }
}

/**
 * 在真实 Chrome/Edge 离屏 `<canvas>` 中执行与 `web/src/figure/rasterize.ts`
 * 完全一致的白底 + SVG + 圆角胶囊标注 + 中文图例光栅化逻辑，输出 PNG `Uint8Array`。
 */
async function rasterizeBatchViaBrowser(items, samplePdfHtml) {
  const executable = resolveChrome();
  const debugPort = await findFreePort();
  const userDataDir = mkdtempSync(join(tmpdir(), "intentform-gallery-chrome-"));
  const stderrChunks = [];

  const child = spawn(
    executable,
    [
      "--headless=new",
      "--no-sandbox",
      "--disable-gpu",
      "--hide-scrollbars",
      "--mute-audio",
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-extensions",
      "--remote-allow-origins=*",
      `--remote-debugging-port=${String(debugPort)}`,
      `--user-data-dir=${userDataDir}`,
      "--window-size=1280,800",
      "about:blank",
    ],
    { stdio: ["ignore", "pipe", "pipe"] },
  );
  child.stderr?.on("data", (chunk) => stderrChunks.push(String(chunk)));

  let cdp;
  try {
    const target = await waitForChromeTarget(debugPort, stderrChunks);
    cdp = await CdpClient.connect(target.webSocketDebuggerUrl);
    await cdp.send("Page.enable");

    const results = new Map();
    for (const item of items) {
      const logicalWidth = Math.ceil(item.width);
      const svgHeight = Math.ceil(item.height);
      const annotationLayouts = layoutInFigureAnnotations(
        item.annotations ?? [],
        logicalWidth,
        svgHeight,
      );
      const maxChars = Math.max(10, Math.floor((logicalWidth - 32) / 14));
      const legendLines = computeLegendLines(item.legend ?? [], maxChars);

      const payload = {
        dataUrl: svgToDataUrl(item.svg),
        logicalWidth,
        svgHeight,
        annotationLayouts,
        legendLines,
        dprSteps: [...RASTER_DPR_STEPS],
        maxBytes: RASTER_MAX_BYTES,
      };

      const expr = `(async (input) => {
        const LEGEND_FONT_SIZE = 13;
        const LEGEND_LINE_HEIGHT = 20;
        const LEGEND_PAD_X = 16;
        const LEGEND_DIVIDER_GAP_TOP = 8;
        const LEGEND_PAD_TOP = 10;
        const LEGEND_PAD_BOTTOM = 12;
        const ANNOTATION_PAD_X = 6;
        const ANNOTATION_FONT_FAMILY = '"PingFang SC", "Microsoft YaHei", "Noto Sans CJK SC", system-ui, sans-serif';

        const img = new Image();
        await new Promise((resolveImg, rejectImg) => {
          img.onload = () => resolveImg();
          img.onerror = () => rejectImg(new Error("SVG 离屏加载失败"));
          img.src = input.dataUrl;
        });

        const legendBlockHeight = input.legendLines.length === 0
          ? 0
          : LEGEND_DIVIDER_GAP_TOP + 1 + LEGEND_PAD_TOP + input.legendLines.length * LEGEND_LINE_HEIGHT + LEGEND_PAD_BOTTOM;
        const totalHeight = input.svgHeight + legendBlockHeight;

        const drawPill = (ctx, x, y, w, h) => {
          const r = Math.min(4, Math.floor(w / 2), Math.floor(h / 2));
          ctx.fillStyle = "rgba(255, 255, 255, 0.92)";
          ctx.strokeStyle = "#d8d6d0";
          ctx.lineWidth = 1;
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
        };

        for (const dpr of input.dprSteps) {
          const canvas = document.createElement("canvas");
          canvas.width = Math.round(input.logicalWidth * dpr);
          canvas.height = Math.round(totalHeight * dpr);
          const ctx = canvas.getContext("2d");
          if (ctx === null) throw new Error("Canvas 2D 上下文不可用");

          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
          ctx.fillStyle = "#ffffff";
          ctx.fillRect(0, 0, input.logicalWidth, totalHeight);
          ctx.drawImage(img, 0, 0, input.logicalWidth, input.svgHeight);

          if (input.annotationLayouts.length > 0) {
            ctx.textBaseline = "top";
            for (const ann of input.annotationLayouts) {
              ctx.font = String(ann.fontSize) + "px " + ANNOTATION_FONT_FAMILY;
              if (ann.boxed) {
                drawPill(ctx, ann.boxX, ann.boxY, ann.boxWidth, ann.boxHeight);
              }
              ctx.fillStyle = "#111827";
              ctx.fillText(ann.text, ann.textX, ann.textY, Math.max(12, ann.boxWidth - ANNOTATION_PAD_X * 2));
            }
          }

          if (input.legendLines.length > 0) {
            const dividerY = input.svgHeight + LEGEND_DIVIDER_GAP_TOP;
            ctx.strokeStyle = "#d8d6d0";
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(LEGEND_PAD_X, dividerY);
            ctx.lineTo(input.logicalWidth - LEGEND_PAD_X, dividerY);
            ctx.stroke();

            ctx.fillStyle = "#111827";
            ctx.font = String(LEGEND_FONT_SIZE) + "px " + ANNOTATION_FONT_FAMILY;
            ctx.textBaseline = "top";
            const textStartY = dividerY + 1 + LEGEND_PAD_TOP;
            const maxTextWidth = Math.max(40, input.logicalWidth - LEGEND_PAD_X * 2);
            for (let idx = 0; idx < input.legendLines.length; idx += 1) {
              ctx.fillText(input.legendLines[idx], LEGEND_PAD_X, textStartY + idx * LEGEND_LINE_HEIGHT, maxTextWidth);
            }
          }

          const blob = await new Promise((resolveBlob, rejectBlob) => {
            canvas.toBlob((b) => {
              if (b === null) rejectBlob(new Error("canvas.toBlob 返回 null"));
              else resolveBlob(b);
            }, "image/png");
          });

          if (blob.size <= input.maxBytes) {
            const buf = new Uint8Array(await blob.arrayBuffer());
            let binary = "";
            const chunk = 0x8000;
            for (let off = 0; off < buf.length; off += chunk) {
              binary += String.fromCharCode(...buf.subarray(off, off + chunk));
            }
            return {
              base64: btoa(binary),
              dpr,
              pixelWidth: canvas.width,
              pixelHeight: canvas.height,
            };
          }
        }
        throw new Error("PNG 超过 1 MiB 限制");
      })(${JSON.stringify(payload)})`;

      const evaluated = await cdp.send("Runtime.evaluate", {
        expression: expr,
        awaitPromise: true,
        returnByValue: true,
      });
      if (evaluated.exceptionDetails !== undefined) {
        const detail = evaluated.exceptionDetails;
        throw new Error(`浏览器光栅化失败（${item.assetId}）: ${detail.exception?.description ?? detail.text}`);
      }

      const value = evaluated.result.value;
      const bytes = new Uint8Array(Buffer.from(value.base64, "base64"));
      if (bytes.byteLength === 0 || bytes.byteLength > RASTER_MAX_BYTES) {
        throw new Error(`PNG 字节大小异常（${item.assetId}）: ${String(bytes.byteLength)}`);
      }
      // PNG 魔数检查
      if (bytes[0] !== 0x89 || bytes[1] !== 0x50 || bytes[2] !== 0x4e || bytes[3] !== 0x47) {
        throw new Error(`PNG 文件头魔数不合法（${item.assetId}）`);
      }
      const dims = imageSize(bytes, "image/png");
      if (dims === null) {
        throw new Error(`无法解析 PNG 尺寸（${item.assetId}）`);
      }

      results.set(item.assetId, {
        bytes,
        mime: "image/png",
        width: dims.width,
        height: dims.height,
        dataUrl: `data:image/png;base64,${value.base64}`,
      });
    }

    let pdfBytes = null;
    if (samplePdfHtml !== undefined && samplePdfHtml !== "") {
      const tree = await cdp.send("Page.getFrameTree");
      await cdp.send("Page.setDocumentContent", {
        frameId: tree.frameTree.frame.id,
        html: samplePdfHtml,
      });
      await cdp.send("Runtime.evaluate", {
        expression:
          "Promise.all(Array.from(document.images).map((img) => img.complete ? Promise.resolve() : new Promise((r) => { img.onload = r; img.onerror = r; })))",
        awaitPromise: true,
        returnByValue: true,
      });
      const printed = await cdp.send("Page.printToPDF", {
        printBackground: true,
        preferCSSPageSize: true,
      });
      pdfBytes = new Uint8Array(Buffer.from(printed.data, "base64"));
    }

    return { results, pdfBytes };
  } finally {
    if (cdp !== undefined) {
      await cdp.send("Browser.close").catch(() => {});
      cdp.close();
    }
    killTree(child);
    await removeDirQuietly(userDataDir);
  }
}

// ── 3 科打印样卷 FormSchema 与 .docx 生成 ────────────────────────────────

function buildThreeSubjectExamSchema() {
  const raw = {
    meta: {
      version: 1,
      kind: "quiz",
      title: "意卷 IntentForm · 数理化三科代表配图打印样卷",
      objectives: [
        { id: "kp-math", name: "立体几何线框与空间位置关系" },
        { id: "kp-phys", name: "凸透镜成像规律与光路" },
        { id: "kp-chem", name: "实验室蒸馏分离与仪器的规范连接" },
      ],
      totalScore: 30,
    },
    items: [
      {
        id: "sec-math",
        type: "section",
        title: "一、数学（立体几何线框 M08）",
        description: "考查正四棱锥空间线框识图与空间辅助线判断",
      },
      {
        id: "q-math-m08",
        type: "single",
        title:
          "如图所示，在正四棱锥 $P-ABCD$ 中，底面 $ABCD$ 是正方形，顶点 $P$ 在底面的射影为底面中心。若高亮棱满足 $PA = AB = 4$，则侧棱 $PA$ 与底边 $AB$ 所成角 $\\angle PAB$ 的大小与辅助线 $PC$ 的虚实特征判断正确的是：",
        required: true,
        score: 10,
        knowledgePoint: "kp-math",
        bloom: "understand",
        image: {
          assetId: "a_0000000000000001",
          alt: "正四棱锥 P-ABCD 立体几何线框图，实线表示可见棱，虚线表示被遮挡棱与空间辅助线 PC",
        },
        options: [
          { id: "op1", text: "$\\angle PAB = 45^\\circ$，且被遮挡棱与辅助线用实线绘制" },
          { id: "op2", text: "$\\angle PAB = 60^\\circ$，且被遮挡棱与空间辅助线用虚线绘制" },
          { id: "op3", text: "$\\angle PAB = 90^\\circ$，且所有棱均须用虚线绘制" },
          { id: "op4", text: "$\\angle PAB = 30^\\circ$，且空间辅助线用点划线绘制" },
        ],
        answer: "op2",
        explanation:
          "由于正四棱锥各侧棱相等，$PA = PB = AB = 4$，故 $\\triangle PAB$ 为等边三角形，$\\angle PAB = 60^\\circ$；立体几何中背面遮挡棱及空间辅助线段均以虚线表示。",
      },
      {
        id: "sec-phys",
        type: "section",
        title: "二、物理（薄透镜成像光路 P05）",
        description: "考查凸透镜焦距、物距与成像性质光路作图",
      },
      {
        id: "q-phys-p05",
        type: "single",
        title:
          "如图所示，某凸透镜焦距为 $f = 3\\text{ cm}$，发光物体 $AB$ 置于主光轴上物距 $u = 7.5\\text{ cm}$ 处。根据薄透镜成像公式 $\\frac{1}{u} + \\frac{1}{v} = \\frac{1}{f}$，关于光屏上所成像 $A'B'$ 的性质判断正确的是：",
        required: true,
        score: 10,
        knowledgePoint: "kp-phys",
        bloom: "apply",
        image: {
          assetId: "a_0000000000000002",
          alt: "凸透镜成像光路图，物距 u > 2f，三条特殊光线折射后在焦点与二倍焦距之间成倒立缩小实像",
        },
        options: [
          { id: "op1", text: "成倒立、缩小的实像，像距 $v = 5\\text{ cm}$（位于 $f$ 与 $2f$ 之间）" },
          { id: "op2", text: "成倒立、放大的实像，像距 $v = 10\\text{ cm}$（位于 $2f$ 之外）" },
          { id: "op3", text: "成正立、放大的虚像，像与物位于透镜同侧" },
          { id: "op4", text: "折射光线平行射出，光屏上不能成像" },
        ],
        answer: "op1",
        explanation:
          "代入 $\\frac{1}{7.5} + \\frac{1}{v} = \\frac{1}{3}$ 得 $v = 5\\text{ cm}$；因 $u > 2f$，故成倒立、缩小的实像，应用如照相机。",
      },
      {
        id: "sec-chem",
        type: "section",
        title: "三、化学（蒸馏实验装置 C02）",
        description: "考查标准蒸馏装置关键仪器安装与水流方向规范",
      },
      {
        id: "q-chem-c02",
        type: "fill",
        title:
          "如图所示为实验室标准蒸馏装置示意图。实验时温度计水银球应位于蒸馏烧瓶的____处以测量馏分蒸气温度；直形冷凝管中冷却水应遵循____的方向通入，以保证充分冷凝。",
        required: true,
        score: 10,
        knowledgePoint: "kp-chem",
        bloom: "remember",
        image: {
          assetId: "a_0000000000000003",
          alt: "标准蒸馏装置示意图，温度计水银球位于支管口，冷凝管冷水下进上出",
        },
        answer: ["支管口", "下进上出"],
        explanation:
          "测量馏分蒸气温度时温度计水银球须与蒸馏烧瓶支管口相平；冷凝管采用下进上出可使冷水充满整个夹层并形成逆流换热。",
      },
    ],
  };

  const validated = validateForm(raw);
  if (!validated.ok) {
    throw new Error(`3 科样卷 FormSchema 校验失败: ${JSON.stringify(validated.errors)}`);
  }
  return formSchema.parse(validated.data);
}

function buildSampleExamPdfHtml(m08, p05, c02, date) {
  const schema = buildThreeSubjectExamSchema();
  const svgs = new Map([
    ["a_0000000000000001", m08.repRender.svg],
    ["a_0000000000000002", p05.repRender.svg],
    ["a_0000000000000003", c02.repRender.svg],
  ]);
  const blocks = [];
  let qNo = 0;
  for (const item of schema.items) {
    if (item.type === "section") {
      blocks.push(`<h2 class="sec">${escapeHtml(item.title)}</h2>`);
      if (item.description) {
        blocks.push(`<p class="sec-desc">${escapeHtml(item.description)}</p>`);
      }
      continue;
    }
    qNo += 1;
    const svg = item.image ? svgs.get(item.image.assetId) ?? "" : "";
    const opts =
      "options" in item && Array.isArray(item.options)
        ? `<ol class="opts">${item.options
            .map((o, idx) => `<li>${String.fromCharCode(65 + idx)}. ${escapeHtml(o.text)}</li>`)
            .join("")}</ol>`
        : `<p class="blank-line">作答区：______________________ ／ ______________________</p>`;
    const ans =
      "answer" in item
        ? Array.isArray(item.answer)
          ? item.answer.join("；")
          : item.answer
        : "";
    blocks.push(`<article class="q">
      <div class="q-stem"><strong>${String(qNo)}.</strong>（${String(item.score ?? 10)} 分）${escapeHtml(item.title)}</div>
      <div class="q-fig">${svg}</div>
      ${opts}
      <div class="q-ans">【参考答案】${escapeHtml(String(ans))}　【解析】${escapeHtml(item.explanation ?? "")}</div>
    </article>`);
  }
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<title>${escapeHtml(schema.meta.title)}</title>
<style>
  @page { size: A4; margin: 16mm 18mm; }
  body { font-family: "Microsoft YaHei", "SimSun", system-ui, sans-serif; color: #111827; background: #fff; margin: 0; font-size: 13px; line-height: 1.55; }
  header { border-bottom: 1.5px solid #111827; padding-bottom: 8px; margin-bottom: 14px; }
  h1 { margin: 0 0 4px; font-size: 18px; text-align: center; }
  .sub { text-align: center; font-size: 11px; color: #4b5563; margin: 0; }
  .sec { font-size: 14px; margin: 14px 0 4px; border-left: 3px solid #111827; padding-left: 8px; }
  .sec-desc { font-size: 11px; color: #4b5563; margin: 0 0 8px; }
  .q { break-inside: avoid; border: 1px solid #e5e7eb; border-radius: 4px; padding: 10px 12px; margin-bottom: 10px; }
  .q-fig { text-align: center; margin: 8px 0; }
  .q-fig svg { max-width: 440px; height: auto; border: 1px solid #d1d5db; background: #fff; }
  .opts { list-style: none; padding: 0; margin: 6px 0; display: grid; grid-template-columns: 1fr 1fr; gap: 4px 12px; font-size: 12px; }
  .blank-line { margin: 8px 0; font-size: 12px; }
  .q-ans { margin-top: 6px; padding-top: 6px; border-top: 1px dashed #d1d5db; font-size: 11.5px; color: #374151; }
</style>
</head>
<body>
  <header>
    <h1>${escapeHtml(schema.meta.title)}</h1>
    <p class="sub">G4 真实渲染黑白可辨打印样卷（满分 30 分 · 生成日期 ${escapeHtml(date)} · 含教师答案与解析）</p>
  </header>
  ${blocks.join("\n")}
</body>
</html>`;
}

// ── 主流程 ────────────────────────────────────────────────────────────────

async function main() {
  const { outDir, date, skipDocx } = parseCliArgs(process.argv.slice(2));
  const cases = buildStandardTemplateCases();
  const customCases = buildCustomSamples();

  // 断言覆盖全量 24 个标准模板 ID
  const caseIds = new Set(cases.map((c) => c.templateId));
  for (const id of FIGURE_TEMPLATE_IDS) {
    if (!caseIds.has(id)) {
      throw new Error(`缺少标准模板用例: ${id}`);
    }
  }
  if (cases.length !== 24 || customCases.length !== 12) {
    throw new Error(`样本数量异常: standard=${String(cases.length)}, custom=${String(customCases.length)}`);
  }

  const standardResults = [];
  for (const item of cases) {
    const meta = FIGURE_TEMPLATE_META[item.templateId];
    const repRender = evaluatePositiveSpec(`${item.templateId}-rep`, item.rep);
    const varRender = evaluatePositiveSpec(`${item.templateId}-var`, item.variant);
    const negCheck = evaluateNegativeSpec(
      `${item.templateId}-neg`,
      item.neg,
      item.negExpectedCode,
    );

    standardResults.push({
      ...item,
      meta,
      repRender,
      varRender,
      negCheck,
    });
  }

  const customResults = [];
  for (const item of customCases) {
    const render = evaluatePositiveSpec(item.id, item.spec);
    const meta = figureTemplateMetaOf(render.spec);
    if (meta.id !== "CUSTOM" || meta.subject !== item.subject) {
      throw new Error(`${item.id} 元信息不匹配`);
    }
    customResults.push({
      ...item,
      render,
    });
  }

  const allPositiveRenders = [
    ...standardResults.flatMap((r) => [r.repRender, r.varRender]),
    ...customResults.map((c) => c.render),
  ];
  const totalRenderMs = allPositiveRenders.reduce((sum, r) => sum + r.renderMs, 0);
  const maxRenderMs = Math.max(...allPositiveRenders.map((r) => r.renderMs));
  const summary = {
    templateCount: standardResults.length,
    positiveStandardCount: standardResults.length * 2,
    negativeStandardCount: standardResults.length,
    customCount: customResults.length,
    avgRenderMs: totalRenderMs / allPositiveRenders.length,
    maxRenderMs,
  };

  mkdirSync(outDir, { recursive: true });

  const docxFilename = "g4-sample-exam-3subjects.docx";
  const pdfFilename = "g4-sample-exam-3subjects.pdf";
  const docxInfo = {
    exported: false,
    filename: docxFilename,
    bytes: 0,
    pdfExported: false,
    pdfFilename,
    pdfBytes: 0,
  };

  if (!skipDocx) {
    const m08 = standardResults.find((r) => r.templateId === "M08");
    const p05 = standardResults.find((r) => r.templateId === "P05");
    const c02 = standardResults.find((r) => r.templateId === "C02");
    if (m08 === undefined || p05 === undefined || c02 === undefined) {
      throw new Error("缺少 M08/P05/C02 代表渲染输出");
    }

    const samplePdfHtml = buildSampleExamPdfHtml(m08, p05, c02, date);
    const { results: rasterImages, pdfBytes } = await rasterizeBatchViaBrowser([
      {
        assetId: "a_0000000000000001",
        svg: m08.repRender.svg,
        width: FIGURE_WIDTH,
        height: FIGURE_HEIGHT,
        legend: m08.repLegend,
        annotations: [
          { x: 0.5, y: 0.12, text: "正四棱锥 P-ABCD", anchor: "middle", boxed: true },
        ],
      },
      {
        assetId: "a_0000000000000002",
        svg: p05.repRender.svg,
        width: FIGURE_WIDTH,
        height: FIGURE_HEIGHT,
        legend: p05.repLegend,
        annotations: [
          { x: 0.24, y: 0.16, text: "物距 u > 2f", anchor: "middle", boxed: true },
          { x: 0.72, y: 0.84, text: "倒立缩小实像", anchor: "middle", boxed: true },
        ],
      },
      {
        assetId: "a_0000000000000003",
        svg: c02.repRender.svg,
        width: FIGURE_WIDTH,
        height: FIGURE_HEIGHT,
        legend: c02.repLegend,
        annotations: [
          { x: 0.28, y: 0.12, text: "支管口测温", anchor: "middle", boxed: true },
          { x: 0.65, y: 0.82, text: "冷水下进上出", anchor: "middle", boxed: true },
        ],
      },
    ], samplePdfHtml);

    const schema = buildThreeSubjectExamSchema();
    const rows = buildPrintSheet(schema, { withAnswers: true });
    const docxBytes = buildDocx(schema, rows, rasterImages);
    const docxPath = join(outDir, docxFilename);
    writeFileSync(docxPath, docxBytes);

    docxInfo.exported = true;
    docxInfo.bytes = docxBytes.byteLength;

    if (pdfBytes !== null && pdfBytes.byteLength > 0) {
      const pdfPath = join(outDir, pdfFilename);
      writeFileSync(pdfPath, pdfBytes);
      docxInfo.pdfExported = true;
      docxInfo.pdfBytes = pdfBytes.byteLength;
    }
  }

  const htmlContent = buildGalleryHtml({ date, standardResults, customResults, summary });
  const mdContent = buildGalleryMarkdown({
    date,
    standardResults,
    customResults,
    summary,
    docxInfo,
  });

  const htmlPath = join(outDir, `g4-24-gallery-${date}.html`);
  const mdPath = join(outDir, `g4-sample-gallery-${date}.md`);
  writeFileSync(htmlPath, htmlContent, "utf8");
  writeFileSync(mdPath, mdContent, "utf8");

  process.stdout.write(
    [
      `[export-figure-gallery] 完成：`,
      `  - 标准模板正向（代表+变参）：${String(summary.positiveStandardCount)}/48 通过`,
      `  - 标准模板反例拦截：${String(summary.negativeStandardCount)}/24 通过`,
      `  - CUSTOM 长尾样张：${String(summary.customCount)}/12 通过`,
      `  - HTML 画册：${htmlPath}`,
      `  - Markdown 报告：${mdPath}`,
      `  - 3 科样卷 .docx：${docxInfo.exported ? `${join(outDir, docxFilename)} (${String(docxInfo.bytes)} B)` : "已跳过 (--skip-docx)"}`,
      `  - 3 科样卷 .pdf：${docxInfo.pdfExported ? `${join(outDir, pdfFilename)} (${String(docxInfo.pdfBytes)} B)` : "已跳过 (--skip-docx)"}`,
    ].join("\n") + "\n",
  );
}

await main();
