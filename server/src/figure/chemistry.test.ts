/**
 * P50 阶段 2C 单测：
 * 1. `sanitize.ts` 词法级加固（引号感知状态机、命名空间剥离禁用标签、CSS 十六进制转义绕过拦截）
 * 2. 化学全部 7 类确定性 SVG 渲染器（C01–C07）参数变体、无 NaN/Infinity、安全校验与逐字节确定性
 */

import { describe, expect, it } from "vitest";

import type {
  C01FigureSpec,
  C02FigureSpec,
  C03FigureSpec,
  C04FigureSpec,
  C05FigureSpec,
  C07FigureSpec,
} from "@intentform/schema";

import { renderC01 } from "./render-c01.ts";
import { renderC02 } from "./render-c02.ts";
import { renderC03 } from "./render-c03.ts";
import { renderC04 } from "./render-c04.ts";
import { renderC05 } from "./render-c05.ts";
import { renderC06 } from "./render-c06.ts";
import { renderC07 } from "./render-c07.ts";
import {
  decodeCssEscapes,
  decodeXmlEntities,
  scanSvgTags,
  validateGeneratedSvg,
} from "./sanitize.ts";
import { FIGURE_HEIGHT, FIGURE_WIDTH, type FigureRenderOutput } from "./svg-primitives.ts";

function assertCleanDeterministicSvg(
  renderFn: () => FigureRenderOutput,
  expectContains: readonly string[] = [],
): FigureRenderOutput {
  const first = renderFn();
  const second = renderFn();

  expect(first.width).toBe(FIGURE_WIDTH);
  expect(first.height).toBe(FIGURE_HEIGHT);
  expect(first.svg.startsWith("<svg ")).toBe(true);
  expect(first.svg.endsWith("</svg>")).toBe(true);
  expect(first.svg).toContain(`viewBox="0 0 ${String(FIGURE_WIDTH)} ${String(FIGURE_HEIGHT)}"`);
  expect(first.svg).toContain('<rect width="100%" height="100%" fill="#ffffff"/>');
  expect(first.svg).not.toMatch(/\bNaN\b|\bInfinity\b/u);

  const verdict = validateGeneratedSvg(first.svg);
  expect(verdict).toEqual({ ok: true });

  // 二次渲染逐字节一致
  expect(second.svg).toBe(first.svg);
  expect(second.warnings).toEqual(first.warnings);

  for (const snippet of expectContains) {
    expect(first.svg).toContain(snippet);
  }
  return first;
}

