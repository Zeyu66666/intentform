import {
  c01FigureSpecSchema,
  c02FigureSpecSchema,
  c03FigureSpecSchema,
  c04FigureSpecSchema,
  type C01FigureSpec,
  type C02FigureSpec,
  type C03FigureSpec,
  type C04FigureSpec,
  c05FigureSpecSchema,
  type C05FigureSpec,
  c06FigureSpecSchema,
  c07FigureSpecSchema,
  type C06FigureSpec,
  type C07FigureSpec,
} from "@intentform/schema";
import type { ReadyFigurePlanResult } from "./figure-contract.ts";
import { readyMockFigure, roundTo, clamp } from "./figure-mock-utils.ts";

export function buildMockC01(text: string): ReadyFigurePlanResult {
  const allowErrorDemo = /纠错|错误装置|指出错误|缺少玻璃棒|未用玻璃棒/u.test(text);
  const spec: C01FigureSpec = c01FigureSpecSchema.parse({
    templateId: "C01",
    showStand: true,
    showGlassRod: !allowErrorDemo,
    liquidLevel: 0.55,
    labels: {
      funnel: "funnel",
      rod: "rod",
      beaker: "beaker",
      filterPaper: "filter",
    },
    showFlowArrow: true,
    ...(allowErrorDemo ? { allowErrorDemo: true } : {}),
  });

  return readyMockFigure(
    spec,
    allowErrorDemo
      ? "待纠错的化学过滤装置示意图"
      : "标准化学过滤装置示意图（含铁架台、漏斗、滤纸、玻璃棒引流与烧杯）",
  );
}

export function buildMockC02(text: string): ReadyFigurePlanResult {
  const allowErrorDemo = /纠错|错误装置|指出错误|上进下出|插入液面/u.test(text);
  const condenserFlow: "bottom_in_top_out" | "top_in_bottom_out" =
    allowErrorDemo && /上进下出/u.test(text) ? "top_in_bottom_out" : "bottom_in_top_out";
  const thermometerPosition: "branch" | "liquid" =
    allowErrorDemo && /插入液面|液面下/u.test(text) ? "liquid" : "branch";
  const heatSource: "alcohol_lamp" | "burner" | "water_bath" = /水浴/u.test(text)
    ? "water_bath"
    : /本生灯|燃气灯/u.test(text)
      ? "burner"
      : "alcohol_lamp";

  const spec: C02FigureSpec = c02FigureSpecSchema.parse({
    templateId: "C02",
    condenserFlow,
    thermometerPosition,
    heatSource,
    labels: {
      flask: "flask",
      thermometer: "T",
      condenser: "condenser",
      receiver: "receiver",
    },
    ...(allowErrorDemo ? { allowErrorDemo: true } : {}),
  });

  return readyMockFigure(
    spec,
    allowErrorDemo
      ? "待纠错的实验室蒸馏装置示意图"
      : "标准实验室蒸馏装置示意图（温度计水银球位于支管口，冷凝水下进上出）",
  );
}

export function buildMockC03(text: string): ReadyFigurePlanResult {
  const buretteType: "acid" | "alkali" =
    /碱式|NaOH.*滴定|氢氧化钠.*标准/iu.test(text) && !/酸式/u.test(text) ? "alkali" : "acid";
  const mlMatch = /(\d+(?:\.\d+)?)\s*mL/iu.exec(text);
  const rawReading = mlMatch?.[1] === undefined ? 22.4 : Number(mlMatch[1]);
  const readingMl = clamp(Number.isFinite(rawReading) ? roundTo(rawReading, 2) : 22.4, 0, 50);

  const titrantLabel = buretteType === "alkali" ? "NaOH" : "HCl";
  const analyteLabel = buretteType === "alkali" ? "HCl" : "NaOH";

  const spec: C03FigureSpec = c03FigureSpecSchema.parse({
    templateId: "C03",
    buretteType,
    titrantLabel,
    analyteLabel,
    readingMl,
    showZoomScale: true,
    showMeniscus: true,
    showStand: true,
  });

  return readyMockFigure(
    spec,
    `${buretteType === "alkali" ? "碱式" : "酸式"}滴定管酸碱中和滴定装置示意图（读数 ${String(readingMl)} mL）`,
  );
}

export function buildMockC04(text: string): ReadyFigurePlanResult {
  let method: "water_displacement" | "upward_air" | "downward_air" = "water_displacement";
  let methodName = "排水集气法";
  if (/向下排空气/u.test(text) || (/氢气|氨气|\bH2\b|\bNH3\b/u.test(text) && !/排水|向上/u.test(text))) {
    method = "downward_air";
    methodName = "向下排空气法";
  } else if (
    /向上排空气/u.test(text) ||
    (/二氧化碳|氯气|\bCO2\b|\bCl2\b/u.test(text) && !/排水|向下/u.test(text))
  ) {
    method = "upward_air";
    methodName = "向上排空气法";
  }

  let gasLabel = "O2";
  if (/二氧化碳|\bCO2\b/u.test(text)) gasLabel = "CO2";
  else if (/氢气|\bH2\b/u.test(text)) gasLabel = "H2";
  else if (/氨气|\bNH3\b/u.test(text)) gasLabel = "NH3";
  else if (/氯气|\bCl2\b/u.test(text)) gasLabel = "Cl2";

  const spec: C04FigureSpec = c04FigureSpecSchema.parse({
    templateId: "C04",
    method,
    gasLabel,
    tubeDepth: "deep",
  });

  return readyMockFigure(spec, `${methodName}收集气体 ${gasLabel} 的实验装置示意图`);
}

