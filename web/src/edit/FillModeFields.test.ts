import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { it, expect } from "vitest";
import { FillModeFields } from "./FillModeFields";

it("分数与精度要求同时出现时解释限制，普通小数题仅在教师选择后接受最简分数", () => {
  const show = (stem:string) => renderToStaticMarkup(createElement(FillModeFields,{
    stem,blanks:["0.5"],modes:["decimal"],onChange:()=>undefined,
  }));
  expect(show("结果可填小数或最简分数")).toContain("采用建议 · 整数、小数或最简分数");
  const html = show("保留到小数点后一位，等值分数也视为正确。");
  expect(html).toContain("等值分数");
  expect(html).toContain('value="decimal" selected=""');
  expect(html).not.toContain("suggest-fill-");
});

it("编辑旧卷给出针对性建议，原有判分仍然选中，可单独试判", () => {
  const html = renderToStaticMarkup(createElement(FillModeFields, {
    stem: "求 AC 长，结果化为最简根式", blanks:["2√3"], modes:["radical"], onChange:()=>undefined,
  }));
  expect(html).toContain('value="radical" selected=""');
  expect(html).toContain("接受未化简的根式");
  expect(html).toContain("采用建议 · 最简二次根式");
  expect(html).toContain("try-fill");
});

it("逐空区分等值分数和最简分数，教师采用前保留原判分方式", () => {
  const html = renderToStaticMarkup(createElement(FillModeFields, {
    stem: "第一空只填分数，第二空必须写为最简分数。____、____",
    blanks:["1/2","2/3"], modes:["text","fraction"], onChange:()=>undefined,
  }));
  expect(html).toContain("采用建议 · 只收分数，允许等值写法");
  expect(html).toContain("采用建议 · 只收最简分数");
  expect(html).toContain('value="fraction" selected=""');
  expect(html).toContain('value="text" selected=""');
});
