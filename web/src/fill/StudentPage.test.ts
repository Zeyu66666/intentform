import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { StudentPage } from "./StudentPage";

describe("StudentPage", () => {
  it("加载态内联渲染右对齐主题切换按钮（非 fixed）", () => {
    const markup = renderToStaticMarkup(createElement(StudentPage, { slug: "demo-slug" }));
    expect(markup).toContain('data-testid="theme-toggle"');
    expect(markup).not.toContain("fixed right-2 top-2");
    expect(markup).toContain("正在加载表单");
  });
});