describe("sanitize.ts 词法级加固与对抗测试", () => {
  const wrap = (inner: string): string =>
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 560 340">${inner}</svg>`;

  it("拦截属性值内嵌 '>' 截断绕过内联事件检查（双引号与单引号）", () => {
    const doubleQuoted = wrap('<rect title=">" onclick="alert(1)"/>');
    const singleQuoted = wrap("<rect title='>' onmouseover='x()'/>");
    const adjacentQuoted = wrap('<rect title="a>b"onload="evil()"/>');

    expect(validateGeneratedSvg(doubleQuoted).ok).toBe(false);
    expect(validateGeneratedSvg(singleQuoted).ok).toBe(false);
    expect(validateGeneratedSvg(adjacentQuoted).ok).toBe(false);

    // 验证 scanSvgTags 将整个 <rect .../> 作为单个完整标签解析
    const scanned = scanSvgTags(doubleQuoted);
    expect(scanned.ok).toBe(true);
    if (scanned.ok) {
      const rectTag = scanned.tags.find((t) => t.localName === "rect");
      expect(rectTag).toBeDefined();
      expect(rectTag?.attrs).toContain('onclick="alert(1)"');
    }
  });

  it("拦截未闭合尖括号、标签内非法嵌套 '<' 与未闭合注释", () => {
    expect(validateGeneratedSvg(wrap('<rect x="1" y="2"')).ok).toBe(false);
    expect(validateGeneratedSvg(wrap('<rect x="1" <circle/>')).ok).toBe(false);
    expect(validateGeneratedSvg(wrap("<!-- unclosed comment")).ok).toBe(false);
  });

  it("剥离 XML 命名空间前缀后拦截所有禁用标签", () => {
    const namespacedPayloads = [
      wrap("<svg:script>alert(1)</svg:script>"),
      wrap("<x:foreignObject><div>xss</div></x:foreignObject>"),
      wrap('<ns:iframe src="https://evil.test"/>'),
      wrap('<a:object data="x"/>'),
      wrap('<a:embed src="x"/>'),
      wrap('<rect><svg:animate attributeName="x" to="10"/></rect>'),
      wrap('<rect><ns:animateTransform attributeName="transform"/></rect>'),
      wrap('<rect><x:set attributeName="fill" to="red"/></rect>'),
    ];
    for (const payload of namespacedPayloads) {
      const verdict = validateGeneratedSvg(payload);
      expect(verdict.ok).toBe(false);
    }
  });

  it("拦截 CSS 十六进制转义绕过（url / @import / javascript:）", () => {
    expect(decodeCssEscapes("u\\72l(http://evil)")).toBe("url(http://evil)");
    expect(decodeCssEscapes("@\\69mport 'a.css'")).toBe("@import 'a.css'");
    expect(decodeCssEscapes("u\\000072 l(https://evil)")).toBe("url(https://evil)");

    const cssEscapePayloads = [
      wrap('<style>rect { fill: u\\72l(http://evil.test/x.svg#a); }</style>'),
      wrap('<style>rect { fill: u\\000072 l(https://evil.test/x); }</style>'),
      wrap('<style>@\\69mport "https://evil.test/a.css";</style>'),
      wrap('<style>@\\69 mport url("https://evil.test/b.css");</style>'),
      wrap('<rect style="background: \\6a avascript:alert(1)"/>'),
    ];
    for (const payload of cssEscapePayloads) {
      expect(validateGeneratedSvg(payload).ok).toBe(false);
    }
  });

  it("拦截 XML 字符实体、双重编码及 XML+CSS 混合混淆绕过", () => {
    expect(decodeXmlEntities("u&#114;l(http://evil)")).toBe("url(http://evil)");
    expect(decodeXmlEntities("u&#x72;l(http://evil)")).toBe("url(http://evil)");
    expect(decodeXmlEntities("&#35;a")).toBe("#a");
    expect(decodeXmlEntities("&amp;&lt;&gt;&quot;&apos;")).toBe('&<>"\'');

    const entityBypassPayloads = [
      wrap('<rect style="fill:u&#114;l(http://evil)"/>'),
      wrap('<rect fill="u&#x72;l(http://evil)"/>'),
      wrap("<style>rect{fill:u&#114;l(http://evil)}</style>"),
      wrap('<style>@&#105;mport "http://evil/x.css";</style>'),
      wrap('<style>@&#x69;mport "http://evil/x.css";</style>'),
      wrap('<rect style="fill:u&amp;#114;l(http://evil)"/>'),
      wrap('<rect style="fill:u&#92;72l(http://evil)"/>'),
      wrap('<a href="&#104;ttp://evil.test/x">x</a>'),
      wrap('<a href="&#106;avascript:alert(1)">x</a>'),
    ];
    for (const payload of entityBypassPayloads) {
      expect(validateGeneratedSvg(payload).ok).toBe(false);
    }
  });

  it("放行合法确定性 SVG（含页内 #id、实体编码页内锚点 href=\"&#35;a\" 与正文转义文本）", () => {
    const valid = wrap(
      '<defs><clipPath id="plot-1"><rect x="0" y="0" width="100" height="100"/></clipPath></defs>' +
        '<g clip-path="url(#plot-1)"><use href="&#35;plot-1"/><rect title="a &gt; b" x="1" y="1" width="10" height="10"/><text x="5" y="5">a &lt; b, action=1</text></g>',
    );
    expect(validateGeneratedSvg(valid)).toEqual({ ok: true });
  });
});

