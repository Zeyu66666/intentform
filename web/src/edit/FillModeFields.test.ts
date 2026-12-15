import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { it, expect } from "vitest";
import { FillModeFields } from "./FillModeFields";

it("编辑旧卷给出针对性建议，原有判分仍然选中，可单独试判", () => {
  const html = renderToStaticMarkup(createElement(FillModeFields, {
    stem: "求 AC 长，结果化为最简根式", blanks:["2√3"], modes:["radical"], onChange:()=>undefined,
  }));
  expect(html).toContain('value="radical" selected=""');
  expect(html).toContain("接受未化简的根式");
  expect(html).toContain("采用建议 · 最简二次根式");
  expect(html).toContain("try-fill");
});
