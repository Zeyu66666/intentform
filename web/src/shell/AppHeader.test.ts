import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { AppHeader, formatRuntimeModeBadge } from "./AppHeader";

describe("formatRuntimeModeBadge", () => {
  it("将已知运行模式映射为简洁中文标签", () => {
    expect(formatRuntimeModeBadge("replay")).toBe("回放");
    expect(formatRuntimeModeBadge("mock")).toBe("演示");
    expect(formatRuntimeModeBadge("live")).toBe("实时");
    expect(formatRuntimeModeBadge("record")).toBe("录制");
    expect(formatRuntimeModeBadge(null)).toBeNull();
  });
});

describe("AppHeader", () => {
  it("不含「数据源：」前缀或接口路径，保留内联主题按钮", () => {
    const markup = renderToStaticMarkup(
      createElement(AppHeader, {
        teacher: { id: "t-1", email: "teacher@example.com" },
        pathname: "/",
        busy: false,
        onLogout: () => undefined,
      }),
    );
    expect(markup).not.toContain("数据源：");
    expect(markup).not.toContain("/api/generate");
    expect(markup).toContain('data-testid="theme-toggle"');
  });
});