describe("C01 过滤装置渲染器", () => {
  it("C01-1 标准过滤装置（铁架台 + 引流玻璃棒 + 自定义标签 + 流向箭头）", () => {
    const spec: C01FigureSpec = {
      templateId: "C01",
      showStand: true,
      showGlassRod: true,
      liquidLevel: 0.6,
      showFlowArrow: true,
      labels: {
        funnel: "普通漏斗",
        rod: "引流玻璃棒",
        beaker: "承接烧杯",
        filterPaper: "三层滤纸",
      },
    };
    const res = assertCleanDeterministicSvg(() => renderC01(spec), [
      "过滤装置示意图",
      "普通漏斗",
      "引流玻璃棒",
      "承接烧杯",
      "三层滤纸",
      "铁架台",
    ]);
    expect(res.warnings).toEqual([]);
  });

  it("C01-2 纠错演示（无玻璃棒 + 隐藏铁架台）输出预警并合法渲染", () => {
    const spec: C01FigureSpec = {
      templateId: "C01",
      showStand: false,
      showGlassRod: false,
      liquidLevel: 0.35,
      allowErrorDemo: true,
    };
    const res = assertCleanDeterministicSvg(() => renderC01(spec), ["漏斗", "烧杯", "滤纸"]);
    expect(res.svg).not.toContain("铁架台");
    expect(res.warnings.length).toBeGreaterThan(0);
  });
});