export function buildMockC05(text: string): ReadyFigurePlanResult {
  const isEvaporation = /蒸发|浓缩|结晶|蒸发皿/u.test(text) && !/分液|萃取/u.test(text);
  if (isEvaporation) {
    const soluteLabel = /食盐|氯化钠|\bNaCl\b/u.test(text) ? "NaCl(aq)" : "solution";
    const spec: C05FigureSpec = c05FigureSpecSchema.parse({
      templateId: "C05",
      operation: "evaporation",
      soluteLabel,
      showGlassRod: true,
      showBurner: true,
    });

    return readyMockFigure(spec, "蒸发皿蒸发浓缩结晶实验装置示意图，含玻璃棒搅拌与加热装置");
  }

  const isCCl4 = /四氯化碳|\bCCl4\b/u.test(text);
  const upperLayerLabel = isCCl4 ? "H2O" : "organic";
  const lowerLayerLabel = isCCl4 ? "CCl4" : "H2O";
  const spec: C05FigureSpec = c05FigureSpecSchema.parse({
    templateId: "C05",
    operation: "separatory_funnel",
    upperLayerLabel,
    lowerLayerLabel,
  });

  return readyMockFigure(spec, "分液漏斗萃取分液装置示意图，标出上下两相液层");
}

export function buildMockC06(text: string): ReadyFigurePlanResult {
  type MoleculeKind = C06FigureSpec["molecule"];
  let molecule: MoleculeKind = "ethanol";
  let moleculeCn = "乙醇";
  let formulaLabel = "CH3CH2OH";
  let highlightGroup: string | undefined = "-OH";
  let customCarbons: number | undefined;
  let customFunctionalGroup: "none" | "oh" | "cho" | "cooh" | undefined;

  if (/乙酸乙酯|\bCH3COOC2H5\b/u.test(text)) {
    molecule = "ethyl_acetate";
    moleculeCn = "乙酸乙酯";
    formulaLabel = "CH3COOC2H5";
    highlightGroup = "-COO-";
  } else if (/乙酸|醋酸|\bCH3COOH\b/u.test(text)) {
    molecule = "acetic_acid";
    moleculeCn = "乙酸";
    formulaLabel = "CH3COOH";
    highlightGroup = "-COOH";
  } else if (/乙醛|\bCH3CHO\b/u.test(text)) {
    molecule = "acetaldehyde";
    moleculeCn = "乙醛";
    formulaLabel = "CH3CHO";
    highlightGroup = "-CHO";
  } else if (/乙醇|酒精|\bC2H5OH\b|\bCH3CH2OH\b/u.test(text)) {
    molecule = "ethanol";
    moleculeCn = "乙醇";
    formulaLabel = "CH3CH2OH";
    highlightGroup = "-OH";
  } else if (/乙烯|\bC2H4\b/u.test(text)) {
    molecule = "ethene";
    moleculeCn = "乙烯";
    formulaLabel = "C2H4";
    highlightGroup = "C=C";
  } else if (/乙炔|\bC2H2\b/u.test(text)) {
    molecule = "ethyne";
    moleculeCn = "乙炔";
    formulaLabel = "C2H2";
    highlightGroup = "C≡C";
  } else if (/乙烷|\bC2H6\b/u.test(text)) {
    molecule = "ethane";
    moleculeCn = "乙烷";
    formulaLabel = "C2H6";
    highlightGroup = undefined;
  } else if (/甲烷|\bCH4\b/u.test(text)) {
    molecule = "methane";
    moleculeCn = "甲烷";
    formulaLabel = "CH4";
    highlightGroup = undefined;
  } else if (/苯环|苯分子|\bC6H6\b|苯/u.test(text)) {
    molecule = "benzene";
    moleculeCn = "苯";
    formulaLabel = "C6H6";
    highlightGroup = undefined;
  } else if (/碳链|自定义|丙醇|丁醇/u.test(text)) {
    molecule = "custom_chain";
    moleculeCn = "直链有机物";
    customCarbons = /丁/u.test(text) ? 4 : 3;
    customFunctionalGroup = /酸/u.test(text) ? "cooh" : /醛/u.test(text) ? "cho" : "oh";
    formulaLabel = customCarbons === 4 ? "C4H9OH" : "C3H7OH";
    highlightGroup = customFunctionalGroup === "cooh" ? "-COOH" : customFunctionalGroup === "cho" ? "-CHO" : "-OH";
  }

  const spec: C06FigureSpec = c06FigureSpecSchema.parse({
    templateId: "C06",
    molecule,
    showHydrogens: true,
    formulaLabel,
    ...(highlightGroup === undefined ? {} : { highlightGroup }),
    ...(customCarbons === undefined ? {} : { customCarbons }),
    ...(customFunctionalGroup === undefined ? {} : { customFunctionalGroup }),
  });

  return readyMockFigure(spec, `${moleculeCn}（${formulaLabel}）有机分子结构式示意图`);
}

export function buildMockC07(text: string): ReadyFigurePlanResult {
  const isReaction = /反应前后|反应前|反应后|中和反应|置换反应|复分解/u.test(text);
  if (isReaction) {
    const spec: C07FigureSpec = c07FigureSpecSchema.parse({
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
    });

    return readyMockFigure(spec, "酸碱中和反应前后溶液中离子与水分子微观变化示意图");
  }

  const spec: C07FigureSpec = c07FigureSpecSchema.parse({
    templateId: "C07",
    mode: "solution",
    species: [
      { symbol: "Na", charge: "+", count: 4, style: "circle_filled" },
      { symbol: "Cl", charge: "-", count: 4, style: "circle_open" },
    ],
    containerLabel: "NaCl(aq)",
  });

  return readyMockFigure(spec, "氯化钠水溶液中钠离子与氯离子微观分布示意图");
}
