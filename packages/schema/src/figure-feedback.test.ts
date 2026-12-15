import { expect, it } from "vitest";
import { FIGURE_ERROR_CODES } from "./figure.ts";
import { figureIssue, figureWarning } from "./figure-feedback.ts";

it("绘图错误都能直接指导教师修改，不拼出路径、代码或内部修复指令", () => {
  for (const code of FIGURE_ERROR_CODES) {
    const hint = figureIssue({ code, message: "unsafe", path: "xMin", repair: "internal" });
    expect(hint).toMatch(/[一-龥]/u);
    expect(hint).not.toMatch(/[a-z_]/iu);
  }
  expect(figureIssue({ code: "E_FIG_SEGMENT_INVALID", path: "segments[1].startOpen",
    message: "不能同时闭合", repair: "internal" })).toContain("第 2 段，相邻两段");
});

it("旧图的警告保留学科含义与原有标记", () => {
  expect(figureWarning("高亮点 A 超出视口范围")).toBe("高亮点 A 超出显示范围");
  expect(figureWarning("已启用防泄题模式（hideFieldDirection=true）")).toContain("隐藏磁感线方向");
  expect(figureWarning("指定了 rightAngleAt 但未配置 altitude")).toContain("添加高线");
  expect(figureWarning("曲线 f(x) 超过图框")).toBe("曲线 f(x) 超过图框");
});