describe("C02 蒸馏装置渲染器", () => {
  it("C02-1 标准蒸馏（支管口温度计 + 冷凝水下进上出 + 酒精灯）", () => {
    const spec: C02FigureSpec = {
      templateId: "C02",
      condenserFlow: "bottom_in_top_out",
      thermometerPosition: "branch",
      heatSource: "alcohol_lamp",
    };
    const res = assertCleanDeterministicSvg(() => renderC02(spec), [
      "蒸馏烧瓶",
      "温度计",
      "直形冷凝管",
      "锥形瓶",
      "冷水进",
      "温水出",
    ]);
    expect(res.warnings).toEqual([]);
  });

  it("C02-2 温度计插入液面 vs 支管口位置存在明确纵坐标差异，且上进下出输出预警", () => {
    const branchSpec: C02FigureSpec = {
      templateId: "C02",
      condenserFlow: "bottom_in_top_out",
      thermometerPosition: "branch",
      heatSource: "burner",
    };
    const liquidSpec: C02FigureSpec = {
      templateId: "C02",
      condenserFlow: "top_in_bottom_out",
      thermometerPosition: "liquid",
      heatSource: "burner",
      allowErrorDemo: true,
    };

    const branchRes = assertCleanDeterministicSvg(() => renderC02(branchSpec));
    const liquidRes = assertCleanDeterministicSvg(() => renderC02(liquidSpec), ["水进", "水出"]);

    // 提取温度计水银球（r="3.8"）的 cy 坐标，确认 liquid 位置显著更低（cy 更大）
    const bulbRe = /<circle cx="[^"]+" cy="([^"]+)" r="3\.8"/u;
    const branchBulbMatch = bulbRe.exec(branchRes.svg);
    const liquidBulbMatch = bulbRe.exec(liquidRes.svg);
    expect(branchBulbMatch).not.toBeNull();
    expect(liquidBulbMatch).not.toBeNull();
    const branchCy = Number(branchBulbMatch?.[1]);
    const liquidCy = Number(liquidBulbMatch?.[1]);
    expect(liquidCy - branchCy).toBeGreaterThan(60);
    expect(liquidRes.warnings.length).toBe(2);
  });

  it("C02-3 水浴加热模式与自定义标签", () => {
    const spec: C02FigureSpec = {
      templateId: "C02",
      condenserFlow: "bottom_in_top_out",
      thermometerPosition: "branch",
      heatSource: "water_bath",
      labels: {
        flask: "圆底蒸馏瓶",
        receiver: "接收锥形瓶",
      },
    };
    assertCleanDeterministicSvg(() => renderC02(spec), ["水浴", "圆底蒸馏瓶", "接收锥形瓶"]);
  });
});

describe("C03 滴定装置渲染器", () => {
  it("C03-1 酸式滴定管 + 高清放大局部刻度框（凹液面读数 23.45 mL）", () => {
    const spec: C03FigureSpec = {
      templateId: "C03",
      buretteType: "acid",
      titrantLabel: "0.1mol/L HCl",
      analyteLabel: "未知NaOH溶液",
      readingMl: 23.45,
      showZoomScale: true,
      showMeniscus: true,
      showStand: true,
    };
    assertCleanDeterministicSvg(() => renderC03(spec), [
      "酸式滴定管",
      "玻璃活塞",
      "局部放大刻度 (mL)",
      "23.45 mL",
      "0.1mol/L HCl",
      "未知NaOH溶液",
    ]);
  });

  it("C03-2 碱式滴定管（橡胶管与玻璃珠）无放大框且隐藏支架", () => {
    const spec: C03FigureSpec = {
      templateId: "C03",
      buretteType: "alkali",
      titrantLabel: "NaOH标准液",
      readingMl: 12.6,
      showZoomScale: false,
      showStand: false,
    };
    const res = assertCleanDeterministicSvg(() => renderC03(spec), [
      "碱式滴定管",
      "橡胶管与玻璃珠",
      "12.60 mL",
    ]);
    expect(res.svg).not.toContain("局部放大刻度");
  });
});

describe("C04 气体收集装置渲染器", () => {
  it("C04-1 排水法收集 O₂（水槽 + 倒扣集气瓶 + 气泡）", () => {
    const spec: C04FigureSpec = {
      templateId: "C04",
      method: "water_displacement",
      gasLabel: "O₂",
    };
    assertCleanDeterministicSvg(() => renderC04(spec), [
      "排水法收集气体装置",
      "O₂",
      "水槽",
      "集气瓶",
      "<circle",
    ]);
  });

  it("C04-2 向上排空气法深插 vs 浅插（导气管末端深度不同）", () => {
    const deepSpec: C04FigureSpec = {
      templateId: "C04",
      method: "upward_air",
      gasLabel: "CO₂",
      tubeDepth: "deep",
    };
    const shallowSpec: C04FigureSpec = {
      templateId: "C04",
      method: "upward_air",
      gasLabel: "CO₂",
      tubeDepth: "shallow",
      allowErrorDemo: true,
    };
    const deepRes = assertCleanDeterministicSvg(() => renderC04(deepSpec), [
      "向上排空气法收集气体装置",
      "CO₂",
      "毛玻璃片",
    ]);
    const shallowRes = assertCleanDeterministicSvg(() => renderC04(shallowSpec), ["CO₂"]);
    expect(deepRes.svg).toContain("L 304 286");
    expect(shallowRes.svg).toContain("L 304 126");
    expect(shallowRes.warnings.length).toBeGreaterThan(0);
  });

  it("C04-3 向下排空气法深插 vs 浅插", () => {
    const deepSpec: C04FigureSpec = {
      templateId: "C04",
      method: "downward_air",
      gasLabel: "H₂",
      tubeDepth: "deep",
    };
    const shallowSpec: C04FigureSpec = {
      templateId: "C04",
      method: "downward_air",
      gasLabel: "H₂",
      tubeDepth: "shallow",
      allowErrorDemo: true,
    };
    const deepRes = assertCleanDeterministicSvg(() => renderC04(deepSpec), [
      "向下排空气法收集气体装置",
      "H₂",
      "铁架台",
    ]);
    const shallowRes = assertCleanDeterministicSvg(() => renderC04(shallowSpec), ["H₂"]);
    expect(deepRes.svg).toContain("L 316 76");
    expect(shallowRes.svg).toContain("L 316 214");
    expect(shallowRes.warnings.length).toBeGreaterThan(0);
  });
});

describe("C05 基础分离与浓缩渲染器", () => {
  it("C05-1 梨形分液漏斗（上下两相清晰分层与标签）", () => {
    const spec: C05FigureSpec = {
      templateId: "C05",
      operation: "separatory_funnel",
      upperLayerLabel: "水层",
      lowerLayerLabel: "CCl₄碘溶液",
    };
    assertCleanDeterministicSvg(() => renderC05(spec), [
      "分液装置示意图",
      "分液漏斗",
      "分液界面",
      "旋塞",
      "水层",
      "CCl₄碘溶液",
    ]);
  });

  it("C05-2 蒸发皿浓缩结晶（含搅拌玻璃棒与酒精灯）", () => {
    const spec: C05FigureSpec = {
      templateId: "C05",
      operation: "evaporation",
      soluteLabel: "NaCl溶液",
      showGlassRod: true,
      showBurner: true,
    };
    assertCleanDeterministicSvg(() => renderC05(spec), [
      "蒸发浓缩结晶装置示意图",
      "蒸发皿",
      "三脚架与泥三角",
      "玻璃棒（不断搅拌）",
      "酒精灯",
      "NaCl溶液",
    ]);
  });

  it("C05-3 蒸发皿隐藏玻璃棒与酒精灯", () => {
    const spec: C05FigureSpec = {
      templateId: "C05",
      operation: "evaporation",
      showGlassRod: false,
      showBurner: false,
    };
    const res = assertCleanDeterministicSvg(() => renderC05(spec), ["蒸发皿"]);
    expect(res.svg).not.toContain("酒精灯");
    expect(res.svg).not.toContain("玻璃棒");
  });
});

describe("C06 简单有机结构式渲染器", () => {
  it("C06-1 覆盖甲烷/乙烷/乙烯（双键）/乙炔（三键）全部基础烃类", () => {
    assertCleanDeterministicSvg(() => renderC06({ templateId: "C06", molecule: "methane" }), ["甲烷"]);
    assertCleanDeterministicSvg(() => renderC06({ templateId: "C06", molecule: "ethane" }), ["乙烷"]);
    const ethene = assertCleanDeterministicSvg(
      () => renderC06({ templateId: "C06", molecule: "ethene", highlightGroup: "C=C" }),
      ["乙烯", "C=C", 'stroke-dasharray="5 4"'],
    );
    const ethyne = assertCleanDeterministicSvg(
      () => renderC06({ templateId: "C06", molecule: "ethyne" }),
      ["乙炔"],
    );
    // 乙烯 4 条 C-H 单键 + 2 条双键平行线 = 6 条 <line>；乙炔 2 条 C-H + 3 条三键平行线 = 5 条 <line>
    expect(ethene.svg.match(/<line /gu)?.length).toBe(6);
    expect(ethyne.svg.match(/<line /gu)?.length).toBe(5);
  });

  it("C06-2 乙醇与乙酸（官能团虚线框高亮与自定义标题）", () => {
    assertCleanDeterministicSvg(
      () =>
        renderC06({
          templateId: "C06",
          molecule: "ethanol",
          highlightGroup: "-OH",
          formulaLabel: "乙醇结构式",
        }),
      ["乙醇结构式", "-OH", 'stroke-dasharray="5 4"'],
    );
    assertCleanDeterministicSvg(
      () =>
        renderC06({
          templateId: "C06",
          molecule: "acetic_acid",
          highlightGroup: "-COOH",
        }),
      ["乙酸", "-COOH", 'stroke-dasharray="5 4"'],
    );
  });

  it("C06-3 苯环（展开式 vs 键线式正六边形+内圆）与乙醛/乙酸乙酯", () => {
    const benzeneFull = assertCleanDeterministicSvg(
      () => renderC06({ templateId: "C06", molecule: "benzene", showHydrogens: true }),
      ["苯", "<circle", ">C<", ">H<"],
    );
    const benzeneSkeletal = assertCleanDeterministicSvg(
      () => renderC06({ templateId: "C06", molecule: "benzene", showHydrogens: false }),
      ["苯", "<circle"],
    );
    expect(benzeneFull.svg.match(/<line /gu)?.length).toBe(12); // 6 C-C + 6 C-H
    expect(benzeneSkeletal.svg.match(/<line /gu)?.length).toBe(6); // 仅 6 条苯环边

    assertCleanDeterministicSvg(() => renderC06({ templateId: "C06", molecule: "acetaldehyde" }), ["乙醛"]);
    assertCleanDeterministicSvg(
      () => renderC06({ templateId: "C06", molecule: "ethyl_acetate", showHydrogens: false }),
      ["乙酸乙酯", "CH₃", "CH₂"],
    );
  });

  it("C06-4 custom_chain（1~6 碳与 none/oh/cho/cooh 端基严格符合碳四价）", () => {
    assertCleanDeterministicSvg(
      () =>
        renderC06({
          templateId: "C06",
          molecule: "custom_chain",
          customCarbons: 4,
          customFunctionalGroup: "cooh",
          highlightGroup: "羧基",
        }),
      ["C₄H₈O₂", "羧基"],
    );
    assertCleanDeterministicSvg(
      () =>
        renderC06({
          templateId: "C06",
          molecule: "custom_chain",
          customCarbons: 1,
          customFunctionalGroup: "cho",
        }),
      ["HCHO"],
    );
    assertCleanDeterministicSvg(
      () =>
        renderC06({
          templateId: "C06",
          molecule: "custom_chain",
          customCarbons: 3,
          customFunctionalGroup: "oh",
        }),
      ["C₃H₇OH"],
    );
  });
});

describe("C07 离子与粒子示意渲染器", () => {
  it("C07-1 单溶液体系（全部 4 种造型 + 电荷标注 + 精确粒子计数）", () => {
    const spec: C07FigureSpec = {
      templateId: "C07",
      mode: "solution",
      containerLabel: "混合电解质溶液",
      species: [
        { symbol: "Na", charge: "+", count: 3, style: "circle_filled" },
        { symbol: "Cl", charge: "-", count: 2, style: "circle_open" },
        { symbol: "Mg", charge: "2+", count: 1, style: "triangle" },
        { symbol: "SO₄", charge: "2-", count: 1, style: "square" },
      ],
    };
    const res = assertCleanDeterministicSvg(() => renderC07(spec), [
      "混合电解质溶液",
      "图例",
      ">Na<",
      ">Cl<",
      ">Mg<",
      ">SO₄<",
      ">2+<",
      ">2-<",
    ]);

    // 容器内出现 count 次 + 图例出现 1 次
    expect(res.svg.match(/>Na</gu)?.length).toBe(4);
    expect(res.svg.match(/>Cl</gu)?.length).toBe(3);
    expect(res.svg.match(/>Mg</gu)?.length).toBe(2);
    expect(res.svg.match(/>SO₄</gu)?.length).toBe(2);
  });

  it("C07-2 反应前后对比体系（酸碱中和：精确核对左右容器微粒数）", () => {
    const spec: C07FigureSpec = {
      templateId: "C07",
      mode: "reaction",
      containerLabel: "盐酸与氢氧化钠中和反应",
      species: [
        { symbol: "H", charge: "+", count: 2, style: "circle_filled" },
        { symbol: "Cl", charge: "-", count: 2, style: "circle_open" },
        { symbol: "Na", charge: "+", count: 2, style: "square" },
        { symbol: "OH", charge: "-", count: 2, style: "triangle" },
      ],
      afterSpecies: [
        { symbol: "Na", charge: "+", count: 2, style: "square" },
        { symbol: "Cl", charge: "-", count: 2, style: "circle_open" },
        { symbol: "H₂O", count: 2, style: "circle_filled" },
      ],
    };
    const res = assertCleanDeterministicSvg(() => renderC07(spec), [
      "盐酸与氢氧化钠中和反应",
      "反应前",
      "反应后",
      "反应",
      "图例",
    ]);

    // 解析容器内（y < 255）每个粒子符号的横坐标，分别统计左侧（x < 250）与右侧（x > 310）数量
    const countInRegion = (symbol: string, xMin: number, xMax: number): number => {
      const re = new RegExp(`<text x="([^"]+)" y="([^"]+)"[^>]*>${symbol}</text>`, "gu");
      let hits = 0;
      let match = re.exec(res.svg);
      while (match !== null) {
        const x = Number(match[1]);
        const y = Number(match[2]);
        if (y < 255 && x >= xMin && x <= xMax) {
          hits += 1;
        }
        match = re.exec(res.svg);
      }
      return hits;
    };

    // 反应前（左容器）：H+ 2、Cl- 2、Na+ 2、OH- 2、H2O 0
    expect(countInRegion("H", 34, 240)).toBe(2);
    expect(countInRegion("Cl", 34, 240)).toBe(2);
    expect(countInRegion("Na", 34, 240)).toBe(2);
    expect(countInRegion("OH", 34, 240)).toBe(2);
    expect(countInRegion("H₂O", 34, 240)).toBe(0);

    // 反应后（右容器）：H+ 0、OH- 0、Na+ 2、Cl- 2、H2O 2
    expect(countInRegion("H", 320, 526)).toBe(0);
    expect(countInRegion("OH", 320, 526)).toBe(0);
    expect(countInRegion("Na", 320, 526)).toBe(2);
    expect(countInRegion("Cl", 320, 526)).toBe(2);
    expect(countInRegion("H₂O", 320, 526)).toBe(2);
  });
});
